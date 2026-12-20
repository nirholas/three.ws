// Conditional payments. The signing vectors are base/base's own; the chain below is a small
// in-memory stand-in for a Base node, so these run offline. The real-network run is
// scripts/buy-ahead-sepolia.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeFunctionData, keccak256, parseTransaction, recoverTypedDataAddress, serializeSignature } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
	CHAINS, ConditionalError, USDC_BALANCE_MASK, balanceIs, blockIs, canonicalPredicates, chain, checkBatch, holdUntil, lastBlock,
	nonceIs, prepareUsdcTransfer, sendWithValidity, signValidity, storageIs, toWire, usdcBalanceAtLeast, usdcBalanceSlot, validitySigningHash, validityTypedData,
} from '../src/conditional.js';
import { createBuyAhead } from '../src/buyahead.js';
import { createAssistant } from '../src/assistant.js';
import { parseCommand } from '../src/commands.js';

const rep = (byte) => `0x${byte.repeat(20)}`;
const H44 = `0x${'44'.repeat(32)}`;
const catalog = JSON.parse(readFileSync(new URL('../../coinbase-checkout-agent/catalog.json', import.meta.url)));

/* ---------- encoding, against base/base f941c239d7c7 ---------- */

// validity_authorization.rs `predicates()`: balance, storage, block, flashblock index.
const upstreamPredicates = () => [
	balanceIs(rep('22'), '>', 10n),
	storageIs(rep('33'), 7n, '=', 1n, 255n),
	blockIs('<=', 100n),
	{ type: 'flashblock_index', op: '<=', value: 3n },
];

test('EIP-712 digest matches base/base eip712_digest_matches_independently_encoded_vector', () => {
	assert.equal(
		validitySigningHash({ chainId: 8453, transactionHash: H44, predicates: upstreamPredicates() }),
		'0xccc8fc76b39e370a65b7e6c377ad2f7a00d309b80f5e100cf119b03f41de294d',
	);
});

test('EIP-712 digest matches base/base nonce_digest_matches_independently_encoded_vector', () => {
	assert.equal(
		validitySigningHash({ chainId: 8453, transactionHash: H44, predicates: [nonceIs(rep('44'), '=', 7n)] }),
		'0x021385c3ddaed95323b4f834b255046fb76b8a315ea935efaec986ae00d2ffec',
	);
});

test('signing ignores predicate order but not duplicates, the chain, or any field', () => {
	const base = upstreamPredicates();
	const digest = (predicates, chainId = 8453, hash = H44) => validitySigningHash({ chainId, transactionHash: hash, predicates });
	const want = digest(base);
	assert.equal(digest([...base].reverse()), want);
	assert.notEqual(digest([...base, base[0]]), want);
	assert.notEqual(digest(base, 84532), want);
	assert.notEqual(digest(base, 8453, `0x${'45'.repeat(32)}`), want);
	assert.notEqual(digest([balanceIs(rep('22'), '>=', 10n), ...base.slice(1)]), want);
	assert.notEqual(digest([storageIs(rep('33'), 7n, '=', 1n), ...base.slice(0, 1), ...base.slice(2)]), want, 'an omitted mask is all ones, not 255');
	const sorted = canonicalPredicates(base);
	assert.deepEqual(sorted.map((p) => p.kind).sort(), [0, 1, 2, 3]);
	assert.deepEqual(canonicalPredicates([...base].reverse()), sorted);
});

test('a signature recovers to the sender, in the shape Base reads', async () => {
	const account = privateKeyToAccount(generatePrivateKey());
	const args = { chainId: 84532, transactionHash: H44, predicates: [blockIs('<=', 5n), nonceIs(account.address, '=', 0n)] };
	const sig = await signValidity(account, args);
	assert.deepEqual(Object.keys(sig), ['r', 's', 'yParity']);
	assert.match(sig.yParity, /^0x[01]$/);
	const signature = serializeSignature({ r: sig.r, s: sig.s, yParity: Number(sig.yParity) });
	assert.equal(await recoverTypedDataAddress({ ...validityTypedData(args), signature }), account.address);
	assert.ok(BigInt(sig.s) <= 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n, 'low s, which Base requires');
});

