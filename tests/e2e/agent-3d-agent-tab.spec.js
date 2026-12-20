import { test, expect } from '@playwright/test';
import { createPublicClient, encodeAbiParameters, http, keccak256, pad, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

// Order 555: the "Open a tab" control in <agent-3d tab="on"> end to end. A fresh
// visitor key signs a real Agent Tab, the server holds it in the real
// AuthCaptureEscrow on a local anvil fork of Base Sepolia, one message is sent,
// the balance drops by what that reply cost, and closing voids the rest back.
//
// The wallet is a test harness, not product code: an EIP-1193 provider injected
// into the page and announced over EIP-6963, which answers requests with a
// fresh viem account in this process (eth_signTypedData_v4 included). Nothing
// on the server is stubbed.
//
// It needs the live local stack, so it skips unless these are set:
//   AGENT_TAB_E2E_AGENT    the agent id (embed policy on a paid model, origin localhost)
//   AGENT_TAB_E2E_RPC      the anvil fork of Base Sepolia the server's AGENT_TAB_RPC_URL points at
//   AGENT_TAB_E2E_BRAIN    the agent's paid embed model id
//   AGENT_TAB_E2E_SESSION  optional __Host-sid for the reply model's key gate
// Run (docs/agent-tab.md, "For visitors"): start PORT=5555 node server/index.mjs
// against the fork and a local database, then
//   DEV_API_PROXY=http://localhost:5555 npx vite --port 15555 --strictPort
//   E2E_PORT=15555 AGENT_TAB_E2E_AGENT=... AGENT_TAB_E2E_RPC=http://127.0.0.1:8554 \
//     AGENT_TAB_E2E_BRAIN=... npx playwright test tests/e2e/agent-3d-agent-tab.spec.js

const AGENT = process.env.AGENT_TAB_E2E_AGENT;
const RPC = process.env.AGENT_TAB_E2E_RPC;
const BRAIN = process.env.AGENT_TAB_E2E_BRAIN || 'free';
const SESSION = process.env.AGENT_TAB_E2E_SESSION;
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const BALANCE_OF = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] }];

test.skip(!AGENT || !RPC, 'needs the local Agent Tab stack (AGENT_TAB_E2E_AGENT, AGENT_TAB_E2E_RPC)');

/** Fork-only: give a fresh address USDC by writing FiatToken's balance slot. */
async function fundOnFork(pub, to, amount) {
	const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [to, 9n]));
	await pub.request({ method: 'anvil_setStorageAt', params: [USDC, slot, pad(toHex(amount), { size: 32 })] });
}

async function installWallet(page, account) {
	await page.exposeFunction('__tabWallet', async (method, params) => {
		if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account.address];
		if (method === 'eth_signTypedData_v4') {
			const [from, json] = params;
			if (from.toLowerCase() !== account.address.toLowerCase()) throw new Error('unknown account');
			const td = JSON.parse(json);
			const { EIP712Domain, ...types } = td.types;
			if (!EIP712Domain?.length) throw new Error('typed data has no EIP712Domain');
			return account.signTypedData({ domain: td.domain, types, primaryType: td.primaryType, message: td.message });
		}
		throw Object.assign(new Error(`unsupported ${method}`), { code: 4200 });
	});
	await page.addInitScript(() => {
		let chainId = '0x1';
		const calls = [];
		const provider = {
			async request({ method, params }) {
				calls.push(method);
				if (method === 'eth_chainId') return chainId;
				if (method === 'wallet_switchEthereumChain') {
					chainId = params[0].chainId;
					return null;
				}
				return window.__tabWallet(method, params);
			},
		};
		window.__tabWalletCalls = calls;
		const info = { uuid: '6b1f3f8e-2f5e-4c39-9f2f-1f0b7d3c9a11', name: 'Test wallet', icon: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"%3E%3Crect width="16" height="16" rx="4" fill="%236366f1"/%3E%3C/svg%3E', rdns: 'test.wallet' };
		const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
		window.addEventListener('eip6963:requestProvider', announce);
	});
}

