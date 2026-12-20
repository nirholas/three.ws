// Agent Tab pure helpers (api/_lib/agent-tab/escrow.js, meter.js), offline.
// These decide what a payer signs and how a capture splits money between the
// treasury and creators, so every rule is pinned here. The end-to-end proofs
// against the real contract are scripts/agent-tab-fork-test.mjs and
// scripts/agent-tab-routes-fork-run.mjs; this file needs no RPC.

import { describe, expect, it } from 'vitest';
import { keccak256, toHex, verifyTypedData } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
	CHAINS,
	ERC3009_COLLECTOR,
	ESCROW,
	MAX_FEE_BPS,
	PAYMENT_INFO_TYPEHASH,
	buildPaymentInfo,
	deserializePaymentInfo,
	erc3009Nonce,
	feeBounds,
	paymentInfoHash,
	receiveAuthorizationTypedData,
	serializePaymentInfo,
} from '../api/_lib/agent-tab/escrow.js';
import { TabExhaustedError, headroom, normalizeCharge, planCaptures, shouldSettle, usd } from '../api/_lib/agent-tab/meter.js';

const ZERO = '0x0000000000000000000000000000000000000000';
const OPERATOR = '0x1111111111111111111111111111111111111111';
const PAYER = '0x2222222222222222222222222222222222222222';
const RECEIVER = '0x3333333333333333333333333333333333333333';

/** Fully specified terms: all twelve fields fixed, nothing defaulted. */
const vectorTerms = (chainId) => ({
	operator: OPERATOR,
	payer: PAYER,
	receiver: RECEIVER,
	token: CHAINS[chainId].usdc,
	maxAmount: 2_000_000n,
	preApprovalExpiry: 1_800_000_900,
	authorizationExpiry: 1_800_086_400,
	refundExpiry: 1_802_592_000,
	minFeeBps: 0,
	maxFeeBps: 8000,
	feeReceiver: ZERO,
	salt: 0x5a17n,
});

// Read from the live AuthCaptureEscrow v1.1 (ESCROW) with a read-only eth_call
// to getHash(vectorTerms(chainId)) on 2026-12-20, never from our own function:
//   Base (8453), https://base-rpc.publicnode.com, block 72,754,058 (payer zero: block 72,754,093)
//   Base Sepolia (84532), https://sepolia.base.org, block 74,096,593 (payer zero: block 74,096,628)
const ESCROW_GET_HASH = {
	8453: {
		terms: '0x4cb299a118690c970cb801d400b95311f7fc108938d4c37637b9aacca592061b',
		payerZero: '0x87b9d57ed7b1906bc39be561bae43104502a232cf8d17d0f7b5e7cbb836f36c0',
	},
	84532: {
		terms: '0xde296be037bb10d1b026a99c8159182561739a21860ac26034c18d34f1a7584a',
		payerZero: '0xe3b21d6548508076026f616d6ea5394a4b14bde650d97be402617a65e375229e',
	},
};

const fresh = () => privateKeyToAccount(generatePrivateKey());
const terms = (over = {}) =>
	buildPaymentInfo({ chainId: 8453, operator: OPERATOR, payer: PAYER, receiver: RECEIVER, maxAmount: 2_000_000n, now: 1_800_000_000, maxFeeBps: 8000, ...over });

describe('hash vector', () => {
	it('PAYMENT_INFO_TYPEHASH is keccak256 of the exact type string', () => {
		expect(PAYMENT_INFO_TYPEHASH).toBe(
			keccak256(
				toHex(
					'PaymentInfo(address operator,address payer,address receiver,address token,uint120 maxAmount,uint48 preApprovalExpiry,uint48 authorizationExpiry,uint48 refundExpiry,uint16 minFeeBps,uint16 maxFeeBps,address feeReceiver,uint256 salt)',
				),
			),
		);
	});

	for (const chainId of [8453, 84532]) {
		it(`paymentInfoHash equals the escrow's getHash on chain ${chainId}`, () => {
			expect(paymentInfoHash(vectorTerms(chainId), chainId)).toBe(ESCROW_GET_HASH[chainId].terms);
			expect(paymentInfoHash(vectorTerms(chainId), chainId, ESCROW)).toBe(ESCROW_GET_HASH[chainId].terms);
		});

		it(`erc3009Nonce is the getHash of the same terms with payer zeroed on chain ${chainId}`, () => {
			expect(erc3009Nonce(vectorTerms(chainId), chainId)).toBe(ESCROW_GET_HASH[chainId].payerZero);
			expect(erc3009Nonce(vectorTerms(chainId), chainId)).toBe(paymentInfoHash({ ...vectorTerms(chainId), payer: ZERO }, chainId));
		});
	}

	it('any change to the terms, the chain or the escrow changes the hash', () => {
		const h = paymentInfoHash(vectorTerms(8453), 8453);
		expect(paymentInfoHash({ ...vectorTerms(8453), salt: 0x5a18n }, 8453)).not.toBe(h);
		expect(paymentInfoHash({ ...vectorTerms(8453), maxFeeBps: 7999 }, 8453)).not.toBe(h);
		expect(paymentInfoHash(vectorTerms(8453), 84532)).not.toBe(h);
		expect(paymentInfoHash(vectorTerms(8453), 8453, OPERATOR)).not.toBe(h);
	});
});

