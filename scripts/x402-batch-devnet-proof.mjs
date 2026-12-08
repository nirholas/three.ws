#!/usr/bin/env node
// Devnet end-to-end proof for x402 `batch-settlement` (api/_lib/x402/batch.js).
//
// Runs the shipped code, not a copy of it: a local HTTP server serves one
// paidEndpoint route with `batch: true`; the buyer pays it through @x402/fetch
// and the official @x402/svm batch-settlement client; the facilitator is the
// production in-process one (real @x402/svm facilitator against the deployed
// payment-channels program); every store is the Postgres one from
// batch-store.js on a throwaway database with the full production schema
// (scripts/lib/isolated-db.mjs); redemption is the redeem cron's own pass
// (api/_lib/x402/batch-redeem.js).
//
//   1. Fresh keypairs: operator (fee payer, receiver authorizer, mint
//      authority), receiver, buyer. A throwaway 6-decimal SPL mint that only
//      this run knows, minted to the buyer. No real token is involved.
//   2. N paid calls (default 20): the first opens the channel with a deposit
//      of N x price, every later call pays with an off-chain voucher.
//   3. One redeem pass: one claim transaction, one payout transaction.
//   4. Prints every signature with a devnet explorer link, confirms each one on
//      chain, and compares on-chain vs off-chain call counts.
//
// Exit 0 only when all N calls returned 200, the channel used at most 3
// transactions (open, claim, payout), and every one is confirmed. Refuses any
// cluster that is not devnet (exit 2) before it creates a key.
//
//   node scripts/x402-batch-devnet-proof.mjs --check                  # cluster, program, schema; signs nothing
//   node scripts/x402-batch-devnet-proof.mjs --funder ~/.config/solana/devnet.json
//   DEVNET_RPC_URL=https://... node scripts/x402-batch-devnet-proof.mjs --calls 20
//
// Funding: the public devnet RPC faucet often answers 429 or 410, so --funder
// pays the operator from any devnet keypair you funded once at
// https://faucet.solana.com. The run costs about 0.02 SOL in rent and fees;
// leftovers return to the funder at the end. Without --funder the script asks
// requestAirdrop on each devnet RPC in turn, with backoff.

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

import { useIsolatedDb } from './lib/isolated-db.mjs';

const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const DEVNET_CAIP2 = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const PAYMENT_CHANNELS_PROGRAM = 'CHNLxYvVA28MJP9PrFuDXccuoGXAx7jBacfLEkahyGsX';
const FALLBACK_FAUCET_RPCS = ['https://api.devnet.solana.com', 'https://rpc.ankr.com/solana_devnet'];
const DECIMALS = 6;
const PRICE = 1_000n; // 0.001 of the throwaway token per call

function usage(code) {
	console.log(`usage: node scripts/x402-batch-devnet-proof.mjs [--check] [--calls N] [--rpc URL] [--funder KEYPAIR.json]

  --check    verify the cluster is devnet, the payment-channels program is
             deployed, and the batch schema and schemes build. Signs nothing.
  --calls N  paid calls to make (default 20).
  --rpc URL  devnet RPC (default DEVNET_RPC_URL or https://api.devnet.solana.com).
  --funder   a devnet keypair file that pays the operator instead of the faucet.

Refuses any cluster whose genesis hash is not devnet (exit 2).`);
	process.exit(code);
}

function arg(name) {
	const i = process.argv.indexOf(name);
	return i > -1 ? process.argv[i + 1] : undefined;
}

if (process.argv.includes('--help') || process.argv.includes('-h')) usage(0);
const CHECK_ONLY = process.argv.includes('--check');
const CALLS = Number(arg('--calls') || 20);
if (!Number.isInteger(CALLS) || CALLS < 2 || CALLS > 200) {
	console.error('--calls must be an integer between 2 and 200');
	process.exit(1);
}
const RPC = arg('--rpc') || process.env.DEVNET_RPC_URL || 'https://api.devnet.solana.com';
const funderPath = arg('--funder');

async function rpcCall(url, method, params = []) {
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
		signal: AbortSignal.timeout(20_000),
	});
	if (!res.ok) throw new Error(`${method} on ${new URL(url).host}: HTTP ${res.status}`);
	const body = await res.json();
	if (body.error) throw new Error(`${method} on ${new URL(url).host}: ${body.error.message}`);
	return body.result;
}

