// Buy now, land later: a USDC payment signed today that Base holds until a condition on the
// chain is true, through `base_sendRawTransactionValidity`.
//
// The wire format, the EIP-712 types and the canonical ordering follow base/base at
// f941c239d7c7dd11b837a10702d7d1867787341e:
//   crates/execution/txpool/src/validity.rs                (predicates, JSON, expiry rules)
//   crates/execution/txpool/src/validity_authorization.rs  (signing hash, canonical order)
//   crates/execution/txpool-rpc/src/rpc.rs                 (the RPC method and its options)
//   crates/execution/txpool/README.md                      ("Wallet signing contract")
//
// Two limits shape everything here:
//   - Base keeps a conditional transaction for at most 60 seconds (DEFAULT_MAX_VALIDITY_EXPIRY_SECS),
//     and every one must carry a block-number upper bound inside that window. A wait longer than a
//     minute is a run of windows, each with its own signed copy of the payment under one nonce, so
//     at most one copy can ever land.
//   - Signature enforcement ships with default `off`. Until Base runs `required` on every ingress
//     node, anyone holding the raw transaction can drop the conditions and send it plain. That is
//     why this only runs on Base Sepolia.

import { encodeAbiParameters, encodeFunctionData, getAddress, hashStruct, hashTypedData, keccak256, parseSignature } from 'viem';

export const OPERATORS = ['<', '<=', '=', '!=', '>', '>='];
const KINDS = { balance: 0, storage: 1, block_number: 2, flashblock_index: 3, nonce: 4 };
const UINT256_MAX = (1n << 256n) - 1n;
const ZERO = '0x0000000000000000000000000000000000000000';

/** Base's limits on one submission (validity.rs). */
export const MAX_PREDICATES = 64;
export const MAX_WINDOW_SECONDS = 60;

/**
 * Only Base Sepolia. Base mainnet (8453) answers the method too, but signed conditions are not
 * enforced there yet, so this refuses it on purpose.
 */
export const CHAINS = {
	84532: {
		name: 'Base Sepolia',
		usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
		// USDC (FiatTokenV2_2) keeps `balanceAndBlacklistStates` in slot 9: the low 255 bits are
		// the balance and the top bit is the blacklist flag. Checked against balanceOf on 2026-12-20.
		usdcBalanceSlot: 9n,
		explorer: 'https://sepolia.basescan.org',
		rpcUrls: ['https://sepolia.base.org', 'https://base-sepolia-rpc.publicnode.com'],
	},
};
export const USDC_BALANCE_MASK = (1n << 255n) - 1n;

export const VALIDITY_TYPES = {
	ValidityPredicate: [
		{ name: 'kind', type: 'uint8' },
		{ name: 'operator', type: 'uint8' },
		{ name: 'account', type: 'address' },
		{ name: 'slot', type: 'uint256' },
		{ name: 'mask', type: 'uint256' },
		{ name: 'value', type: 'uint256' },
	],
	ValidityAuthorization: [
		{ name: 'transactionHash', type: 'bytes32' },
		{ name: 'validity', type: 'ValidityPredicate[]' },
	],
};

export class ConditionalError extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

const big = (value, what) => {
	const n = typeof value === 'bigint' ? value : BigInt(value);
	if (n < 0n || n > UINT256_MAX) throw new ConditionalError('bad_predicate', `${what} must fit in a uint256`);
	return n;
};
const op = (o) => {
	if (!OPERATORS.includes(o)) throw new ConditionalError('bad_predicate', `Unknown operator "${o}"`);
	return o;
};

/* ---------- predicates ---------- */

export const balanceIs = (address, o, wei) => ({ type: 'balance', address: getAddress(address), op: op(o), value: big(wei, 'balance') });
export const nonceIs = (address, o, nonce) => ({ type: 'nonce', address: getAddress(address), op: op(o), value: big(nonce, 'nonce') });
export const blockIs = (o, number) => ({ type: 'block_number', op: op(o), value: big(number, 'block') });
export function storageIs(address, slot, o, value, mask = UINT256_MAX) {
	const p = { type: 'storage', address: getAddress(address), slot: big(slot, 'slot'), mask: big(mask, 'mask'), op: op(o), value: big(value, 'value') };
	if ((p.value & ~p.mask & UINT256_MAX) !== 0n) throw new ConditionalError('bad_predicate', 'The value sets bits outside its mask');
	return p;
}