describe('typed data', () => {
	for (const [chainId, name] of [
		[8453, 'USD Coin'],
		[84532, 'USDC'],
	]) {
		it(`asks the payer to sign a USDC ReceiveWithAuthorization on chain ${chainId}`, () => {
			const pi = vectorTerms(chainId);
			const td = receiveAuthorizationTypedData(pi, chainId);
			expect(td.domain).toEqual({ name, version: '2', chainId, verifyingContract: CHAINS[chainId].usdc });
			expect(td.primaryType).toBe('ReceiveWithAuthorization');
			expect(td.message).toEqual({
				from: PAYER,
				to: ERC3009_COLLECTOR,
				value: pi.maxAmount,
				validAfter: 0n,
				validBefore: BigInt(pi.preApprovalExpiry),
				nonce: erc3009Nonce(pi, chainId),
			});
		});
	}

	it('throws for an unsupported chain and for a token other than USDC', () => {
		expect(() => receiveAuthorizationTypedData(vectorTerms(8453), 1)).toThrow(/unsupported chain/);
		expect(() => receiveAuthorizationTypedData({ ...vectorTerms(8453), token: RECEIVER }, 8453)).toThrow(/only defined for USDC/);
		expect(() => receiveAuthorizationTypedData(vectorTerms(84532), 8453)).toThrow(/only defined for USDC/);
	});

	it('a fresh key signs it, verifyTypedData accepts it, and any changed field breaks it', async () => {
		const payer = fresh();
		const pi = terms({ payer: payer.address });
		const td = receiveAuthorizationTypedData(pi, 8453);
		const signature = await payer.signTypedData(td);
		expect(await verifyTypedData({ address: payer.address, ...td, signature })).toBe(true);
		expect(await verifyTypedData({ address: fresh().address, ...td, signature })).toBe(false);
		const changes = {
			from: fresh().address,
			to: RECEIVER,
			value: pi.maxAmount + 1n,
			validAfter: 1n,
			validBefore: BigInt(pi.preApprovalExpiry) + 1n,
			nonce: erc3009Nonce({ ...pi, salt: pi.salt + 1n }, 8453),
		};
		for (const [field, value] of Object.entries(changes)) {
			const tampered = { ...td, message: { ...td.message, [field]: value } };
			expect(await verifyTypedData({ address: payer.address, ...tampered, signature }), field).toBe(false);
		}
		const otherChain = { ...td, domain: { ...td.domain, chainId: 84532 } };
		expect(await verifyTypedData({ address: payer.address, ...otherChain, signature })).toBe(false);
	});
});

