// api/_lib/x402/prepaid-withdraw.js
//
// The way OUT of the closed x402 prepaid product (api/_lib/closed-products.js,
// key x402_prepaid): a buyer takes back the whole unspent balance.
//
// Who may withdraw. Balances are keyed by the Solana wallet that funded them
// (prepaid-chain.js#verifyPrepaidDeposit names the signing sender). Withdrawing
// therefore needs a fresh Sign-In-With-Solana style message signed by that exact
// wallet. The server issues a challenge (stateless HMAC nonce bound to the
// address, 5 minute expiry), rebuilds the canonical message from what the wallet
// signed and refuses anything that differs, then verifies the ed25519 signature.
//
// Where the money goes. Only to the funding wallet. The destination is never a
// request field: it is the verified signer, and a CHECK constraint on the table
// (destination = payer) makes any other row impossible.
//
// Race safety. The balance is claimed by ONE statement that locks the account
// row, zeroes it and inserts the withdrawal row, so two concurrent requests
// cannot both be paid. The nonce is unique, so a captured request cannot be
// replayed. A payout that definitively failed restores the balance in one
// statement; one that may have landed is parked for an operator and never
// blindly retried (re-sending could pay twice).
//
// Sanctions. An exit is still a money move, and OFAC forbids paying a wallet on
// the Treasury SDN list. The destination is screened before the balance is
// claimed, so a sanctioned wallet is refused (451 sanctioned_address) and its
// balance stays held exactly as it was: blocked, never paid and never taken.

import { randomUUID } from 'node:crypto';
import { sql } from '../db.js';
import { env } from '../env.js';
import { constantTimeEquals, hmacSha256, randomToken } from '../crypto.js';
import { parseSiwsMessage, verifySiwsSignature } from '../siws.js';
import { isDefinitiveFailure } from './prepaid-settle.js';
import { sanctionedError, screenForMoneyMove } from '../sanctions-screen.js';
import { PREPAID_ASSET, PREPAID_NETWORK } from './prepaid-constants.js';

export const WITHDRAW_CHALLENGE_TTL_MS = 5 * 60 * 1000;

const STATEMENT =
	'Withdraw my entire unspent three.ws prepaid x402 balance. The USDC returns to this same wallet and nothing else is signed.';

function fail(status, code, message) {
	return Object.assign(new Error(message), { status, code });
}

function appOrigin() {
	return env.APP_ORIGIN;
}

async function mac(address, rand, expMs) {
	const full = await hmacSha256(env.JWT_SECRET, `x402-prepaid-withdraw:${address}:${rand}:${expMs}`);
	return String(full).replace(/[^A-Za-z0-9]/g, '').slice(0, 32);
}

/** The exact text the wallet signs. Built identically for the challenge and the check. */
export function withdrawMessage({ domain, uri, address, nonce, issuedAt, expiresAt }) {
	return [
		`${domain} wants you to sign in with your Solana account:`,
		address,
		'',
		STATEMENT,
		'',
		`URI: ${uri}`,
		'Version: 1',
		'Chain ID: mainnet',
		`Nonce: ${nonce}`,
		`Issued At: ${issuedAt}`,
		`Expiration Time: ${expiresAt}`,
	].join('\n');
}

/**
 * A fresh challenge for one wallet.
 * @param {{ address: string, now?: number }} args
 */
export async function buildWithdrawChallenge({ address, now = Date.now() }) {
	const origin = appOrigin();
	const rand = randomToken(12).replace(/[^A-Za-z0-9]/g, '').padEnd(12, '0').slice(0, 16);
	const expMs = now + WITHDRAW_CHALLENGE_TTL_MS;
	const nonce = `${rand}-${expMs}-${await mac(address, rand, expMs)}`;
	const issuedAt = new Date(now).toISOString();
	const expiresAt = new Date(expMs).toISOString();
	const message = withdrawMessage({ domain: new URL(origin).host, uri: origin, address, nonce, issuedAt, expiresAt });
	return { message, nonce, issuedAt, expiresAt };
}

