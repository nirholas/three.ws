// Agent Tab end to end on Base Sepolia (chain 84532), against the same
// AuthCaptureEscrow v1.1 and collector addresses as Base mainnet, with real
// signatures, real blocks and test USDC. docs/agent-tab.md, "Proven on Base Sepolia".
//
//   npm run agent-tab:sepolia
//
// Keys: five fresh keys (operator, payer, treasury, creatorA, creatorB) made
// with generatePrivateKey() on the first run and kept in
// ~/.config/three-ws/agent-tab/sepolia.json (mode 600), so reruns reuse the
// funded accounts. Never anvil or hardhat default accounts.
//
// Funding: the operator needs a little test ETH for gas and a $0.05 USDC float
// for the refund step; the payer needs $1.50 of test USDC ($2.00 with the HTTP
// pass) and no ETH. When a balance is short and CDP_API_KEY_ID and
// CDP_API_KEY_SECRET are set, the script asks the CDP faucet; otherwise it
// prints the addresses to fund and exits 2.
//
// What it proves (the live-chain version of scripts/agent-tab-fork-test.mjs):
//   1. the payer signs once and pays no gas; $1.00 is held; the stored terms
//      hash to escrow.getHash; the same signature is refused a second time;
//   2. four uses become three payouts: creator A 70%, creator B 80% (asked 95%,
//      capped by the signed terms), the treasury the rest; a fee above the
//      signed cap and a payout above what is held are refused;
//   3. void returns the unused $0.56; a $0.05 refund comes from the operator's
//      own USDC after payout;
//   4. a second tab opened for 120 s: the payer cannot reclaim before expiry,
//      the operator cannot capture after it, and the payer reclaims everything
//      without the operator once the chain's clock passes the expiry.
//
// HTTP pass (when API is set): the same open, activate, charge, settle, close
// through server/index.mjs routes, with the payer key signing. The server must
// run with AGENT_TAB_CHAIN_ID=84532 and this file's operator and treasury, and
// both processes need the same non-production DATABASE_URL:
//   API=http://127.0.0.1:5556 DATABASE_URL=<local> \
//     node --import ./scripts/use-local-neon.mjs scripts/agent-tab-sepolia-run.mjs
//
// Local rehearsal: FORK_FUND=1 with RPC pointing at an anvil fork of Base
// Sepolia forges the balances instead of calling the faucet (refused on any
// chain that is not a local anvil node):
//   anvil --fork-url https://sepolia.base.org --port 8548 --block-time 2
//   RPC=http://127.0.0.1:8548 FORK_FUND=1 npm run agent-tab:sepolia
//
// Env: RPC (comma-separated, default the two public Base Sepolia RPCs),
// KEYS (path to the keys file), CDP_API_KEY_ID, CDP_API_KEY_SECRET, API,
// DATABASE_URL, FORK_FUND.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
	BaseError,
	ContractFunctionRevertedError,
	createPublicClient,
	createWalletClient,
	encodeAbiParameters,
	fallback,
	formatEther,
	http,
	keccak256,
	pad,
	parseEther,
	toHex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import {
	CHAINS,
	ERC20_ABI,
	ERC3009_COLLECTOR,
	ESCROW,
	ESCROW_ABI,
	buildPaymentInfo,
	operatorClient,
	paymentInfoHash,
	receiveAuthorizationTypedData,
} from '../api/_lib/agent-tab/escrow.js';
import { TabExhaustedError, normalizeCharge, planCaptures, usd } from '../api/_lib/agent-tab/meter.js';

const CHAIN_ID = 84532;
const CHAIN = CHAINS[CHAIN_ID];
const USDC = CHAIN.usdc;
const EXPLORER = CHAIN.explorer;
const RPCS = (process.env.RPC || 'https://sepolia.base.org,https://base-sepolia-rpc.publicnode.com')
	.split(',')
	.map((s) => s.trim())
	.filter(Boolean);
const KEYS_FILE = process.env.KEYS || join(homedir(), '.config/three-ws/agent-tab/sepolia.json');
const API = (process.env.API || '').replace(/\/$/, '');
const ROLES = ['operator', 'payer', 'treasury', 'creatorA', 'creatorB'];

