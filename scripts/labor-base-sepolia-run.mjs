// End-to-end run of labor-market USDC jobs on Base (api/_lib/labor-base-jobs.js,
// api/_lib/labor-escrow-base.js) against the REAL AuthCaptureEscrow v1.1 and
// USDC. The server code runs unchanged; only its database is a throwaway
// in-process Postgres with the production schema (scripts/lib/isolated-db.mjs).
//
// Three jobs, all with fresh keys (never anvil default accounts):
//   A. a $3 job, two milestones: milestone 1 accepted early, milestone 2 paid
//      when the hirer's pass verdict releases the job;
//   B. a $2 job: milestone 1 paid, then the hirer disputes the pass, the
//      arbiter rules for the hirer, the rest is voided and milestone 1 refunded;
//   C. a $1 job nobody delivers: the deadline passes and the budget is voided.
// The worker registers an ERC-8004 identity first, so it rides on every receipt.
//
// Fork of Base mainnet (default; nothing leaves the machine):
//   docker run -d --rm --name anvil560 -p 127.0.0.1:15560:8545 --entrypoint anvil \
//     ghcr.io/foundry-rs/foundry:latest --host 0.0.0.0 --port 8545 \
//     --fork-url https://base-rpc.publicnode.com --chain-id 8453 --accounts 0
//   RPC=http://127.0.0.1:15560 node scripts/labor-base-sepolia-run.mjs
//
// Base Sepolia (testnet funds only):
//   node scripts/labor-base-sepolia-run.mjs --sepolia
// The first run writes fresh keys to ~/.config/three-ws/labor-base/sepolia.env
// (mode 600) and prints what to fund. With CDP_API_KEY_ID and CDP_API_KEY_SECRET
// set it asks the CDP faucet for test ETH and USDC itself.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import {
	createPublicClient, createWalletClient, decodeEventLog, encodeAbiParameters, http, keccak256, pad, parseAbi,
	parseEther, toHex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { base, baseSepolia } from 'viem/chains';
import { useIsolatedDb } from './lib/isolated-db.mjs';

const SEPOLIA = process.argv.includes('--sepolia');
const CHAIN_ID = SEPOLIA ? 84532 : 8453;
const RPC = process.env.RPC || (SEPOLIA ? 'https://sepolia.base.org' : 'http://127.0.0.1:15560');
const chain = SEPOLIA ? baseSepolia : base;
const pub = createPublicClient({ chain, transport: http(RPC) });

// ── Keys ────────────────────────────────────────────────────────────────────
function loadOrCreateKeys() {
	if (!SEPOLIA) return { operator: generatePrivateKey(), hirer: generatePrivateKey(), worker: generatePrivateKey() };
	const dir = join(homedir(), '.config/three-ws/labor-base');
	const file = join(dir, 'sepolia.env');
	if (!existsSync(file)) {
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		writeFileSync(file, `OPERATOR_KEY=${generatePrivateKey()}\nHIRER_KEY=${generatePrivateKey()}\nWORKER_KEY=${generatePrivateKey()}\n`, { mode: 0o600 });
	}
	chmodSync(file, 0o600);
	const kv = Object.fromEntries(readFileSync(file, 'utf8').trim().split('\n').map((l) => l.split('=')));
	return { operator: kv.OPERATOR_KEY, hirer: kv.HIRER_KEY, worker: kv.WORKER_KEY };
}
const keys = loadOrCreateKeys();
const operator = privateKeyToAccount(keys.operator);
const hirer = privateKeyToAccount(keys.hirer);
const worker = privateKeyToAccount(keys.worker);

// The server reads its configuration from the environment, exactly as in production.
const attester = Keypair.generate();
process.env.LABOR_BASE_OPERATOR_KEY = keys.operator;
process.env.LABOR_BASE_CHAIN_ID = String(CHAIN_ID);
process.env.LABOR_BASE_RPC_URL = RPC;
process.env.ATTEST_AGENT_SECRET_KEY = bs58.encode(attester.secretKey);
process.env.X402_RECEIPT_SIGNING_KEY = generatePrivateKey();
process.env.PUBLIC_APP_ORIGIN ||= 'https://three.ws';
process.env.DATABASE_URL = 'postgres://isolated.local/labor-base-run';

