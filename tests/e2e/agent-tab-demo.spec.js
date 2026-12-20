// /agent-tab end to end in Chromium: connect, sign once, five replies, a payout
// on demand, close, and the rest back, with every number on the page checked
// against the API and the chain.
//
// Runs only under scripts/agent-tab-demo-e2e.mjs (`npm run test:agent-tab:e2e`),
// which starts an anvil fork of Base Sepolia, server/index.mjs on a local
// database with Agent Tab configured, and Vite, then passes their addresses in
// AGENT_TAB_E2E_*. The wallet is an injected EIP-1193 provider backed by a fresh
// viem key in this process (the only browser software stood in for); the
// server, the escrow, USDC and the billing hook are real. The model reply comes
// from tests/e2e/agent-tab-model-stand-in.mjs with fixed usage, so the prices
// are known; everything downstream of the reply is the product path.

import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { createPublicClient, erc20Abi, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

const ORIGIN = process.env.AGENT_TAB_E2E_ORIGIN;
const RPC = process.env.AGENT_TAB_E2E_RPC;
const PAYER_KEY = process.env.AGENT_TAB_E2E_PAYER_KEY;
const SHOTS = process.env.AGENT_TAB_E2E_SHOTS || 'test-results/agent-tab';
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

test.skip(!ORIGIN || !RPC || !PAYER_KEY, 'run through scripts/agent-tab-demo-e2e.mjs (npm run test:agent-tab:e2e)');
test.setTimeout(300_000);

const units = (usd) => BigInt(Math.round(Number(String(usd).replace('$', '')) * 1e6));

test('sign once, chat, pay out, close and get the rest back', async ({ page }) => {
	mkdirSync(SHOTS, { recursive: true });
	const payer = privateKeyToAccount(PAYER_KEY);
	const chain = createPublicClient({ chain: baseSepolia, transport: http(RPC) });
	const usdcOf = (a) => chain.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [a] });
	const ethOf = (a) => chain.getBalance({ address: a });
	const payerStart = await usdcOf(payer.address);
	const payerEth = await ethOf(payer.address);

	const problems = [];
	page.on('console', (m) => {
		if (m.type() === 'error') problems.push(m.text());
	});
	page.on('pageerror', (e) => problems.push(String(e)));
	page.on('response', (r) => {
		if (r.status() >= 400) problems.push(`${r.status()} ${r.request().method()} ${r.url()}`);
	});

	const signed = [];
	let authorized = false;
	await page.exposeFunction('__agentTabWallet', async (method, params) => {
		switch (method) {
			case 'eth_requestAccounts':
				authorized = true;
				return [payer.address];
			case 'eth_accounts':
				// Like a real wallet: no address until the visitor connects.
				return authorized ? [payer.address] : [];
			case 'eth_chainId':
				return '0x14a34';
			case 'wallet_switchEthereumChain':
				return null;
			case 'eth_call':
				return chain.request({ method, params });
			case 'eth_signTypedData_v4': {
				const td = JSON.parse(params[1]);
				const { EIP712Domain, ...types } = td.types;
				signed.push(td);
				return payer.signTypedData({ domain: td.domain, types, primaryType: td.primaryType, message: td.message });
			}
			default:
				throw Object.assign(new Error(`unsupported ${method}`), { code: 4200 });
		}
	});
	await page.addInitScript(() => {
		window.ethereum = {
			isCoinbaseWallet: true,
			request: ({ method, params }) => window.__agentTabWallet(method, params),
			on() {},
			removeListener() {},
		};
	});

	// What the API says about the tab right now, read with the page's own tab token.
	const readTab = async () => {
		const held = await page.evaluate(() => JSON.parse(sessionStorage.getItem('tws.agent-tab.v1')));
		const res = await fetch(`${ORIGIN}/api/tab/${held.id}`, { headers: { 'x-agent-tab': `${held.id}.${held.token}` } });
		expect(res.status).toBe(200);
		return res.json();
	};

	// Full-page shots from the top, so a fixed element parked above a scrolled
	// viewport (the skip link) is not drawn into the image.
	const shot = async (name) => {
		await page.evaluate(() => window.scrollTo(0, 0));
		await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
	};

	// 1. Connect. Decline the cookie banner first, as a visitor would.
	await page.goto(`${ORIGIN}/agent-tab`);
	await page.locator('.tw-consent [data-act="reject"]').click();
	await expect(page.locator('#at-steps [data-step="connect"]')).toHaveAttribute('data-state', 'current');
	await shot('1-connect');
	await page.click('#at-connect');
	await expect(page.locator('#at-start')).toContainText(`holds $${(Number(payerStart) / 1e6).toFixed(2)} test USDC`);
	await expect(page.locator('#at-steps [data-step="sign"]')).toHaveAttribute('data-state', 'current');

	// 2. Sign once for $2
	await page.getByRole('button', { name: '$2.00', exact: true }).click();
	await shot('2-sign');
	await page.click('#at-sign');
	await expect(page.locator('#at-tab-status')).toHaveText('Open', { timeout: 60_000 });
	expect(signed).toHaveLength(1);
	expect(signed[0].primaryType).toBe('ReceiveWithAuthorization');
	expect(signed[0].message.value).toBe('2000000');
	await expect(page.locator('.at-stat').nth(0)).toContainText('$2.00');
	await expect(page.locator('.at-payout[data-kind="hold"]')).toContainText('$2.00');
	expect(await usdcOf(payer.address)).toBe(payerStart - 2_000_000n);

	// 3. Chat: two replies, then pay out on demand
	const ask = async (text, n) => {
		await page.fill('#at-input', text);
		await page.click('#at-send');
		await expect(page.locator('.at-msg[data-role="assistant"]').nth(n - 1).locator('.at-msg-meta')).toContainText('Paid', { timeout: 60_000 });
		await expect(page.locator('#at-tab-body .at-item')).toHaveCount(n);
	};
	await ask('Hello, who pays for this reply?', 1);
	await ask('And where does the money go?', 2);
	await expect(page.locator('#at-steps [data-step="chat"]')).toHaveAttribute('data-state', 'done');
	await shot('3-chat');

	let t = await readTab();
	const charge = units(t.charges[0].amount_usd);
	expect(charge).toBeGreaterThan(0n);
	for (const c of t.charges) expect(c.status).toBe('pending');
	const spentTwo = t.charges.reduce((s, c) => s + BigInt(c.amount_units), 0n);
	await expect(page.locator('.at-stat').nth(1)).toContainText(t.pending_usd);
	await expect(page.locator('.at-stat').nth(2)).toContainText(t.remaining_usd);
	expect(BigInt(t.tab.remaining_units)).toBe(2_000_000n - spentTwo);

	const ownerPayout = t.tab.owner_payout;
	const treasury = t.tab.receiver;
	const ownerBefore = await usdcOf(ownerPayout);
	const treasuryBefore = await usdcOf(treasury);

	await page.click('#at-settle');
	await expect(page.locator('.at-payout[data-kind="capture"]')).toHaveCount(1, { timeout: 60_000 });
	t = await readTab();
	const first = t.captures[0];
	expect(BigInt(first.amount_units)).toBe(spentTwo);
	expect(BigInt(first.receiver_units) + BigInt(first.fee_units)).toBe(spentTwo);
	expect(first.fee_receiver).toBe(ownerPayout);
	expect(BigInt(first.fee_units)).toBeGreaterThan(0n);
	const card = page.locator('.at-payout[data-kind="capture"]').first();
	await expect(card.locator('[data-leg="platform"]')).toContainText(first.receiver_usd);
	await expect(card.locator('[data-leg="owner"]')).toContainText(first.fee_usd);
	await expect(card.getByRole('link', { name: 'View on Basescan' })).toHaveAttribute('href', `https://sepolia.basescan.org/tx/${first.tx}`);
	expect(await usdcOf(ownerPayout)).toBe(ownerBefore + BigInt(first.fee_units));
	expect(await usdcOf(treasury)).toBe(treasuryBefore + BigInt(first.receiver_units));
	await expect(page.locator('#at-tab-body .at-status[data-tone="ok"]')).toHaveCount(2);
	await shot('4-payout');

	// 4. Three more replies, then close
	await ask('Can you take more than I signed for?', 3);
	await ask('What happens if three.ws disappears?', 4);
	await ask('Thanks, I am done.', 5);
	t = await readTab();
	const spent = t.charges.reduce((s, c) => s + BigInt(c.amount_units), 0n);
	await page.click('#at-close');
	await expect(page.locator('#at-tab-status')).toHaveText('Closed', { timeout: 90_000 });
	await expect(page.locator('.at-payout[data-kind="capture"]')).toHaveCount(2);
	t = await readTab();
	const returned = 2_000_000n - spent;
	expect(t.returned_units).toBe(returned.toString());
	await expect(page.locator('.at-payout[data-kind="return"]')).toContainText(t.returned_usd);
	await expect(page.locator('.at-payout[data-kind="return"]').getByRole('link')).toHaveAttribute('href', `https://sepolia.basescan.org/tx/${t.tab.void_tx}`);
	await expect(page.locator('.at-stat').nth(2)).toContainText(t.returned_usd);
	await expect(page.locator('#at-start')).toContainText(`${t.returned_usd} came back to your wallet`);
	for (const s of ['connect', 'sign', 'chat', 'close']) await expect(page.locator(`#at-steps [data-step="${s}"]`)).toHaveAttribute('data-state', 'done');
	const second = t.captures[1];
	expect(BigInt(second.amount_units)).toBe(spent - spentTwo);
	expect(BigInt(second.receiver_units) + BigInt(second.fee_units)).toBe(spent - spentTwo);
	await shot('5-closed');

	// The chain agrees: the payer paid exactly what was used, and no gas.
	expect(await usdcOf(payer.address)).toBe(payerStart - spent);
	expect(await ethOf(payer.address)).toBe(payerEth);
	expect(await usdcOf(ownerPayout)).toBe(ownerBefore + BigInt(first.fee_units) + BigInt(second.fee_units));
	expect(problems).toEqual([]);

	// Mobile: the three panels stack and nothing overflows sideways.
	await page.setViewportSize({ width: 390, height: 844 });
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
	await shot('6-mobile');
});