// What each run needs. The main tab holds $1.00, the reclaim tab $0.50, the
// HTTP pass $0.50; each run spends $0.39 of the payer's USDC and $0.05 of the
// operator's (the refund), plus about 1.2M gas (0.000007 ETH at 0.006 gwei).
const MAIN_TAB = 1_000_000n;
const RECLAIM_TAB = 500_000n;
const HTTP_TAB = 500_000n;
const REFUND = 50_000n;
const NEED = {
	operatorEth: parseEther('0.00005'),
	operatorUsdc: REFUND,
	payerUsdc: MAIN_TAB + RECLAIM_TAB + (API ? HTTP_TAB : 0n),
};
// Gas money the operator gives the payer for the one transaction they send, the reclaim (about 60k gas).
const RECLAIM_GAS_LIMIT = 150_000n;

// ── keys ────────────────────────────────────────────────────────────────────
function loadKeys() {
	if (existsSync(KEYS_FILE)) {
		const saved = JSON.parse(readFileSync(KEYS_FILE, 'utf8'));
		for (const r of ROLES) assert.match(saved[r] || '', /^0x[0-9a-f]{64}$/i, `${KEYS_FILE} is missing ${r}`);
		return saved;
	}
	mkdirSync(dirname(KEYS_FILE), { recursive: true, mode: 0o700 });
	const keys = { note: 'Base Sepolia test keys for scripts/agent-tab-sepolia-run.mjs. Testnet only, never fund on mainnet.' };
	for (const r of ROLES) keys[r] = generatePrivateKey();
	writeFileSync(KEYS_FILE, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 });
	chmodSync(KEYS_FILE, 0o600);
	console.log(`new keys written to ${KEYS_FILE} (mode 600)`);
	return keys;
}

const keys = loadKeys();
const acct = Object.fromEntries(ROLES.map((r) => [r, privateKeyToAccount(keys[r])]));
const { operator, payer, treasury, creatorA, creatorB } = acct;

// ── chain clients: retry, back off, alternate the public RPCs ───────────────
const transport = fallback(
	RPCS.map((url) => http(url, { retryCount: 4, retryDelay: 400, timeout: 30_000 })),
	{ rank: false, retryCount: 3 },
);
const pub = createPublicClient({ chain: baseSepolia, transport, pollingInterval: 1_000 });
const walletOf = (account) => createWalletClient({ chain: baseSepolia, transport, account });
const op = operatorClient({ publicClient: pub, walletClient: walletOf(operator), chainId: CHAIN_ID });
const rpc = (method, params) => pub.request({ method, params });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Retry a read or an idempotent step with backoff (public RPCs throttle and lag). */
async function retry(label, fn, attempts = 6) {
	let last;
	for (let i = 0; i < attempts; i++) {
		try {
			return await fn();
		} catch (err) {
			last = err;
			if (err instanceof assert.AssertionError) throw err;
			await sleep(500 * 2 ** i);
		}
	}
	throw new Error(`${label} failed after ${attempts} attempts: ${last?.shortMessage || last?.message}`);
}

const usdcOf = (a) => retry('balanceOf', () => pub.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [a] }));
const ethOf = (a) => retry('getBalance', () => pub.getBalance({ address: a }));

/** Wait until a balance reaches the expected value (a load-balanced RPC may answer from a node one block behind). */
async function expectUsdc(address, expected, label) {
	let got;
	for (let i = 0; i < 30; i++) {
		got = await usdcOf(address);
		if (got === expected) return;
		await sleep(1_000);
	}
	assert.equal(got, expected, `${label}: expected ${usd(expected)}, chain says ${usd(got)}`);
}

/** The call must be refused by the contract itself (simulated, so nothing is sent and no gas is spent). */
async function expectRevert(label, request) {
	try {
		await pub.simulateContract(request);
	} catch (err) {
		const reverted = err instanceof BaseError && err.walk((e) => e instanceof ContractFunctionRevertedError);
		assert.ok(reverted, `${label}: refused for the wrong reason: ${err.shortMessage || err.message}`);
		const name = reverted.data?.errorName || reverted.reason || 'revert';
		console.log(`  refused as expected: ${label} (${name})`);
		return name;
	}
	assert.fail(`${label}: the escrow accepted a call it must refuse`);
}

const steps = [];
function record(step, r) {
	steps.push({ step, hash: r.hash, gas: r.gasUsed, block: r.blockNumber });
	console.log(`  ${step}: ${EXPLORER}/tx/${r.hash} (gas ${r.gasUsed})`);
}

