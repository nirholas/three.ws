// CDP Mandates and Payment Sessions, the two parts of a charge the payer is not
// present for: a mandate is the person's standing approval (a cap per charge and
// a cap per period, approved once on Coinbase's hosted page or by wallet
// signature), and a payment session is one charge made under it (authorize,
// capture, void).
//
// Typed against the generated client in @coinbase/cdp-sdk 1.65
// (openapi-client/generated/{mandates,payment-sessions}, schemas in
// coinbaseDeveloperPlatformAPIs.schemas.d.ts), which has no wrapper or docs.
// The calls go through api/_lib/cdp-v2.js so they are signed with the same CDP
// key helper as the rest of the repo and a test stubs one fetch boundary.
//
// Off unless COINBASE_MANDATES_ENABLED=true, the CDP key and the receiving
// account (COINBASE_MANDATES_TARGET_ACCOUNT_ID, an `account_...` id) are all set.
// Coinbase may also have to grant the account Mandates access; until it does,
// the calls answer 403 and nothing is charged.

import { CdpV2Error, cdpV2Credentials, cdpV2Request } from './cdp-v2.js';

export const MANDATE_ASSET = 'usdc';

/** Mandate statuses (MandateStatus in the generated schemas). */
export const MANDATE_STATUS = Object.freeze({
	created: 'created',
	approvalPending: 'approval_pending',
	approved: 'approval_succeeded',
	approvalFailed: 'approval_failed',
	revocationPending: 'revocation_pending',
	revoked: 'revocation_succeeded',
	revocationFailed: 'revocation_failed',
	canceled: 'canceled',
});

/** Payment session statuses (PaymentSessionStatus). */
export const SESSION_STATUS = Object.freeze({
	created: 'created',
	canceled: 'canceled',
	authorizationPending: 'authorization_pending',
	authorized: 'authorization_succeeded',
	authorizationFailed: 'authorization_failed',
	capturePending: 'capture_pending',
	captured: 'capture_succeeded',
	captureFailed: 'capture_failed',
	voidPending: 'void_pending',
	voided: 'void_succeeded',
	voidFailed: 'void_failed',
	refundPending: 'refund_pending',
	refunded: 'refund_succeeded',
});

/** The mandate configuration, or null when automatic refills are off. */
export function coinbaseMandatesConfig() {
	if (String(process.env.COINBASE_MANDATES_ENABLED || '').toLowerCase() !== 'true') return null;
	const credentials = cdpV2Credentials();
	const targetAccountId = (process.env.COINBASE_MANDATES_TARGET_ACCOUNT_ID || '').trim();
	if (!credentials || !/^account_[A-Za-z0-9-]+$/.test(targetAccountId)) return null;
	return { credentials, targetAccountId, sandbox: credentials.host !== 'api.cdp.coinbase.com' };
}

export class MandatesNotConfiguredError extends Error {
	constructor() {
		super('Automatic refills are not available right now.');
		this.status = 503;
		this.code = 'mandates_not_configured';
		this.expose = true;
	}
}

function configOrThrow(config) {
	const c = config || coinbaseMandatesConfig();
	if (!c) throw new MandatesNotConfiguredError();
	return c;
}

/** Decimal string Coinbase expects for an amount in USD, e.g. "20.00". */
export function usdString(usd) {
	return Number(usd).toFixed(2);
}

/**
 * Ask the person for a standing approval. Returns the mandate, whose `url` is the
 * hosted page they approve it on.
 * @param {{ maxPerChargeUsd: number, maxPerMonthUsd: number, successUrl: string, failureUrl: string, merchantName?: string, metadata?: Record<string, string>, idempotencyKey: string, config?: object }} o
 */