/** Storage slot of `holder`'s USDC balance: keccak256(abi.encode(holder, slot)). */
export const usdcBalanceSlot = (holder, chainId = 84532) =>
	BigInt(keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [getAddress(holder), chain(chainId).usdcBalanceSlot])));

/** "This wallet holds at least `units` of USDC" (6 decimals), read straight from USDC's storage. */
export const usdcBalanceAtLeast = (holder, units, chainId = 84532) =>
	storageIs(chain(chainId).usdc, usdcBalanceSlot(holder, chainId), '>=', units, USDC_BALANCE_MASK);

export function chain(chainId) {
	const c = CHAINS[chainId];
	if (!c) throw new ConditionalError('chain_not_supported', chainId === 8453
		? 'Base mainnet does not enforce signed conditions yet, so this example only runs on Base Sepolia.'
		: `Chain ${chainId} is not supported. Use Base Sepolia (84532).`);
	return c;
}

/* ---------- encoding ---------- */

const hex = (n) => `0x${n.toString(16)}`;

/** The JSON Base expects: `{ type, params }`, numbers as 0x quantities. */
export function toWire(p) {
	const params =
		p.type === 'storage' ? { address: p.address, slot: hex(p.slot), mask: hex(p.mask), op: p.op, value: hex(p.value) }
		: p.type === 'balance' || p.type === 'nonce' ? { address: p.address, op: p.op, value: hex(p.value) }
		: { op: p.op, value: hex(p.value) };
	return { type: p.type, params };
}

/** The EIP-712 struct for one predicate. Unused fields are zero (predicate_data in validity_authorization.rs). */
export function toTyped(p) {
	const withAccount = p.type === 'balance' || p.type === 'nonce' || p.type === 'storage';
	return {
		kind: KINDS[p.type],
		operator: OPERATORS.indexOf(p.op),
		account: withAccount ? p.address : ZERO,
		slot: p.type === 'storage' ? p.slot : 0n,
		mask: p.type === 'storage' ? p.mask : 0n,
		value: p.value,
	};
}

const structHash = (typed) => hashStruct({ data: typed, primaryType: 'ValidityPredicate', types: VALIDITY_TYPES });

/** Sorted by struct hash, ascending, duplicates kept: the order wallets sign in. */
export function canonicalPredicates(predicates) {
	return predicates
		.map(toTyped)
		.map((typed) => ({ typed, key: structHash(typed) }))
		.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
		.map(({ typed }) => typed);
}

export function validityTypedData({ chainId, transactionHash, predicates }) {
	return {
		domain: { name: 'Base Transaction Validity', version: '1', chainId },
		types: VALIDITY_TYPES,
		primaryType: 'ValidityAuthorization',
		message: { transactionHash, validity: canonicalPredicates(predicates) },
	};
}

export const validitySigningHash = (args) => hashTypedData(validityTypedData(args));

/** Signs the conditions with the sender's key. Base wants `{ r, s, yParity }` (Alloy's JSON form). */
export async function signValidity(account, args) {
	const { r, s, yParity } = parseSignature(await account.signTypedData(validityTypedData(args)));
	return { r, s, yParity: hex(BigInt(yParity)) };
}

/** Base needs a finite expiry; this checks what validity.rs checks before a node does. */
export function checkBatch(predicates, { nextBlock, maxBlocks }) {
	if (!predicates.length) throw new ConditionalError('bad_predicate', 'At least one condition is needed');
	if (predicates.length > MAX_PREDICATES) throw new ConditionalError('bad_predicate', `At most ${MAX_PREDICATES} conditions`);
	const bound = lastBlock(predicates);
	if (bound === null) throw new ConditionalError('bad_predicate', 'A block-number upper bound (<, <= or =) is required');
	if (nextBlock !== undefined && bound < nextBlock) throw new ConditionalError('expired', `The last block ${bound} has already been built`);
	if (maxBlocks !== undefined && bound > nextBlock + maxBlocks) throw new ConditionalError('bad_predicate', `The window is longer than ${MAX_WINDOW_SECONDS} seconds`);
	return bound;
}