async function chainNow() {
	return Number((await retry('getBlock', () => pub.getBlock())).timestamp);
}

// ── funding ─────────────────────────────────────────────────────────────────
async function shortfall() {
	const [opEth, opUsdc, payerUsdc] = await Promise.all([ethOf(operator.address), usdcOf(operator.address), usdcOf(payer.address)]);
	return {
		operatorEth: opEth < NEED.operatorEth,
		operatorUsdc: opUsdc < NEED.operatorUsdc,
		payerUsdc: payerUsdc < NEED.payerUsdc,
		have: { opEth, opUsdc, payerUsdc },
	};
}

async function isLocalAnvil() {
	try {
		await rpc('anvil_nodeInfo', []);
		return true;
	} catch {
		return false;
	}
}

/** Local rehearsal only: forge balances on an anvil fork (FiatToken balances live in mapping slot 9). */
async function forkFund() {
	assert.ok(await isLocalAnvil(), 'FORK_FUND=1 only works against a local anvil fork of Base Sepolia');
	const setUsdc = async (to, amount) => {
		const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [to, 9n]));
		await rpc('anvil_setStorageAt', [USDC, slot, pad(toHex(amount), { size: 32 })]);
		assert.equal(await usdcOf(to), amount, 'USDC storage write did not land');
	};
	// anvil prices priority fees at 1 gwei, far above Base Sepolia's, so gas is forged generously.
	await rpc('anvil_setBalance', [operator.address, toHex(parseEther('1'))]);
	if ((await usdcOf(operator.address)) < NEED.operatorUsdc) await setUsdc(operator.address, 1_000_000n);
	if ((await usdcOf(payer.address)) < NEED.payerUsdc) await setUsdc(payer.address, 5_000_000n);
	console.log('fork: balances forged for the rehearsal');
}

async function faucetFund(s) {
	const { CdpClient } = await import('@coinbase/cdp-sdk');
	const cdp = new CdpClient({ apiKeyId: process.env.CDP_API_KEY_ID, apiKeySecret: process.env.CDP_API_KEY_SECRET });
	const ask = async (address, token) => {
		const r = await cdp.evm.requestFaucet({ address, network: 'base-sepolia', token });
		console.log(`faucet ${token} -> ${address}: ${EXPLORER}/tx/${r.transactionHash}`);
		await pub.waitForTransactionReceipt({ hash: r.transactionHash });
	};
	try {
		if (s.operatorEth) await ask(operator.address, 'eth');
		if (s.operatorUsdc) await ask(operator.address, 'usdc');
		// The USDC faucet pays $1 a claim.
		for (let i = 0; i < 4 && (await usdcOf(payer.address)) < NEED.payerUsdc; i++) await ask(payer.address, 'usdc');
	} catch (err) {
		console.log(`CDP faucet refused: ${err?.message || err}`);
	}
}

async function fund() {
	let s = await shortfall();
	const short = () => s.operatorEth || s.operatorUsdc || s.payerUsdc;
	if (process.env.FORK_FUND === '1') {
		await forkFund();
		s = await shortfall();
	}
	if (short() && process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET) {
		await faucetFund(s);
		s = await shortfall();
	}
	if (!short()) return;
	console.log('\nBase Sepolia funds needed before this run can start (testnet only):');
	if (s.operatorEth) console.log(`  operator ${operator.address}: test ETH for gas (at least ${formatEther(NEED.operatorEth)}; one faucet claim is plenty)`);
	if (s.operatorUsdc) console.log(`  operator ${operator.address}: ${usd(NEED.operatorUsdc)} or more test USDC (refund float)`);
	if (s.payerUsdc) console.log(`  payer    ${payer.address}: ${usd(NEED.payerUsdc)} or more test USDC (has ${usd(s.have.payerUsdc)})`);
	console.log('Fund them from https://portal.cdp.coinbase.com/products/faucet or https://faucet.circle.com (Base Sepolia),');
	console.log('or set CDP_API_KEY_ID and CDP_API_KEY_SECRET so this script asks the CDP faucet. Then: npm run agent-tab:sepolia');
	process.exit(2);
}

