import { encodeBase58 } from 'ethers';

// The node's answers that mean it looked at the transaction and did not pass it on.
const REFUSED = /^Transaction (simulation failed|signature verification failure)/i;

// How long to wait for an answer. A request that stalls never fails by itself.
const SEND_TIMEOUT_MS = 30_000;
const STATUS_TIMEOUT_MS = 10_000;

/**
 * Reject when a request has no answer in time. The request itself is not
 * cancelled, so it may still take effect.
 */
export function withTimeout(request, ms, message = 'The request timed out.') {
	let timer;
	const limit = new Promise((_resolve, reject) => {
		timer = setTimeout(() => reject(new Error(message)), ms);
	});
	return Promise.race([request, limit]).finally(() => clearTimeout(timer));
}

// Only these are final. A slot seen at `processed` can still be dropped, and the
// transaction can then land with another result.
const isFinal = (status) =>
	status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized';

/**
 * Send a signed transaction. Throws only when the node refused it. Any other
 * failure, such as a dropped connection or no answer, may have come after the node
 * passed the transaction on, so the signature is returned and its status decides.
 *
 * @param {import('@solana/web3.js').Connection} conn
 * @param {import('@solana/web3.js').Transaction | import('@solana/web3.js').VersionedTransaction} signed
 * @param {import('@solana/web3.js').SendOptions} options
 * @returns {Promise<string>} The signature.
 */
export async function sendSigned(conn, signed, options) {
	const raw = signed.serialize();
	try {
		return await withTimeout(conn.sendRawTransaction(raw, options), SEND_TIMEOUT_MS);
	} catch (err) {
		const answer = err?.transactionMessage || '';
		// "Already processed" is also a failed simulation, of a transaction that landed.
		if (REFUSED.test(answer) && !/already been processed/i.test(answer)) throw err;
		// The first signature names the transaction. A legacy one has it as `signature`.
		return encodeBase58(signed.signature ?? signed.signatures[0]);
	}
}

/**
 * Poll over HTTP until the transaction is confirmed or has failed for good.
 *
 * @param {import('@solana/web3.js').Connection} conn
 * @param {string} signature
 * @param {number} [timeoutMs]
 * @returns {Promise<import('@solana/web3.js').SignatureStatus | null>}
 *   The final status, with `err` set when it failed. Null when the time ran out:
 *   the transaction may still land.
 */
export async function waitForFinalStatus(conn, signature, timeoutMs = 60_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		// A failed or stalled poll says nothing about the transaction, so keep asking until the deadline.
		const { value } = await withTimeout(
			conn.getSignatureStatuses([signature]),
			Math.min(STATUS_TIMEOUT_MS, deadline - Date.now()),
		).catch(() => ({}));
		if (isFinal(value?.[0])) return value[0];
		await new Promise((r) => setTimeout(r, 1500));
	}
	return null;
}

/**
 * Settle the question a confirmation timeout leaves open: did the transaction
 * land? Asked before a visitor is allowed to send the same payment again.
 *
 * @param {import('@solana/web3.js').Connection} conn
 * @param {{ signature: string, blockhash?: string }} tx  `blockhash` is the one the transaction was signed with.
 * @returns {Promise<'confirmed'|'failed'|'expired'|'pending'>}
 *   'failed' and 'expired' are final: nothing moved and nothing will. 'pending'
 *   also covers a check that could not be made, so it never permits a resend.
 */
export async function checkTransaction(conn, { signature, blockhash }) {
	// Expiry is read first, at finalized: a transaction that made it in before
	// then is already visible to the status lookup below. A blockhash too new to
	// be finalized is not valid there either, but it is at confirmed.
	const invalidAt = (commitment) =>
		withTimeout(conn.isBlockhashValid(blockhash, { commitment }), STATUS_TIMEOUT_MS)
			.then((r) => r?.value === false, () => false);
	const expired = (await Promise.all(['confirmed', 'finalized'].map(invalidAt))).every(Boolean);
	const { value } = await withTimeout(
		conn.getSignatureStatuses([signature], { searchTransactionHistory: true }),
		STATUS_TIMEOUT_MS,
	).catch(() => ({}));
	const status = value?.[0];
	if (isFinal(status)) return status.err ? 'failed' : 'confirmed';
	return status === null && expired ? 'expired' : 'pending';
}
