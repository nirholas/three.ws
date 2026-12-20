// Agent Tab: escrow core.
//
// three.ws acts as its own operator on Base's audited AuthCaptureEscrow
// (github.com/base/commerce-payments, v1.1). A payer signs one gasless
// ERC-3009 ReceiveWithAuthorization for a ceiling; the operator moves that
// ceiling into escrow, captures what was actually used (any number of partial
// captures, each able to pay a different creator through the fee leg), and
// voids the rest back to the payer. If three.ws disappears, the payer can
// reclaim the held funds themselves once authorizationExpiry passes.
//
// Pure helpers (no network) + a thin operator client built on viem.

import {
	encodeAbiParameters,
	keccak256,
	getAddress,
	isAddress,
	parseAbi,
	toHex,
} from 'viem';

// Same CREATE2 addresses on Base mainnet and Base Sepolia (commerce-payments README, v1.1).
export const ESCROW = getAddress('0xf96815976523E00e65Be8f34cA5e64b4f41EB19c');
export const ERC3009_COLLECTOR = getAddress('0x8612dfdc421f80336cd14E8EF9cb1E765dB5ab88');
export const OPERATOR_REFUND_COLLECTOR = getAddress('0x7a03443724d14798c4AB4622F1DAAcA761Fea486');

export const CHAINS = {
	8453: {
		name: 'Base',
		usdc: getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'),
		usdcDomainName: 'USD Coin',
		explorer: 'https://basescan.org',
	},
	84532: {
		name: 'Base Sepolia',
		usdc: getAddress('0x036CbD53842c5426634e7929541eC2318f3dCF7e'),
		usdcDomainName: 'USDC',
		explorer: 'https://sepolia.basescan.org',
		testnet: true,
	},
};

export const MAX_FEE_BPS = 10_000;
const UINT120_MAX = (1n << 120n) - 1n;
const UINT48_MAX = (1n << 48n) - 1n;

export const PAYMENT_INFO_TYPEHASH = keccak256(
	toHex(
		'PaymentInfo(address operator,address payer,address receiver,address token,uint120 maxAmount,uint48 preApprovalExpiry,uint48 authorizationExpiry,uint48 refundExpiry,uint16 minFeeBps,uint16 maxFeeBps,address feeReceiver,uint256 salt)',
	),
);

const PAYMENT_INFO_COMPONENTS = [
	{ name: 'operator', type: 'address' },
	{ name: 'payer', type: 'address' },
	{ name: 'receiver', type: 'address' },
	{ name: 'token', type: 'address' },
	{ name: 'maxAmount', type: 'uint120' },
	{ name: 'preApprovalExpiry', type: 'uint48' },
	{ name: 'authorizationExpiry', type: 'uint48' },
	{ name: 'refundExpiry', type: 'uint48' },
	{ name: 'minFeeBps', type: 'uint16' },
	{ name: 'maxFeeBps', type: 'uint16' },
	{ name: 'feeReceiver', type: 'address' },
	{ name: 'salt', type: 'uint256' },
];

const PI = `(address operator,address payer,address receiver,address token,uint120 maxAmount,uint48 preApprovalExpiry,uint48 authorizationExpiry,uint48 refundExpiry,uint16 minFeeBps,uint16 maxFeeBps,address feeReceiver,uint256 salt)`;

export const ESCROW_ABI = parseAbi([
	`function authorize(${PI} paymentInfo, uint256 amount, address tokenCollector, bytes collectorData)`,
	`function charge(${PI} paymentInfo, uint256 amount, address tokenCollector, bytes collectorData, uint256 feeAmount, address feeReceiver)`,
	`function capture(${PI} paymentInfo, uint256 amount, uint256 feeAmount, address feeReceiver)`,
	`function void(${PI} paymentInfo)`,
	`function reclaim(${PI} paymentInfo)`,
	`function refund(${PI} paymentInfo, uint256 amount, address tokenCollector, bytes collectorData)`,
	`function getHash(${PI} paymentInfo) view returns (bytes32)`,
	'function getTokenStore(address operator) view returns (address)',
	'function paymentState(bytes32) view returns (bool hasCollectedPayment, uint120 capturableAmount, uint120 refundableAmount)',
	'event PaymentAuthorized(bytes32 indexed paymentInfoHash, ' + PI + ' paymentInfo, uint256 amount, address tokenCollector)',
	'event PaymentCaptured(bytes32 indexed paymentInfoHash, uint256 amount, uint256 feeAmount, address feeReceiver)',
	'event PaymentVoided(bytes32 indexed paymentInfoHash, uint256 amount)',
	'event PaymentReclaimed(bytes32 indexed paymentInfoHash, uint256 amount)',
	'event PaymentRefunded(bytes32 indexed paymentInfoHash, uint256 amount, address tokenCollector)',
]);

export const ERC20_ABI = parseAbi([
	'function balanceOf(address) view returns (uint256)',
	'function approve(address spender, uint256 amount) returns (bool)',
	'function allowance(address owner, address spender) view returns (uint256)',
	'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
]);