// ── run ─────────────────────────────────────────────────────────────────────
assert.equal(await retry('getChainId', () => pub.getChainId()), CHAIN_ID, `RPC ${RPCS.join(', ')} is not Base Sepolia (84532)`);
const code = await retry('getCode', () => pub.getCode({ address: ESCROW }));
assert.ok(code && code !== '0x', `no escrow bytecode at ${ESCROW} on Base Sepolia`);

console.log(`Agent Tab on Base Sepolia, escrow ${ESCROW}, USDC ${USDC}`);
for (const r of ROLES) console.log(`  ${r.padEnd(9)} ${acct[r].address}`);
await fund();

const firstBlock = await retry('getBlockNumber', () => pub.getBlockNumber());
const payerEth0 = await ethOf(payer.address);
const payerNonce0 = await retry('getTransactionCount', () => pub.getTransactionCount({ address: payer.address }));
const start = {
	payer: await usdcOf(payer.address),
	operator: await usdcOf(operator.address),
	treasury: await usdcOf(treasury.address),
	creatorA: await usdcOf(creatorA.address),
	creatorB: await usdcOf(creatorB.address),
};
console.log(`start at block ${firstBlock}: payer ${usd(start.payer)}, operator float ${usd(start.operator)}, operator gas ${formatEther(await ethOf(operator.address))} ETH`);

// 0. The reclaim tab goes first so its 120 s run out while the main flow runs.
console.log('\n0. reclaim tab: $0.50 for 120 s');
const piR = buildPaymentInfo({
	chainId: CHAIN_ID,
	operator: operator.address,
	payer: payer.address,
	receiver: treasury.address,
	maxAmount: RECLAIM_TAB,
	now: await chainNow(),
	signWindowSeconds: 60,
	tabSeconds: 120,
	maxFeeBps: 8000,
});
record('authorize (reclaim tab)', await op.authorize(piR, await payer.signTypedData(receiveAuthorizationTypedData(piR, CHAIN_ID))));
await expectUsdc(payer.address, start.payer - RECLAIM_TAB, 'payer after the reclaim tab is held');
await expectRevert('payer reclaim before expiry', { account: payer.address, address: ESCROW, abi: ESCROW_ABI, functionName: 'reclaim', args: [piR] });

// 1. Main tab: sign once, gasless, $1.00 held.
console.log('\n1. main tab: $1.00, signed once');
const pi = buildPaymentInfo({
	chainId: CHAIN_ID,
	operator: operator.address,
	payer: payer.address,
	receiver: treasury.address,
	maxAmount: MAIN_TAB,
	now: await chainNow(),
	maxFeeBps: 8000,
});
assert.equal(
	paymentInfoHash(pi, CHAIN_ID),
	await retry('getHash', () => pub.readContract({ address: ESCROW, abi: ESCROW_ABI, functionName: 'getHash', args: [pi] })),
	'offline hash equals escrow.getHash on Base Sepolia',
);
const sig = await payer.signTypedData(receiveAuthorizationTypedData(pi, CHAIN_ID));
record('authorize', await op.authorize(pi, sig));
const afterHold = start.payer - RECLAIM_TAB - MAIN_TAB;
await expectUsdc(payer.address, afterHold, 'payer after $1.00 is held');
let st = await retry('paymentState', () => op.state(pi));
assert.equal(st.capturableAmount, MAIN_TAB, 'escrow holds $1.00');
await expectRevert('the same signature a second time', {
	account: operator.address,
	address: ESCROW,
	abi: ESCROW_ABI,
	functionName: 'authorize',
	args: [pi, MAIN_TAB, ERC3009_COLLECTOR, sig],
});