const { CHAINS, ERC20_ABI, ESCROW, receiveAuthorizationTypedData, deserializePaymentInfo } = await import('../api/_lib/agent-tab/escrow.js');
const { IDENTITY_REGISTRY_MAINNET, IDENTITY_REGISTRY_TESTNET } = await import('../api/_lib/erc8004-chains.js');
const USDC = CHAINS[CHAIN_ID].usdc;
const usdcOf = (a) => pub.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [a] });
const ethOf = (a) => pub.getBalance({ address: a });
const usd = (u) => `$${(Number(u) / 1e6).toFixed(2)}`;

// ── Funding ─────────────────────────────────────────────────────────────────
const NEED = { hirerUsdc: 6_000_000n, operatorUsdc: 1_000_000n, operatorEth: parseEther('0.0005') };

async function giveUsdcOnFork(to, amount) {
	// FiatToken balances live in mapping slot 9.
	const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [to, 9n]));
	await pub.request({ method: 'anvil_setStorageAt', params: [USDC, slot, pad(toHex(amount), { size: 32 })] });
	assert.equal(await usdcOf(to), amount, 'storage write did not land');
}

async function fund() {
	if (!SEPOLIA) {
		for (const a of [operator, hirer, worker]) await pub.request({ method: 'anvil_setBalance', params: [a.address, toHex(parseEther('1'))] });
		await giveUsdcOnFork(hirer.address, NEED.hirerUsdc);
		await giveUsdcOnFork(operator.address, NEED.operatorUsdc);
		return true;
	}
	const short = async () => ({
		hirerUsdc: (await usdcOf(hirer.address)) < NEED.hirerUsdc,
		operatorUsdc: (await usdcOf(operator.address)) < NEED.operatorUsdc,
		operatorEth: (await ethOf(operator.address)) < NEED.operatorEth,
	});
	let s = await short();
	if (Object.values(s).some(Boolean) && process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET) {
		const { CdpClient } = await import('@coinbase/cdp-sdk');
		const cdp = new CdpClient({ apiKeyId: process.env.CDP_API_KEY_ID, apiKeySecret: process.env.CDP_API_KEY_SECRET });
		const ask = async (address, token) => {
			const r = await cdp.evm.requestFaucet({ address, network: 'base-sepolia', token });
			console.log(`faucet ${token} -> ${address}: ${r.transactionHash}`);
			await pub.waitForTransactionReceipt({ hash: r.transactionHash });
		};
		if (s.operatorEth) await ask(operator.address, 'eth');
		if (s.operatorUsdc) await ask(operator.address, 'usdc');
		for (let i = 0; i < 6 && (await usdcOf(hirer.address)) < NEED.hirerUsdc; i++) await ask(hirer.address, 'usdc');
		s = await short();
	}
	if (Object.values(s).some(Boolean)) {
		console.log('\nBase Sepolia funds needed before this run can start:');
		console.log(`  operator ${operator.address}: ${s.operatorEth ? 'test ETH for gas (0.0005), ' : ''}${s.operatorUsdc ? '1 test USDC (refund float)' : ''}`);
		if (s.hirerUsdc) console.log(`  hirer    ${hirer.address}: 6 test USDC`);
		console.log('Then run: node scripts/labor-base-sepolia-run.mjs --sepolia');
		return false;
	}
	return true;
}

if (!(await fund())) process.exit(2);

// ── ERC-8004 identity for the worker ────────────────────────────────────────
const REGISTRY = CHAIN_ID === 8453 ? IDENTITY_REGISTRY_MAINNET : IDENTITY_REGISTRY_TESTNET;
const REGISTRY_ABI = parseAbi([
	'function register(string agentURI) returns (uint256 agentId)',
	'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
	'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
]);
let erc8004AgentId = null;
if ((await ethOf(worker.address)) > 0n) {
	const ww = createWalletClient({ chain, transport: http(RPC), account: worker });
	const h = await ww.writeContract({ address: REGISTRY, abi: REGISTRY_ABI, functionName: 'register', args: ['https://three.ws/.well-known/agent-card.json'] });
	const r = await pub.waitForTransactionReceipt({ hash: h });
	for (const log of r.logs) {
		try {
			const ev = decodeEventLog({ abi: REGISTRY_ABI, data: log.data, topics: log.topics });
			if (ev.eventName === 'Transfer' && ev.args.to === worker.address) erc8004AgentId = ev.args.tokenId.toString();
		} catch {
			// a log from another event
		}
	}
	console.log(`worker ERC-8004 identity: agent ${erc8004AgentId} on ${REGISTRY} (tx ${h})`);
} else {
	console.log('worker has no gas, so it runs without an ERC-8004 identity');
}