test('wire JSON matches the shapes in validity.rs and rpc.rs tests', () => {
	assert.deepEqual(toWire(storageIs(rep('11'), 7n, '=', 0x12abn)), {
		type: 'storage',
		params: { address: '0x1111111111111111111111111111111111111111', slot: '0x7', mask: `0x${'f'.repeat(64)}`, op: '=', value: '0x12ab' },
	});
	assert.deepEqual(toWire(balanceIs(rep('11'), '>=', 1n)), { type: 'balance', params: { address: '0x1111111111111111111111111111111111111111', op: '>=', value: '0x1' } });
	assert.deepEqual(toWire(blockIs('<=', 100n)), { type: 'block_number', params: { op: '<=', value: '0x64' } });
	assert.deepEqual(toWire(nonceIs(rep('44'), '=', 7n)).params, { address: '0x4444444444444444444444444444444444444444', op: '=', value: '0x7' });
});

test('predicates refuse what a node would refuse', () => {
	assert.throws(() => storageIs(rep('11'), 1n, '=', 0x100n, 0xffn), /outside its mask/);
	assert.throws(() => blockIs('~', 1n), /Unknown operator/);
	assert.throws(() => blockIs('<=', -1n), /uint256/);
	assert.throws(() => checkBatch([], {}), /At least one/);
	assert.throws(() => checkBatch([nonceIs(rep('11'), '=', 1n)], {}), /upper bound/);
	assert.throws(() => checkBatch([blockIs('>', 10n)], {}), /upper bound/, 'a lower bound is not an expiry');
	assert.throws(() => checkBatch([blockIs('<=', 9n)], { nextBlock: 10n }), /already been built/);
	assert.throws(() => checkBatch([blockIs('<=', 400n)], { nextBlock: 10n, maxBlocks: 300n }), /60 seconds/);
	assert.equal(checkBatch([blockIs('<=', 10n)], { nextBlock: 10n, maxBlocks: 300n }), 10n, 'the block being built still counts');
	assert.throws(() => checkBatch(Array.from({ length: 65 }, () => blockIs('<=', 1n)), {}), /At most 64/);
	assert.equal(lastBlock([blockIs('<', 10n), blockIs('<=', 12n), blockIs('>', 2n)]), 9n);
	assert.equal(lastBlock([blockIs('=', 7n)]), 7n);
	assert.equal(lastBlock([blockIs('!=', 7n)]), null);
});

test('USDC balance condition reads slot 9 with the blacklist bit masked off', () => {
	const holder = rep('ab');
	const p = usdcBalanceAtLeast(holder, 250_000n);
	assert.equal(p.address, CHAINS[84532].usdc);
	assert.equal(p.mask, USDC_BALANCE_MASK);
	assert.equal(p.mask >> 255n, 0n);
	assert.equal(p.op, '>=');
	assert.equal(p.slot, BigInt(keccak256(`0x${'0'.repeat(24)}${'ab'.repeat(20)}${'0'.repeat(63)}9`)));
	assert.equal(usdcBalanceSlot(holder), p.slot);
});

test('Base mainnet is refused until it enforces signed conditions', () => {
	assert.throws(() => chain(8453), (err) => err instanceof ConditionalError && /does not enforce/.test(err.message));
	assert.throws(() => usdcBalanceAtLeast(rep('11'), 1n, 8453), /does not enforce/);
	assert.throws(() => chain(1), /not supported/);
});

/* ---------- a Base node in memory ---------- */

/**
 * Enough of a Base node for holdUntil: blocks advance as time does, a held transaction lands in
 * the first block where every condition holds, and an expired one is dropped a block later.
 */
