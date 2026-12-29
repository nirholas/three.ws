// Reads a deal's settlement from Base's AuthCaptureEscrow (base/commerce-payments v1.1): how
// much is held, how much was paid out, and how much went back to the payer. Reads only: the
// stage has no key, and every number here comes from the chain.

import { decodeEventLog, encodeAbiParameters, encodeFunctionData, decodeFunctionResult, getAddress, isAddress, keccak256, parseAbi, toEventSelector, toHex } from 'viem';
import { ToolError } from './coinbase.js';
import { isUsdc } from './x402.js';

// Same CREATE2 address on Base and Base Sepolia (commerce-payments README, v1.1).
export const ESCROW = '0xf96815976523E00e65Be8f34cA5e64b4f41EB19c';

export const CHAINS = {
	84532: {
		name: 'Base Sepolia',
		rpc: ['https://sepolia.base.org', 'https://base-sepolia-rpc.publicnode.com'],
		logs: 'https://base-sepolia-rpc.publicnode.com',
		explorer: 'https://sepolia.basescan.org',
		testnet: true,
	},
	8453: {
		name: 'Base',
		rpc: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'],
		logs: 'https://base-rpc.publicnode.com',
		explorer: 'https://basescan.org',
		testnet: false,
	},
};
const NAMES = { 'base-sepolia': 84532, 'eip155:84532': 84532, 84532: 84532, base: 8453, 'eip155:8453': 8453, 8453: 8453 };
const LOG_SPAN = 50_000n; // the most one eth_getLogs may cover on the public endpoints
const LOOKBACK_SPANS = 4;

const PI = '(address operator,address payer,address receiver,address token,uint120 maxAmount,uint48 preApprovalExpiry,uint48 authorizationExpiry,uint48 refundExpiry,uint16 minFeeBps,uint16 maxFeeBps,address feeReceiver,uint256 salt)';
const ABI = parseAbi([
	'function paymentState(bytes32) view returns (bool hasCollectedPayment, uint120 capturableAmount, uint120 refundableAmount)',
	`event PaymentAuthorized(bytes32 indexed paymentInfoHash, ${PI} paymentInfo, uint256 amount, address tokenCollector)`,
	`event PaymentCharged(bytes32 indexed paymentInfoHash, ${PI} paymentInfo, uint256 amount, address tokenCollector, uint256 feeAmount, address feeReceiver)`,
	'event PaymentCaptured(bytes32 indexed paymentInfoHash, uint256 amount, uint256 feeAmount, address feeReceiver)',
	'event PaymentVoided(bytes32 indexed paymentInfoHash, uint256 amount)',
	'event PaymentReclaimed(bytes32 indexed paymentInfoHash, uint256 amount)',
	'event PaymentRefunded(bytes32 indexed paymentInfoHash, uint256 amount, address tokenCollector)',
]);
const KIND = { PaymentAuthorized: 'held', PaymentCharged: 'paid', PaymentCaptured: 'paid', PaymentVoided: 'returned', PaymentReclaimed: 'returned', PaymentRefunded: 'returned' };
const TOPICS = new Map(ABI.filter((x) => x.type === 'event').map((e) => [toEventSelector(e), e.name]));

const PAYMENT_INFO_TYPEHASH = keccak256(toHex(`PaymentInfo${PI}`));
const COMPONENTS = PI.slice(1, -1).split(',').map((p) => {
	const [type, name] = p.split(' ');
	return { type, name };
});

export function chainOf(input = 84532) {
	const id = NAMES[String(input).trim().toLowerCase()];
	if (!id) throw new ToolError('Deals are read on Base Sepolia ("base-sepolia") or, read-only, on Base ("base").');
	return { id, ...CHAINS[id] };
}

/** AuthCaptureEscrow.getHash(paymentInfo): keccak(chainId, escrow, keccak(typehash, paymentInfo)). */
export function paymentHash(info, chainId) {
	const pi = {};
	for (const { name, type } of COMPONENTS) {
		const v = info?.[name];
		if (v === undefined || v === null) throw new ToolError(`payment_info is missing ${name}.`);
		if (type === 'address') {
			if (!isAddress(String(v))) throw new ToolError(`payment_info.${name} is not an address.`);
			pi[name] = getAddress(String(v));
		} else {
			try {
				pi[name] = type === 'uint256' || type === 'uint120' ? BigInt(v) : Number(BigInt(v));
			} catch {
				throw new ToolError(`payment_info.${name} is not a number.`);
			}
		}
	}
	const struct = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'tuple', components: COMPONENTS }], [PAYMENT_INFO_TYPEHASH, pi]));
	return keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }], [BigInt(chainId), getAddress(ESCROW), struct]));
}

function rpcClient(urls, fetchFn) {
	return async function rpc(method, params) {
		let last;
		for (const url of [urls].flat()) {
			try {
				const res = await fetchFn(url, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
					signal: AbortSignal.timeout(10_000),
				});
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const data = await res.json();
				if (data.error) throw new Error(data.error.message);
				return data.result;
			} catch (err) {
				last = err;
			}
		}
		throw new ToolError(`Base did not answer (${last?.message ?? 'no endpoint'}). Try again.`);
	};
}