/** The last block at which the conditions can hold, or null without an upper bound. */
export function lastBlock(predicates) {
	let upper = null;
	for (const p of predicates) {
		if (p.type !== 'block_number') continue;
		let bound;
		if (p.op === '<') bound = p.value === 0n ? -1n : p.value - 1n;
		else if (p.op === '<=' || p.op === '=') bound = p.value;
		else continue;
		if (upper === null || bound < upper) upper = bound;
	}
	return upper;
}

/* ---------- the network ---------- */

export function createRpc(urls, { fetchFn = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
	const list = Array.isArray(urls) ? urls : [urls];
	let id = 0;
	return async function rpc(method, params = []) {
		let lastError;
		for (let attempt = 0; attempt < list.length * 3; attempt++) {
			const url = list[attempt % list.length];
			let res;
			try {
				res = await fetchFn(url, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
					signal: AbortSignal.timeout(10_000),
				});
			} catch (err) {
				lastError = new ConditionalError('rpc_unreachable', `Could not reach ${new URL(url).host}: ${err.message}`);
				await wait(300 * 2 ** Math.floor(attempt / list.length));
				continue;
			}
			if (res.status === 429 || res.status >= 500) {
				lastError = new ConditionalError('rpc_busy', `${new URL(url).host} answered HTTP ${res.status}`);
				await wait(300 * 2 ** Math.floor(attempt / list.length));
				continue;
			}
			const data = await res.json();
			if (data.error) throw Object.assign(new ConditionalError('rpc_error', data.error.message), { rpc: data.error });
			return data.result;
		}
		throw lastError;
	};
}

/** Submits a signed transaction with its conditions. Returns the transaction hash. */
export function sendWithValidity(rpc, rawTransaction, predicates, signature) {
	const options = { validity: predicates.map(toWire) };
	if (signature) options.validity_signature = signature;
	return rpc('base_sendRawTransactionValidity', [rawTransaction, options]);
}

/** Block cadence in milliseconds, measured over the last 50 blocks. */
export async function blockInterval(rpc) {
	const head = BigInt(await rpc('eth_blockNumber'));
	const [a, b] = await Promise.all([rpc('eth_getBlockByNumber', [hex(head - 50n), false]), rpc('eth_getBlockByNumber', [hex(head), false])]);
	const ms = (Number(BigInt(b.timestamp) - BigInt(a.timestamp)) * 1000) / 50;
	return { head, ms: Math.max(ms, 100) };
}

const TRANSFER_ABI = [{ type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }], outputs: [{ type: 'bool' }] }];

/**
 * A USDC payment, ready to sign once per window. Every copy has the same nonce, recipient,
 * amount and fees, so at most one of them can ever land. Copies differ only in the gas limit
 * (100000, 100001, ...), which gives each window its own transaction hash: Base Sepolia accepts
 * the same hash again after its window expires, but then never holds it (measured 2026-12-20).
 * The fee cap leaves room for the base fee to grow, and the gas limit is fixed because the
 * transfer cannot be estimated before the money is there.
 */
export async function prepareUsdcTransfer({ account, rpc, chainId, to, units, gas = 100_000n }) {
	const c = chain(chainId);
	const [nonce, block, tip] = await Promise.all([
		rpc('eth_getTransactionCount', [account.address, 'pending']),
		rpc('eth_getBlockByNumber', ['latest', false]),
		rpc('eth_maxPriorityFeePerGas').catch(() => '0xf4240'),
	]);
	const maxPriorityFeePerGas = BigInt(tip) > 0n ? BigInt(tip) : 1_000_000n;
	const tx = {
		type: 'eip1559',
		chainId,
		nonce: Number(BigInt(nonce)),
		to: c.usdc,
		value: 0n,
		data: encodeFunctionData({ abi: TRANSFER_ABI, functionName: 'transfer', args: [getAddress(to), BigInt(units)] }),
		gas,
		maxFeePerGas: BigInt(block.baseFeePerGas) * 4n + maxPriorityFeePerGas,
		maxPriorityFeePerGas,
	};
	return {
		tx,
		async sign(window = 0) {
			const copy = { ...tx, gas: tx.gas + BigInt(window) };
			const raw = await account.signTransaction(copy);
			return { raw, hash: keccak256(raw), tx: copy };
		},
	};
}

