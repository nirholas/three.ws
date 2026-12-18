// End-to-end Agent Tab test against the REAL AuthCaptureEscrow v1.1 and USDC
// on a local anvil fork of Base mainnet. Fresh random keys only.
//
//   anvil --fork-url https://base-rpc.publicnode.com --port 8547
//   RPC=http://127.0.0.1:8547 node scripts/agent-tab-fork-test.mjs

import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, http, keccak256, encodeAbiParameters, pad, toHex, parseEther } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import {
	ESCROW, ESCROW_ABI, ERC20_ABI, CHAINS,
	buildPaymentInfo, paymentInfoHash, receiveAuthorizationTypedData, operatorClient,
	serializePaymentInfo, deserializePaymentInfo,
} from '../api/_lib/agent-tab/escrow.js';
import { normalizeCharge, planCaptures, TabExhaustedError, usd } from '../api/_lib/agent-tab/meter.js';

const RPC = process.env.RPC || 'http://127.0.0.1:8547';
const USDC = CHAINS[8453].usdc;
const pub = createPublicClient({ chain: base, transport: http(RPC) });
const rpc = (method, params) => pub.request({ method, params });

const fresh = () => privateKeyToAccount(generatePrivateKey());
const payer = fresh(), operator = fresh(), treasury = fresh(), creatorA = fresh(), creatorB = fresh();

const bal = (a) => pub.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [a] });

// USDC (FiatToken) balances live in mapping slot 9.
async function giveUsdc(to, amount) {
	const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [to, 9n]));
	await rpc('anvil_setStorageAt', [USDC, slot, pad(toHex(amount), { size: 32 })]);
	assert.equal(await bal(to), amount, 'storage write did not land');
}

await rpc('anvil_setBalance', [operator.address, toHex(parseEther('1'))]);
await rpc('anvil_setBalance', [payer.address, toHex(parseEther('1'))]);
await giveUsdc(payer.address, 5_000_000n);   // $5.00
await giveUsdc(operator.address, 1_000_000n); // $1.00 float for refunds

const wallet = createWalletClient({ chain: base, transport: http(RPC), account: operator });
const op = operatorClient({ publicClient: pub, walletClient: wallet, chainId: 8453 });
const now = Number((await pub.getBlock()).timestamp);

// ---------- 1. open: payer signs once, gasless ----------
const pi = buildPaymentInfo({
	chainId: 8453, operator: operator.address, payer: payer.address, receiver: treasury.address,
	maxAmount: 2_000_000n, now, maxFeeBps: 8000,
});
assert.equal(paymentInfoHash(pi, 8453), await pub.readContract({ address: ESCROW, abi: ESCROW_ABI, functionName: 'getHash', args: [pi] }), 'offline hash matches escrow.getHash');
// round-trip through JSON storage form
const pi2 = deserializePaymentInfo(JSON.parse(JSON.stringify(serializePaymentInfo(pi))));
assert.deepEqual(pi2, pi);

const sig = await payer.signTypedData(receiveAuthorizationTypedData(pi, 8453));
const payerEthBefore = await pub.getBalance({ address: payer.address });

const auth = await op.authorize(pi, sig);
console.log('authorize', auth.hash, 'gas', auth.gasUsed);
assert.equal(await bal(payer.address), 3_000_000n, 'payer: $2 held');
let st = await op.state(pi);
assert.equal(st.capturableAmount, 2_000_000n);

// signature cannot be used twice
await assert.rejects(op.authorize(pi, sig), 'replayed authorize must revert');

