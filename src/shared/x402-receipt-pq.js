// Post-quantum co-signature for x402 Offer & Receipt receipts
// (three.ws/pq-cosign/v1, purpose "x402-receipt").
//
// A receipt is the durable proof that a payment bought a resource. It is signed
// classically: EIP-712 over secp256k1 by default, or a JWS (EdDSA or ES256K)
// when OFFER_RECEIPT_FORMAT=jws. Both curves fall to a quantum computer, and a
// forged receipt is forgeable retroactively, so the platform co-signs the
// copies it keeps with ML-DSA-87 (see api/_lib/x402/offer-receipt-pq.js).
//
// What the co-signature covers. The wire receipt is
//
//   { format, payload?, signature }          (format "eip712" carries payload;
//                                              format "jws" carries the payload
//                                              inside the compact JWS)
//
// and `message` is the UTF-8 of that object with every key sorted, `pq`
// removed. The classical signature is therefore inside the signed bytes: the
// co-signature attests to the exact (payload, classical signature) pair, so it
// cannot be moved onto a different receipt and a receipt whose classical half
// was swapped fails.
//
// `issuer` is the did:web of the receipt's resource origin
// (`did:web:three.ws`). Per the x402 Offer & Receipt spec the signing key is
// authorised for the service identified by the payload's resourceUrl, and that
// service's DID document (/.well-known/did.json) is where the ML-DSA-87 key
// is published beside the classical one.
//
// Policy. Receipts the buyer already holds (the PAYMENT-RESPONSE header carries
// the classical receipt only, ML-DSA-87 signatures are too large for a header)
// can never gain a co-signature, so this purpose is "checked when present":
// a `pq` that is there must verify, a missing one is reported, never fatal.

import { evaluatePqCosign, fromBase64url } from './pq-cosign.js';

export const X402_RECEIPT_PQ_PURPOSE = 'x402-receipt';

const dec = new TextDecoder();
const enc = new TextEncoder();

function sortedJson(value) {
	if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) throw new Error('x402-receipt: non-finite number in receipt');
		return JSON.stringify(value);
	}
	if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`;
	if (typeof value === 'object') {
		const keys = Object.keys(value)
			.filter((k) => value[k] !== undefined)
			.sort();
		return `{${keys.map((k) => `${JSON.stringify(k)}:${sortedJson(value[k])}`).join(',')}}`;
	}
	throw new Error(`x402-receipt: unsupported value of type ${typeof value}`);
}

/** The payload object of a receipt, whichever format carries it, or null. */
function receiptPayload(receipt) {
	if (receipt?.format === 'eip712') return receipt.payload && typeof receipt.payload === 'object' ? receipt.payload : null;
	if (receipt?.format === 'jws' && typeof receipt.signature === 'string') {
		const part = receipt.signature.split('.')[1];
		if (!part) return null;
		try {
			const payload = JSON.parse(dec.decode(fromBase64url(part)));
			return payload && typeof payload === 'object' ? payload : null;
		} catch {
			return null;
		}
	}
	return null;
}

/** `did:web:<host>` for the receipt's resource origin, or null when it names none. */
export function receiptPqIssuer(receipt) {
	const resourceUrl = receiptPayload(receipt)?.resourceUrl;
	if (typeof resourceUrl !== 'string') return null;
	try {
		const { host, protocol } = new URL(resourceUrl);
		if (protocol !== 'https:' && protocol !== 'http:') return null;
		return `did:web:${host.replace(':', '%3A')}`;
	} catch {
		return null;
	}
}

/**
 * The statement ML-DSA-87 signs for a receipt, or null when the receipt is not
 * one we can bind (no format, no signature, no resource URL).
 * @returns {{ purpose: string, issuer: string, message: Uint8Array } | null}
 */
export function receiptPqStatement(receipt) {
	if (!receipt || typeof receipt !== 'object' || typeof receipt.signature !== 'string') return null;
	const issuer = receiptPqIssuer(receipt);
	if (!issuer) return null;
	const { pq, ...signed } = receipt;
	let message;
	try {
		message = enc.encode(sortedJson(signed));
	} catch {
		return null;
	}
	return { purpose: X402_RECEIPT_PQ_PURPOSE, issuer, message };
}

/**
 * Apply the co-signature policy to a receipt. Never throws.
 * @param {object} receipt the stored or served receipt (with or without `pq`)
 * @param {{ keys?: unknown, require?: boolean }} [policy]
 */
export function evaluateReceiptPq(receipt, policy = {}) {
	const statement = receiptPqStatement(receipt);
	if (!statement) return { ok: false, present: receipt?.pq != null, verified: false, reason: 'receipt_unbindable', kid: null };
	return evaluatePqCosign(receipt.pq, statement, policy);
}