export async function createMandate({ maxPerChargeUsd, maxPerMonthUsd, successUrl, failureUrl, merchantName = 'three.ws', metadata = {}, idempotencyKey, config }) {
	const { credentials } = configOrThrow(config);
	return cdpV2Request('POST', '/v2/mandates', {
		credentials,
		idempotencyKey,
		body: {
			asset: MANDATE_ASSET,
			policy: {
				maxPerAuthorization: usdString(maxPerChargeUsd),
				maxPerPeriod: { amount: usdString(maxPerMonthUsd), period: 'month' },
			},
			approvalRedirect: { successUrl, failureUrl },
			revocationRedirect: { successUrl, failureUrl },
			customerDisplay: { merchantName },
			metadata,
		},
	});
}

export async function getMandate(mandateId, { config } = {}) {
	const { credentials } = configOrThrow(config);
	return cdpV2Request('GET', `/v2/mandates/${encodeURIComponent(mandateId)}`, { credentials });
}

export async function cancelMandate(mandateId, { reason = 'canceled by the account holder', idempotencyKey, config } = {}) {
	const { credentials } = configOrThrow(config);
	return cdpV2Request('POST', `/v2/mandates/${encodeURIComponent(mandateId)}/cancel`, { credentials, idempotencyKey, body: { reason } });
}

/**
 * One charge to our account, authorized and captured separately (autoCapture
 * off) so a capture only ever follows a successful authorization.
 * @param {{ amountUsd: number, externalReferenceId: string, metadata?: Record<string, string>, idempotencyKey: string, config?: object }} o
 */
export async function createPaymentSession({ amountUsd, externalReferenceId, metadata = {}, idempotencyKey, config }) {
	const { credentials, targetAccountId } = configOrThrow(config);
	return cdpV2Request('POST', '/v2/payment-sessions', {
		credentials,
		idempotencyKey,
		body: {
			amount: usdString(amountUsd),
			asset: MANDATE_ASSET,
			target: { accountId: targetAccountId, asset: MANDATE_ASSET },
			autoCapture: false,
			externalReferenceId,
			customerDisplay: { merchantName: 'three.ws' },
			metadata,
		},
	});
}

export async function authorizeWithMandate(paymentSessionId, { mandateId, externalReferenceId, idempotencyKey, config }) {
	const { credentials } = configOrThrow(config);
	return cdpV2Request('POST', `/v2/payment-sessions/${encodeURIComponent(paymentSessionId)}/authorizations/mandate`, {
		credentials,
		idempotencyKey,
		body: { mandateId, externalReferenceId },
	});
}

export async function capturePaymentSession(paymentSessionId, { amountUsd, externalReferenceId, idempotencyKey, config }) {
	const { credentials } = configOrThrow(config);
	return cdpV2Request('POST', `/v2/payment-sessions/${encodeURIComponent(paymentSessionId)}/captures`, {
		credentials,
		idempotencyKey,
		body: { amount: usdString(amountUsd), finalCapture: true, externalReferenceId },
	});
}

export async function getPaymentSession(paymentSessionId, { config } = {}) {
	const { credentials } = configOrThrow(config);
	return cdpV2Request('GET', `/v2/payment-sessions/${encodeURIComponent(paymentSessionId)}`, { credentials });
}

export async function voidPaymentSession(paymentSessionId, { idempotencyKey, config } = {}) {
	const { credentials } = configOrThrow(config);
	return cdpV2Request('POST', `/v2/payment-sessions/${encodeURIComponent(paymentSessionId)}/voids`, { credentials, idempotencyKey, body: {} });
}

// Statuses with which Coinbase refuses the charge itself: a policy cap, a
// revoked mandate, too little in the wallet. 401 and 403 are about our key or
// our account's access, never the person's, so they are not among them.
const REFUSAL_STATUSES = new Set([400, 402, 409, 422]);

/**
 * True when Coinbase refused the request itself, as opposed to being
 * unreachable or refusing our key. A refusal is final for that charge; anything
 * else is retried on the next pass with the same idempotency key.
 */
export function isRefusal(err) {
	return err instanceof CdpV2Error && REFUSAL_STATUSES.has(err.upstreamStatus);
}
