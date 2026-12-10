#!/usr/bin/env node
// Move every $THREE that a PLATFORM-OWNED agent wallet holds into one wallet the
// platform controls (normally the treasury, THREE_TREASURY_WALLET).
//
// Scope is the platform's own custody only, the same boundary the liquidator and
// the economy sweepback use: agents owned by the house account or a
// `*@agents.three.ws` circulation bot (`isPlatformOwnedAgent`, enforced in SQL and
// again in JS). A customer's agent is never a source, even though its key is
// custodied here.
//
// Nothing is bought or sold. Each source signs a plain Token-2022 transferChecked
// of its whole $THREE balance into the destination's existing $THREE account, and
// one platform agent that holds SOL pays every fee, so dry source wallets need no
// top-up. Source token accounts stay open: they are the rail the agent is paid on.
//
// Usage:
//   node scripts/consolidate-platform-three.mjs --to <wallet>                 # dry run: sign + simulate every batch
//   node scripts/consolidate-platform-three.mjs --to <wallet> --apply --yes   # send for real
//   options: --fee-payer <agent id>  pay fees from this platform agent (default: the one holding the most SOL)
//            --fee-payer-signer <name> pay fees from a registry signer instead (api/_lib/solana-signers.js),
//                                    e.g. pump-x402-launcher, the treasury wallet itself
//            --batch <n>             sources per transaction, 1-6 (default 5)
//            --out <file>            write the per-wallet JSON report here
//
// Env: DATABASE_URL, the wallet decryption keys (WALLET_ENCRYPTION_KEY, JWT_SECRET,
// and WALLET_KMS_KEY for kms1-sealed rows, opened as KMS_GCLOUD_ACCOUNT's gcloud
// login per docs/ops/wallet-kms.md), and a mainnet RPC (SOLANA_RPC_URL or HELIUS_API_KEY).

import fs from 'node:fs';
import { config as dotenv } from 'dotenv';

dotenv({ path: '.env' });
dotenv({ path: '.env.local', override: false });

// kms1-sealed agent keys open through the operator's gcloud login, like every
// other operator CLI that opens custodial secrets.
const { kmsConfigured, useGcloudKmsToken } = await import('./lib/operator-kms-token.mjs');
if (kmsConfigured()) await useGcloudKmsToken();

