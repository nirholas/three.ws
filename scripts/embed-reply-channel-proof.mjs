#!/usr/bin/env node
// End-to-end proof for pay per reply (api/agents/[id]/reply.js) on a real
// Solana cluster: one deposit, five paid replies by off-chain voucher, then a
// cooperative close that refunds the rest. Devnet or a local validator only.
//
// Runs the shipped code, not a copy: the reply route and paidEndpoint, the
// production in-process batch-settlement facilitator against the deployed
// payment-channels program, the embed brain handler (api/llm/anthropic.js), the
// per-reply ledger and site share, and every store on a throwaway PGlite with
// the full production schema (scripts/lib/isolated-db.mjs). The buyer is the
// official @x402/fetch + @x402/svm batch-settlement client over real fetch.
//
// One thing is not production: this machine holds no model provider key, so
// the brain's upstream call to the model lane (openrouter.ai) is answered by a
// local responder inside this process. Everything before and after that call
// (policy, origin gate, routing, translation, billing) is the shipped handler.
//
// The program is SBPFv3 and the facilitator builds version-1 messages, so the
// validator must be Agave 4.4 or newer (the anzaxyz/agave Docker images stop
// at 3.1, which reports the program as not deployed). From the release tarball
// at github.com/anza-xyz/agave/releases:
//
//   solana-test-validator --ledger /tmp/pr-ledger --rpc-port 18899 \
//     --faucet-port 18990 --gossip-port 18001 --dynamic-port-range 18002-18030 \
//     --clone-upgradeable-program CHNLxYvVA28MJP9PrFuDXccuoGXAx7jBacfLEkahyGsX \
//     --url https://api.devnet.solana.com --quiet
//   node scripts/embed-reply-channel-proof.mjs --rpc http://127.0.0.1:18899
//
// Fresh keys and a throwaway 6-decimal mint every run; no real token moves.
// Refuses a mainnet cluster (exit 2) before it creates a key. Exit 0 only when
// all five replies returned 200 with exactly one on-chain open, the full
// deposit was escrowed, the close refunded deposit minus five prices to the
// buyer, and the ledger holds five rows with the site's share.

import { createServer } from 'node:http';
import { useIsolatedDb } from './lib/isolated-db.mjs';

const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const DEVNET_CAIP2 = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const PAYMENT_CHANNELS_PROGRAM = 'CHNLxYvVA28MJP9PrFuDXccuoGXAx7jBacfLEkahyGsX';
const REPLIES = 5;
const PRICE_USD = 0.002;
const PRICE = 2_000n;
const DEPOSIT = PRICE * 20n;
const SITE = 'https://shop.example.com';

function arg(name) {
	const i = process.argv.indexOf(name);
	return i > -1 ? process.argv[i + 1] : undefined;
}
const RPC = arg('--rpc') || process.env.PROOF_RPC_URL || 'http://127.0.0.1:18899';

async function rpcCall(method, params = []) {
	const res = await fetch(RPC, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
		signal: AbortSignal.timeout(20_000),
	});
	const body = await res.json();
	if (body.error) throw new Error(`${method}: ${body.error.message}`);
	return body.result;
}