/**
 * Check a signed withdrawal request. Returns the verified wallet and nonce, or
 * throws a coded 4xx error. Nothing here touches the ledger.
 * @param {{ message: unknown, signature: unknown, now?: number }} args
 * @returns {Promise<{ address: string, nonce: string }>}
 */
export async function verifyWithdrawRequest({ message, signature, now = Date.now() }) {
	if (typeof message !== 'string' || typeof signature !== 'string' || !message || !signature) {
		throw fail(400, 'bad_request', 'message and signature are required');
	}
	const fields = parseSiwsMessage(message);
	if (!fields?.nonce || !fields.issuedAt || !fields.expirationTime) {
		throw fail(400, 'invalid_message', 'malformed withdrawal message');
	}
	const m = /^([A-Za-z0-9]+)-(\d{10,16})-([A-Za-z0-9]+)$/.exec(fields.nonce);
	if (!m) throw fail(400, 'invalid_nonce', 'unrecognised nonce');
	const [, rand, expRaw, tag] = m;
	const expMs = Number(expRaw);
	if (!constantTimeEquals(await mac(fields.address, rand, expRaw), tag)) {
		throw fail(401, 'invalid_nonce', 'this challenge was not issued to that wallet');
	}
	if (now > expMs) throw fail(401, 'expired', 'this challenge expired; request a new one');

	const origin = appOrigin();
	const canonical = withdrawMessage({
		domain: new URL(origin).host,
		uri: origin,
		address: fields.address,
		nonce: fields.nonce,
		issuedAt: fields.issuedAt,
		expiresAt: new Date(expMs).toISOString(),
	});
	if (message !== canonical) {
		throw fail(400, 'invalid_message', 'the signed text is not the withdrawal challenge for this site');
	}
	if (Date.parse(fields.issuedAt) > now + 60_000 || expMs - Date.parse(fields.issuedAt) > WITHDRAW_CHALLENGE_TTL_MS) {
		throw fail(401, 'invalid_message', 'the challenge timestamps are not valid');
	}

	let ok = false;
	try {
		ok = verifySiwsSignature(message, signature, fields.address);
	} catch {
		ok = false;
	}
	if (!ok) throw fail(401, 'invalid_signature', 'the signature does not match the wallet');
	return { address: fields.address, nonce: fields.nonce };
}

/**
 * Atomically claim the payer's whole balance for a withdrawal. One statement
 * locks the account row, zeroes it and writes the pending withdrawal, so a second
 * concurrent claim sees a zero balance and gets null. A nonce already used makes
 * the insert violate its unique index and the whole statement rolls back.
 *
 * @returns {Promise<{ id: string, amountAtomics: bigint } | null>} null when there is nothing to withdraw
 */
export async function claimWithdrawal({ payer, nonce }) {
	const id = randomUUID();
	const rows = await sql`
		with cur as (
			select balance_atomic as amt from x402_prepaid_accounts
			where payer = ${payer}::text and network = ${PREPAID_NETWORK}::text and asset = ${PREPAID_ASSET}::text
			  and balance_atomic > 0
			for update
		), zeroed as (
			update x402_prepaid_accounts a
			set balance_atomic = 0, updated_at = now()
			from cur
			where a.payer = ${payer}::text and a.network = ${PREPAID_NETWORK}::text and a.asset = ${PREPAID_ASSET}::text
			returning cur.amt as amt
		)
		insert into x402_prepaid_withdrawals (id, payer, network, asset, amount_atomic, destination, nonce, status)
		select ${id}::uuid, ${payer}::text, ${PREPAID_NETWORK}::text, ${PREPAID_ASSET}::text, amt,
		       ${payer}::text, ${nonce}::text, 'pending'
		from zeroed
		returning id::text as id, amount_atomic::text as amount
	`;
	if (!rows.length) return null;
	return { id: rows[0].id, amountAtomics: BigInt(rows[0].amount) };
}