// 2. Four uses, two creators, three payouts.
console.log('\n2. four uses, three payouts');
const tab = { held: MAIN_TAB, captured: 0n, pending: 0n };
const raw = [
	{ amount: 100_000n, creator: creatorA.address, creatorShareBps: 7000, memo: 'chat x10' },
	{ amount: 250_000n, creator: creatorB.address, creatorShareBps: 9500, memo: 'voice 5 min' },
	{ amount: 50_000n, memo: 'platform tts' },
	{ amount: 40_000n, creator: creatorA.address, creatorShareBps: 7000, memo: 'chat x4' },
];
const charges = raw.map((c, i) => {
	const n = normalizeCharge(pi, tab, c);
	tab.pending += n.amount;
	return { ...n, id: i };
});
assert.equal(charges[1].creatorShareBps, 8000, 'creator B share capped at the 80% the payer signed');
assert.throws(() => normalizeCharge(pi, tab, { amount: MAIN_TAB }), TabExhaustedError, 'a use larger than what is left is refused');
const plan = planCaptures(pi, charges);
assert.equal(plan.length, 3);
for (const p of plan) {
	const who = p.feeReceiver === creatorA.address ? 'creator A' : p.feeReceiver === creatorB.address ? 'creator B' : 'platform only';
	record(`capture ${usd(p.amount)} (${who} fee ${usd(p.feeAmount)})`, await op.capture(pi, p.amount, p.feeAmount, p.feeReceiver));
}
await expectUsdc(creatorA.address, start.creatorA + 98_000n, 'creator A: 70% of $0.14');
await expectUsdc(creatorB.address, start.creatorB + 200_000n, 'creator B: 80% of $0.25');
await expectUsdc(treasury.address, start.treasury + 440_000n - 98_000n - 200_000n, 'treasury: the rest');
st = await retry('paymentState', () => op.state(pi));
assert.equal(st.capturableAmount, MAIN_TAB - 440_000n, 'escrow still holds $0.56');
assert.equal(st.refundableAmount, 440_000n);
await assert.rejects(op.capture(pi, 100_000n, 90_000n, creatorA.address), RangeError, 'a fee above the signed cap is refused before sending');
await expectRevert('a payout above what is held', {
	account: operator.address,
	address: ESCROW,
	abi: ESCROW_ABI,
	functionName: 'capture',
	args: [pi, MAIN_TAB - 440_000n + 1n, 0n, '0x0000000000000000000000000000000000000000'],
});

// 3. Close: void the rest; then a refund from the operator's own float.
console.log('\n3. close and refund');
record('void (returns $0.56)', await op.void(pi));
await expectUsdc(payer.address, afterHold + 560_000n, 'payer got $0.56 back');
st = await retry('paymentState', () => op.state(pi));
assert.equal(st.capturableAmount, 0n);
const refund = await op.refund(pi, REFUND);
record('refund $0.05 from the operator float', refund);
await expectUsdc(payer.address, afterHold + 560_000n + REFUND, 'payer refunded $0.05');
await expectUsdc(operator.address, start.operator - REFUND, 'operator float paid the refund');
assert.equal((await retry('paymentState', () => op.state(pi))).refundableAmount, 440_000n - REFUND);
assert.equal(await ethOf(payer.address), payerEth0, 'payer paid no gas');
assert.equal(await retry('getTransactionCount', () => pub.getTransactionCount({ address: payer.address })), payerNonce0, 'payer sent no transaction');

// 4. HTTP pass through the real routes.
let httpSummary = null;
if (API) httpSummary = await httpPass();

// 5. Reclaim once the chain's clock passes the reclaim tab's expiry.
console.log('\n5. reclaim after expiry, without the operator');
if (await isLocalAnvil()) {
	// A local fork's clock only moves when told to; a live chain's moves on its own.
	const behind = piR.authorizationExpiry - (await chainNow());
	if (behind > 0) await rpc('evm_increaseTime', [behind + 1]);
	await rpc('evm_mine', []);
}
let lastSaid = 0;
for (let now = await chainNow(); now < piR.authorizationExpiry; now = await chainNow()) {
	if (Date.now() - lastSaid > 30_000) {
		console.log(`  waiting for block time ${piR.authorizationExpiry} (chain says ${now}, ${piR.authorizationExpiry - now} s to go)`);
		lastSaid = Date.now();
	}
	await sleep(3_000);
}
await expectRevert('operator capture after expiry', {
	account: operator.address,
	address: ESCROW,
	abi: ESCROW_ABI,
	functionName: 'capture',
	args: [piR, 1n, 0n, '0x0000000000000000000000000000000000000000'],
});
// The payer never needs gas for a tab; only this self-service reclaim is a transaction they send.
const reclaimGas = (await retry('estimateFeesPerGas', () => pub.estimateFeesPerGas())).maxFeePerGas * RECLAIM_GAS_LIMIT;
const payerGas = await ethOf(payer.address);
if (payerGas < reclaimGas) {
	const hash = await walletOf(operator).sendTransaction({ to: payer.address, value: reclaimGas - payerGas });
	const r = await pub.waitForTransactionReceipt({ hash });
	record('operator sends the payer gas for the reclaim', { hash, gasUsed: r.gasUsed, blockNumber: r.blockNumber });
}
const beforeReclaim = await usdcOf(payer.address);
const reclaimHash = await walletOf(payer).writeContract({ address: ESCROW, abi: ESCROW_ABI, functionName: 'reclaim', args: [piR] });
const reclaimReceipt = await pub.waitForTransactionReceipt({ hash: reclaimHash });
assert.equal(reclaimReceipt.status, 'success', 'reclaim reverted');
record('reclaim by the payer (returns $0.50)', { hash: reclaimHash, gasUsed: reclaimReceipt.gasUsed, blockNumber: reclaimReceipt.blockNumber });
await expectUsdc(payer.address, beforeReclaim + RECLAIM_TAB, 'payer reclaimed $0.50 without the operator');