function standInChain({ blockMs = 200 } = {}) {
	let clock = 0;
	const usdc = CHAINS[84532].usdc;
	const storage = new Map();
	const nonces = new Map();
	const receipts = new Map();
	let held = null;
	const log = [];
	const head = () => BigInt(Math.floor(clock / blockMs)) + 1000n;
	let built = head();

	const holds = (p, block) => {
		const ops = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '=': (a, b) => a === b, '!=': (a, b) => a !== b, '>': (a, b) => a > b, '>=': (a, b) => a >= b };
		if (p.type === 'block_number') return ops[p.params.op](block, BigInt(p.params.value));
		if (p.type === 'storage') return ops[p.params.op]((storage.get(`${p.params.address}:${BigInt(p.params.slot)}`) ?? 0n) & BigInt(p.params.mask), BigInt(p.params.value));
		if (p.type === 'nonce') return ops[p.params.op](BigInt(nonces.get(p.params.address) ?? 0), BigInt(p.params.value));
		return false;
	};
	const build = () => {
		while (built < head()) {
			built++;
			if (!held) continue;
			if (held.validity.every((p) => holds(p, built))) {
				receipts.set(held.hash, { status: held.reverts ? '0x0' : '0x1', blockNumber: `0x${built.toString(16)}` });
				log.push(`landed ${built}`);
				held = null;
			} else if (built > held.bound + 1n) {
				log.push(`dropped ${built}`);
				held = null;
			}
		}
	};
	const rpc = async (method, params = []) => {
		build();
		switch (method) {
			case 'eth_blockNumber':
				return `0x${head().toString(16)}`;
			case 'eth_getBlockByNumber': {
				const n = params[0] === 'latest' ? head() : BigInt(params[0]);
				return { number: `0x${n.toString(16)}`, timestamp: `0x${((n * BigInt(blockMs)) / 1000n).toString(16)}`, baseFeePerGas: '0x100' };
			}
			case 'eth_getTransactionCount':
				return '0x0';
			case 'eth_maxPriorityFeePerGas':
				return '0x10';
			case 'eth_getTransactionReceipt':
				return receipts.get(params[0]) ?? null;
			case 'base_sendRawTransactionValidity': {
				const [raw, { validity, validity_signature: sig }] = params;
				const hash = keccak256(raw);
				if (held) throw new Error(held.hash === hash ? 'already known' : 'replacement transaction underpriced');
				const bound = lastBlock(validity.map((p) => ({ type: p.type, op: p.params.op, value: BigInt(p.params.value) })));
				held = { hash, validity, bound, sig, reverts: false };
				log.push(`held ${hash.slice(0, 10)} through ${bound}`);
				return hash;
			}
			case 'eth_sendRawTransaction':
				log.push('replacement');
				return keccak256(params[0]);
			default:
				throw new Error(`stand-in does not know ${method}`);
		}
	};
	return {
		rpc,
		log,
		now: () => clock,
		wait: async (ms) => {
			clock += ms;
			build();
		},
		advance: (ms) => (clock += ms),
		setUsdc: (holder, units) => storage.set(`${usdc}:${usdcBalanceSlot(holder)}`, units),
		head,
		held: () => held,
	};
}

test('a held payment waits through several windows and lands only once the USDC arrives', async () => {
	const chainSim = standInChain();
	const account = privateKeyToAccount(generatePrivateKey());
	const to = privateKeyToAccount(generatePrivateKey()).address;
	const payment = await prepareUsdcTransfer({ account, rpc: chainSim.rpc, chainId: 84532, to, units: 250_000n });
	const tx = parseTransaction((await payment.sign(0)).raw);
	assert.equal(tx.to.toLowerCase(), CHAINS[84532].usdc.toLowerCase());
	assert.deepEqual(decodeFunctionData({ abi: [{ type: 'function', name: 'transfer', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] }], data: tx.data }).args, [to, 250_000n]);

	const statuses = [];
	const hold = holdUntil({
		rpc: chainSim.rpc,
		account,
		chainId: 84532,
		payment,
		condition: [usdcBalanceAtLeast(account.address, 250_000n)],
		deadline: 10 * 60_000,
		now: chainSim.now,
		wait: async (ms) => {
			await chainSim.wait(ms);
			if (chainSim.now() >= 130_000 && chainSim.now() < 130_000 + ms) chainSim.setUsdc(account.address, 250_000n);
		},
		onChange: (s) => statuses.push(s.status),
	});
	const end = await hold.done;
	assert.equal(end.status, 'landed');
	assert.equal(end.windows, 3, 'two windows of 50 seconds passed before the money came');
	assert.ok(BigInt(end.block) >= 1000n + 130_000n / 200n, 'not before the money arrived');
	assert.equal(chainSim.log.filter((l) => l.startsWith('held')).length, 3);
	assert.equal(statuses.at(-1), 'landed');
	const copies = await Promise.all(hold.hashes().map((_, i) => payment.sign(i)));
	assert.equal(new Set(copies.map((c) => c.hash)).size, 3, 'each window has its own hash');
	assert.deepEqual(new Set(copies.map((c) => parseTransaction(c.raw).nonce)).size, 1, 'one nonce, so only one copy can land');
	assert.equal(end.hash, copies[2].hash);
	const held = chainSim.log.find((l) => l.startsWith('held'));
	assert.match(held, /through \d+/);
});