function toEvent(log, chain) {
	if (String(log.address).toLowerCase() !== ESCROW.toLowerCase()) return null;
	const name = TOPICS.get(log.topics?.[0]);
	if (!name) return null;
	const { args } = decodeEventLog({ abi: ABI, data: log.data, topics: log.topics });
	return {
		kind: KIND[name],
		event: name,
		hash: log.topics[1],
		amount: String(args.amount),
		tx: log.transactionHash,
		block: String(BigInt(log.blockNumber)),
		index: Number(BigInt(log.logIndex ?? 0)),
		link: `${chain.explorer}/tx/${log.transactionHash}`,
		...(args.paymentInfo ? { payer: args.paymentInfo.payer, receiver: args.paymentInfo.receiver, token: args.paymentInfo.token, max: String(args.paymentInfo.maxAmount) } : {}),
	};
}

export function summarize({ state, events }) {
	const sum = (names) => events.filter((e) => names.includes(e.event)).reduce((t, e) => t + BigInt(e.amount), 0n);
	const held = BigInt(state.capturable);
	// The escrow adds to the refundable amount when it pays out and takes from it when it refunds,
	// so this is what was paid out and kept, also when the stage has not seen every event.
	const paid = BigInt(state.refundable);
	const returned = sum(['PaymentVoided', 'PaymentReclaimed', 'PaymentRefunded']);
	const authorized = sum(['PaymentAuthorized', 'PaymentCharged']);
	const status = held > 0n ? (paid > 0n ? 'partly paid, rest held' : 'held') : paid > 0n ? (returned > 0n ? 'paid, rest returned' : 'paid') : state.collected ? 'returned' : 'not found';
	return { held: String(held), paid_out: String(paid), returned: String(returned), authorized: String(authorized || held + paid + returned), status };
}

/**
 * Reads the deal. `txs` are transaction hashes the agents name (checked: each must hold an escrow
 * event for this payment); `fromBlock` continues a scan, `known` holds the events seen before, and
 * `last` is what the scan before it returned. `recall(hash, chainId)` looks those two up once Base
 * has answered. Returns the next block to scan from.
 */
export async function readDeal({ network: net = 'base-sepolia', hash, paymentInfo, txs = [], fromBlock = null, known = [], last = null, recall = () => ({ known, last }), fetchFn = fetch }) {
	const chain = chainOf(net);
	const id = paymentInfo ? paymentHash(paymentInfo, chain.id) : String(hash ?? '').toLowerCase();
	if (!/^0x[0-9a-f]{64}$/.test(id)) throw new ToolError('Pass the escrow payment hash (0x and 64 hex digits) or its payment_info.');
	if (hash && paymentInfo && String(hash).toLowerCase() !== id) throw new ToolError('That payment_info does not hash to that payment hash.');
	const rpc = rpcClient(chain.rpc, fetchFn);
	const logsRpc = rpcClient([chain.logs, ...chain.rpc], fetchFn);

	// Logs are scanned only up to the block the logs endpoint itself has reached: public
	// endpoints lag each other by a few blocks, and a scan past that would skip events for good.
	const [raw, head] = await Promise.all([
		rpc('eth_call', [{ to: ESCROW, data: encodeFunctionData({ abi: ABI, functionName: 'paymentState', args: [id] }) }, 'latest']),
		logsRpc('eth_blockNumber', []).then(BigInt),
	]);
	const [collected, capturable, refundable] = decodeFunctionResult({ abi: ABI, functionName: 'paymentState', data: raw });
	const state = { collected, capturable: String(capturable), refundable: String(refundable) };

	const found = new Map();
	const add = (log) => {
		const e = toEvent(log, chain);
		if (e && e.hash === id) found.set(`${e.tx}:${e.index}`, e);
		return e;
	};
	for (const tx of [...new Set(txs.map((t) => String(t).toLowerCase()))].slice(0, 6)) {
		if (!/^0x[0-9a-f]{64}$/.test(tx)) throw new ToolError(`${tx.slice(0, 20)} is not a transaction hash.`);
		const receipt = await rpc('eth_getTransactionReceipt', [tx]);
		if (!receipt) throw new ToolError(`${chain.name} does not know transaction ${tx.slice(0, 10)} yet.`);
		const mine = receipt.logs.map(add).filter((e) => e && e.hash === id);
		if (!mine.length) throw new ToolError(`Transaction ${tx.slice(0, 10)} has no escrow event for this payment.`);
	}
	const back = head - LOG_SPAN * BigInt(LOOKBACK_SPANS) + 1n;
	let from = fromBlock === null ? (back > 0n ? back : 0n) : BigInt(fromBlock);
	while (from <= head) {
		const to = from + LOG_SPAN - 1n < head ? from + LOG_SPAN - 1n : head;
		const logs = await logsRpc('eth_getLogs', [{ address: ESCROW, topics: [null, id], fromBlock: toHex(from), toBlock: toHex(to) }]);
		logs.forEach(add);
		from = to + 1n;
	}
	const before = await recall(id, chain.id);
	for (const e of before.known ?? []) found.set(`${e.tx}:${e.index}`, e);
	const events = [...found.values()].sort((a, b) => (BigInt(a.block) === BigInt(b.block) ? a.index - b.index : BigInt(a.block) < BigInt(b.block) ? -1 : 1));
	const terms = events.find((e) => e.payer) ?? paymentInfo ?? before.last;
	const token = terms?.token ?? null;
	return {
		network: chain.name,
		chain_id: chain.id,
		testnet: chain.testnet,
		hash: id,
		payer: terms?.payer ?? null,
		receiver: terms?.receiver ?? null,
		token,
		usdc: isUsdc(token, `eip155:${chain.id}`),
		state,
		events,
		...summarize({ state, events }),
		next_block: String(head + 1n),
		escrow_link: `${chain.explorer}/address/${ESCROW}`,
	};
}