describe('terms validation', () => {
	it('rejects bad windows', () => {
		expect(() => terms({ signWindowSeconds: 0 })).toThrow(RangeError);
		expect(() => terms({ signWindowSeconds: 3600, tabSeconds: 600 })).toThrow(RangeError);
		expect(() => terms({ tabSeconds: 86_400, refundSeconds: 3600 })).toThrow(RangeError);
	});

	it('rejects fee bps outside 0 <= min <= max <= 10000', () => {
		expect(() => terms({ minFeeBps: 5000, maxFeeBps: 4000 })).toThrow(RangeError);
		expect(() => terms({ maxFeeBps: MAX_FEE_BPS + 1 })).toThrow(RangeError);
		expect(() => terms({ minFeeBps: -1 })).toThrow(RangeError);
		expect(() => terms({ maxFeeBps: MAX_FEE_BPS })).not.toThrow();
	});

	it('rejects a zero or negative ceiling, non-addresses and unknown chains', () => {
		expect(() => terms({ maxAmount: 0n })).toThrow(RangeError);
		expect(() => terms({ maxAmount: -1n })).toThrow(RangeError);
		expect(() => terms({ maxAmount: 1n << 120n })).toThrow(RangeError);
		expect(() => terms({ payer: '0x1234' })).toThrow(TypeError);
		expect(() => terms({ operator: 'operator' })).toThrow(TypeError);
		expect(() => terms({ receiver: undefined })).toThrow(TypeError);
		expect(() => terms({ feeReceiver: 'nobody' })).toThrow(TypeError);
		expect(() => terms({ chainId: 1 })).toThrow(/unsupported chain/);
	});

	it('checksums addresses and defaults feeReceiver to zero and token to the chain USDC', () => {
		const lower = '0xab5801a7d398351b8be11c439e05c5b3259aec9b';
		const pi = terms({ payer: lower, chainId: 84532 });
		expect(pi.payer).toBe('0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B');
		expect(pi.feeReceiver).toBe(ZERO);
		expect(pi.token).toBe(CHAINS[84532].usdc);
		expect(pi).toMatchObject({
			preApprovalExpiry: 1_800_000_000 + 900,
			authorizationExpiry: 1_800_000_000 + 86_400,
			refundExpiry: 1_800_000_000 + 30 * 86_400,
			minFeeBps: 0,
		});
		expect(terms().salt).not.toBe(terms().salt);
	});

	it('serialize then deserialize round-trips through JSON.stringify exactly', () => {
		for (const pi of [vectorTerms(8453), terms({ maxFeeBps: 10_000 })]) {
			const wire = JSON.parse(JSON.stringify(serializePaymentInfo(pi)));
			expect(typeof wire.maxAmount).toBe('string');
			expect(typeof wire.salt).toBe('string');
			expect(deserializePaymentInfo(wire)).toEqual(pi);
		}
		expect(() => deserializePaymentInfo(null)).toThrow(TypeError);
		expect(() => deserializePaymentInfo({ ...serializePaymentInfo(vectorTerms(8453)), maxFeeBps: 10_001 })).toThrow(RangeError);
	});
});

describe('fee bounds', () => {
	it('floors like Solidity integer division', () => {
		const pi = terms({ minFeeBps: 1000, maxFeeBps: 8000 });
		expect(feeBounds(pi, 10_000n)).toEqual({ min: 1000n, max: 8000n });
		expect(feeBounds(pi, 333n)).toEqual({ min: 33n, max: 266n });
		expect(feeBounds(pi, 1n)).toEqual({ min: 0n, max: 0n });
		expect(feeBounds(pi, 12_345_679n)).toEqual({ min: 1_234_567n, max: 9_876_543n });
	});

	it('gives min 0n when minFeeBps is 0', () => {
		expect(feeBounds(terms(), 987_654n)).toEqual({ min: 0n, max: 790_123n });
	});
});

describe('share cap (normalizeCharge)', () => {
	const pi = terms();
	const tab = { held: 2_000_000n, captured: 0n, pending: 0n };

	it('clamps a share above the payer-signed maxFeeBps', () => {
		const c = normalizeCharge(pi, tab, { amount: 100n, creator: fresh().address, creatorShareBps: 9500 });
		expect(c.creatorShareBps).toBe(8000);
		expect(normalizeCharge(pi, tab, { amount: 100n, creator: fresh().address, creatorShareBps: -5 }).creatorShareBps).toBe(0);
	});

	it('gives the zero address no share and refuses a creator that is not an address', () => {
		expect(normalizeCharge(pi, tab, { amount: 100n, creator: ZERO, creatorShareBps: 7000 })).toMatchObject({ creator: null, creatorShareBps: 0 });
		expect(normalizeCharge(pi, tab, { amount: 100n, creatorShareBps: 7000 })).toMatchObject({ creator: null, creatorShareBps: 0 });
		expect(() => normalizeCharge(pi, tab, { amount: 100n, creator: 'alice', creatorShareBps: 7000 })).toThrow(TypeError);
	});

	it('checksums the creator, cuts the memo to 200 characters and refuses a non-positive amount', () => {
		const c = normalizeCharge(pi, tab, { amount: 100n, creator: RECEIVER.toLowerCase(), memo: 'x'.repeat(300) });
		expect(c.creator).toBe(RECEIVER);
		expect(c.memo).toHaveLength(200);
		expect(() => normalizeCharge(pi, tab, { amount: 0n })).toThrow(RangeError);
	});
});