// ── summary ─────────────────────────────────────────────────────────────────
const lastBlock = steps.reduce((m, s) => (s.block > m ? s.block : m), firstBlock);
const end = { payer: await usdcOf(payer.address), treasury: await usdcOf(treasury.address) };
const onFork = await isLocalAnvil();
console.log(`\nblocks ${firstBlock} to ${lastBlock} on ${onFork ? 'a local fork of Base Sepolia (these hashes exist only on the fork, not on Basescan)' : 'Base Sepolia'}`);
console.log('| step | tx | gas |\n|---|---|---|');
for (const s of steps) console.log(`| ${s.step} | ${EXPLORER}/tx/${s.hash} | ${s.gas} |`);
console.log(`\npayer ${usd(start.payer)} -> ${usd(end.payer)} (spent ${usd(start.payer - end.payer)}: $0.44 used, $0.05 refunded${httpSummary ? `, ${httpSummary.used} on the HTTP pass` : ''})`);
console.log(`treasury +${usd(end.treasury - start.treasury)}, creator A +${usd((await usdcOf(creatorA.address)) - start.creatorA)}, creator B +${usd((await usdcOf(creatorB.address)) - start.creatorB)}`);
console.log(`\nAGENT TAB BASE SEPOLIA RUN PASSED${onFork ? ' (local fork rehearsal)' : ''}`);
process.exit(0);

/**
 * Open, activate, charge, settle and close through server/index.mjs, the
 * payer key signing what /api/tab/open returns. Charges go in-process through
 * chargeTab (no public route charges a tab; the billing hook does that).
 */