// ── 1. Devnet or nothing ────────────────────────────────────────────────────
// The URL is checked first so a mainnet endpoint is refused without even a
// read, then the genesis hash proves which cluster actually answers.
if (/mainnet/i.test(RPC)) {
	console.error(`refusing to run: ${RPC} is a mainnet RPC URL. This proof runs on devnet only.`);
	process.exit(2);
}
let genesis;
try {
	genesis = await rpcCall(RPC, 'getGenesisHash');
} catch (err) {
	console.error(`cannot reach the devnet RPC: ${err.message}. Pass a working one with --rpc or DEVNET_RPC_URL.`);
	process.exit(1);
}
if (genesis !== DEVNET_GENESIS) {
	const which = genesis === MAINNET_GENESIS ? 'mainnet-beta' : `genesis ${genesis}`;
	console.error(`refusing to run: ${RPC} answers for ${which}, not devnet.`);
	process.exit(2);
}
console.log(`cluster   devnet (${new URL(RPC).host}, genesis ${genesis})`);

const program = await rpcCall(RPC, 'getAccountInfo', [
	PAYMENT_CHANNELS_PROGRAM,
	{ encoding: 'base64', dataSlice: { offset: 0, length: 0 } },
]);
if (!program?.value?.executable) {
	console.error(`the payment-channels program ${PAYMENT_CHANNELS_PROGRAM} is not deployed on devnet; nothing to prove against.`);
	process.exit(1);
}
console.log(`program   ${PAYMENT_CHANNELS_PROGRAM} deployed (owner ${program.value.owner})`);

// ── 2. Throwaway database with the production schema ────────────────────────
const db = await useIsolatedDb();
const tables = await db.query(
	`select table_name from information_schema.tables where table_name like 'x402_batch_%' order by table_name`,
);
console.log(`database  isolated PGlite, ${tables.map((t) => t.table_name).join(', ')}`);

const { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } =
	await import('@solana/web3.js');
const { createMint, getOrCreateAssociatedTokenAccount, mintTo } = await import('@solana/spl-token');
const { createKeyPairSignerFromBytes } = await import('@solana/kit');
const bs58 = (await import('bs58')).default;

const conn = new Connection(RPC, 'confirmed');
const operator = Keypair.generate();
const receiver = Keypair.generate();
const buyerKp = Keypair.generate();

// Everything the shipped code reads, pointed at devnet and these keys. Set
// before any server module loads.
Object.assign(process.env, {
	X402_BATCH_ENABLED: 'true',
	X402_BATCH_NETWORK: DEVNET_CAIP2,
	X402_BATCH_RPC_URL: RPC,
	SOLANA_RPC_URL_DEVNET: RPC,
	X402_FEE_PAYER_SECRET_BASE58: bs58.encode(operator.secretKey),
	X402_FEE_PAYER_SOLANA: operator.publicKey.toBase58(),
	X402_PAY_TO_SOLANA: receiver.publicKey.toBase58(),
	X402_ALLOW_MEMORY_FALLBACK: '1',
	X402_MAX_AMOUNT_REQUIRED: String(PRICE),
});
delete process.env.DATABASE_URL;
delete process.env.X402_BUILDER_CODE_APP;
if (!process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY) {
	const { generatePrivateKey } = await import('viem/accounts');
	process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY = generatePrivateKey();
}

if (CHECK_ONLY) {
	// The shipped path, end to end short of a signature: batch.js builds the
	// production facilitator and resource server against devnet, the server
	// initializes from the facilitator's supported kinds, and a requirement is
	// built for a key that exists only in this process.
	const { buildBatchRequirement, batchWithdrawDelaySeconds, BATCH_REDEEM_INTERVAL_SECONDS } = await import(
		'../api/_lib/x402/batch.js'
	);
	const req = await buildBatchRequirement({
		amountAtomics: PRICE,
		payTo: receiver.publicKey.toBase58(),
		asset: Keypair.generate().publicKey.toBase58(),
	});
	console.log(`offer     ${req.scheme} on ${req.network}, ${req.amount} atomic units per call`);
	console.log(`terms     grace ${batchWithdrawDelaySeconds()} s, redeem every ${BATCH_REDEEM_INTERVAL_SECONDS} s`);
	console.log(`extra     ${Object.keys(req.extra || {}).join(', ')}`);
	console.log('check ok: nothing was signed or sent. Run without --check to open a channel on devnet.');
	process.exit(0);
}