function u(n, label, max) {
	const v = BigInt(n);
	if (v < 0n || v > max) throw new RangeError(`${label} out of range`);
	return v;
}

function addr(a, label) {
	if (typeof a !== 'string' || !isAddress(a)) throw new TypeError(`${label} must be an address`);
	return getAddress(a);
}

/** Random 256-bit salt so two tabs with identical terms never share a hash. */
export function randomSalt() {
	const b = new Uint8Array(32);
	globalThis.crypto.getRandomValues(b);
	return BigInt(toHex(b));
}

/**
 * Build the PaymentInfo terms the payer signs.
 *
 * feeReceiver defaults to the zero address, which lets the operator name the
 * fee recipient at each capture: that is how one tab pays several creators.
 * The payer still bounds the fee share with [minFeeBps, maxFeeBps].
 */
export function buildPaymentInfo({
	chainId,
	operator,
	payer,
	receiver,
	maxAmount,
	now = Math.floor(Date.now() / 1000),
	signWindowSeconds = 15 * 60,
	tabSeconds = 24 * 60 * 60,
	refundSeconds = 30 * 24 * 60 * 60,
	minFeeBps = 0,
	maxFeeBps = 0,
	feeReceiver = '0x0000000000000000000000000000000000000000',
	salt = randomSalt(),
	token,
}) {
	const chain = CHAINS[chainId];
	if (!chain) throw new Error(`unsupported chain ${chainId}`);
	if (!(signWindowSeconds > 0 && tabSeconds >= signWindowSeconds && refundSeconds >= tabSeconds)) {
		throw new RangeError('windows must satisfy 0 < signWindow <= tab <= refund');
	}
	if (!(minFeeBps >= 0 && minFeeBps <= maxFeeBps && maxFeeBps <= MAX_FEE_BPS)) {
		throw new RangeError('fee bps must satisfy 0 <= min <= max <= 10000');
	}
	const amount = u(maxAmount, 'maxAmount', UINT120_MAX);
	if (amount === 0n) throw new RangeError('maxAmount must be positive');
	const t = BigInt(now);
	return {
		operator: addr(operator, 'operator'),
		payer: addr(payer, 'payer'),
		receiver: addr(receiver, 'receiver'),
		token: token ? addr(token, 'token') : chain.usdc,
		maxAmount: amount,
		preApprovalExpiry: Number(u(t + BigInt(signWindowSeconds), 'preApprovalExpiry', UINT48_MAX)),
		authorizationExpiry: Number(u(t + BigInt(tabSeconds), 'authorizationExpiry', UINT48_MAX)),
		refundExpiry: Number(u(t + BigInt(refundSeconds), 'refundExpiry', UINT48_MAX)),
		minFeeBps,
		maxFeeBps,
		feeReceiver: addr(feeReceiver, 'feeReceiver'),
		salt: BigInt(salt),
	};
}

/** JSON-safe form (bigints as decimal strings) for storage and the API. */
export function serializePaymentInfo(pi) {
	return {
		...pi,
		maxAmount: pi.maxAmount.toString(),
		salt: pi.salt.toString(),
	};
}

export function deserializePaymentInfo(o) {
	if (!o || typeof o !== 'object') throw new TypeError('paymentInfo missing');
	return {
		operator: addr(o.operator, 'operator'),
		payer: addr(o.payer, 'payer'),
		receiver: addr(o.receiver, 'receiver'),
		token: addr(o.token, 'token'),
		maxAmount: u(o.maxAmount, 'maxAmount', UINT120_MAX),
		preApprovalExpiry: Number(u(o.preApprovalExpiry, 'preApprovalExpiry', UINT48_MAX)),
		authorizationExpiry: Number(u(o.authorizationExpiry, 'authorizationExpiry', UINT48_MAX)),
		refundExpiry: Number(u(o.refundExpiry, 'refundExpiry', UINT48_MAX)),
		minFeeBps: Number(u(o.minFeeBps, 'minFeeBps', 10_000n)),
		maxFeeBps: Number(u(o.maxFeeBps, 'maxFeeBps', 10_000n)),
		feeReceiver: addr(o.feeReceiver, 'feeReceiver'),
		salt: u(o.salt, 'salt', (1n << 256n) - 1n),
	};
}

function structHash(pi) {
	return keccak256(
		encodeAbiParameters(
			[{ type: 'bytes32' }, { type: 'tuple', components: PAYMENT_INFO_COMPONENTS }],
			[PAYMENT_INFO_TYPEHASH, pi],
		),
	);
}

/** Mirrors AuthCaptureEscrow.getHash: keccak(chainId, escrow, structHash). */
export function paymentInfoHash(pi, chainId, escrow = ESCROW) {
	return keccak256(
		encodeAbiParameters(
			[{ type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }],
			[BigInt(chainId), escrow, structHash(pi)],
		),
	);
}

/** The ERC-3009 nonce the collector uses: the hash with payer zeroed. */
export function erc3009Nonce(pi, chainId, escrow = ESCROW) {
	return paymentInfoHash({ ...pi, payer: '0x0000000000000000000000000000000000000000' }, chainId, escrow);
}

