// Solana Pay verification (locate a payment by its reference key, then assert
// the transfer) over the platform's failover RPC lanes.
//
// @solana/pay 1.x is built on @solana/kit: it reads through a kit `Rpc`, takes
// kit `Address` strings and a plain-number UI amount. Every payment flow here
// holds web3.js PublicKeys and BigNumber amounts, so this module converts at
// that one boundary and the callers stay on their existing types.
//
// validateTransfer inspects only the LAST instruction of the transaction for
// the transfer and its reference keys (and the one before it for a memo), so
// every builder that wants a payment found must put the reference-bound leg
// last. See api/_lib/solana/gasless-tx.js and api/purchase/skill.js.
//
// Two gaps in @solana/pay are closed here rather than worked around in every
// caller:
//
// 1. pay values the recipient token account from its balance entries but never
//    reads the mint on them. Since 1.2 it also accepts an account this
//    transaction opened (an idempotent ATA create ahead of the transfer, which
//    every builder here emits for a first-time seller or treasury) by counting
//    its missing pre balance as zero. The account is the recipient's associated
//    account for the requested mint, so on chain it can only hold that mint;
//    the post balance entry is checked against the mint anyway, on every SPL
//    payment, so a malformed or spoofed RPC response cannot pass another
//    token's balance off as the price.
// 2. pay compares the memo program to MEMO_PROGRAM_ADDRESS from
//    @solana-program/memo, which 0.16 moved to the v4 program. Wallets write
//    memos with the v3 program (MemoSq4...), so pay's own memo check refused
//    every real memo. The memo is checked here against all supported Memo
//    program versions instead, and never passed to pay.

import {
	address,
	decompileTransactionMessage,
	getBase64Codec,
	getCompiledTransactionMessageCodec,
	getTransactionCodec,
	signature as toSignature,
} from '@solana/kit';
import { SUPPORTED_MEMO_PROGRAM_ADDRESSES } from '@solana-program/memo';
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { TOKEN_2022_PROGRAM_ADDRESS } from '@solana-program/token-2022';
import {
	findReference as payFindReference,
	validateTransfer as payValidateTransfer,
	FindReferenceError,
	ValidateTransferError,
} from '@solana/pay';
import { solanaKitRpc } from './kit-rpc.js';

export { FindReferenceError, ValidateTransferError };

const toAddress = (value) => address(typeof value === 'string' ? value : value.toBase58());

// validateTransfer converts the UI amount to base units with toFixed(decimals),
// which is exact for any amount a payment flow prices (pay itself rejects more
// than 15 significant digits rather than rounding silently).
function toUiAmount(amount) {
	const n = typeof amount === 'number' ? amount : Number(amount.toString());
	if (!Number.isFinite(n) || n < 0) throw new ValidateTransferError('amount invalid');
	return n;
}

function decodeTransaction(response) {
	const [base64] = response.transaction;
	const tx = getTransactionCodec().decode(getBase64Codec().encode(base64));
	const compiled = getCompiledTransactionMessageCodec().decode(tx.messageBytes);
	return {
		instructions: [...decompileTransactionMessage(compiled).instructions],
		staticAccounts: compiled.staticAccounts,
	};
}

const TOKEN_PROGRAMS = [TOKEN_PROGRAM_ADDRESS, TOKEN_2022_PROGRAM_ADDRESS];

// The transaction's account keys in runtime order: static keys, then the
// writable and readonly addresses its lookup tables loaded (the order pay and
// the balance entries' accountIndex use).
function accountKeys(response, staticAccounts) {
	const loaded = response.meta?.loadedAddresses;
	return [...staticAccounts, ...(loaded?.writable ?? []), ...(loaded?.readonly ?? [])];
}

// pay has already validated the transfer instruction's program, destination,
// mint and references and the amount; this proves the recipient account's post
// balance entry is for the requested mint.
async function validateRecipientMint(response, { recipient, splToken }) {
	const { instructions, staticAccounts } = decodeTransaction(response);
	const transfer = instructions.at(-1);
	if (!transfer || !TOKEN_PROGRAMS.includes(transfer.programAddress)) throw new ValidateTransferError('invalid transfer');
	const [ata] = await findAssociatedTokenPda({ owner: recipient, mint: splToken, tokenProgram: transfer.programAddress });
	const index = accountKeys(response, staticAccounts).indexOf(ata);
	const post = index === -1 ? null : response.meta?.postTokenBalances?.find((b) => b.accountIndex === index);
	if (!post || post.mint !== splToken) throw new ValidateTransferError('invalid transfer mint');
}

function validateMemo(response, memo) {
	const { instructions } = decodeTransaction(response);
	const memoIx = instructions.at(-2);
	if (!memoIx) throw new ValidateTransferError('missing memo instruction');
	if (!SUPPORTED_MEMO_PROGRAM_ADDRESSES.includes(memoIx.programAddress)) {
		throw new ValidateTransferError('invalid memo program');
	}
	if (!memoIx.data || new TextDecoder().decode(memoIx.data) !== memo) throw new ValidateTransferError('invalid memo');
}

/**
 * Oldest transaction signature that carries `reference`.
 * @param {import('@solana/web3.js').PublicKey | string} reference
 * @param {{ network?: 'mainnet'|'devnet', commitment?: 'confirmed'|'finalized' }} [opts]
 * @returns {Promise<{ signature: string, slot: bigint|number, err: unknown }>}
 * @throws {FindReferenceError} when no transaction references the key yet
 */
export async function findReference(reference, { network = 'mainnet', commitment = 'confirmed' } = {}) {
	return payFindReference(solanaKitRpc(network), toAddress(reference), { commitment });
}

/**
 * Assert that `signature` is a Solana Pay transfer of at least `amount` (UI
 * units) to `recipient`, optionally in `splToken`, bound to `reference`.
 * @param {string} signature
 * @param {{
 *   recipient: import('@solana/web3.js').PublicKey | string,
 *   amount: number | string | { toString(): string },
 *   splToken?: import('@solana/web3.js').PublicKey | string,
 *   reference?: import('@solana/web3.js').PublicKey | string | Array<import('@solana/web3.js').PublicKey | string>,
 *   memo?: string,
 * }} fields
 * @param {{ network?: 'mainnet'|'devnet', commitment?: 'confirmed'|'finalized' }} [opts]
 * @throws {ValidateTransferError} when the transaction does not satisfy `fields`
 */
export async function validateTransfer(
	signature,
	{ recipient, amount, splToken, reference, memo },
	{ network = 'mainnet', commitment = 'confirmed' } = {},
) {
	const fields = { recipient: toAddress(recipient), amount: toUiAmount(amount) };
	if (splToken) fields.splToken = toAddress(splToken);
	if (reference) fields.reference = Array.isArray(reference) ? reference.map(toAddress) : toAddress(reference);
	const response = await payValidateTransfer(solanaKitRpc(network), toSignature(signature), fields, { commitment });
	if (fields.splToken) await validateRecipientMint(response, fields);
	if (memo !== undefined) validateMemo(response, memo);
	return response;
}