test('every window carries a fresh sender signature over its own conditions', async () => {
	const chainSim = standInChain();
	const account = privateKeyToAccount(generatePrivateKey());
	const payment = await prepareUsdcTransfer({ account, rpc: chainSim.rpc, chainId: 84532, to: rep('12'), units: 1n });
	const seen = [];
	const rpc = async (method, params) => {
		if (method === 'base_sendRawTransactionValidity') seen.push(params[1]);
		return chainSim.rpc(method, params);
	};
	const hold = holdUntil({ rpc, account, chainId: 84532, payment, condition: [usdcBalanceAtLeast(account.address, 1n)], deadline: 90_000, now: chainSim.now, wait: chainSim.wait });
	const end = await hold.done;
	assert.equal(end.status, 'expired');
	assert.equal(seen.length, 2);
	for (const [i, options] of seen.entries()) {
		const hash = hold.hashes()[i];
		const predicates = options.validity.map((p) => (p.type === 'storage'
			? storageIs(p.params.address, BigInt(p.params.slot), p.params.op, BigInt(p.params.value), BigInt(p.params.mask))
			: blockIs(p.params.op, BigInt(p.params.value))));
		const signature = serializeSignature({ r: options.validity_signature.r, s: options.validity_signature.s, yParity: Number(options.validity_signature.yParity) });
		assert.equal(await recoverTypedDataAddress({ ...validityTypedData({ chainId: 84532, transactionHash: hash, predicates }), signature }), account.address);
		const bound = lastBlock(predicates);
		assert.ok(bound > 0n);
	}
	assert.notDeepEqual(seen[0].validity_signature, seen[1].validity_signature);
});

test('a window too long for Base is never sent', async () => {
	const chainSim = standInChain();
	const account = privateKeyToAccount(generatePrivateKey());
	assert.throws(() => holdUntil({ rpc: chainSim.rpc, account, chainId: 84532, payment: null, condition: [], deadline: 0, windowSeconds: 61 }), /at most 60/);
});

test('sendWithValidity posts positional params with a signature only when given', async () => {
	const calls = [];
	const rpc = async (method, params) => calls.push({ method, params });
	await sendWithValidity(rpc, '0x02', [blockIs('<=', 1n)]);
	await sendWithValidity(rpc, '0x02', [blockIs('<=', 1n)], { r: '0x1', s: '0x2', yParity: '0x0' });
	assert.equal(calls[0].method, 'base_sendRawTransactionValidity');
	assert.deepEqual(calls[0].params, ['0x02', { validity: [{ type: 'block_number', params: { op: '<=', value: '0x1' } }] }]);
	assert.deepEqual(calls[1].params[1].validity_signature, { r: '0x1', s: '0x2', yParity: '0x0' });
});

/* ---------- the watch: by voice, then confirm, then the dial ---------- */

const words = [
	['Buy a bag of coffee beans when my USDC arrives', { type: 'buy_when', sku: 'beans', quantity: 1, cents: null, note: null, thresholdCents: null }],
	['buy two croissants when my usdc arrives', { type: 'buy_when', sku: 'croissant', quantity: 2, cents: null, note: null, thresholdCents: null }],
	['buy a bike pump for 12 dollars when my usdc arrives', { type: 'buy_when', sku: null, quantity: 1, cents: 1200, note: 'Bike pump', thresholdCents: null }],
	['order a cold brew once I have $7.50', { type: 'buy_when', sku: 'cold-brew', quantity: 1, cents: null, note: null, thresholdCents: 750 }],
	['confirm', { type: 'confirm' }],
	['cancel the order', { type: 'cancel' }],
];
for (const [text, want] of words) test(`hears "${text}"`, () => assert.deepEqual(parseCommand(text, catalog), want));

