// Pay per reply for embedded agents (api/agents/[id]/reply.js,
// api/agents/[id]/reply-session.js, api/_lib/embed-reply.js,
// api/_lib/embed-payouts.js).
//
// Real: the route and paidEndpoint, the official @x402/svm batch-settlement
// client (channel open, vouchers, cooperative close) and server scheme, the
// @x402/fetch wrapper, sign-in-with-x signing and verification, and every
// table on PGlite with the shipped migrations. Test-controlled: the Solana
// chain (tests/helpers/batch-local-facilitator.js keeps the ed25519 checks
// real), the embed brain module (its own suite covers it; here it answers or
// fails on demand), and the Coinbase HTTP boundary for payouts.

import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

import { generateKeyPairSigner } from '@solana/kit';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPgliteSql } from './_helpers/pglite-sql.js';
import { BatchLocalFacilitator, startLocalSolanaRpc } from './helpers/batch-local-facilitator.js';

vi.mock('@coinbase/x402', () => ({ createCdpAuthHeaders: vi.fn(async () => ({})) }));
vi.mock('@coinbase/cdp-sdk/auth', () => ({ generateJwt: vi.fn(async () => 'test-jwt') }));

const holder = vi.hoisted(() => ({ db: null, brain: { fail: false, calls: [] } }));
const ROUTED = /x402_batch|embed_reply|agent_identities|siwx_/;
vi.mock('../api/_lib/db.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		sql: new Proxy(
			(strings, ...values) => {
				if (Array.isArray(strings) && ROUTED.test(strings.join(''))) return holder.db.sql(strings, ...values);
				return real.sql(strings, ...values);
			},
			{ get: (t, k) => (k === 'transaction' ? holder.db.sql.transaction : real.sql[k]) },
		),
	};
});

// The embed brain answers (or fails) on demand; it records what it was asked.
vi.mock('../api/llm/anthropic.js', () => ({
	default: async (req, res) => {
		const body = JSON.parse(req.rawBody.toString('utf8'));
		holder.brain.calls.push({ url: req.url, headers: req.headers, body });
		res.setHeader('content-type', 'application/json');
		if (holder.brain.fail) {
			res.statusCode = 503;
			res.end(JSON.stringify({ error: 'upstream_unavailable', error_description: 'every model lane is down' }));
			return;
		}
		res.statusCode = 200;
		res.end(JSON.stringify({
			type: 'message',
			role: 'assistant',
			content: [{ type: 'text', text: `answer ${holder.brain.calls.length}` }],
			stop_reason: 'end_turn',
		}));
	},
}));

holder.db = createPgliteSql();

const NETWORK = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const ORIGIN = 'http://batch.test';
const SITE = 'https://shop.example.com';
const AGENT = '7d1f9a52-3c4b-4e1f-9a0d-2b6c8e4f1a37';
const OWNER = '0b8c2f61-5d3e-4a7b-8c9d-1e2f3a4b5c6d';
const DEPOSIT = 50_000n;
const PRICE_USD = 0.002;
const PRICE = 2_000n;

let route;
let sessionRoute;
let batchMod;
let rpc;
let facilitator;
let operator;
let payTo;
let mint;