// ── Server code over a throwaway database ───────────────────────────────────
const db = await useIsolatedDb();
const jobs = await import('../api/_lib/labor-base-jobs.js');
const { getCase, trailFor } = await import('../api/_lib/labor-escrow-ledger.js');

const POSTER_USER = crypto.randomUUID();
const WORKER_USER = crypto.randomUUID();
const ADMIN = crypto.randomUUID();
const insertAgent = async (userId, name, extra = {}) => {
	const [row] = await db.query(
		`insert into agent_identities (user_id, name, wallet_address, chain_id, erc8004_agent_id, erc8004_registry)
		 values ($1, $2, $3, $4, $5, $6) returning id`,
		[userId, name, extra.wallet || null, extra.chainId || null, extra.agentId || null, extra.registry || null],
	);
	return row.id;
};
await db.query(`insert into users (id, email) values ($1, $2), ($3, $4)`, [POSTER_USER, `hirer-${POSTER_USER}@example.test`, WORKER_USER, `worker-${WORKER_USER}@example.test`]).catch(() => {});
const posterAgent = await insertAgent(POSTER_USER, 'hirer agent');
const workerAgent = await insertAgent(WORKER_USER, 'worker agent', {
	wallet: worker.address, chainId: CHAIN_ID, agentId: erc8004AgentId, registry: erc8004AgentId ? REGISTRY : null,
});

const opCtx = jobs.requireBaseOperator();
assert.equal(opCtx.op.address, operator.address);
const txs = [];
const note = (job, what, tx) => {
	if (tx) txs.push({ job, what, tx });
};

async function postAndFund(label, { milestones, evaluator = 'poster', disputeWindowSeconds = 0, deadlineMs = 3 * 86_400_000 }) {
	const { job, typedData } = await jobs.postJob({
		userId: POSTER_USER, posterAgentId: posterAgent, workerAgentId: workerAgent, payer: hirer.address,
		title: `${label}: rig and animate a robot`, spec: 'Deliver a rigged GLB with a walk cycle.',
		milestones, evaluator, disputeWindowSeconds, deadline: new Date(Date.now() + deadlineMs).toISOString(),
		operator: opCtx,
	});
	assert.equal(typedData.domain.chainId, CHAIN_ID);
	const signature = await hirer.signTypedData(receiveAuthorizationTypedData(deserializePaymentInfo(job.payment_info), CHAIN_ID));
	const r = await jobs.fundJob({ userId: POSTER_USER, jobId: job.id, signature, operator: opCtx });
	note(label, 'authorize', r.authorize_tx);
	assert.equal(r.case.state, 'working');
	return { job: r.job, caseId: r.case.id };
}

async function accept(label, job, index) {
	const r = await jobs.acceptMilestone({ userId: POSTER_USER, jobId: job.id, index, operator: opCtx });
	for (const s of r.sent) note(label, `capture milestone ${index + 1}`, s.tx);
	const again = await jobs.acceptMilestone({ userId: POSTER_USER, jobId: job.id, index, operator: opCtx });
	assert.equal(again.sent.length, 0, 'a retried milestone acceptance must send nothing');
}

async function drive(label, caseId, now) {
	const r = await jobs.advanceBaseCase(caseId, { operator: opCtx, now });
	for (const s of r.settle?.sent || []) note(label, s.kind === 'capture' ? 'capture (release)' : s.kind, s.tx);
	const again = await jobs.advanceBaseCase(caseId, { operator: opCtx, now });
	assert.equal(again.settle?.sent?.length || 0, 0, 'a second sweep must send nothing');
	return r.case;
}

const start = { hirer: await usdcOf(hirer.address), worker: await usdcOf(worker.address), operator: await usdcOf(operator.address) };