function watch(chainSim, overrides = {}) {
	const account = privateKeyToAccount(generatePrivateKey());
	const config = { account, payTo: '0x00000000000000000000000000000000000Dead0'.replace('Dead0', 'dEaD0'), maxCents: 2500, waitMs: 5 * 60_000, rpcUrls: ['http://stand-in'], ...overrides };
	const fetchFn = async (_url, init) => {
		const { id, method, params } = JSON.parse(init.body);
		try {
			return Response.json({ jsonrpc: '2.0', id, result: await chainSim.rpc(method, params) });
		} catch (err) {
			return Response.json({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message } });
		}
	};
	const buyAhead = createBuyAhead({ config, fetchFn, now: chainSim.now, wait: chainSim.wait, pollMs: 1000 });
	const shop = { catalog };
	return { account, buyAhead, ask: createAssistant({ shop, activity: null, topups: null, buyAhead }) };
}

test('by voice: propose, nothing signed, then confirm and watch it land', async () => {
	const chainSim = standInChain();
	const { account, buyAhead, ask } = watch(chainSim);
	const first = await ask({ text: 'buy a bag of coffee beans when my usdc arrives' });
	assert.equal(first.show, 'ahead');
	assert.equal(first.ahead.status, 'confirm');
	assert.equal(first.ahead.amount, '18.00');
	assert.equal(first.ahead.network, 'Base Sepolia');
	assert.match(first.say, /Pay \$18\.00 for Bag of house beans on Base Sepolia when your USDC reaches \$18\.00\?/);
	assert.equal(chainSim.log.length, 0, 'nothing is sent before the owner confirms');

	chainSim.setUsdc(account.address, 18_000_000n);
	const signed = await ask({ text: 'confirm' });
	assert.equal(signed.ahead.status, 'waiting');
	assert.match(signed.say, /hold it until your USDC reaches \$18\.00/);
	const end = await (async () => {
		for (;;) {
			const s = buyAhead.status(first.ahead.id);
			if (s.status !== 'waiting') return s;
			await chainSim.wait(500);
		}
	})();
	assert.equal(end.status, 'landed');
	assert.match(end.link, /^https:\/\/sepolia\.basescan\.org\/tx\/0x[0-9a-f]{64}$/);
	assert.equal(end.say, 'Bought. Bag of house beans, $18.00.');
	assert.equal((await ask({ text: 'confirm' })).say, 'There is nothing to confirm.');
});

test('expired: the USDC never came, nothing was paid', async () => {
	const chainSim = standInChain();
	const { buyAhead } = watch(chainSim, { waitMs: 60_000 });
	const { id } = buyAhead.propose({ item: 'Bike pump', cents: 1200 });
	await buyAhead.confirm(id);
	let s;
	do {
		await chainSim.wait(1000);
		s = buyAhead.status(id);
	} while (s.status === 'waiting');
	assert.equal(s.status, 'expired');
	assert.match(s.say, /did not reach \$12\.00 in time/);
	assert.equal(s.block, null);
});

test('cancel takes the nonce so the signed payment can never land', async () => {
	const chainSim = standInChain();
	const { buyAhead, ask } = watch(chainSim);
	await ask({ text: 'buy two croissants when my usdc arrives' });
	await ask({ text: 'confirm' });
	const out = await ask({ text: 'cancel' });
	assert.equal(out.ahead.status, 'cancelled');
	assert.ok(chainSim.log.includes('replacement'));
	assert.equal((await ask({ text: 'cancel' })).say, 'There is nothing to cancel.');
	assert.equal(buyAhead.status(out.ahead.id).status, 'cancelled');
});

test('limits: over the cap, unpriced items, and off without config', async () => {
	const chainSim = standInChain();
	const { ask } = watch(chainSim, { maxCents: 1000 });
	assert.match((await ask({ text: 'buy a bag of coffee beans when my usdc arrives' })).say, /up to \$10\.00/);
	assert.match((await ask({ text: 'buy a bike pump when my usdc arrives' })).say, /How much should I pay for bike pump/);
	const off = createAssistant({ shop: { catalog }, activity: null, topups: null, buyAhead: createBuyAhead({ config: null }) });
	const said = await off({ text: 'buy a bag of coffee beans when my usdc arrives' });
	assert.equal(said.error, 'buy_ahead_not_configured');
	assert.match(said.say, /BUY_AHEAD_KEY_FILE/);
});