if (/mainnet/i.test(RPC)) {
	console.error(`refusing to run: ${RPC} is a mainnet RPC URL.`);
	process.exit(2);
}
const genesis = await rpcCall('getGenesisHash');
if (genesis === MAINNET_GENESIS) {
	console.error('refusing to run: the RPC answers for mainnet-beta.');
	process.exit(2);
}
const program = await rpcCall('getAccountInfo', [PAYMENT_CHANNELS_PROGRAM, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
if (!program?.value?.executable) {
	console.error(`the payment-channels program ${PAYMENT_CHANNELS_PROGRAM} is not on this cluster; clone it into the validator (see the header).`);
	process.exit(1);
}
console.log(`cluster   ${RPC} (genesis ${genesis}), program ${PAYMENT_CHANNELS_PROGRAM} executable`);

const db = await useIsolatedDb();

const { Connection, Keypair, LAMPORTS_PER_SOL } = await import('@solana/web3.js');
const { createMint, getOrCreateAssociatedTokenAccount, mintTo, getAccount } = await import('@solana/spl-token');
const { createKeyPairSignerFromBytes } = await import('@solana/kit');
const bs58 = (await import('bs58')).default;

const conn = new Connection(RPC, 'confirmed');
const operator = Keypair.generate();
const treasury = Keypair.generate();
const buyerKp = Keypair.generate();

Object.assign(process.env, {
	PUBLIC_APP_ORIGIN: 'https://three.ws',
	X402_BATCH_ENABLED: 'true',
	X402_BATCH_NETWORK: DEVNET_CAIP2,
	X402_BATCH_RPC_URL: RPC,
	SOLANA_RPC_URL_DEVNET: RPC,
	X402_FEE_PAYER_SECRET_BASE58: bs58.encode(operator.secretKey),
	X402_FEE_PAYER_SOLANA: operator.publicKey.toBase58(),
	X402_PAY_TO_SOLANA: treasury.publicKey.toBase58(),
	X402_ALLOW_MEMORY_FALLBACK: '1',
	OPENROUTER_API_KEY: 'local-proof-responder',
});
delete process.env.DATABASE_URL;
delete process.env.X402_BUILDER_CODE_APP;
if (!process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY) {
	const { generatePrivateKey } = await import('viem/accounts');
	process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY = generatePrivateKey();
}

// The model lane's reply, answered locally (see the header).
const realFetch = globalThis.fetch;
let modelCalls = 0;
globalThis.fetch = async (input, init) => {
	const url = typeof input === 'string' ? input : input.url;
	if (url.startsWith('https://openrouter.ai/')) {
		modelCalls += 1;
		const asked = JSON.parse(init.body);
		const last = asked.messages.at(-1)?.content;
		return new Response(JSON.stringify({
			id: `local-${modelCalls}`,
			model: asked.model,
			choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: `Reply ${modelCalls} to: ${typeof last === 'string' ? last : 'your message'}` } }],
			usage: { prompt_tokens: 20, completion_tokens: 8 },
		}), { status: 200, headers: { 'content-type': 'application/json' } });
	}
	return realFetch(input, init);
};

// ── Fund, mint, and seed the agent ───────────────────────────────────────────
async function airdrop(pubkey, sol) {
	const sig = await conn.requestAirdrop(pubkey, Math.round(sol * LAMPORTS_PER_SOL));
	const bh = await conn.getLatestBlockhash();
	await conn.confirmTransaction({ signature: sig, ...bh }, 'confirmed');
}
await airdrop(operator.publicKey, 2);
await airdrop(buyerKp.publicKey, 0.1);
const mint = await createMint(conn, operator, operator.publicKey, null, 6);
const buyerAta = await getOrCreateAssociatedTokenAccount(conn, operator, mint, buyerKp.publicKey);
await getOrCreateAssociatedTokenAccount(conn, operator, mint, treasury.publicKey);
// The payment-channels program books its fees to its own treasury's token
// account for the channel's mint. A fresh mint has none yet, so create it.
const { getPaymentChannelsTreasuryOwner } = await import('@x402/svm');
const { PublicKey } = await import('@solana/web3.js');
await getOrCreateAssociatedTokenAccount(conn, operator, mint, new PublicKey(getPaymentChannelsTreasuryOwner(DEVNET_CAIP2)), true);
const MINTED = DEPOSIT * 2n;
await mintTo(conn, operator, mint, buyerAta.address, operator, MINTED);
process.env.X402_ASSET_MINT_SOLANA = mint.toBase58();
process.env.X402_BATCH_ASSET_MINT = mint.toBase58();
console.log(`mint      ${mint.toBase58()} (throwaway), buyer ${buyerKp.publicKey.toBase58()} holds ${MINTED}`);

const ownerId = crypto.randomUUID();
const agentId = crypto.randomUUID();
await db.query(`insert into users (id, email) values ($1, $2)`, [ownerId, `proof-${ownerId}@example.com`]);
await db.query(
	`insert into agent_identities (id, user_id, name, meta, embed_policy) values ($1, $2, 'Shop helper', $3::jsonb, $4::jsonb)`,
	[
		agentId,
		ownerId,
		JSON.stringify({ pay_per_reply: { enabled: true, price_usd: PRICE_USD } }),
		JSON.stringify({
			version: 1,
			origins: { mode: 'allowlist', hosts: ['shop.example.com'] },
			surfaces: { script: true, iframe: true, widget: true, mcp: false },
			brain: { mode: 'we-pay', proxy_url: null, monthly_quota: 1000, rate_limit_per_min: 60, model: 'google/gemma-4-31b-it:free' },
			storage: { primary: 'r2', pinned_ipfs: false, onchain_attested: false },
		}),
	],
);
await db.query(
	`insert into embed_reply_sites (agent_id, host, share_bps, payout_kind, payout_target) values ($1, 'shop.example.com', 2000, 'solana', $2)`,
	[agentId, Keypair.generate().publicKey.toBase58()],
);