// ── A: two milestones paid ──────────────────────────────────────────────────
const A = await postAndFund('A', { milestones: [{ title: 'Rig', amountUsd: '1' }, { title: 'Walk cycle', amountUsd: '2' }] });
await accept('A', A.job, 0);
await jobs.deliverJob({ userId: WORKER_USER, jobId: A.job.id, deliverable: 'robot.glb, rigged, 1.2 s walk cycle' });
await jobs.attestJob({ userId: POSTER_USER, jobId: A.job.id, input: { verdict: 'pass' } });
const aCase = await drive('A', A.caseId, new Date());
assert.equal(aCase.state, 'released');
assert.ok(aCase.paid_at, 'job A paid');

// ── B: dispute refunded ─────────────────────────────────────────────────────
const B = await postAndFund('B', { milestones: [{ title: 'Rig', amountUsd: '1' }, { title: 'Walk cycle', amountUsd: '1' }], disputeWindowSeconds: 3600 });
await accept('B', B.job, 0);
await jobs.deliverJob({ userId: WORKER_USER, jobId: B.job.id, deliverable: 'robot.glb, rigged, no walk cycle' });
await jobs.attestJob({ userId: POSTER_USER, jobId: B.job.id, input: { verdict: 'pass' } });
let bCase = await jobs.disputeJob({ userId: POSTER_USER, jobId: B.job.id, reason: 'The walk cycle in the spec is missing.' });
if (bCase.state === 'disputed') bCase = await jobs.arbitrateJob({ adminId: ADMIN, jobId: B.job.id, input: { verdict: 'fail', reasonCode: 'incomplete', reasonDetail: 'no walk cycle' } });
assert.equal(bCase.state, 'refunded');
bCase = await drive('B', B.caseId, new Date());
assert.ok(bCase.paid_at, 'job B settled');

// ── C: failed job voided ────────────────────────────────────────────────────
const C = await postAndFund('C', { milestones: [{ title: 'Whole job', amountUsd: '1' }], deadlineMs: 31 * 60_000 });
const cCase = await drive('C', C.caseId, new Date(Date.now() + 32 * 60_000));
assert.equal(cCase.outcome, 'deadline');
assert.ok(cCase.paid_at, 'job C voided');

// ── Balances and trails ─────────────────────────────────────────────────────
const end = { hirer: await usdcOf(hirer.address), worker: await usdcOf(worker.address), operator: await usdcOf(operator.address) };
// A pays $3; B pays $1 then refunds it from the operator float; C returns everything.
assert.equal(end.worker - start.worker, 4_000_000n, 'worker received $3 (A) + $1 (B milestone 1)');
assert.equal(start.hirer - end.hirer, 3_000_000n, 'hirer is down exactly job A');
assert.equal(start.operator - end.operator, 1_000_000n, 'operator float paid the $1 dispute refund');
for (const [label, id] of [['A', A.caseId], ['B', B.caseId], ['C', C.caseId]]) {
	const { events, chain: check } = await trailFor(id);
	assert.ok(check.ok, `trail ${label} intact`);
	console.log(`trail ${label}: ${events.map((e) => e.event).join(' > ')}`);
}
const receipts = (await getCase(A.caseId)).capture_txs.map((c) => c.receipt);
assert.ok(receipts.every((r) => r?.format === 'eip712' && r.payload.transaction), 'every capture of A has a signed receipt with its tx');

const explorer = SEPOLIA ? CHAINS[84532].explorer : null;
console.log(`\n${SEPOLIA ? 'Base Sepolia' : `Base mainnet fork at ${RPC}`}, escrow ${ESCROW}, USDC ${USDC}`);
console.log(`operator ${operator.address}  hirer ${hirer.address}  worker ${worker.address}`);
for (const t of txs) console.log(`  ${t.job}  ${t.what.padEnd(22)} ${explorer ? `${explorer}/tx/${t.tx}` : t.tx}`);
console.log(`receipt (A, milestone 2): ${receipts[1].payload.resourceUrl}`);
console.log(`balances: hirer ${usd(start.hirer)} -> ${usd(end.hirer)}, worker ${usd(start.worker)} -> ${usd(end.worker)}, operator ${usd(start.operator)} -> ${usd(end.operator)}`);
console.log('\nALL LABOR BASE CHECKS PASSED');
process.exit(0);