/**
 * EIP-712 typed data the payer signs (eth_signTypedData_v4). Gasless: the
 * payer never sends a transaction. Value is the full ceiling; the collector
 * returns anything above the authorized amount in the same transaction.
 */
export function receiveAuthorizationTypedData(pi, chainId) {
	const chain = CHAINS[chainId];
	if (!chain) throw new Error(`unsupported chain ${chainId}`);
	if (getAddress(pi.token) !== chain.usdc) throw new Error('typed data is only defined for USDC');
	return {
		domain: {
			name: chain.usdcDomainName,
			version: '2',
			chainId,
			verifyingContract: chain.usdc,
		},
		types: {
			ReceiveWithAuthorization: [
				{ name: 'from', type: 'address' },
				{ name: 'to', type: 'address' },
				{ name: 'value', type: 'uint256' },
				{ name: 'validAfter', type: 'uint256' },
				{ name: 'validBefore', type: 'uint256' },
				{ name: 'nonce', type: 'bytes32' },
			],
		},
		primaryType: 'ReceiveWithAuthorization',
		message: {
			from: pi.payer,
			to: ERC3009_COLLECTOR,
			value: pi.maxAmount,
			validAfter: 0n,
			validBefore: BigInt(pi.preApprovalExpiry),
			nonce: erc3009Nonce(pi, chainId),
		},
	};
}

/**
 * Largest and smallest fee the escrow accepts for a capture of `amount`
 * (integer division, exactly as AuthCaptureEscrow._validateFee).
 */
export function feeBounds(pi, amount) {
	const a = BigInt(amount);
	return {
		min: (a * BigInt(pi.minFeeBps)) / 10_000n,
		max: (a * BigInt(pi.maxFeeBps)) / 10_000n,
	};
}

/**
 * Operator client. `walletClient` must be a viem wallet client whose account
 * is the operator; `publicClient` reads state and waits for receipts.
 */
export function operatorClient({ publicClient, walletClient, chainId, escrow = ESCROW }) {
	const account = walletClient.account;
	const chain = walletClient.chain;

	async function send(functionName, args) {
		const hash = await walletClient.writeContract({
			address: escrow,
			abi: ESCROW_ABI,
			functionName,
			args,
			account,
			chain,
		});
		const receipt = await publicClient.waitForTransactionReceipt({ hash });
		if (receipt.status !== 'success') throw new Error(`${functionName} reverted (${hash})`);
		return { hash, blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed };
	}

	function own(pi) {
		if (getAddress(pi.operator) !== getAddress(account.address)) {
			throw new Error('paymentInfo.operator is not this operator');
		}
	}

	return {
		address: account.address,
		hash: (pi) => paymentInfoHash(pi, chainId, escrow),

		async state(pi) {
			const [hasCollectedPayment, capturableAmount, refundableAmount] = await publicClient.readContract({
				address: escrow,
				abi: ESCROW_ABI,
				functionName: 'paymentState',
				args: [paymentInfoHash(pi, chainId, escrow)],
			});
			return { hasCollectedPayment, capturableAmount, refundableAmount };
		},

		/** Move the payer's signed ceiling into escrow. */
		async authorize(pi, signature, amount = pi.maxAmount) {
			own(pi);
			return send('authorize', [pi, BigInt(amount), ERC3009_COLLECTOR, signature]);
		},

		/** Pay out `amount`: receiver gets amount - fee, feeReceiver gets fee. */
		async capture(pi, amount, feeAmount = 0n, feeReceiver = '0x0000000000000000000000000000000000000000') {
			own(pi);
			const { min, max } = feeBounds(pi, amount);
			const fee = BigInt(feeAmount);
			if (fee < min || fee > max) throw new RangeError(`fee ${fee} outside [${min}, ${max}]`);
			return send('capture', [pi, BigInt(amount), fee, getAddress(feeReceiver)]);
		},

		/** Return everything still held to the payer. */
		async void(pi) {
			own(pi);
			return send('void', [pi]);
		},

		/**
		 * Refund captured funds from the operator's own USDC (works after the
		 * receiver has been paid). Approves the refund collector first.
		 */
		async refund(pi, amount) {
			own(pi);
			const a = BigInt(amount);
			const allowance = await publicClient.readContract({
				address: pi.token,
				abi: ERC20_ABI,
				functionName: 'allowance',
				args: [account.address, OPERATOR_REFUND_COLLECTOR],
			});
			if (allowance < a) {
				const h = await walletClient.writeContract({
					address: pi.token,
					abi: ERC20_ABI,
					functionName: 'approve',
					args: [OPERATOR_REFUND_COLLECTOR, a],
					account,
					chain,
				});
				const r = await publicClient.waitForTransactionReceipt({ hash: h });
				if (r.status !== 'success') throw new Error('refund approve reverted');
			}
			return send('refund', [pi, a, OPERATOR_REFUND_COLLECTOR, '0x']);
		},
	};
}