async function markSent(id, signature) {
	await sql`
		update x402_prepaid_withdrawals
		set status = 'sent', tx_signature = ${signature}::text, settled_at = now()
		where id = ${id}::uuid and status = 'pending'
	`;
}

/** Definitive failure: mark failed and put the amount back on the balance, atomically. */
async function releaseWithdrawal(id, message) {
	await sql`
		with w as (
			update x402_prepaid_withdrawals
			set status = 'failed', error = ${String(message).slice(0, 500)}::text, settled_at = now()
			where id = ${id}::uuid and status = 'pending'
			returning payer, network, asset, amount_atomic
		)
		update x402_prepaid_accounts a
		set balance_atomic = a.balance_atomic + w.amount_atomic, updated_at = now()
		from w
		where a.payer = w.payer and a.network = w.network and a.asset = w.asset
	`;
}

async function parkWithdrawal(id, message) {
	await sql`
		update x402_prepaid_withdrawals
		set status = 'unconfirmed', error = ${String(message).slice(0, 500)}::text
		where id = ${id}::uuid and status = 'pending'
	`;
}

/**
 * Withdraw a verified wallet's whole prepaid balance back to that wallet.
 *
 * `send` is the on-chain leg: `({ id, destination, amountAtomics }) => signature`.
 * It throws with a definitive code (see prepaid-settle.js#isDefinitiveFailure)
 * when the transaction did not land.
 *
 * @param {{ payer: string, nonce: string,
 *           send: (args: { id: string, destination: string, amountAtomics: bigint }) => Promise<string>,
 *           onUnconfirmed?: (info: { id: string, payer: string, amountAtomics: bigint, error: string }) => Promise<void> | void }} args
 * @returns {Promise<
 *   { status: 'empty' } |
 *   { status: 'sent', id: string, amountAtomics: bigint, signature: string, destination: string } |
 *   { status: 'failed', id: string, amountAtomics: bigint, error: string } |
 *   { status: 'unconfirmed', id: string, amountAtomics: bigint, error: string }>}
 */
export async function withdrawPrepaid({ payer, nonce, send, onUnconfirmed }) {
	const hits = await screenForMoneyMove([payer], { context: 'x402-prepaid-withdraw' });
	if (hits.length) throw sanctionedError();
	let claimed;
	try {
		claimed = await claimWithdrawal({ payer, nonce });
	} catch (err) {
		if ((err?.code || err?.sourceError?.code) === '23505') {
			throw fail(409, 'nonce_used', 'this signed request was already used; sign a new one');
		}
		throw err;
	}
	if (!claimed) return { status: 'empty' };
	const { id, amountAtomics } = claimed;
	try {
		const signature = await send({ id, destination: payer, amountAtomics });
		await markSent(id, signature);
		return { status: 'sent', id, amountAtomics, signature, destination: payer };
	} catch (err) {
		const message = err?.message || String(err);
		if (isDefinitiveFailure(err)) {
			await releaseWithdrawal(id, message);
			return { status: 'failed', id, amountAtomics, error: message };
		}
		await parkWithdrawal(id, message);
		if (onUnconfirmed) {
			await Promise.resolve(onUnconfirmed({ id, payer, amountAtomics, error: message })).catch(() => {});
		}
		return { status: 'unconfirmed', id, amountAtomics, error: message };
	}
}

/**
 * The wallet's last withdrawals, newest first, so a buyer whose connection dropped
 * mid-request can see what happened.
 * @param {string} payer
 */
export async function recentWithdrawals(payer, limit = 5) {
	const rows = await sql`
		select id::text as id, amount_atomic::text as amount, status, tx_signature, created_at
		from x402_prepaid_withdrawals
		where payer = ${payer}::text and network = ${PREPAID_NETWORK}::text and asset = ${PREPAID_ASSET}::text
		order by created_at desc
		limit ${limit}
	`;
	return rows.map((r) => ({
		id: r.id,
		amount_atomics: r.amount,
		status: r.status,
		tx_signature: r.tx_signature,
		created_at: r.created_at,
	}));
}