function mockReqRes({ method = 'GET', headers = {}, url, body }) {
	const lower = {};
	for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
	const req = Object.assign(new Readable({ read() {} }), {
		method,
		url,
		headers: lower,
		connection: { remoteAddress: '127.0.0.1' },
		socket: { remoteAddress: '127.0.0.1' },
		...(body !== undefined ? { rawBody: Buffer.from(body) } : {}),
	});
	req.push(null);
	const chunks = [];
	const resHeaders = {};
	const res = {
		statusCode: 200,
		writableEnded: false,
		headersSent: false,
		on() {},
		setHeader(k, v) {
			resHeaders[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return resHeaders[k.toLowerCase()];
		},
		removeHeader(k) {
			delete resHeaders[k.toLowerCase()];
		},
		end(b) {
			if (b !== undefined) chunks.push(b);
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

// A fetch that serves a handler in-process, as a browser on `origin` would call it.
function fetchFor(handler, { origin = SITE, extraHeaders = {} } = {}) {
	return async (input, init) => {
		const request = new Request(input, init);
		const headers = { ...extraHeaders };
		request.headers.forEach((v, k) => {
			headers[k] = v;
		});
		if (origin) headers.origin = origin;
		const text = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.text();
		const u = new URL(request.url);
		const { req, res } = mockReqRes({ method: request.method, headers, url: u.pathname + u.search, body: text });
		await handler(req, res);
		const out = new Headers();
		for (const [k, v] of Object.entries(res.headers)) {
			if (v !== undefined && v !== null) out.set(k, Array.isArray(v) ? v.join(', ') : String(v));
		}
		return new Response(res.statusCode === 204 ? null : res.body, { status: res.statusCode, headers: out });
	};
}

const replyUrl = `${ORIGIN}/api/agents/${AGENT}/reply`;
const turn = (text) => JSON.stringify({ messages: [{ role: 'user', content: text }] });
const post = (text) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: turn(text) });

async function buyer({ depositAmount = DEPOSIT, storage } = {}) {
	const [{ x402Client, wrapFetchWithPayment }, { BatchSvmScheme }] = await Promise.all([
		import('@x402/fetch'),
		import('@x402/svm/batch-settlement/client'),
	]);
	const signer = await generateKeyPairSigner();
	const scheme = new BatchSvmScheme(signer, { depositAmount, discoverChannels: false, rpcUrl: rpc.url, ...(storage ? { channelStorage: storage } : {}) });
	const client = new x402Client();
	client.register(NETWORK, scheme);
	client.setSpendControls({ allowedAssets: [{ network: NETWORK, asset: mint }] });
	return { signer, scheme, client, pay: (opts) => wrapFetchWithPayment(fetchFor(route, opts), client) };
}

async function setAgent({ enabled = true, price = PRICE_USD, hosts = ['shop.example.com'], mode = 'we-pay' } = {}) {
	const policy = {
		version: 1,
		origins: { mode: 'allowlist', hosts },
		surfaces: { script: true, iframe: true, widget: true, mcp: false },
		brain: { mode, proxy_url: mode === 'key-proxy' ? 'https://proxy.example.com' : null, monthly_quota: 1000, rate_limit_per_min: 10, model: 'google/gemma-4-31b-it:free' },
		storage: { primary: 'r2', pinned_ipfs: false, onchain_attested: false },
	};
	await holder.db.query(
		`update agent_identities set meta = $1::jsonb, embed_policy = $2::jsonb where id = $3`,
		[JSON.stringify({ pay_per_reply: { enabled, price_usd: price } }), JSON.stringify(policy), AGENT],
	);
}

async function charges() {
	return holder.db.query(
		`select charge_key, payer, scheme, amount_atomics::text as amount, site_host, site_share_bps, site_share_atomics::text as share, payout_id
		   from embed_reply_charges order by id`,
	);
}

beforeAll(async () => {
	process.env.X402_ALLOW_MEMORY_FALLBACK = '1';
	process.env.PUBLIC_APP_ORIGIN = ORIGIN;
	delete process.env.DATABASE_URL;
	delete process.env.CDP_API_KEY_ID;
	delete process.env.CDP_API_KEY_SECRET;
	delete process.env.X402_BUILDER_CODE_APP;
	delete process.env.X402_BATCH_ENABLED;
	delete process.env.EMBED_PAYOUTS_ENABLED;

	await holder.db.exec(`
		create table users (id uuid primary key);
		create table agent_identities (
			id uuid primary key, user_id uuid, name text, avatar_id uuid,
			meta jsonb, embed_policy jsonb, deleted_at timestamptz, updated_at timestamptz default now()
		);
	`);
	for (const f of ['20261208120000_x402_batch_settlement.sql', '2026-05-21-siwx.sql', '20261218140000_embed_reply_shares.sql']) {
		await holder.db.exec(readFileSync(new URL(`../api/_lib/migrations/${f}`, import.meta.url), 'utf8'));
	}
	await holder.db.query(`insert into users (id) values ($1)`, [OWNER]);
	await holder.db.query(`insert into agent_identities (id, user_id, name) values ($1, $2, 'Shop helper')`, [AGENT, OWNER]);

	operator = await generateKeyPairSigner();
	payTo = (await generateKeyPairSigner()).address;
	mint = (await generateKeyPairSigner()).address;
	process.env.X402_PAY_TO_SOLANA = payTo;
	process.env.X402_ASSET_MINT_SOLANA = mint;
	const { generatePrivateKey } = await import('viem/accounts');
	process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY = generatePrivateKey();

	rpc = await startLocalSolanaRpc({ mints: [mint] });
	facilitator = new BatchLocalFacilitator({ feePayerAddress: operator.address, network: NETWORK });
	batchMod = await import('../api/_lib/x402/batch.js');
	batchMod.setBatchBundleForTests({ facilitatorClient: facilitator, signer: operator, network: NETWORK, asset: mint, rpcUrl: rpc.url });
	route = (await import('../api/agents/[id]/reply.js')).default;
	sessionRoute = (await import('../api/agents/[id]/reply-session.js')).default;
});

afterAll(async () => {
	batchMod?.setBatchBundleForTests(null);
	await rpc?.close();
});

beforeEach(async () => {
	holder.brain.fail = false;
	holder.brain.calls = [];
	await setAgent();
});

describe('pricing', () => {
	it('is off unless the owner turned it on, and never sells below the platform floor', async () => {
		const { readReplySettings, replyPriceAtomics, replyFloorUsd } = await import('../api/_lib/embed-reply.js');
		expect(readReplySettings({}).enabled).toBe(false);
		expect(readReplySettings({ pay_per_reply: { enabled: 'yes', price_usd: 1 } }).enabled).toBe(false);
		expect(replyPriceAtomics({ price_usd: 0.0001 })).toBe(BigInt(Math.round(replyFloorUsd() * 1e6)));
		expect(replyPriceAtomics({ price_usd: 0.005 })).toBe(5000n);
		process.env.EMBED_REPLY_FLOOR_USD = '0.01';
		expect(replyPriceAtomics({ price_usd: 0.005 })).toBe(10_000n);
		delete process.env.EMBED_REPLY_FLOOR_USD;
	});

	it('caps the site share at the platform maximum', async () => {
		const { siteShareAtomics, siteSchema, siteShareCapBps } = await import('../api/_lib/embed-reply.js');
		expect(siteShareAtomics(10_000n, 9000)).toEqual({ bps: siteShareCapBps(), atomics: (10_000n * BigInt(siteShareCapBps())) / 10_000n });
		const over = siteSchema.safeParse({ host: 'shop.example.com', share_bps: 9000, payout_kind: 'base', payout_target: `0x${'ab'.repeat(20)}` });
		expect(over.success).toBe(false);
		const badTarget = siteSchema.safeParse({ host: 'shop.example.com', share_bps: 1000, payout_kind: 'base', payout_target: 'not-an-address' });
		expect(badTarget.success).toBe(false);
	});
});

describe('the reply route', () => {
	it('answers 404 when the owner has not turned pay per reply on', async () => {
		await setAgent({ enabled: false });
		const r = await fetchFor(route)(replyUrl, post('hi'));
		expect(r.status).toBe(404);
		expect((await r.json()).error).toBe('pay_per_reply_off');
	});

	it('refuses a site the embed policy does not allow, before any payment', async () => {
		const r = await fetchFor(route, { origin: 'https://elsewhere.example.org' })(replyUrl, post('hi'));
		expect(r.status).toBe(403);
		expect((await r.json()).error).toBe('embed_denied_origin');
		expect(holder.brain.calls).toHaveLength(0);
	});

	it('refuses an agent whose brain runs on the owner key or proxy', async () => {
		await setAgent({ mode: 'key-proxy' });
		const r = await fetchFor(route)(replyUrl, post('hi'));
		expect(r.status).toBe(409);
	});

	it('challenges with Solana exact and a batch-settlement channel at the owner price', async () => {
		const r = await fetchFor(route)(replyUrl, post('hi'));
		expect(r.status).toBe(402);
		const body = await r.json();
		const accepts = body.accepts;
		expect(accepts.every((a) => a.network.startsWith('solana:'))).toBe(true);
		const batch = accepts.find((a) => a.scheme === 'batch-settlement');
		expect(batch.amount).toBe(String(PRICE));
		expect(batch.payTo).toBe(payTo);
		expect(body.extensions?.bazaar).toBeTruthy();
		expect(holder.brain.calls).toHaveLength(0);
	});

	it('takes a deposit once, pays five replies by voucher, accrues the site share, and refunds the rest on close', async () => {
		await holder.db.query(
			`insert into embed_reply_sites (agent_id, host, share_bps, payout_kind, payout_target) values ($1, 'shop.example.com', 2000, 'coinbase_user', 'cb-user-0001')
			 on conflict (agent_id, host) do update set share_bps = 2000`,
			[AGENT],
		);
		const b = await buyer();
		const pay = b.pay();
		const before = facilitator.countTransactions();
		const sessions = [];
		for (let i = 1; i <= 5; i++) {
			const r = await pay(replyUrl, post(`question ${i}`));
			expect(r.status).toBe(200);
			const msg = await r.json();
			expect(msg.content[0].text).toMatch(/^answer /);
			expect(msg.payment.scheme).toBe('batch-settlement');
			expect(msg.payment.price_usd).toBe(PRICE_USD);
			sessions.push(msg.payment.session.replies);
		}
		expect(sessions).toEqual([1, 2, 3, 4, 5]);
		// One chain transaction (the open); the other four replies were vouchers.
		expect(facilitator.countTransactions('open')).toBe(1);
		expect(facilitator.countTransactions() - before).toBe(1);
		// The brain got the visitor's turn whole, capped, from the visitor's site.
		const asked = holder.brain.calls.at(-1);
		expect(asked.url).toBe(`/api/llm/anthropic?agent=${AGENT}`);
		expect(asked.body.stream).toBe(false);
		expect(asked.body.max_tokens).toBe(1024);
		expect(asked.headers.origin).toBe(SITE);
		expect(asked.headers.cookie).toBeUndefined();

		const rows = (await charges()).filter((c) => c.payer === b.signer.address);
		expect(rows).toHaveLength(5);
		expect(new Set(rows.map((c) => c.charge_key)).size).toBe(5);
		for (const c of rows) {
			expect(c.amount).toBe(String(PRICE));
			expect(c.site_host).toBe('shop.example.com');
			expect(c.site_share_bps).toBe(2000);
			expect(c.share).toBe(String((PRICE * 2000n) / 10_000n));
		}

		const settled = await b.scheme.refund(replyUrl, { fetch: fetchFor(route) });
		expect(settled.success).toBe(true);
		const [ch] = await holder.db.query(`select channel_id from x402_batch_channels where payer = $1`, [b.signer.address]);
		const ledger = facilitator.channels.get(ch.channel_id);
		expect(ledger.settled).toBe(PRICE * 5n);
		expect(ledger.refunded).toBe(DEPOSIT - PRICE * 5n);
		// The close ran no reply.
		expect(holder.brain.calls).toHaveLength(5);
	});

	it('charges nothing when the brain cannot answer, and the next voucher still pays', async () => {
		const b = await buyer();
		const pay = b.pay();
		expect((await pay(replyUrl, post('one'))).status).toBe(200);
		holder.brain.fail = true;
		const failed = await pay(replyUrl, post('two'));
		expect(failed.status).toBe(503);
		holder.brain.fail = false;
		const ok = await pay(replyUrl, post('three'));
		expect(ok.status).toBe(200);
		expect((await ok.json()).payment.session.replies).toBe(2);
		const [ch] = await holder.db.query(`select charged_cumulative::text as charged from x402_batch_channels where payer = $1`, [b.signer.address]);
		expect(ch.charged).toBe(String(PRICE * 2n));
		expect((await charges()).filter((c) => c.payer === b.signer.address)).toHaveLength(2);
	});

	it('refuses a paid GET that is not a channel close, uncharged', async () => {
		const b = await buyer();
		expect((await b.pay()(replyUrl, post('open the channel'))).status).toBe(200);
		const r = await b.pay()(replyUrl, { method: 'GET' });
		expect(r.status).toBe(405);
		const [ch] = await holder.db.query(`select charged_cumulative::text as charged from x402_batch_channels where payer = $1`, [b.signer.address]);
		expect(ch.charged).toBe(String(PRICE));
	});
});

describe('returning wallets (sign-in-with-x)', () => {
	function adapterSigner(kp) {
		return { publicKey: bs58.encode(kp.publicKey.toBytes()), signMessage: async (msg) => nacl.sign.detached(msg, kp.secretKey) };
	}

	async function signIn(kp) {
		const { createSIWxPayload, encodeSIWxHeader, SIGN_IN_WITH_X } = await import('@x402/extensions/sign-in-with-x');
		const sessionUrl = `${ORIGIN}/api/agents/${AGENT}/reply-session`;
		const first = await fetchFor(sessionRoute)(sessionUrl);
		expect(first.status).toBe(401);
		const ext = (await first.json()).extensions[SIGN_IN_WITH_X];
		const info = { ...ext.info, chainId: NETWORK, type: 'ed25519' };
		const payload = await createSIWxPayload(info, adapterSigner(kp), ext.info.uri);
		const header = encodeSIWxHeader(payload);
		return { header, sessionUrl };
	}

	it('hands a returning wallet its open channel with a proof it checks itself, and resumes without a second deposit', async () => {
		const kp = Keypair.generate();
		const { createKeyPairSignerFromBytes } = await import('@solana/kit');
		const signer = await createKeyPairSignerFromBytes(kp.secretKey);
		const [{ x402Client, wrapFetchWithPayment }, svmClient] = await Promise.all([
			import('@x402/fetch'),
			import('@x402/svm/batch-settlement/client'),
		]);
		const firstDevice = new svmClient.BatchSvmScheme(signer, { depositAmount: DEPOSIT, discoverChannels: false, rpcUrl: rpc.url });
		const c1 = new x402Client();
		c1.register(NETWORK, firstDevice);
		c1.setSpendControls({ allowedAssets: [{ network: NETWORK, asset: mint }] });
		const pay1 = wrapFetchWithPayment(fetchFor(route), c1);
		for (let i = 0; i < 3; i++) expect((await pay1(replyUrl, post(`q${i}`))).status).toBe(200);
		const opens = facilitator.countTransactions('open');

		const { header, sessionUrl } = await signIn(kp);
		const resumed = await fetchFor(sessionRoute, { extraHeaders: { 'sign-in-with-x': header } })(sessionUrl);
		expect(resumed.status).toBe(200);
		const session = await resumed.json();
		expect(session.address).toBe(signer.address);
		expect(session.session.replies).toBe(3);
		expect(session.channel.chargedCumulativeAmount).toBe(String(PRICE * 3n));
		const adopted = await svmClient.checkCorrectiveState({
			channelId: session.channel.channelId,
			channelConfig: session.channel.channelConfig,
			accept: { extra: session.channel.proof },
			deposit: BigInt(session.channel.deposit),
		});
		expect(adopted.chargedCumulativeAmount).toBe(PRICE * 3n);

		// The same proof cannot be replayed.
		const replay = await fetchFor(sessionRoute, { extraHeaders: { 'sign-in-with-x': header } })(sessionUrl);
		expect(replay.status).toBe(401);

		// A second device seeds its channel store from the proven record and pays
		// on with a voucher: no new deposit.
		const challenge = await (await fetchFor(route)(replyUrl, post('probe'))).json();
		const accept = challenge.accepts.find((a) => a.scheme === 'batch-settlement');
		const key = [accept.network, accept.asset, accept.payTo, accept.extra.feePayer, accept.extra.withdrawDelay, accept.extra.receiverAuthorizer ?? '', accept.extra.voucherSigner ?? 'client', accept.extra.operator ?? ''].join(':');
		const store = new Map([[key, {
			channelId: session.channel.channelId,
			channelConfig: session.channel.channelConfig,
			chargedCumulativeAmount: adopted.chargedCumulativeAmount.toString(),
			deposit: session.channel.deposit,
		}]]);
		const secondDevice = new svmClient.BatchSvmScheme(signer, {
			depositAmount: DEPOSIT,
			discoverChannels: false,
			rpcUrl: rpc.url,
			channelStorage: { get: async (k) => store.get(k), set: async (k, v) => void store.set(k, v), delete: async (k) => void store.delete(k) },
		});
		const c2 = new x402Client();
		c2.register(NETWORK, secondDevice);
		c2.setSpendControls({ allowedAssets: [{ network: NETWORK, asset: mint }] });
		const r = await wrapFetchWithPayment(fetchFor(route), c2)(replyUrl, post('back again'));
		expect(r.status).toBe(200);
		expect((await r.json()).payment.session.replies).toBe(4);
		expect(facilitator.countTransactions('open')).toBe(opens);
	});

	it('never answers a reply for a signed-in wallet that sends no payment', async () => {
		const kp = Keypair.generate();
		const { header } = await signIn(kp);
		const calls = holder.brain.calls.length;
		const r = await fetchFor(route, { extraHeaders: { 'sign-in-with-x': header } })(replyUrl, post('free please'));
		expect(r.status).toBe(402);
		expect(holder.brain.calls.length).toBe(calls);
	});
});

describe('site payouts', () => {
	it('stay off and move nothing without the Coinbase configuration', async () => {
		const { runEmbedPayouts, embedPayoutsConfig } = await import('../api/_lib/embed-payouts.js');
		expect(embedPayoutsConfig()).toBeNull();
		await expect(runEmbedPayouts()).rejects.toMatchObject({ status: 503, code: 'disbursements_not_configured' });
		process.env.EMBED_PAYOUTS_ENABLED = 'true';
		expect(embedPayoutsConfig()).toBeNull();
		delete process.env.EMBED_PAYOUTS_ENABLED;

		const cron = (await import('../api/cron/embed-reply-payouts.js')).default;
		process.env.CRON_SECRET = 'cron-test-secret';
		const { req, res } = mockReqRes({ url: '/api/cron/embed-reply-payouts', headers: { authorization: 'Bearer cron-test-secret' } });
		await cron(req, res);
		expect(res.statusCode).toBe(503);
		expect(JSON.parse(res.body).error).toBe('disbursements_not_configured');
	});

	it('pays each site its accrued share once through Disbursements, and releases a failed one', async () => {
		const { runEmbedPayouts } = await import('../api/_lib/embed-payouts.js');
		const [site] = await holder.db.query(
			`insert into embed_reply_sites (agent_id, host, share_bps, payout_kind, payout_target) values ($1, 'shop.example.com', 2000, 'coinbase_user', 'cb-user-0001')
			 on conflict (agent_id, host) do update set share_bps = 2000 returning id`,
			[AGENT],
		);
		await holder.db.query(`update embed_reply_charges set payout_id = null`);
		await holder.db.query(
			`insert into embed_reply_charges (charge_key, agent_id, site_id, site_host, payer, network, scheme, amount_atomics, site_share_bps, site_share_atomics)
			 select 'seed:' || g, $1, $2, 'shop.example.com', 'payer', 'solana:x', 'batch-settlement', 5000000, 2000, 1000000 from generate_series(1, 3) g`,
			[AGENT, site.id],
		);
		const [{ unpaid }] = await holder.db.query(`select sum(site_share_atomics)::text as unpaid from embed_reply_charges where site_id = $1 and payout_id is null`, [site.id]);

		const requests = [];
		let nextStatus = 'pending';
		const realFetch = globalThis.fetch;
		globalThis.fetch = vi.fn(async (url, init) => {
			requests.push({ url: String(url), init });
			if (init.method === 'POST') {
				return new Response(JSON.stringify({ disbursementId: 'disbursement_11111111-2222-4333-8444-555555555555', status: 'pending' }), { status: 201 });
			}
			return new Response(JSON.stringify({ disbursementId: 'disbursement_11111111-2222-4333-8444-555555555555', status: nextStatus, error: nextStatus === 'failed' ? { code: 'target_rejected' } : undefined }), { status: 200 });
		});
		const config = { sourceAccountId: 'account_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', minAtomics: 1_000_000n, credentials: { keyId: 'k', keySecret: 's', host: 'api.cdp.coinbase.com' } };
		try {
			const first = await runEmbedPayouts({ config });
			expect(first.created).toHaveLength(1);
			expect(first.created[0].amount_atomics).toBe(unpaid);
			const sent = requests.find((r) => r.init.method === 'POST');
			expect(sent.url).toBe('https://api.cdp.coinbase.com/platform/v2/disbursements');
			const body = JSON.parse(sent.init.body);
			expect(body.target).toEqual({ coinbaseUserId: 'cb-user-0001' });
			expect(body.source).toEqual({ accountId: config.sourceAccountId, asset: 'usdc' });
			expect(body.asset).toBe('usdc');
			expect(sent.init.headers['x-idempotency-key']).toBe(body.externalReferenceId);

			// Nothing is left to pay: a second pass only reads the open disbursement.
			const second = await runEmbedPayouts({ config });
			expect(second.created).toHaveLength(0);
			expect(second.reconciled).toEqual([{ id: first.created[0].id, status: 'pending' }]);

			// Coinbase reports a failure: the replies return to the unpaid pool once.
			nextStatus = 'failed';
			const third = await runEmbedPayouts({ config });
			expect(third.reconciled[0].status).toBe('failed');
			const [{ n }] = await holder.db.query(`select count(*)::int as n from embed_reply_charges where site_id = $1 and payout_id is null and site_share_atomics > 0`, [site.id]);
			expect(n).toBeGreaterThan(0);
		} finally {
			globalThis.fetch = realFetch;
		}
	});
});
