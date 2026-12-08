// /pay's "Generate wallet instantly" button. A new account (opened on or after
// the 2026-12-02 custody cutoff) is refused with 451 product_closed for
// platform_custody, and the page used to show "Failed to generate wallet:
// product_closed". The refusal must reach the shared closed-product notice,
// and every other failure must read as a sentence, never a bare error code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { requestAgentWallet } from '../src/pay-agent-wallet.js';

const json = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const closedBody = {
	error: 'product_closed',
	error_description: 'Accounts opened on or after 2 December 2026 do not get a wallet held by three.ws.',
	product: 'platform_custody',
	title: 'Platform-held wallets for new accounts',
	still_open: 'New accounts use their own wallet and sign their own transactions.',
	info_path: '/legal/closed-products',
};

describe('requestAgentWallet', () => {
	it('posts to the agent wallet endpoint and reports success', async () => {
		const calls = [];
		const apiFetch = async (url, init) => {
			calls.push([url, init.method]);
			return new Response('{}', { status: 201 });
		};
		expect(await requestAgentWallet(apiFetch, 'a1')).toEqual({ ok: true });
		expect(calls).toEqual([['/api/agents/a1/solana', 'POST']]);
	});

	it('hands a custody-cutoff refusal to the closed-product notice', async () => {
		const out = await requestAgentWallet(json(451, closedBody), 'a1');
		expect(out.ok).toBe(false);
		expect(out.closed).toEqual(closedBody);
		expect(out.message).toBeUndefined();
	});

	it('shows the server sentence, never the bare error code', async () => {
		const out = await requestAgentWallet(json(409, { error: 'wallet_exists', error_description: 'This agent already has a wallet.' }), 'a1');
		expect(out).toEqual({ ok: false, message: 'This agent already has a wallet.' });
		const bare = await requestAgentWallet(json(500, { error: 'gen_failed' }), 'a1');
		expect(bare.message).not.toContain('gen_failed');
		expect(bare.message).toContain('HTTP 500');
	});

	it('asks a signed-out visitor to sign in', async () => {
		expect(await requestAgentWallet(json(401, { error: 'unauthorized' }), 'a1')).toEqual({ ok: false, message: 'Sign in to set up a wallet for this agent.' });
	});

	it('turns a network failure into an actionable sentence', async () => {
		const out = await requestAgentWallet(async () => {
			throw new TypeError('Failed to fetch');
		}, 'a1');
		expect(out.ok).toBe(false);
		expect(out.message).toMatch(/connection/);
	});
});

describe('/pay generate-wallet handler', () => {
	const html = readFileSync(join(import.meta.dirname, '..', 'public', 'pay', 'index.html'), 'utf8');

	it('routes the request through requestAgentWallet and renders the closed notice', () => {
		expect(html).toContain("from '/src/pay-agent-wallet.js'");
		expect(html).toContain('renderClosedNotice(');
		expect(html).not.toMatch(/throw new Error\(\(await r\.json\(\)\)\.error/);
	});
});