const { sql } = await import('../api/_lib/db.js');
const { recoverSolanaAgentKeypair } = await import('../api/_lib/agent-wallet.js');
const { isPlatformOwnedAgent, PLATFORM_AGENT_OWNER_EMAIL, PLATFORM_AGENT_EMAIL_SUFFIX } = await import(
	'../api/_lib/custodial-key-health.js'
);
const { getTradeCtx } = await import('../workers/agent-sniper/trade-client.js');
const spl = await import('@solana/spl-token');

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const opt = (f, d) => {
	const i = args.indexOf(f);
	return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const APPLY = has('--apply');
const CONFIRMED = has('--yes');
const TO = opt('--to', null);
const FEE_PAYER_AGENT = opt('--fee-payer', null);
const FEE_PAYER_SIGNER = opt('--fee-payer-signer', null);
const BATCH = Number(opt('--batch', '5'));
const OUT = opt('--out', null);

// Pinned, never read from env: a misconfigured env must not redirect which token moves.
const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const THREE_DECIMALS = 6;
const CONFIRM_TIMEOUT_MS = 90_000;
// Enough for one base fee per batch plus the priority fee, with headroom.
const MIN_FEE_PAYER_LAMPORTS = 2_000_000;
const PRIORITY_MICROLAMPORTS = 20_000;
const CU_PER_TRANSFER = 12_000;

if (!TO) {
	console.error('Pass --to <wallet>: the platform wallet that receives the $THREE.');
	process.exit(1);
}
if (APPLY && !CONFIRMED) {
	console.error('Refusing to move funds without `--yes`. Run the dry run first and review its table.');
	process.exit(1);
}
if (!Number.isInteger(BATCH) || BATCH < 1 || BATCH > 6) {
	console.error('--batch must be an integer between 1 and 6 (transaction size limit).');
	process.exit(1);
}

const ctx = await getTradeCtx('mainnet');
const { web3, connection } = ctx;
const mintPk = new web3.PublicKey(THREE_MINT);
const tokenProgram = spl.TOKEN_2022_PROGRAM_ID;

// The destination must be an ordinary wallet that already holds a $THREE account,
// so a typo cannot create an account under an address nobody controls.
let destOwner;
try {
	destOwner = new web3.PublicKey(TO);
} catch {
	console.error(`--to is not a valid Solana address: ${TO}`);
	process.exit(1);
}
const destInfo = await connection.getAccountInfo(destOwner);
if (!destInfo || !destInfo.owner.equals(web3.SystemProgram.programId)) {
	console.error(`--to ${TO} is not a funded system-owned wallet. Refusing.`);
	process.exit(1);
}
const destAta = spl.getAssociatedTokenAddressSync(mintPk, destOwner, false, tokenProgram);
const destAtaInfo = await connection.getParsedAccountInfo(destAta);
if (!destAtaInfo.value) {
	console.error(`${TO} has no $THREE account (${destAta.toBase58()}). Refusing to create one implicitly.`);
	process.exit(1);
}
const destBefore = BigInt(destAtaInfo.value.data.parsed.info.tokenAmount.amount);

const agents = await sql`
	SELECT a.id, a.name, a.user_id, a.meta->>'solana_address' AS address,
	       a.meta->>'encrypted_solana_secret' AS enc, LOWER(u.email) AS owner_email
	FROM agent_identities a
	JOIN users u ON u.id = a.user_id
	WHERE a.deleted_at IS NULL
	  AND a.meta->>'solana_address' IS NOT NULL
	  AND a.meta->>'encrypted_solana_secret' IS NOT NULL
	  AND (LOWER(u.email) = ${PLATFORM_AGENT_OWNER_EMAIL} OR LOWER(u.email) LIKE ${'%' + PLATFORM_AGENT_EMAIL_SUFFIX})
	ORDER BY a.name
`;
const owned = agents.filter((a) => isPlatformOwnedAgent(a.owner_email) && a.address !== TO);

// One batched read of every candidate's SOL and $THREE balance.
async function readMany(keys) {
	const out = [];
	for (let i = 0; i < keys.length; i += 100) {
		out.push(...(await connection.getMultipleAccountsInfo(keys.slice(i, i + 100))));
	}
	return out;
}
const ownerKeys = owned.map((a) => new web3.PublicKey(a.address));
const ataKeys = ownerKeys.map((k) => spl.getAssociatedTokenAddressSync(mintPk, k, true, tokenProgram));
const [solInfos, ataInfos] = [await readMany(ownerKeys), await readMany(ataKeys)];

const holders = [];
const feeCandidates = [];
owned.forEach((a, i) => {
	const lamports = solInfos[i]?.lamports ?? 0;
	const ata = ataInfos[i];
	const amount = ata ? spl.unpackAccount(ataKeys[i], ata, tokenProgram).amount : 0n;
	if (amount > 0n) holders.push({ agent: a, owner: ownerKeys[i], ata: ataKeys[i], amount });
	if (lamports >= MIN_FEE_PAYER_LAMPORTS && (!FEE_PAYER_AGENT || a.id === FEE_PAYER_AGENT)) {
		feeCandidates.push({ agent: a, owner: ownerKeys[i], lamports });
	}
});

if (!holders.length) {
	console.log('No platform-owned agent wallet holds $THREE. Nothing to move.');
	process.exit(0);
}

// A custodied key can be unopenable (a record sealed under a retired key). Such a
// wallet is reported and skipped, never guessed at, and never stops the others.
async function openKey(a, owner) {
	try {
		const kp = await recoverSolanaAgentKeypair(a.enc, { agentId: a.id, userId: a.user_id, reason: 'owner_three_consolidation' });
		return kp.publicKey.equals(owner) ? { kp } : { error: 'decrypted key does not match the recorded address' };
	} catch (err) {
		return { error: err?.message || String(err) };
	}
}

let feePayer = null;
let feeCandidate = null;
const unopenable = [];
if (FEE_PAYER_SIGNER) {
	const { SOLANA_SIGNERS, loadSignerKeypair } = await import('../api/_lib/solana-signers.js');
	const spec = SOLANA_SIGNERS.find((x) => x.name === FEE_PAYER_SIGNER && x.network !== 'devnet');
	if (!spec) {
		console.error(`--fee-payer-signer ${FEE_PAYER_SIGNER} is not a mainnet signer in api/_lib/solana-signers.js.`);
		process.exit(1);
	}
	const { keypair } = await loadSignerKeypair(spec);
	const lamports = keypair ? await connection.getBalance(keypair.publicKey) : 0;
	if (!keypair || lamports < MIN_FEE_PAYER_LAMPORTS) {
		console.error(`Signer ${FEE_PAYER_SIGNER} is ${keypair ? `below ${MIN_FEE_PAYER_LAMPORTS / 1e9} SOL` : 'not configured (set ' + spec.env + ')'}.`);
		process.exit(1);
	}
	feePayer = keypair;
	feeCandidate = { agent: { name: `signer ${FEE_PAYER_SIGNER}`, address: keypair.publicKey.toBase58() }, lamports };
}
for (const c of FEE_PAYER_SIGNER ? [] : feeCandidates.sort((x, y) => y.lamports - x.lamports)) {
	const { kp, error } = await openKey(c.agent, c.owner);
	if (kp) {
		feePayer = kp;
		feeCandidate = c;
		break;
	}
	unopenable.push({ name: c.agent.name, wallet: c.agent.address, role: 'fee payer candidate', error });
}
if (!feePayer) {
	console.error(
		`No platform agent with at least ${MIN_FEE_PAYER_LAMPORTS / 1e9} SOL and an openable key` +
			(FEE_PAYER_AGENT ? ` (agent ${FEE_PAYER_AGENT} was requested)` : '') +
			'. Fund one platform agent or pass --fee-payer.',
	);
	for (const u of unopenable) console.error(`  ${u.name} ${u.wallet}: ${u.error}`);
	process.exit(1);
}

const total = holders.reduce((s, h) => s + h.amount, 0n);
const fmt = (raw) => (Number(raw) / 10 ** THREE_DECIMALS).toLocaleString('en-US', { maximumFractionDigits: 6 });
console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}: move $THREE from ${holders.length} platform-owned agent wallets`);
console.log(`  to        ${TO} (account ${destAta.toBase58()}, holds ${fmt(destBefore)} now)`);
console.log(`  total     ${fmt(total)} $THREE`);
console.log(`  fees from ${feeCandidate.agent.name} ${feeCandidate.agent.address} (${(feeCandidate.lamports / 1e9).toFixed(4)} SOL)`);

// Confirm over plain HTTP polling, never a websocket subscription: keyed RPC
// lanes refuse or throttle the websocket (403/429), and a refused subscription
// reported batches that had landed as failed. The signature status is the truth;
// the blockhash expiring with no status is the only real "did not land".
async function confirmByPolling(signature, lastValidBlockHeight) {
	const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
	for (;;) {
		const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
		const st = value[0];
		if (st?.err) throw new Error(`on-chain error ${JSON.stringify(st.err)}`);
		if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return;
		const height = await connection.getBlockHeight('confirmed');
		if (height > lastValidBlockHeight) {
			// One last look after expiry: a status can appear just as the blockhash ages out.
			const late = (await connection.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
			if (late && !late.err) return;
			throw new Error(`${signature} expired without landing`);
		}
		if (Date.now() > deadline) throw new Error(`${signature} not confirmed after ${CONFIRM_TIMEOUT_MS / 1000}s; check it before rerunning`);
		await new Promise((r) => setTimeout(r, 1500));
	}
}

const report = [];
for (let i = 0; i < holders.length; i += BATCH) {
	const batch = holders.slice(i, i + BATCH);
	const signers = [feePayer];
	const transfers = [];
	for (const h of batch) {
		const { kp, error } = await openKey(h.agent, h.owner);
		if (!kp) {
			console.error(`  ${h.agent.name} ${h.owner.toBase58()}: key unavailable, skipped (${error})`);
			report.push({ agent_id: h.agent.id, name: h.agent.name, wallet: h.owner.toBase58(), amount: fmt(h.amount), status: 'key_unavailable', error });
			continue;
		}
		if (!kp.publicKey.equals(feePayer.publicKey)) signers.push(kp);
		transfers.push(h);
	}
	if (!transfers.length) continue;
	const instructions = [
		web3.ComputeBudgetProgram.setComputeUnitLimit({ units: CU_PER_TRANSFER * transfers.length + 5_000 }),
		web3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS }),
		...transfers.map((h) =>
			spl.createTransferCheckedInstruction(h.ata, mintPk, destAta, h.owner, h.amount, THREE_DECIMALS, [], tokenProgram),
		),
	];
	const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
	const message = new web3.TransactionMessage({ payerKey: feePayer.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message();
	const tx = new web3.VersionedTransaction(message);
	tx.sign(signers);

	const sim = await connection.simulateTransaction(tx, { sigVerify: true });
	const rows = transfers.map((h) => ({ agent_id: h.agent.id, name: h.agent.name, wallet: h.owner.toBase58(), amount: fmt(h.amount) }));
	if (sim.value.err) {
		const tail = (sim.value.logs || []).filter((l) => /error|failed/i.test(l)).slice(-2).join(' | ');
		console.error(`  batch ${i / BATCH + 1}: SIMULATION FAILED ${JSON.stringify(sim.value.err)} ${tail}`);
		report.push(...rows.map((r) => ({ ...r, status: 'sim_failed' })));
		continue;
	}
	if (!APPLY) {
		console.log(`  batch ${i / BATCH + 1}: ${transfers.length} transfers simulate OK (${sim.value.unitsConsumed} CU)`);
		report.push(...rows.map((r) => ({ ...r, status: 'simulated' })));
		continue;
	}
	try {
		const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 });
		await confirmByPolling(signature, lastValidBlockHeight);
		console.log(`  batch ${i / BATCH + 1}: ${transfers.length} transfers confirmed ${signature}`);
		report.push(...rows.map((r) => ({ ...r, status: 'sent', signature })));
	} catch (err) {
		console.error(`  batch ${i / BATCH + 1}: SEND FAILED ${err.message}`);
		report.push(...rows.map((r) => ({ ...r, status: 'send_failed', error: err.message })));
	}
}

const failed = report.filter((r) => !['simulated', 'sent'].includes(r.status));
if (APPLY) {
	const after = await connection.getParsedAccountInfo(destAta, 'confirmed');
	const destAfter = BigInt(after.value.data.parsed.info.tokenAmount.amount);
	console.log(`Destination now holds ${fmt(destAfter)} $THREE (+${fmt(destAfter - destBefore)}).`);
}
console.log(`${report.length - failed.length}/${report.length} wallets ${APPLY ? 'moved' : 'ready'}${failed.length ? `, ${failed.length} failed` : ''}.`);
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ to: TO, apply: APPLY, total: fmt(total), unopenable, report }, null, 2));
process.exit(failed.length ? 1 : 0);