describe('grouping in planCaptures', () => {
	const pi = terms();
	const [a, b] = [fresh().address, fresh().address].sort((x, y) => (x < y ? -1 : 1));
	const charges = [
		{ id: 1, amount: 333n, creator: a, creatorShareBps: 7000 },
		{ id: 2, amount: 250_000n, creator: b, creatorShareBps: 8000 },
		{ id: 3, amount: 50_000n, creator: null, creatorShareBps: 0 },
		{ id: 4, amount: 777n, creator: a, creatorShareBps: 7000 },
	];

	it('makes one capture per creator, creators first by address, then the no-creator group', () => {
		const plan = planCaptures(pi, charges);
		expect(plan).toEqual([
			// 333 * 0.7 = 233.1 and 777 * 0.7 = 543.9: floored per charge to 233 + 543,
			// one less than flooring the group total (777).
			{ amount: 1110n, feeAmount: 776n, feeReceiver: a, chargeIds: [1, 4] },
			{ amount: 250_000n, feeAmount: 200_000n, feeReceiver: b, chargeIds: [2] },
			{ amount: 50_000n, feeAmount: 0n, feeReceiver: ZERO, chargeIds: [3] },
		]);
		for (const p of plan) {
			const { min, max } = feeBounds(pi, p.amount);
			expect(p.feeAmount >= min && p.feeAmount <= max).toBe(true);
		}
	});

	it('sends a creator group whose fee is zero with feeReceiver zero', () => {
		const plan = planCaptures(pi, [{ id: 9, amount: 1n, creator: a, creatorShareBps: 7000 }]);
		expect(plan).toEqual([{ amount: 1n, feeAmount: 0n, feeReceiver: ZERO, chargeIds: [9] }]);
	});

	it('refuses terms with minFeeBps above zero', () => {
		expect(() => planCaptures(terms({ minFeeBps: 1 }), charges)).toThrow(/minFeeBps = 0/);
	});

	it('always yields the same order for the same charges, however they arrive', () => {
		const zeroFee = { id: 5, amount: 9n, creator: fresh().address, creatorShareBps: 0 };
		const all = [...charges, zeroFee];
		const want = JSON.stringify(planCaptures(pi, all).map((p) => [p.amount, p.feeReceiver]), (_k, v) => (typeof v === 'bigint' ? String(v) : v));
		let seed = 42;
		const rand = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
		for (let i = 0; i < 50; i++) {
			const shuffled = [...all].sort(() => rand() - 0.5);
			const got = JSON.stringify(planCaptures(pi, shuffled).map((p) => [p.amount, p.feeReceiver]), (_k, v) => (typeof v === 'bigint' ? String(v) : v));
			expect(got).toBe(want);
		}
	});
});

describe('TabExhaustedError and headroom', () => {
	const pi = terms();

	it('is thrown for a charge above headroom, with code, remaining and requested', () => {
		const tab = { held: 1_000_000n, captured: 300_000n, pending: 200_000n };
		expect(headroom(tab)).toBe(500_000n);
		let err;
		try {
			normalizeCharge(pi, tab, { amount: 500_001n });
		} catch (e) {
			err = e;
		}
		expect(err).toBeInstanceOf(TabExhaustedError);
		expect(err).toMatchObject({ name: 'TabExhaustedError', code: 'tab_exhausted', remaining: 500_000n, requested: 500_001n });
	});

	it('lets a charge equal to headroom through', () => {
		expect(normalizeCharge(pi, { held: 1_000_000n, captured: 300_000n, pending: 200_000n }, { amount: 500_000n }).amount).toBe(500_000n);
	});

	it('never goes below zero', () => {
		expect(headroom({ held: 100n, captured: 80n, pending: 50n })).toBe(0n);
		expect(headroom({ held: 0n })).toBe(0n);
		expect(() => normalizeCharge(pi, { held: 100n, captured: 80n, pending: 50n }, { amount: 1n })).toThrow(TabExhaustedError);
	});
});

describe('shouldSettle and usd', () => {
	const base = { threshold: 500_000n, expiresAt: 10_000, now: 1_000 };

	it('settles only when there is something to capture and a reason to', () => {
		expect(shouldSettle({ ...base, pendingAmount: 0n })).toBe(false);
		expect(shouldSettle({ ...base, pendingAmount: 0n, closing: true })).toBe(false);
		expect(shouldSettle({ ...base, pendingAmount: 500_000n })).toBe(true);
		expect(shouldSettle({ ...base, pendingAmount: 499_999n })).toBe(false);
		expect(shouldSettle({ ...base, pendingAmount: 1n, now: 10_000 - 600 })).toBe(true);
		expect(shouldSettle({ ...base, pendingAmount: 1n, now: 10_000 - 601 })).toBe(false);
		expect(shouldSettle({ ...base, pendingAmount: 1n, closing: true })).toBe(true);
	});

	it('formats base units as dollars', () => {
		expect(usd(0n)).toBe('$0.00');
		expect(usd(1n)).toBe('$0.000001');
		expect(usd(1_500_000n)).toBe('$1.50');
		expect(usd(2_000_000n)).toBe('$2.00');
	});
});