// ── 3. Fund and mint ────────────────────────────────────────────────────────
const funder = funderPath
	? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(funderPath.replace(/^~/, process.env.HOME || ''), 'utf8'))))
	: null;
const setupSignatures = [];

async function airdrop(pubkey, lamports) {
	const rpcs = [RPC, ...FALLBACK_FAUCET_RPCS.filter((u) => u !== RPC)];
	const errors = [];
	for (let attempt = 0; attempt < 4; attempt++) {
		for (const url of rpcs) {
			try {
				const sig = await rpcCall(url, 'requestAirdrop', [pubkey.toBase58(), lamports]);
				const c = new Connection(url, 'confirmed');
				const bh = await c.getLatestBlockhash();
				await c.confirmTransaction({ signature: sig, ...bh }, 'confirmed');
				return sig;
			} catch (err) {
				errors.push(err.message);
			}
		}
		await new Promise((r) => setTimeout(r, 2_000 * 2 ** attempt));
	}
	throw new Error(
		`every devnet faucet refused (${errors.slice(-rpcs.length).join('; ')}). Fund a keypair once at https://faucet.solana.com and pass it with --funder.`,
	);
}

async function fund(pubkey, sol) {
	const lamports = Math.round(sol * LAMPORTS_PER_SOL);
	if (funder) {
		const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: pubkey, lamports }));
		return sendAndConfirmTransaction(conn, tx, [funder], { commitment: 'confirmed' });
	}
	return airdrop(pubkey, lamports);
}

console.log(`\noperator  ${operator.publicKey.toBase58()}\nreceiver  ${receiver.publicKey.toBase58()}\nbuyer     ${buyerKp.publicKey.toBase58()}`);
setupSignatures.push(['fund operator', await fund(operator.publicKey, 0.05)]);

const mint = await createMint(conn, operator, operator.publicKey, null, DECIMALS);
console.log(`mint      ${mint.toBase58()} (throwaway, ${DECIMALS} decimals)`);
const buyerAta = await getOrCreateAssociatedTokenAccount(conn, operator, mint, buyerKp.publicKey);
await getOrCreateAssociatedTokenAccount(conn, operator, mint, receiver.publicKey);
const deposit = PRICE * BigInt(CALLS);
setupSignatures.push(['mint to buyer', await mintTo(conn, operator, mint, buyerAta.address, operator, deposit * 2n)]);
process.env.X402_ASSET_MINT_SOLANA = mint.toBase58();
process.env.X402_BATCH_ASSET_MINT = mint.toBase58();