test('a visitor opens a $1 tab, pays for one reply from it and closes it', async ({ page, context }) => {
	test.setTimeout(240_000);
	const pub = createPublicClient({ transport: http(RPC) });
	const visitor = privateKeyToAccount(generatePrivateKey());
	await fundOnFork(pub, visitor.address, 5_000_000n);
	const usdcOf = () => pub.readContract({ address: USDC, abi: BALANCE_OF, functionName: 'balanceOf', args: [visitor.address] });
	expect(await usdcOf()).toBe(5_000_000n);

	if (SESSION) {
		const { hostname } = new URL(test.info().project.use.baseURL);
		await context.addCookies([{ name: '__Host-sid', value: SESSION, domain: hostname, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
	}
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	// A missing static asset (the dev server has no built Draco decoder) is not
	// this flow's error; every tab and reply request is checked by status below.
	page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && errors.push(m.text()));
	const failed = [];
	page.on('response', (r) => {
		if (/\/api\/(tab|llm)\//.test(r.url()) && r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
	});
	const chatRequests = [];
	page.on('request', (r) => {
		if (r.url().includes('/api/llm/anthropic')) chatRequests.push(r.headers()['x-agent-tab'] || null);
	});
	await installWallet(page, visitor);

	await page.goto(`/agent-3d-tab-harness.html?agent=${AGENT}&brain=${encodeURIComponent(BRAIN)}`);
	const host = page.locator('#a3d');
	const panel = host.locator('.agent-tab');
	await expect(panel).toContainText('Pay for your replies with a tab', { timeout: 120_000 });
	// Answer the site's consent banner the way a visitor would; it covers the composer.
	const consent = page.locator('.tw-consent');
	if (await consent.isVisible()) await consent.getByRole('button', { name: 'Reject' }).click();

	await panel.getByRole('button', { name: '$1', exact: true }).click();
	const activate = page.waitForResponse((r) => r.url().endsWith('/api/tab/activate'));
	await panel.getByRole('button', { name: 'Open a tab' }).click();
	const activated = await (await activate).json();
	expect(activated.tab.status).toBe('active');
	expect(activated.tab.authorize_tx).toMatch(/^0x[0-9a-f]{64}$/);
	await expect(panel).toContainText('Tab: $1.00 left of $1.00');
	expect(await usdcOf()).toBe(4_000_000n);
	const calls = await page.evaluate(() => window.__tabWalletCalls);
	expect(calls).toEqual(expect.arrayContaining(['eth_requestAccounts', 'wallet_switchEthereumChain', 'eth_signTypedData_v4']));

	const input = host.locator('input[aria-label="Message to agent"]');
	await input.fill('In one short sentence, what can you do?');
	const reply = page.waitForResponse((r) => r.url().includes('/api/llm/anthropic'));
	await input.press('Enter');
	const res = await reply;
	expect(res.headers()['x-agent-tab-status']).toBe('billing');
	expect(chatRequests[0]).toMatch(new RegExp(`^${activated.tab.id}\\.[0-9a-f]{64}$`));
	await expect(panel).not.toContainText('$1.00 left of $1.00', { timeout: 30_000 });
	const left = await panel.locator('.at-title').innerText();
	expect(left).toMatch(/^Tab: \$0\.9\d+ left of \$1\.00$/);
	await host.screenshot({ path: test.info().outputPath('tab-active.png') });
	await test.info().attach('tab-active', { path: test.info().outputPath('tab-active.png'), contentType: 'image/png' });

	const close = page.waitForResponse((r) => /\/api\/tab\/[0-9a-f-]{36}\/close$/.test(r.url()));
	await panel.getByRole('button', { name: 'Close tab' }).click();
	const closed = await (await close).json();
	expect(closed.tab.status).toBe('closed');
	expect(closed.void_tx).toMatch(/^0x[0-9a-f]{64}$/);
	await expect(panel).toContainText('Tab closed.');
	await host.screenshot({ path: test.info().outputPath('tab-closed.png') });
	await test.info().attach('tab-closed', { path: test.info().outputPath('tab-closed.png'), contentType: 'image/png' });
	const used = BigInt(closed.tab.captured_units);
	expect(used).toBeGreaterThan(0n);
	expect(await usdcOf()).toBe(5_000_000n - used);
	console.log(`authorize ${activated.tab.authorize_tx}  void ${closed.void_tx}  paid ${used} units`);

	expect(errors, errors.join('\n')).toEqual([]);
	expect(failed).toEqual([]);
});
