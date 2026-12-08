// /api/x402/vanity-premium reserves a row, then proves it can decrypt the stored
// key before settling the buyer's payment. When that decrypt failed it answered
// "not charged, retry shortly" but left the row in `reserved` with the failed
// payment's id. Nothing ever expires a vanity reservation, so the address was
// gone from the shelf for good. The failed purchase must hand the row back.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const ADDRESS = 'THREEsynthetic1111111111111111111111111111';
const store = {
	listAvailable: vi.fn(),
	countAvailable: vi.fn(),
	inventoryStats: vi.fn(),
	getPublicItem: vi.fn(),
	reserveForPurchase: vi.fn(),
	peekReservedSecret: vi.fn(),
	reserveAndReveal: vi.fn(),
	releaseReservation: vi.fn(),
	isDbUnavailableError: () => false,
};
const settlePayment = vi.fn();

vi.mock('../api/_lib/vanity-inventory-store.js', () => store);
vi.mock('../api/_lib/vanity-vault.js', () => ({
	openSecret: vi.fn(async () => {
		throw new Error('KMS decrypt refused: PERMISSION_DENIED');
	}),
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { publicIp: async () => ({ success: true }) },
	clientIp: () => '203.0.113.7',
}));
vi.mock('../api/_lib/x402-spec.js', () => ({
	send402: vi.fn((res) => res.end()),
	verifyPayment: vi.fn(async () => ({ payer: 'buyer' })),
	settlePayment,
	encodePaymentResponseHeader: () => '',
	buildExactRequirements: () => [{ scheme: 'exact' }],
	resolveResourceUrl: () => 'https://three.ws/api/x402/vanity-premium',
	buildBazaarSchema: () => ({}),
}));
vi.mock('../api/_lib/x402/payment-identifier-server.js', () => ({
	PAYMENT_IDENTIFIER: 'payment-identifier',
	checkCache: async () => ({ kind: 'miss' }),
	claimSlotOrRespond: async () => true,
	extractIdFromHeader: () => 'pay-1',
	hashPaymentProof: () => 'h',
	hashRequestPayload: () => 'p',
	paymentIdentifierExtension: () => ({}),
	releaseSlot: vi.fn(async () => {}),
	storeResponse: vi.fn(),
	writeCachedResponse: vi.fn(),
	writeConflict: vi.fn(),
}));
vi.mock('../api/_lib/x402/bazaar-helpers.js', () => ({ withService: (x) => x }));

const { default: handler } = await import('../api/x402/vanity-premium.js');

function fakeRes() {
	const res = {
		statusCode: 200,
		headers: {},
		body: '',
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		writeHead(code, h) { this.statusCode = code; Object.assign(this.headers, h || {}); return this; },
		end(chunk) { if (chunk) this.body += chunk; this.writableEnded = true; return this; },
		write(chunk) { this.body += chunk; return true; },
	};
	return res;
}

describe('vanity-premium: a decrypt failure before settle', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		store.getPublicItem.mockResolvedValue({
			address: ADDRESS, status: 'available', priceUsd: 2, patternLabel: 'THREE…', rarityTier: 'rare',
		});
		store.reserveForPurchase.mockResolvedValue({ ok: true, item: { address: ADDRESS } });
		store.peekReservedSecret.mockResolvedValue({ ok: true, ciphertext: 'kms1:x', scheme: 'gcp-kms+aes-256-gcm' });
		store.releaseReservation.mockResolvedValue({ released: true });
	});

	it('never charges the buyer and hands the row back to the shelf', async () => {
		const req = {
			method: 'GET',
			url: `/api/x402/vanity-premium?address=${ADDRESS}`,
			query: { address: ADDRESS },
			headers: { 'x-payment': 'proof' },
		};
		const res = fakeRes();
		await handler(req, res);

		expect(res.statusCode).toBe(502);
		expect(JSON.parse(res.body).error).toBe('decrypt_failed');
		expect(settlePayment).not.toHaveBeenCalled();
		expect(store.releaseReservation).toHaveBeenCalledWith(ADDRESS, { paymentId: 'pay-1' });
	});
});