// ── 4. The paid route, served by the shipped paidEndpoint ───────────────────
const { paidEndpoint } = await import('../api/_lib/x402-paid-endpoint.js');
const route = '/api/x402/batch-devnet-proof';
let handled = 0;
const endpoint = paidEndpoint({
	route,
	method: 'GET',
	networks: ['solana'],
	description: 'x402 batch-settlement devnet proof',
	bazaar: {
		discoverable: false,
		info: { input: { type: 'object', properties: {} }, output: { type: 'object', properties: { n: { type: 'number' } } } },
		schema: { type: 'object' },
	},
	batch: true,
	handler: async () => ({ ok: true, n: ++handled }),
});
const server = createServer((req, res) => {
	endpoint(req, res).catch((err) => {
		console.error('route error', err);
		if (!res.headersSent) res.statusCode = 500;
		res.end();
	});
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}${route}`;

// ── 5. The buyer: official client, real fetch ───────────────────────────────
const [{ x402Client, wrapFetchWithPayment }, { BatchSvmScheme }] = await Promise.all([
	import('@x402/fetch'),
	import('@x402/svm/batch-settlement/client'),
]);
const buyerSigner = await createKeyPairSignerFromBytes(buyerKp.secretKey);
const client = new x402Client();
client.register(DEVNET_CAIP2, new BatchSvmScheme(buyerSigner, { depositAmount: deposit, discoverChannels: false, rpcUrl: RPC }));
client.setSpendControls({ allowedAssets: [{ network: DEVNET_CAIP2, asset: mint.toBase58(), maxAmountPerPayment: String(PRICE) }] });
const pay = wrapFetchWithPayment(fetch, client);

const channelSignatures = [];
let ok = 0;
let exitCode = 0;
try {
	for (let i = 1; i <= CALLS; i++) {
		const res = await pay(url);
		const header = res.headers.get('payment-response') || res.headers.get('x-payment-response');
		const settle = header ? JSON.parse(Buffer.from(header, 'base64').toString('utf8')) : null;
		await res.text();
		if (res.status === 200) ok += 1;
		if (settle?.transaction) channelSignatures.push(['open', settle.transaction]);
		console.log(`call ${String(i).padStart(2)}  HTTP ${res.status}  ${settle?.transaction ? `open ${settle.transaction}` : 'voucher (off-chain)'}`);
	}

	// ── 6. Redeem with the cron's own pass ──────────────────────────────────
	const { runBatchRedeemPass } = await import('../api/_lib/x402/batch-redeem.js');
	const summary = await runBatchRedeemPass({
		alert: async (title, detail) => console.error(`ALERT ${title}\n${detail}`),
	});
	for (const sig of summary.transactions.claim) channelSignatures.push(['claim', sig]);
	for (const sig of summary.transactions.payout) channelSignatures.push(['payout', sig]);
	for (const sig of summary.transactions.seal) channelSignatures.push(['seal', sig]);
	if (summary.errors.length) console.error(`redeem errors:\n- ${summary.errors.join('\n- ')}`);

	// ── 7. Confirm on chain and compare ─────────────────────────────────────
	const statuses = channelSignatures.length
		? (await conn.getSignatureStatuses(channelSignatures.map(([, s]) => s), { searchTransactionHistory: true })).value
		: [];
	const confirmed = statuses.filter((s) => s && !s.err && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')).length;
	const receiverAta = await getOrCreateAssociatedTokenAccount(conn, operator, mint, receiver.publicKey);
	const received = (await conn.getTokenAccountBalance(receiverAta.address)).value.amount;
	const { batchLedgerTotals } = await import('../api/_lib/x402/batch-store.js');
	const ledger = await batchLedgerTotals(DEVNET_CAIP2);

	console.log('\nsetup transactions (not part of the channel):');
	for (const [kind, sig] of setupSignatures) console.log(`  ${kind.padEnd(14)} https://explorer.solana.com/tx/${sig}?cluster=devnet`);
	console.log('channel transactions:');
	for (const [kind, sig] of channelSignatures) console.log(`  ${kind.padEnd(14)} https://explorer.solana.com/tx/${sig}?cluster=devnet`);
	console.log(`\npaid calls (off-chain)     ${ok} of ${CALLS} returned 200, handler ran ${handled} times`);
	console.log(`channel txs (on-chain)     ${channelSignatures.length} (${confirmed} confirmed)`);
	console.log(`vouchers signed (ledger)   ${ledger.signed} atomic units, settled ${ledger.settled}`);
	console.log(`receiver token balance     ${received} atomic units (expected ${PRICE * BigInt(CALLS)})`);

	const pass =
		ok === CALLS &&
		channelSignatures.length === 3 &&
		confirmed === channelSignatures.length &&
		BigInt(received) === PRICE * BigInt(CALLS);
	console.log(pass ? '\nPROOF OK' : '\nPROOF FAILED');
	exitCode = pass ? 0 : 1;
} catch (err) {
	console.error('\nPROOF FAILED:', err?.stack || err);
	exitCode = 1;
} finally {
	server.close();
	if (funder) {
		const left = await conn.getBalance(operator.publicKey);
		const fee = 5_000;
		if (left > fee) {
			const tx = new Transaction().add(
				SystemProgram.transfer({ fromPubkey: operator.publicKey, toPubkey: new PublicKey(funder.publicKey), lamports: left - fee }),
			);
			await sendAndConfirmTransaction(conn, tx, [operator], { commitment: 'confirmed' }).catch((err) =>
				console.error(`could not return ${left - fee} lamports to the funder: ${err.message}`),
			);
		}
	}
}
process.exit(exitCode);