// ---------- 2. meter: three uses, two creators ----------
const tab = { held: 2_000_000n, captured: 0n, pending: 0n };
const raw = [
	{ amount: 100_000n, creator: creatorA.address, creatorShareBps: 7000, memo: 'chat x10' },
	{ amount: 250_000n, creator: creatorB.address, creatorShareBps: 9500, memo: 'voice 5 min' }, // clamped to 8000
	{ amount: 50_000n, memo: 'platform tts' },
	{ amount: 40_000n, creator: creatorA.address, creatorShareBps: 7000, memo: 'chat x4' },
];
const charges = [];
for (const [i, c] of raw.entries()) {
	const n = normalizeCharge(pi, tab, c);
	tab.pending += n.amount;
	charges.push({ ...n, id: i });
}
assert.equal(charges[1].creatorShareBps, 8000, 'share clamped to payer-signed max');
assert.throws(() => normalizeCharge(pi, tab, { amount: 2_000_000n }), TabExhaustedError);

const plan = planCaptures(pi, charges);
console.log('plan', plan.map((p) => `${usd(p.amount)} fee ${usd(p.feeAmount)} -> ${p.feeReceiver.slice(0, 8)}`));
for (const p of plan) {
	const r = await op.capture(pi, p.amount, p.feeAmount, p.feeReceiver);
	console.log('capture', usd(p.amount), r.hash, 'gas', r.gasUsed);
}
tab.captured += tab.pending; tab.pending = 0n;

assert.equal(await bal(creatorA.address), 98_000n, 'A: 70% of $0.14');
assert.equal(await bal(creatorB.address), 200_000n, 'B: 80% of $0.25 (clamped)');
assert.equal(await bal(treasury.address), 440_000n - 98_000n - 200_000n, 'treasury: the rest');
st = await op.state(pi);
assert.equal(st.capturableAmount, 1_560_000n);
assert.equal(st.refundableAmount, 440_000n);

// fee above the payer-signed max is rejected before sending
await assert.rejects(op.capture(pi, 100_000n, 90_000n, creatorA.address), RangeError);
// capture beyond what is held reverts on chain
await assert.rejects(op.capture(pi, 1_560_001n, 0n));

// ---------- 3. close: void returns the unused ceiling ----------
await op.void(pi);
assert.equal(await bal(payer.address), 3_000_000n + 1_560_000n, 'payer got $1.56 back');
st = await op.state(pi);
assert.equal(st.capturableAmount, 0n);

// ---------- 4. refund from the operator float after payout ----------
await op.refund(pi, 50_000n);
assert.equal(await bal(payer.address), 4_610_000n, 'payer refunded $0.05');
assert.equal(await bal(operator.address), 950_000n, 'operator float paid it');
assert.equal((await op.state(pi)).refundableAmount, 390_000n);

// payer spent no gas at any point
assert.equal(await pub.getBalance({ address: payer.address }), payerEthBefore, 'payer paid no gas');

// ---------- 5. operator disappears: payer reclaims after expiry ----------
const pi3 = buildPaymentInfo({
	chainId: 8453, operator: operator.address, payer: payer.address, receiver: treasury.address,
	maxAmount: 1_000_000n, now: Number((await pub.getBlock()).timestamp), tabSeconds: 3600, maxFeeBps: 8000,
});
await op.authorize(pi3, await payer.signTypedData(receiveAuthorizationTypedData(pi3, 8453)));
const before = await bal(payer.address);
const payerWallet = createWalletClient({ chain: base, transport: http(RPC), account: payer });
const reclaimEarly = payerWallet.writeContract({ address: ESCROW, abi: ESCROW_ABI, functionName: 'reclaim', args: [pi3] });
await assert.rejects(reclaimEarly, 'reclaim before expiry must revert');
await rpc('evm_increaseTime', [3601]);
await rpc('evm_mine', []);
await assert.rejects(op.capture(pi3, 1n), 'operator cannot capture after expiry');
const h = await payerWallet.writeContract({ address: ESCROW, abi: ESCROW_ABI, functionName: 'reclaim', args: [pi3] });
await pub.waitForTransactionReceipt({ hash: h });
assert.equal(await bal(payer.address), before + 1_000_000n, 'payer reclaimed without the operator');

console.log('\nALL AGENT TAB FORK CHECKS PASSED on Base mainnet fork, escrow', ESCROW);