async function httpPass() {
	console.log(`\n4. HTTP pass through ${API}`);
	const url = process.env.DATABASE_URL || '';
	assert.ok(/@(127\.0\.0\.1|localhost)[:/]/.test(url), 'the HTTP pass needs a local, non-production DATABASE_URL');
	const { sql } = await import('../api/_lib/db.js');
	const { chargeTab } = await import('../api/_lib/agent-tab/service.js');
	const call = async (method, path, { body, headers = {} } = {}) => {
		const res = await fetch(`${API}${path}`, {
			method,
			headers: { 'content-type': 'application/json', ...headers },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		const json = await res.json().catch(() => null);
		console.log(`  ${method} ${path} -> ${res.status}`);
		return { status: res.status, json };
	};

	// A test owner and agent in the local database, with a 20% markup paid to creator A.
	const [owner] = await sql`
		insert into users (email, is_test) values ('agent-tab-sepolia-run@example.invalid', true)
		on conflict (email) do update set updated_at = now()
		returning id
	`;
	const agentId = randomUUID();
	await sql`
		insert into agent_identities (id, user_id, name, meta)
		values (${agentId}, ${owner.id}, 'Agent Tab Sepolia run', ${JSON.stringify({ tab: { markup_bps: 2000, payout_address: creatorA.address } })}::jsonb)
	`;
	const before = { payer: await usdcOf(payer.address), treasury: await usdcOf(treasury.address), creatorA: await usdcOf(creatorA.address) };

	const opened = await call('POST', '/api/tab/open', { body: { agent_id: agentId, payer: payer.address, max_usd: Number(HTTP_TAB) / 1e6 } });
	assert.equal(opened.status, 201, JSON.stringify(opened.json));
	const { tab: t, typed_data: td, token } = opened.json;
	assert.equal(t.operator, operator.address, 'the server runs with this file\'s operator key');
	assert.equal(t.receiver, treasury.address, 'the server pays this file\'s treasury');
	assert.equal(t.chain_id, CHAIN_ID);
	assert.equal(t.markup_bps, 2000);
	const header = { 'x-agent-tab': `${t.id}.${token}` };
	const message = { ...td.message, value: BigInt(td.message.value), validAfter: BigInt(td.message.validAfter), validBefore: BigInt(td.message.validBefore) };

	const forged = await privateKeyToAccount(generatePrivateKey()).signTypedData({ ...td, message });
	const refused = await call('POST', '/api/tab/activate', { body: { tab_id: t.id, signature: forged } });
	assert.equal(refused.json?.error, 'bad_signature', 'a signature from another wallet is refused');
	const activated = await call('POST', '/api/tab/activate', { body: { tab_id: t.id, signature: await payer.signTypedData({ ...td, message }) } });
	assert.equal(activated.status, 200, JSON.stringify(activated.json));
	assert.equal(activated.json.tab.status, 'active');
	record('HTTP authorize', { hash: activated.json.tab.authorize_tx, gasUsed: (await pub.getTransactionReceipt({ hash: activated.json.tab.authorize_tx })).gasUsed, blockNumber: 0n });
	await expectUsdc(payer.address, before.payer - HTTP_TAB, 'payer after the HTTP tab is held');

	// Two uses at a 20% owner markup (the owner's share of each charge is 16.66%), one platform-only.
	const ownerShare = Math.floor((2000 * 10_000) / 12_000);
	await chargeTab({ tabId: t.id, amountUnits: 120_000n, creator: creatorA.address, creatorShareBps: ownerShare, memo: 'chat', callId: `sepolia-${t.id}-1` });
	await chargeTab({ tabId: t.id, amountUnits: 60_000n, creator: creatorA.address, creatorShareBps: ownerShare, memo: 'chat', callId: `sepolia-${t.id}-2` });
	await chargeTab({ tabId: t.id, amountUnits: 30_000n, memo: 'platform tts', callId: `sepolia-${t.id}-3` });
	const read = await call('GET', `/api/tab/${t.id}`, { headers: header });
	assert.equal(read.status, 200);
	assert.equal(read.json.pending_usd, '$0.21');

	const settled = await call('POST', `/api/tab/${t.id}/settle`, { headers: header });
	if (settled.status !== 404) {
		assert.equal(settled.status, 200, JSON.stringify(settled.json));
		for (const c of settled.json.captures) record(`HTTP capture ${usd(BigInt(c.amount_units))}`, { hash: c.tx, gasUsed: (await pub.getTransactionReceipt({ hash: c.tx })).gasUsed, blockNumber: 0n });
	}
	const closed = await call('POST', `/api/tab/${t.id}/close`, { headers: header });
	assert.equal(closed.status, 200, JSON.stringify(closed.json));
	assert.equal(closed.json.tab.status, 'closed');
	for (const c of closed.json.captures) record(`HTTP capture ${usd(BigInt(c.amount_units))}`, { hash: c.tx, gasUsed: (await pub.getTransactionReceipt({ hash: c.tx })).gasUsed, blockNumber: 0n });
	record('HTTP void', { hash: closed.json.void_tx, gasUsed: (await pub.getTransactionReceipt({ hash: closed.json.void_tx })).gasUsed, blockNumber: 0n });

	const ownerFee = (120_000n * BigInt(ownerShare)) / 10_000n + (60_000n * BigInt(ownerShare)) / 10_000n;
	await expectUsdc(payer.address, before.payer - 210_000n, 'payer paid exactly the $0.21 used');
	await expectUsdc(creatorA.address, before.creatorA + ownerFee, 'owner markup reached the payout address');
	await expectUsdc(treasury.address, before.treasury + 210_000n - ownerFee, 'treasury got the rest');
	const [hasCollected, capturable] = await pub.readContract({ address: ESCROW, abi: ESCROW_ABI, functionName: 'paymentState', args: [t.payment_hash] });
	assert.ok(hasCollected);
	assert.equal(capturable, 0n, 'escrow holds nothing for the HTTP tab');
	return { used: '$0.21' };
}