const ALREADY_POOLED = /already known|already imported|known transaction|replacement transaction underpriced/i;

/**
 * Holds a payment until `condition` is true, window after window, until `deadline`.
 *
 * `condition` is a list of predicates without a block bound; each window signs a fresh copy of
 * the payment (see prepareUsdcTransfer), adds `block_number <= head + window` and signs the set.
 * `onChange` hears every status: waiting, landed (with the receipt), expired, failed, cancelled.
 */
export function holdUntil({ rpc, account, chainId, payment, condition, deadline, now = Date.now, wait = (ms) => new Promise((r) => setTimeout(r, ms)), onChange = () => {}, pollMs = 1000, windowSeconds = 50 }) {
	if (windowSeconds > MAX_WINDOW_SECONDS) throw new ConditionalError('bad_predicate', `A window is at most ${MAX_WINDOW_SECONDS} seconds`);
	let stopped = false;
	const hashes = [];
	const state = { status: 'waiting', windows: 0, hash: null, block: null, receipt: null, error: null, bound: null };
	const set = (patch) => {
		Object.assign(state, patch);
		onChange({ ...state });
	};

	/** The receipt of whichever copy landed. Only the last two windows can still be pending. */
	async function landed() {
		for (const hash of hashes.slice(-2).reverse()) {
			const r = await rpc('eth_getTransactionReceipt', [hash]);
			if (r) return { hash, r };
		}
		return null;
	}

	async function submitWindow(copy) {
		const { head, ms } = await blockInterval(rpc);
		const bound = head + BigInt(Math.floor((windowSeconds * 1000) / ms));
		const predicates = [...condition, blockIs('<=', bound)];
		checkBatch(predicates, { nextBlock: head + 1n, maxBlocks: BigInt(Math.ceil((MAX_WINDOW_SECONDS * 1000) / ms)) });
		const signature = await signValidity(account, { chainId, transactionHash: copy.hash, predicates });
		await sendWithValidity(rpc, copy.raw, predicates, signature);
		return bound;
	}

	/** The node drops an expired copy a block or so after its bound; until then a new one waits. */
	async function nextWindow() {
		const copy = await payment.sign(state.windows);
		hashes.push(copy.hash);
		for (let tries = 0; ; tries++) {
			try {
				const bound = await submitWindow(copy);
				set({ windows: state.windows + 1, bound: String(bound), hash: copy.hash });
				return bound;
			} catch (err) {
				if (!ALREADY_POOLED.test(err.message) || tries >= 60) throw err;
				if (await landed()) return null;
				await wait(500);
			}
		}
	}

	const finish = ({ hash, r }) => {
		const ok = r.status === '0x1';
		set({ status: ok ? 'landed' : 'failed', hash, block: String(BigInt(r.blockNumber)), receipt: r, error: ok ? null : 'The payment ran but reverted.' });
		return state;
	};

	const done = (async () => {
		try {
			while (!stopped) {
				const bound = await nextWindow();
				for (;;) {
					const hit = await landed();
					if (hit) return finish(hit);
					if (stopped) return state;
					const head = BigInt(await rpc('eth_blockNumber'));
					if (head > bound) break;
					await wait(pollMs);
				}
				// One more look: it can land in the very last block of the window.
				const late = await landed();
				if (late) return finish(late);
				if (now() >= deadline) {
					set({ status: 'expired' });
					return state;
				}
			}
			return state;
		} catch (err) {
			set({ status: 'failed', error: err.message });
			return state;
		}
	})();

	return {
		state: () => ({ ...state }),
		hashes: () => [...hashes],
		done,
		/** Stops opening new windows. The current window can still land until its last block. */
		stop() {
			stopped = true;
			if (state.status === 'waiting') set({ status: 'cancelled' });
		},
	};
}

export const txLink = (chainId, hash) => `${chain(chainId).explorer}/tx/${hash}`;