// ── Serve the shipped route ──────────────────────────────────────────────────
const route = (await import('../api/agents/[id]/reply.js')).default;
const server = createServer((req, res) => {
	route(req, res).catch((err) => {
		console.error('route error', err);
		if (!res.headersSent) res.statusCode = 500;
		res.end();
	});
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/api/agents/${agentId}/reply`;

const [{ x402Client, wrapFetchWithPayment }, { BatchSvmScheme }] = await Promise.all([
	import('@x402/fetch'),
	import('@x402/svm/batch-settlement/client'),
]);
const buyerSigner = await createKeyPairSignerFromBytes(buyerKp.secretKey);
const scheme = new BatchSvmScheme(buyerSigner, { depositAmount: DEPOSIT, discoverChannels: false, rpcUrl: RPC, transactionVersions: [0], depositPolicy: { depositMultiplier: Number(DEPOSIT / PRICE) } });
const client = new x402Client((_v, accepts) => accepts.find((a) => a.scheme === 'batch-settlement') || accepts[0]);
client.register(DEVNET_CAIP2, scheme);
client.setSpendControls({ allowedAssets: [{ network: DEVNET_CAIP2, asset: mint.toBase58(), maxAmountPerPayment: String(PRICE) }] });
// Every request carries the embedding site's Origin, as a browser on it would.
const siteFetch = (input, init) => {
	const req = new Request(input, init);
	const headers = new Headers(req.headers);
	headers.set('origin', SITE);
	return realFetch(new Request(req, { headers }));
};
const pay = wrapFetchWithPayment(siteFetch, client);

let exitCode = 1;
try {
	let ok = 0;
	const onChain = [];
	for (let i = 1; i <= REPLIES; i++) {
		const res = await pay(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ messages: [{ role: 'user', content: `question ${i}` }] }),
		});
		const header = res.headers.get('payment-response') || res.headers.get('x-payment-response');
		const settle = header ? JSON.parse(Buffer.from(header, 'base64').toString('utf8')) : null;
		const body = await res.json().catch(() => null);
		if (res.status === 200) ok += 1;
		else if (Array.isArray(body?.accepts)) console.log(`          offered: ${body.accepts.map((a) => `${a.scheme}@${a.network}`).join(', ')}`);
		if (settle?.transaction) onChain.push(['open', settle.transaction]);
		console.log(
			`reply ${i}  HTTP ${res.status}  ${settle?.transaction ? `open ${settle.transaction}` : 'voucher (off-chain)'}  ` +
				`"${body?.content?.[0]?.text ?? body?.error_description ?? body?.error ?? ''}"  session ${body?.payment?.session?.replies ?? '-'} replies, $${body?.payment?.session?.paid_usd ?? '-'}`,
		);
	}

	const before = (await getAccount(conn, buyerAta.address)).amount;
	const closed = await scheme.refund(url, { fetch: siteFetch });
	if (closed?.transaction) onChain.push(['close', closed.transaction]);
	const after = (await getAccount(conn, buyerAta.address)).amount;
	console.log(`close     success=${closed?.success} ${closed?.transaction || ''}`);
	console.log(`buyer     ${before} before close, ${after} after (minted ${MINTED}, deposit ${DEPOSIT}, ${REPLIES} x ${PRICE} = ${PRICE * BigInt(REPLIES)})`);

	const rows = await db.query(
		`select scheme, amount_atomics::text as amount, site_host, site_share_bps, site_share_atomics::text as share from embed_reply_charges where agent_id = $1 order by id`,
		[agentId],
	);
	console.log(`ledger    ${rows.length} rows: ${rows.map((r) => `${r.scheme} ${r.amount} share ${r.share}@${r.site_share_bps}bps ${r.site_host}`).join('; ')}`);
	const [ch] = await db.query(`select deposit::text as deposit, charged_cumulative::text as charged, status from x402_batch_channels where payer = $1`, [buyerKp.publicKey.toBase58()]);
	console.log(`channel   deposit ${ch?.deposit}, charged ${ch?.charged}, status ${ch?.status}`);
	console.log(`model     ${modelCalls} brain upstream calls`);
	for (const [kind, sig] of onChain) console.log(`tx        ${kind.padEnd(6)} ${sig}`);

	const pass =
		ok === REPLIES &&
		onChain.filter(([k]) => k === 'open').length === 1 &&
		closed?.success === true &&
		before === MINTED - DEPOSIT &&
		after === MINTED - PRICE * BigInt(REPLIES) &&
		rows.length === REPLIES &&
		rows.every((r) => r.share === String((PRICE * 2000n) / 10_000n));
	console.log(pass ? '\nPROOF OK' : '\nPROOF FAILED');
	exitCode = pass ? 0 : 1;
} catch (err) {
	console.error('\nPROOF FAILED:', err?.stack || err);
} finally {
	server.close();
}
process.exit(exitCode);
