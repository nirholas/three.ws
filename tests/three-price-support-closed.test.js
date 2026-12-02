// $THREE buybacks and holder rewards are closed products (api/_lib/closed-products.js).
// The platform buying its own coin with revenue supports the price for holders,
// and routing a share of every spend into a pool "reflected" to holders makes the
// coin look like an investment. Both lanes are removed outright, not parked
// behind a flag:
//
//   - no cron, route or paid endpoint buys $THREE (run-three-buyback, the x402
//     micro-buy and its loop are gone, and nothing schedules them);
//   - no split policy carries a rewards leg, so every platform cut of a $THREE
//     spend goes to the treasury and nothing accrues for holders;
//   - an agent sale fee paid in USDC goes to the treasury, not a buyback wallet;
//   - the public stats feed reports no buyback or micro-buy programme.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Keypair } from '@solana/web3.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/_lib/cron-auth.js', () => ({ requireCron: vi.fn(() => true) }));

const root = resolve(import.meta.dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

function fakeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: '',
		headersSent: false,
		writableEnded: false,
		setHeader(k, v) {
			this.headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[String(k).toLowerCase()];
		},
		end(b) {
			this.body = b ?? '';
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
}

describe('$THREE buybacks are closed', () => {
	it('the cron dispatcher no longer knows run-three-buyback', async () => {
		const { default: handler } = await import('../api/cron/[name].js');
		const res = fakeRes();
		await handler(
			{
				method: 'GET',
				url: '/api/cron/run-three-buyback?name=run-three-buyback',
				query: { name: 'run-three-buyback' },
				headers: {},
			},
			res,
		);
		expect(res.statusCode).toBe(404);
		expect(JSON.parse(res.body).error).toBe('not_found');
	});

	it('the buy lanes are deleted, not parked', () => {
		for (const f of [
			'api/_lib/token/buyback.js',
			'api/_lib/token/microbuy.js',
			'api/x402/three-buy.js',
			'api/cron/three-buy-loop.js',
		]) {
			expect(existsSync(resolve(root, f)), f).toBe(false);
		}
	});

	it('nothing schedules or routes a $THREE buy', () => {
		const vercel = JSON.parse(read('vercel.json'));
		const cronPaths = (vercel.crons || []).map((c) => c.path);
		for (const p of cronPaths) {
			expect(p).not.toMatch(/run-three-buyback|three-buy-loop|rewards-distribute/);
		}
		const routeText = JSON.stringify(vercel.routes || []);
		expect(routeText).not.toMatch(/three-buy\b|run-three-buyback|three-buy-loop/);
		expect(read('api/cron/economy-tick.js')).not.toMatch(/run-three-buyback/);
	});

	it('the x402 ring catalog lists no micro-buy endpoint', async () => {
		const { bySlug, RING_CATALOG } = await import('../api/_lib/x402/ring-catalog.js');
		expect(bySlug('three-buy')).toBeFalsy();
		expect(RING_CATALOG.some((e) => /three-buy/.test(e.path || ''))).toBe(false);
	});
});

describe('$THREE holder rewards are closed', () => {
	it('no split policy has a rewards leg, and every policy still sums to 100%', async () => {
		const { SPLIT_POLICIES } = await import('../api/_lib/token/config.js');
		for (const [name, legs] of Object.entries(SPLIT_POLICIES)) {
			expect(
				legs.map((l) => l.role),
				name,
			).not.toContain('rewards');
			expect(
				legs.reduce((s, l) => s + l.bps, 0),
				name,
			).toBe(10_000);
		}
	});

	it('the public token config advertises no rewards pool', async () => {
		const { publicConfig } = await import('../api/_lib/token/config.js');
		const cfg = publicConfig();
		expect(cfg).not.toHaveProperty('rewards_wallet');
		expect(cfg).not.toHaveProperty('rewards_configured');
	});

	it('the distribution planner and its cron are deleted', () => {
		expect(existsSync(resolve(root, 'api/_lib/token/rewards.js'))).toBe(false);
		expect(existsSync(resolve(root, 'api/cron/rewards-distribute.js'))).toBe(false);
	});
});

describe('agent sale fees go to the treasury', () => {
	const saved = {};
	afterEach(() => {
		for (const [k, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	});

	it('routes a USDC sale fee to the treasury even when a buyback key is configured', async () => {
		const treasury = Keypair.generate().publicKey.toBase58();
		const legacyBuyback = Keypair.generate();
		for (const k of ['THREE_TREASURY_WALLET', 'THREE_BUYBACK_SECRET_KEY_B64']) saved[k] = process.env[k];
		process.env.THREE_TREASURY_WALLET = treasury;
		process.env.THREE_BUYBACK_SECRET_KEY_B64 = Buffer.from(legacyBuyback.secretKey).toString('base64');
		vi.resetModules();
		const { feeRecipient } = await import('../api/_lib/agent-market/settlement.js');
		expect(await feeRecipient('USDC')).toBe(treasury);
		expect(await feeRecipient('THREE')).toBe(treasury);
	});
});
