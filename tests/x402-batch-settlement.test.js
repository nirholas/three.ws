// x402 v2 `batch-settlement` on Solana, end to end through paidEndpoint().
//
// Real: the official @x402/svm batch-settlement CLIENT (builds and signs the
// channel-open transaction and every voucher), the @x402/fetch wrapper a buyer
// uses, the @x402/svm batch-settlement SERVER scheme and x402ResourceServer
// (reservation, commit, cancel), x402-spec.js, paidEndpoint, the official
// BatchChannelManager the redeem cron drives, and the Postgres stores running
// the shipped migration on PGlite. Test-controlled: the facilitator and the RPC
// (tests/helpers/batch-local-facilitator.js), which keep every ed25519 check
// real and replace only the chain with an in-memory ledger that counts the
// transactions a real cluster would have confirmed.

import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

import { generateKeyPairSigner } from '@solana/kit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createPgliteSql } from './_helpers/pglite-sql.js';
import { BatchLocalFacilitator, startLocalSolanaRpc } from './helpers/batch-local-facilitator.js';

vi.mock('@coinbase/x402', () => ({ createCdpAuthHeaders: vi.fn(async () => ({})) }));

// Batch-settlement tables live on PGlite with the real migration; every other
// query keeps the module's own behavior (no DATABASE_URL, so paidEndpoint uses
// its documented in-memory fallback, exactly as the upto suite runs).
const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		sql: (strings, ...values) => {
			if (Array.isArray(strings) && strings.join('').includes('x402_batch')) {
				return holder.db.sql(strings, ...values);
			}
			return real.sql(strings, ...values);
		},
	};
});
holder.db = createPgliteSql();

const MIGRATION = new URL('../api/_lib/migrations/20261208120000_x402_batch_settlement.sql', import.meta.url);
const NETWORK = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const PRICE = 1000n;
const DEPOSIT = 20_000n;
const ORIGIN = 'http://batch.test';

const BAZAAR = {
	discoverable: true,
	info: {
		input: { type: 'object', properties: {}, required: [] },
		output: { type: 'object', properties: { ok: { type: 'boolean' } } },
	},
	schema: { type: 'object' },
};

let paidEndpoint;
let batchMod;
let rpc;
let facilitator;
let operator;
let payTo;
let mint;

