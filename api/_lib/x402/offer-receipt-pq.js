// Server side of the ML-DSA-87 co-signature on x402 receipts
// (src/shared/x402-receipt-pq.js holds the construction and the policy).
//
// What is co-signed, and what is not:
//
//   - Receipts. The classical receipt is what goes on the wire, in the
//     X-PAYMENT-RESPONSE header. An ML-DSA-87 signature is 4,627 bytes (about
//     6.2 KB as base64url), and a header that size is silently dropped by the
//     production load balancer (it already dropped an 8 KB PAYMENT-REQUIRED
//     once). So the wire receipt stays classical and the platform co-signs the
//     copy it STORES in x402_receipts, which /api/x402/my-receipts serves back
//     and /api/x402/verify-receipt checks.
//   - Offers. They are ephemeral (valid for at most 300 s, re-issued on every
//     402), they ride in the 402 body and its 7 KB PAYMENT-REQUIRED mirror, and
//     nothing stores them, so a co-signature could neither fit nor outlive
//     them. They stay classical-only by design.

import * as jose from 'jose';
import { verifyReceiptSignatureEIP712, verifyReceiptSignatureJWS } from '@x402/extensions';

import { maybeCosign, pqVerifyPolicy } from '../pq-attester.js';
import { evaluateReceiptPq, receiptPqStatement } from '../../../src/shared/x402-receipt-pq.js';
import { getIssuer } from './offer-receipt-issuer.js';

/**
 * The receipt with its ML-DSA-87 co-signature attached under `pq`. Returns the
 * receipt unchanged when no key is configured or the receipt names no resource
 * origin to bind. Throws only when the configured key is unusable, so callers
 * decide whether that may drop the classical receipt (it must not).
 */
export function cosignReceipt(receipt) {
	const statement = receiptPqStatement(receipt);
	if (!statement) return receipt;
	const pq = maybeCosign(statement);
	return pq ? { ...receipt, pq } : receipt;
}

/** Evaluate a stored or served receipt's co-signature under the server policy (checked when present). */
export function evaluateStoredReceipt(receipt) {
	return evaluateReceiptPq(receipt, pqVerifyPolicy({ buyerHeld: true }));
}

/**
 * An async `(receipt) => boolean` that checks a receipt's CLASSICAL signature
 * against the issuer this server is configured with, or null when none is.
 * The backfill uses it so a co-signature is only ever added to a receipt this
 * platform really signed.
 */
export async function classicalReceiptVerifier() {
	let built;
	try {
		built = await getIssuer();
	} catch {
		return null;
	}
	if (!built) return null;
	if (built.format === 'eip712') {
		const expected = String(built.signerAddress).toLowerCase();
		return async (receipt) => {
			if (receipt?.format !== 'eip712') return false;
			try {
				const { signer } = await verifyReceiptSignatureEIP712(receipt);
				return String(signer).toLowerCase() === expected;
			} catch {
				return false;
			}
		};
	}
	if (built.format === 'jws' && built.publicKey) {
		const { jwk, alg } = built.publicKey;
		const key = await jose.importJWK({ ...jwk, alg }, alg);
		return async (receipt) => {
			if (receipt?.format !== 'jws') return false;
			try {
				await verifyReceiptSignatureJWS(receipt, key);
				return true;
			} catch {
				return false;
			}
		};
	}
	return null;
}
