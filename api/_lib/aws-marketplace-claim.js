// Proof that a browser may claim an unclaimed AWS Marketplace subscription.
//
// register.js sends the buyer to /aws-marketplace/welcome?customer=<row id>.
// That id is a lookup handle, not a secret: it sits in browser history, in
// screenshots and in any page-view record of the URL. link.js and issue-key.js
// used to bind an unclaimed row to whichever signed-in account presented the
// id first, which handed the subscription (and an API key metered to the
// buyer's AWS bill) to anyone who saw that URL before the buyer finished
// signing up.
//
// register.js now also sets an HttpOnly cookie in the buyer's own browser: the
// row id plus an HMAC of it under JWT_SECRET (domain-separated, the premium
// claim_token pattern). Claiming an unclaimed row requires that cookie. Rows
// already linked to the caller need nothing; rows linked to someone else stay
// refused. A buyer on another device reopens the setup link from AWS
// Marketplace, which runs register again and sets the cookie there.

import { env } from './env.js';
import { constantTimeEquals, hmacSha256 } from './crypto.js';

export const CLAIM_COOKIE = 'twx_awsmp_claim';
// Long enough to sign up and confirm an email; short enough that a stale
// cookie on a shared machine does not linger.
export const CLAIM_MAX_AGE_S = 7 * 24 * 60 * 60;

function proofFor(rowId) {
	return hmacSha256(env.JWT_SECRET, `aws-mp-claim:${rowId}`);
}

/** Set-Cookie value that lets this browser claim `rowId`. */
export async function claimCookie(rowId) {
	const value = `${rowId}.${await proofFor(rowId)}`;
	return `${CLAIM_COOKIE}=${value}; Path=/api/aws-marketplace; HttpOnly; Secure; SameSite=Lax; Max-Age=${CLAIM_MAX_AGE_S}`;
}

function readClaim(req) {
	const header = req?.headers?.cookie;
	if (typeof header !== 'string' || !header) return null;
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		if (eq < 0) continue;
		if (part.slice(0, eq).trim() !== CLAIM_COOKIE) continue;
		const value = part.slice(eq + 1).trim();
		const dot = value.indexOf('.');
		if (dot <= 0) return null;
		return { rowId: value.slice(0, dot), proof: value.slice(dot + 1) };
	}
	return null;
}

/** Does this request carry a valid claim cookie for `rowId`? */
export async function hasClaimProof(req, rowId) {
	const claim = readClaim(req);
	if (!claim || !rowId || claim.rowId !== String(rowId)) return false;
	return constantTimeEquals(claim.proof, await proofFor(rowId));
}

export const CLAIM_REQUIRED = Object.freeze({
	error: 'claim_proof_required',
	message:
		'Open the "Set up your account" link from AWS Marketplace in this browser, then sign in here to link the subscription.',
});