function mockReqRes({ method = 'GET', headers = {}, url }) {
	const lower = {};
	for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
	const req = Object.assign(new Readable({ read() {} }), {
		method,
		url,
		headers: lower,
		connection: { remoteAddress: '127.0.0.1' },
		socket: { remoteAddress: '127.0.0.1' },
	});
	req.push(null);
	const chunks = [];
	const resHeaders = {};
	const res = {
		statusCode: 200,
		writableEnded: false,
		headersSent: false,
		setHeader(k, v) {
			resHeaders[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return resHeaders[k.toLowerCase()];
		},
		removeHeader(k) {
			delete resHeaders[k.toLowerCase()];
		},
		end(body) {
			if (body !== undefined) chunks.push(body);
			res.writableEnded = true;
		},
		write(chunk) {
			chunks.push(chunk);
		},
		get body() {
			return chunks.map((c) => (Buffer.isBuffer(c) ? c.toString('utf8') : String(c))).join('');
		},
		get headers() {
			return resHeaders;
		},
	};
	return { req, res };
}

let routeSeq = 0;
function makeRoute({ handler = async () => ({ ok: true }), batch = true } = {}) {
	routeSeq += 1;
	const route = `/api/x402/batch-test-${routeSeq}`;
	const endpoint = paidEndpoint({
		route,
		method: 'GET',
		networks: ['solana'],
		description: 'batch-settlement integration test',
		bazaar: BAZAAR,
		handler,
		batch,
	});
	return { route, url: `${ORIGIN}${route}`, endpoint };
}

// A fetch that serves one paidEndpoint in-process. `tap` sees (and may
// rewrite) every request's headers before the endpoint runs.
function fetchFor(endpoint, { tap, log } = {}) {
	return async (input, init) => {
		const request = new Request(input, init);
		const headers = {};
		request.headers.forEach((v, k) => {
			headers[k] = v;
		});
		const finalHeaders = tap ? tap(headers) || headers : headers;
		log?.push(finalHeaders);
		const u = new URL(request.url);
		const { req, res } = mockReqRes({ method: request.method, headers: finalHeaders, url: u.pathname + u.search });
		await endpoint(req, res);
		const outHeaders = new Headers();
		for (const [k, v] of Object.entries(res.headers)) {
			if (v !== undefined && v !== null) outHeaders.set(k, Array.isArray(v) ? v.join(', ') : String(v));
		}
		return new Response(res.statusCode === 204 ? null : res.body, { status: res.statusCode, headers: outHeaders });
	};
}

async function buyer({ depositAmount = DEPOSIT, maxAmountPerPayment } = {}) {
	const [{ x402Client, wrapFetchWithPayment }, { BatchSvmScheme }] = await Promise.all([
		import('@x402/fetch'),
		import('@x402/svm/batch-settlement/client'),
	]);
	const signer = await generateKeyPairSigner();
	const scheme = new BatchSvmScheme(signer, { depositAmount, discoverChannels: false, rpcUrl: rpc.url });
	const client = new x402Client();
	client.register(NETWORK, scheme);
	// The route's asset is a synthetic mint, not one the client knows, so the
	// buyer opts in to it explicitly (and may cap it).
	client.setSpendControls({
		allowedAssets: [
			{ network: NETWORK, asset: mint, ...(maxAmountPerPayment ? { maxAmountPerPayment: String(maxAmountPerPayment) } : {}) },
		],
	});
	return {
		signer,
		scheme,
		client,
		pay: (endpoint, opts) => wrapFetchWithPayment(fetchFor(endpoint, opts), client),
	};
}

async function channelRow(payer) {
	const rows = await holder.db.query(
		`select channel_id, deposit::text, charged_cumulative::text, signed_max_claimable::text, settled::text, payout_watermark::text, status
		   from x402_batch_channels where payer = $1`,
		[payer],
	);
	return rows;
}

async function challenge(endpoint, route) {
	const { req, res } = mockReqRes({ url: route });
	await endpoint(req, res);
	return { status: res.statusCode, header: res.getHeader('payment-required'), body: res.body };
}

beforeAll(async () => {
	process.env.X402_ALLOW_MEMORY_FALLBACK = '1';
	delete process.env.DATABASE_URL;
	delete process.env.CDP_API_KEY_ID;
	delete process.env.CDP_API_KEY_SECRET;
	delete process.env.X402_BUILDER_CODE_APP;
	delete process.env.X402_BATCH_ENABLED;

	await holder.db.exec(readFileSync(MIGRATION, 'utf8'));

	operator = await generateKeyPairSigner();
	payTo = (await generateKeyPairSigner()).address;
	// A synthetic mint: a fresh address the local RPC serves as a 6-decimal
	// SPL mint. No real token is referenced.
	mint = (await generateKeyPairSigner()).address;

	process.env.X402_PAY_TO_SOLANA = payTo;
	process.env.X402_ASSET_MINT_SOLANA = mint;
	process.env.X402_MAX_AMOUNT_REQUIRED = String(PRICE);
	const { generatePrivateKey } = await import('viem/accounts');
	process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY = generatePrivateKey();

	rpc = await startLocalSolanaRpc({ mints: [mint] });
	facilitator = new BatchLocalFacilitator({ feePayerAddress: operator.address, network: NETWORK });

	batchMod = await import('../api/_lib/x402/batch.js');
	({ paidEndpoint } = await import('../api/_lib/x402-paid-endpoint.js'));
});

function enableBatch() {
	batchMod.setBatchBundleForTests({
		facilitatorClient: facilitator,
		signer: operator,
		network: NETWORK,
		asset: mint,
		rpcUrl: rpc.url,
		readSettledWatermark: facilitator.readSettledWatermark,
		readPayoutWatermark: facilitator.readPayoutWatermark,
	});
}

afterAll(async () => {
	batchMod?.setBatchBundleForTests(null);
	await rpc?.close();
});

describe('flag unset', () => {
	it('serves a 402 byte-identical to the same route without the batch option', async () => {
		batchMod.setBatchBundleForTests(null);
		expect(batchMod.batchEnabled()).toBe(false);
		const withBatch = makeRoute({ batch: true });
		const without = makeRoute({ batch: undefined });
		const a = await challenge(withBatch.endpoint, withBatch.route);
		const b = await challenge(without.endpoint, without.route);
		expect(a.status).toBe(402);
		const norm = (s) => s.replaceAll(withBatch.route, '<route>').replaceAll(without.route, '<route>');
		const decode = (h) => JSON.parse(Buffer.from(String(h), 'base64').toString('utf8'));
		const stripVolatile = (c) => JSON.parse(norm(JSON.stringify(c)), (k, v) => (k === 'signature' || k === 'issuedAt' || k === 'nonce' || k === 'expiresAt' ? '<v>' : v));
		expect(JSON.stringify(stripVolatile(decode(a.header)))).toBe(JSON.stringify(stripVolatile(decode(b.header))));
		expect(decode(a.header).accepts.some((x) => x.scheme === 'batch-settlement')).toBe(false);
	});

	it('rejects batch combined with streaming at definition time', () => {
		expect(() =>
			paidEndpoint({
				route: '/api/x402/batch-stream',
				method: 'GET',
				networks: ['solana'],
				description: 'x',
				bazaar: BAZAAR,
				handler: async () => ({ ok: true }),
				batch: true,
				streaming: true,
			}),
		).toThrow(/batch.*streaming/);
	});
});

describe('batch-settlement through paidEndpoint', () => {
	it('advertises a batch-settlement accept next to exact with the channel terms', async () => {
		enableBatch();
		const { endpoint, route } = makeRoute();
		const c = await challenge(endpoint, route);
		expect(c.status).toBe(402);
		const parsed = JSON.parse(Buffer.from(String(c.header), 'base64').toString('utf8'));
		const exact = parsed.accepts.filter((a) => a.scheme === 'exact');
		const batch = parsed.accepts.find((a) => a.scheme === 'batch-settlement');
		expect(exact.length).toBeGreaterThan(0);
		expect(batch).toBeTruthy();
		expect(batch.network).toBe(NETWORK);
		expect(batch.amount).toBe(String(PRICE));
		expect(batch.payTo).toBe(payTo);
		expect(batch.asset).toBe(mint);
		expect(batch.extra.feePayer).toBe(operator.address);
		expect(batch.extra.receiverAuthorizer).toBe(operator.address);
		expect(batch.extra.withdrawDelay).toBe(86_400);
		expect(batch.extra.tokenProgram).toBe('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
	});

	it('opens one channel, pays N calls with vouchers, and redeems them in one claim', async () => {
		enableBatch();
		const calls = [];
		const { endpoint } = makeRoute({
			handler: async ({ payer }) => {
				calls.push(payer);
				return { ok: true, n: calls.length };
			},
		});
		const b = await buyer();
		const pay = b.pay(endpoint);
		const before = facilitator.countTransactions();

		const first = await pay(`${ORIGIN}/api/x402/batch-test-${routeSeq}`);
		expect(first.status).toBe(200);
		expect(await first.json()).toEqual({ ok: true, n: 1 });
		expect(facilitator.countTransactions('open')).toBe(1);

		const N = 7;
		for (let i = 2; i <= N; i++) {
			const r = await pay(`${ORIGIN}/api/x402/batch-test-${routeSeq}`);
			expect(r.status).toBe(200);
			expect((await r.json()).n).toBe(i);
		}
		// One open, no chain traffic for the vouchers.
		expect(facilitator.countTransactions() - before).toBe(1);
		expect(calls.every((p) => p === b.signer.address)).toBe(true);

		const [row] = await channelRow(b.signer.address);
		expect(row.deposit).toBe(String(DEPOSIT));
		expect(row.charged_cumulative).toBe(String(PRICE * BigInt(N)));
		expect(row.settled).toBe('0');

		const claims = [];
		const payouts = [];
		const redeemer = await batchMod.createBatchRedeemer({
			payTo,
			asset: mint,
			onClaim: (e) => claims.push(e),
			onSettle: (e) => payouts.push(e),
		});
		const result = await redeemer.redeem();
		expect(result.claimed.length + result.distributed.length).toBeGreaterThan(0);
		expect(facilitator.countTransactions('claim')).toBeGreaterThanOrEqual(1);
		expect(claims).toHaveLength(1);
		expect(payouts).toHaveLength(1);
		const ledger = facilitator.channels.get(row.channel_id);
		expect(ledger.settled).toBe(PRICE * BigInt(N));
		expect(ledger.paidOut).toBe(PRICE * BigInt(N));
		// Exactly three chain transactions for the whole session: open, claim, payout.
		expect(facilitator.countTransactions() - before).toBe(3);

		const [after] = await channelRow(b.signer.address);
		expect(after.settled).toBe(String(PRICE * BigInt(N)));
		expect(after.payout_watermark).toBe(String(PRICE * BigInt(N)));

		// A second pass has nothing to do: redemption is idempotent per channel.
		const again = await redeemer.redeem();
		expect(again.claimed).toHaveLength(0);
		expect(again.distributed).toHaveLength(0);
		expect(facilitator.countTransactions() - before).toBe(3);
	});

	it('refunds the unspent remainder of the deposit on a cooperative close', async () => {
		enableBatch();
		const { endpoint, url } = makeRoute();
		const b = await buyer();
		const pay = b.pay(endpoint);
		for (let i = 0; i < 3; i++) expect((await pay(url)).status).toBe(200);

		const settled = await b.scheme.refund(url, { fetch: fetchFor(endpoint) });
		expect(settled.success).toBe(true);
		const [row] = await channelRow(b.signer.address);
		const ledger = facilitator.channels.get(row.channel_id);
		expect(ledger.settled).toBe(PRICE * 3n);
		expect(ledger.refunded).toBe(DEPOSIT - PRICE * 3n);
	});

	it('settles nothing when the handler throws, and the next voucher still pays', async () => {
		enableBatch();
		let fail = false;
		const { endpoint, url } = makeRoute({
			handler: async () => {
				if (fail) throw new Error('handler exploded');
				return { ok: true };
			},
		});
		const b = await buyer();
		const pay = b.pay(endpoint);
		expect((await pay(url)).status).toBe(200);
		const [before] = await channelRow(b.signer.address);
		expect(before.charged_cumulative).toBe(String(PRICE));

		fail = true;
		const failed = await pay(url);
		expect(failed.status).toBeGreaterThanOrEqual(500);
		const [mid] = await channelRow(b.signer.address);
		expect(mid.charged_cumulative).toBe(String(PRICE));

		fail = false;
		const ok = await pay(url);
		expect(ok.status).toBe(200);
		const [after] = await channelRow(b.signer.address);
		expect(after.charged_cumulative).toBe(String(PRICE * 2n));
	});

	it('refuses a tampered voucher and charges nothing', async () => {
		enableBatch();
		let handled = 0;
		const { endpoint, url } = makeRoute({
			handler: async () => {
				handled += 1;
				return { ok: true };
			},
		});
		const b = await buyer();
		expect((await b.pay(endpoint)(url)).status).toBe(200);
		const [before] = await channelRow(b.signer.address);

		// Raise the voucher's cumulative after the buyer signed it.
		const tamper = (headers) => {
			const raw = headers['payment-signature'];
			if (!raw) return headers;
			const p = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
			if (p.payload?.type !== 'voucher') return headers;
			p.payload.voucher.maxClaimableAmount = String(BigInt(p.payload.voucher.maxClaimableAmount) + 5000n);
			return { ...headers, 'payment-signature': Buffer.from(JSON.stringify(p)).toString('base64') };
		};
		let res;
		try {
			res = await b.pay(endpoint, { tap: tamper })(url);
		} catch {
			res = null;
		}
		if (res) expect(res.status).toBe(402);
		expect(handled).toBe(1);
		const [after] = await channelRow(b.signer.address);
		expect(after.charged_cumulative).toBe(before.charged_cumulative);
		expect(after.signed_max_claimable).toBe(before.signed_max_claimable);
	});

	it('refuses a replayed voucher without running the handler or charging', async () => {
		enableBatch();
		let handled = 0;
		const { endpoint, url } = makeRoute({
			handler: async () => {
				handled += 1;
				return { ok: true };
			},
		});
		const b = await buyer();
		const log = [];
		const pay = b.pay(endpoint, { log });
		expect((await pay(url)).status).toBe(200);
		expect((await pay(url)).status).toBe(200);
		const voucherHeaders = log.filter((h) => h['payment-signature']).at(-1);
		const [before] = await channelRow(b.signer.address);

		const replay = await fetchFor(endpoint)(url, { headers: { 'payment-signature': voucherHeaders['payment-signature'] } });
		// The route answers an identical proof from its idempotency cache: the
		// response the buyer already paid for, re-emitted. The handler does not
		// run again and the channel is not charged again.
		if (replay.status === 200) expect(replay.headers.get('x-x402-idempotent')).toBe('replay');
		expect(handled).toBe(2);
		const [after] = await channelRow(b.signer.address);
		expect(after.charged_cumulative).toBe(before.charged_cumulative);

		// The scheme's own guard refuses it too, independent of the route's
		// spent-payment cache.
		const payload = JSON.parse(Buffer.from(voucherHeaders['payment-signature'], 'base64').toString('utf8'));
		const verdict = await batchMod.verifyBatch({ paymentPayload: payload, requirement: payload.accepted });
		expect(verdict.isValid).toBe(false);
	});

	it('survives a restart between the last voucher and redemption', async () => {
		enableBatch();
		const { endpoint, url } = makeRoute();
		const b = await buyer();
		const pay = b.pay(endpoint);
		for (let i = 0; i < 4; i++) expect((await pay(url)).status).toBe(200);
		const [row] = await channelRow(b.signer.address);

		// Drop every in-memory object; only Postgres survives, as on a new replica.
		batchMod.resetBatchBundle();
		const redeemer = await batchMod.createBatchRedeemer({ payTo, asset: mint });
		await redeemer.redeem();
		expect(facilitator.channels.get(row.channel_id).settled).toBe(PRICE * 4n);
		const [after] = await channelRow(b.signer.address);
		expect(after.settled).toBe(String(PRICE * 4n));
	});

	it("refuses to pay when the price exceeds the buyer's spend cap", async () => {
		enableBatch();
		let handled = 0;
		const { endpoint, url } = makeRoute({
			handler: async () => {
				handled += 1;
				return { ok: true };
			},
		});
		const opensBefore = facilitator.countTransactions('open');
		const b = await buyer({ maxAmountPerPayment: PRICE - 1n });
		await expect(b.pay(endpoint)(url)).rejects.toThrow(/spendControls/);
		expect(handled).toBe(0);
		expect(facilitator.countTransactions('open')).toBe(opensBefore);
	});
});

describe('redeem cron (/api/cron/x402-batch-redeem)', () => {
	it('is scheduled at the interval the grace floor is derived from', async () => {
		const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
		const entries = vercel.crons.filter((c) => c.path === '/api/cron/x402-batch-redeem');
		expect(entries).toHaveLength(1);
		const minutes = batchMod.BATCH_REDEEM_INTERVAL_SECONDS / 60;
		expect(entries[0].schedule).toBe(`*/${minutes} * * * *`);
		// The tick fires it on every interval boundary and not in between.
		const { dueCrons } = await import('../api/_lib/cron-tick.js');
		const fires = (iso) => dueCrons(entries, new Date(iso)).due.length === 1;
		expect(fires('2026-12-08T06:00:00Z')).toBe(true);
		expect(fires(`2026-12-08T06:0${minutes}:00Z`)).toBe(true);
		expect(fires('2026-12-08T06:01:00Z')).toBe(false);
		// Every grace period spans at least BATCH_MIN_REDEEM_PASSES passes,
		// whatever the deployment configures.
		const prev = process.env.X402_BATCH_WITHDRAW_DELAY_SECONDS;
		try {
			process.env.X402_BATCH_WITHDRAW_DELAY_SECONDS = '900';
			expect(batchMod.batchWithdrawDelaySeconds()).toBe(
				batchMod.BATCH_MIN_REDEEM_PASSES * batchMod.BATCH_REDEEM_INTERVAL_SECONDS,
			);
			delete process.env.X402_BATCH_WITHDRAW_DELAY_SECONDS;
			expect(batchMod.batchWithdrawDelaySeconds() / batchMod.BATCH_REDEEM_INTERVAL_SECONDS).toBe(288);
		} finally {
			if (prev === undefined) delete process.env.X402_BATCH_WITHDRAW_DELAY_SECONDS;
			else process.env.X402_BATCH_WITHDRAW_DELAY_SECONDS = prev;
		}
	});

	it('broadcasts a devnet deployment through the devnet RPC, never the mainnet one', async () => {
		const { NETWORK_SOLANA_DEVNET, NETWORK_SOLANA_MAINNET } = await import('../api/_lib/x402/solana-networks.js');
		const keys = ['X402_BATCH_RPC_URL', 'SOLANA_RPC_URL', 'SOLANA_RPC_URL_DEVNET'];
		const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
		try {
			delete process.env.X402_BATCH_RPC_URL;
			process.env.SOLANA_RPC_URL = 'https://mainnet-rpc.batch.test';
			process.env.SOLANA_RPC_URL_DEVNET = 'https://devnet-rpc.batch.test';
			expect(batchMod.batchRpcUrl(NETWORK_SOLANA_DEVNET)).toBe('https://devnet-rpc.batch.test');
			expect(batchMod.batchRpcUrl(NETWORK_SOLANA_MAINNET)).toBe('https://mainnet-rpc.batch.test');
			process.env.X402_BATCH_RPC_URL = 'https://pinned-rpc.batch.test';
			expect(batchMod.batchRpcUrl(NETWORK_SOLANA_DEVNET)).toBe('https://pinned-rpc.batch.test');
		} finally {
			for (const k of keys) {
				if (prev[k] === undefined) delete process.env[k];
				else process.env[k] = prev[k];
			}
		}
	});

	it('refuses a caller without the cron secret', async () => {
		const prev = process.env.CRON_SECRET;
		process.env.CRON_SECRET = 'batch-redeem-test-secret';
		try {
			const { default: handler } = await import('../api/cron/x402-batch-redeem.js');
			const { req, res } = mockReqRes({ url: '/api/cron/x402-batch-redeem' });
			await handler(req, res);
			expect(res.statusCode).toBe(401);
		} finally {
			if (prev === undefined) delete process.env.CRON_SECRET;
			else process.env.CRON_SECRET = prev;
		}
	});

	it('claims and pays out every live channel in one pass, then has nothing left to do', async () => {
		enableBatch();
		const { runBatchRedeemPass } = await import('../api/_lib/x402/batch-redeem.js');
		const { endpoint, url } = makeRoute();
		const b = await buyer();
		const pay = b.pay(endpoint);
		for (let i = 0; i < 5; i++) expect((await pay(url)).status).toBe(200);
		const [row] = await channelRow(b.signer.address);
		const claimsBefore = facilitator.countTransactions('claim');

		const alerts = [];
		const summary = await runBatchRedeemPass({ alert: async (...a) => alerts.push(a) });
		expect(summary.ok).toBe(true);
		expect(summary.network).toBe(NETWORK);
		expect(summary.claimed).toContain(row.channel_id);
		expect(summary.distributed).toContain(row.channel_id);
		expect(summary.transactions.claim).toHaveLength(1);
		expect(summary.transactions.payout).toHaveLength(1);
		expect(facilitator.countTransactions('claim')).toBe(claimsBefore + 1);
		expect(facilitator.channels.get(row.channel_id).paidOut).toBe(PRICE * 5n);
		expect(alerts).toHaveLength(0);

		const again = await runBatchRedeemPass({ alert: async (...a) => alerts.push(a) });
		expect(again.claimed).toHaveLength(0);
		expect(again.distributed).toHaveLength(0);
		expect(facilitator.countTransactions('claim')).toBe(claimsBefore + 1);
	});

	it('skips the pass while another replica holds the redeem lease', async () => {
		enableBatch();
		const { runBatchRedeemPass } = await import('../api/_lib/x402/batch-redeem.js');
		const { acquireRedeemLease, releaseRedeemLease } = await import('../api/_lib/x402/batch-store.js');
		const { endpoint, url } = makeRoute();
		const b = await buyer();
		expect((await b.pay(endpoint)(url)).status).toBe(200);
		const claimsBefore = facilitator.countTransactions('claim');

		const token = await acquireRedeemLease({ network: NETWORK, ttlSeconds: 60 });
		expect(token).toBeTruthy();
		try {
			const skipped = await runBatchRedeemPass({ alert: async () => {} });
			expect(skipped.skipped).toBe('pass_in_progress');
			expect(facilitator.countTransactions('claim')).toBe(claimsBefore);
		} finally {
			await releaseRedeemLease({ network: NETWORK, token });
		}
		const ran = await runBatchRedeemPass({ alert: async () => {} });
		expect(ran.skipped).toBeUndefined();
		expect(facilitator.countTransactions('claim')).toBe(claimsBefore + 1);
	});

	it('alerts when a closing channel still holds unclaimed vouchers inside one interval of forced close', async () => {
		enableBatch();
		const { runBatchRedeemPass } = await import('../api/_lib/x402/batch-redeem.js');
		const { PgBatchChannelStore } = await import('../api/_lib/x402/batch-store.js');
		const { endpoint, url } = makeRoute();
		const b = await buyer();
		const pay = b.pay(endpoint);
		for (let i = 0; i < 2; i++) expect((await pay(url)).status).toBe(200);
		const [row] = await channelRow(b.signer.address);

		// The buyer requested a forced close whose grace has run out: the seal can
		// no longer land, so the value is at risk and ops must hear about it.
		const store = new PgBatchChannelStore({ network: NETWORK });
		const nowSec = Math.floor(Date.now() / 1000);
		await store.update(row.channel_id, (s) => ({
			...s,
			status: 'closing',
			closeRequestedAt: nowSec - Number(s.withdrawDelay) - 10,
		}));

		const alerts = [];
		const summary = await runBatchRedeemPass({ alert: async (title, detail, opts) => alerts.push({ title, detail, opts }) });
		expect(summary.ok).toBe(false);
		expect(summary.nearForcedClose.map((c) => c.channelId)).toContain(row.channel_id);
		const near = summary.nearForcedClose.find((c) => c.channelId === row.channel_id);
		expect(near.unclaimed).toBe(String(PRICE * 2n));
		expect(alerts.some((a) => /near forced close/.test(a.title) && a.detail.includes(row.channel_id))).toBe(true);
		expect(alerts.some((a) => /redeem pass hit/.test(a.title) && /grace period elapsed/.test(a.detail))).toBe(true);
	});
});
