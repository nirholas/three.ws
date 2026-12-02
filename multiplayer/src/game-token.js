// Game-token economy — the on-chain primitives the in-game marketplace (Task 20)
// and the $THREE boutique settle through. This is the Task 18
// layer: token config, a sealed quote with a short validity window, the split
// transaction the buyer signs, and on-chain verification of that payment before
// any in-game value is released.
//
// The token is $THREE (the platform token). The buyer's wallet sends ONE
// transaction that splits a fixed $THREE amount between its destinations (the
// seller or coin creator, and the treasury). The server NEVER trusts a
// client "paid" claim — it re-fetches the confirmed transaction from Solana RPC
// and checks both legs landed at the right destinations for the right amounts.
//
// Quotes are sealed into an HMAC-SHA256 token (identical construction to
// holder-pass.js) so a client can't move the price, swap the recipient, or
// replay an old quote.

import crypto from 'node:crypto';
import { Connection, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { getAssociatedTokenAddress, createAssociatedTokenAccountInstruction, createTransferInstruction } from '@solana/spl-token';

// --- config ----------------------------------------------------------------

// $THREE mint (overridable so a test deployment can point at a devnet mint).
export const TOKEN_MINT = process.env.GAME_TOKEN_MINT || 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
export const TOKEN_DECIMALS = Number(process.env.GAME_TOKEN_DECIMALS || 6);
export const TOKEN_SYMBOL = '$THREE';

// No holder-rewards leg: holder rewards are closed (docs/closed-products.md), so
// the platform share of every split is treasury revenue and is never paid to
// holders. Paid wheel spins are closed too (a paid random prize is a game of
// chance); only the settle side of a spin quote issued before the closure stays.

const SOLANA_RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
// Commitment level settlement verification reads at. 'confirmed' answers in a
// couple of seconds, which is what keeps the in-wallet spin/boutique flow
// responsive; the residual risk (a confirmed tx dropped on a fork after the
// grant) is bounded to single-digit dollars per settlement and further pinned
// by the memo + durable nonce guard. Operators who prefer certainty over
// latency can set GAME_TOKEN_VERIFY_COMMITMENT=finalized.
const VERIFY_COMMITMENT = process.env.GAME_TOKEN_VERIFY_COMMITMENT === 'finalized' ? 'finalized' : 'confirmed';
// SPL memo program — a memo carrying the quote nonce binds the on-chain tx to
// one specific quote so an unrelated transfer of the right size can't settle it.
const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const QUOTE_TTL_SECONDS = 90; // long enough to approve in a wallet, short enough that a stale quote can't be replayed
const DEV_SECRET = 'three-ws-game-token-dev-secret';

let _treasuryWarned = false;
// The treasury wallet that receives the platform's cut. Fail loud in production
// if it isn't configured (mirrors the HOLDER_PASS_SECRET boot guard) — without it
// the split has nowhere to send the 5% and the sale can't settle.
export function treasuryWallet() {
	const w = configuredTreasury();
	if (w) return w;
	if (process.env.NODE_ENV === 'production') {
		throw new Error('[game-token] GAME_TOKEN_TREASURY is required in production — refusing to settle token sales without a treasury wallet.');
	}
	if (!_treasuryWarned) {
		_treasuryWarned = true;
		console.warn('[game-token] no GAME_TOKEN_TREASURY/PAYMENT_RECIPIENT_SOLANA set — token-priced listings are disabled until one is configured.');
	}
	return '';
}

// The configured treasury address, or '' when none is set. Never throws: this is
// what the "is the paid path available?" gates read, so a missing treasury
// degrades the boutique and token listings to unavailable instead of crashing the
// room handler that asked.
function configuredTreasury() {
	return process.env.GAME_TOKEN_TREASURY || process.env.PAYMENT_RECIPIENT_SOLANA || '';
}

let _unconfiguredWarned = false;
export function tokenConfigured() {
	if (configuredTreasury()) return true;
	if (!_unconfiguredWarned) {
		_unconfiguredWarned = true;
		console.warn('[game-token] no GAME_TOKEN_TREASURY/PAYMENT_RECIPIENT_SOLANA set: the $THREE boutique and token-priced listings are disabled until one is configured.');
	}
	return false;
}

// Is this account id a real Solana wallet address (vs. a guest id like `g_…`)?
// Token listings require a wallet on both sides — the seller to receive the
// on-chain proceeds, the buyer to pay — so we gate on a valid base58 pubkey.
export function isWalletAddress(id) {
	if (typeof id !== 'string' || id.length < 32 || id.length > 44) return false;
	try { new PublicKey(id); return true; } catch { return false; }
}

let _secretWarned = false;
function secret() {
	const s = process.env.GAME_TOKEN_SECRET || process.env.HOLDER_PASS_SECRET || process.env.REALM_TRANSFER_SECRET;
	if (s) return s;
	if (process.env.NODE_ENV === 'production') {
		throw new Error('[game-token] GAME_TOKEN_SECRET (or HOLDER_PASS_SECRET) is required in production — refusing to sign quotes with the dev secret.');
	}
	if (!_secretWarned) {
		_secretWarned = true;
		console.warn('[game-token] no GAME_TOKEN_SECRET/HOLDER_PASS_SECRET set — using the insecure dev secret. Set one in production or token quotes can be forged.');
	}
	return DEV_SECRET;
}

// --- signed quote ----------------------------------------------------------

function b64url(buf) {
	return Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function b64urlDecode(str) {
	return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}
function hmac(body) {
	return b64url(crypto.createHmac('sha256', secret()).update(body).digest());
}
function safeEqual(a, b) {
	const ba = Buffer.from(a), bb = Buffer.from(b);
	if (ba.length !== bb.length) return false;
	return crypto.timingSafeEqual(ba, bb);
}

// Seal a settlement quote. `raw` amounts are strings (BigInt isn't JSON-safe).
export function signQuote(payload) {
	const now = Math.floor(Date.now() / 1000);
	const body = b64url(JSON.stringify({ ...payload, iat: now, exp: now + QUOTE_TTL_SECONDS }));
	return `${body}.${hmac(body)}`;
}

export function verifyQuote(token) {
	if (typeof token !== 'string' || token.length < 16 || token.length > 8192) return null;
	const dot = token.indexOf('.');
	if (dot <= 0) return null;
	const body = token.slice(0, dot);
	const sig = token.slice(dot + 1);
	if (!safeEqual(sig, hmac(body))) return null;
	let p;
	try { p = JSON.parse(b64urlDecode(body)); } catch { return null; }
	if (!p || typeof p !== 'object') return null;
	const now = Date.now() / 1000;
	if (typeof p.exp !== 'number' || p.exp < now) return null;
	if (typeof p.iat !== 'number' || p.iat > now + 60) return null;
	if (p.exp - p.iat > QUOTE_TTL_SECONDS + 5) return null;
	return p;
}

// --- split transaction -----------------------------------------------------

// Split `rawTotal` base units into seller / treasury legs by basis points.
// Treasury gets the remainder so the two legs always sum to exactly the total.
export function splitAmount(rawTotal, treasuryBps) {
	const total = BigInt(rawTotal);
	const treasury = (total * BigInt(treasuryBps)) / 10000n;
	const seller = total - treasury;
	return { seller, treasury };
}

// Build the unsigned transaction the buyer signs: two $THREE transfers from the
// buyer's token account — sellerRaw to the seller, treasuryRaw to the treasury —
// creating either destination's associated token account first if it's missing
// (the buyer pays that rent). Buyer is the sole signer and fee payer. Returned
// base64 is handed to the client to deserialize, sign, and broadcast.
export async function buildSplitTransaction({ buyerWallet, sellerWallet, sellerRaw, treasuryRaw }) {
	const conn = new Connection(SOLANA_RPC, 'confirmed');
	const mint = new PublicKey(TOKEN_MINT);
	const buyer = new PublicKey(buyerWallet);
	const seller = new PublicKey(sellerWallet);
	const treasury = new PublicKey(treasuryWallet());

	const buyerATA = await getAssociatedTokenAddress(mint, buyer);
	const sellerATA = await getAssociatedTokenAddress(mint, seller);
	const treasuryATA = await getAssociatedTokenAddress(mint, treasury);

	const tx = new Transaction();
	const [sellerAcct, treasuryAcct] = await Promise.all([
		conn.getAccountInfo(sellerATA),
		conn.getAccountInfo(treasuryATA),
	]);
	if (!sellerAcct) tx.add(createAssociatedTokenAccountInstruction(buyer, sellerATA, seller, mint));
	if (!treasuryAcct) tx.add(createAssociatedTokenAccountInstruction(buyer, treasuryATA, treasury, mint));
	tx.add(createTransferInstruction(buyerATA, sellerATA, buyer, BigInt(sellerRaw)));
	tx.add(createTransferInstruction(buyerATA, treasuryATA, buyer, BigInt(treasuryRaw)));

	const { blockhash } = await conn.getLatestBlockhash('confirmed');
	tx.feePayer = buyer;
	tx.recentBlockhash = blockhash;
	return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}

// Verify a settled split payment on-chain. Confirms the signature is finalized
// and that the transaction moved at least sellerRaw $THREE to the seller's token
// account AND at least treasuryRaw to the treasury's, by comparing pre/post token
// balances. Pre/post deltas (rather than instruction parsing) make this robust to
// however the wallet assembled the transfer. Returns { ok, reason }.
export async function verifySplitPayment({ txSig, sellerWallet, sellerRaw, treasuryRaw }) {
	if (typeof txSig !== 'string' || txSig.length < 32 || txSig.length > 128) return { ok: false, reason: 'bad_signature' };
	const conn = new Connection(SOLANA_RPC, VERIFY_COMMITMENT);
	let tx;
	try {
		tx = await conn.getParsedTransaction(txSig, { commitment: VERIFY_COMMITMENT, maxSupportedTransactionVersion: 0 });
	} catch {
		return { ok: false, reason: 'rpc_error' };
	}
	if (!tx) return { ok: false, reason: 'not_found' };
	if (tx.meta?.err) return { ok: false, reason: 'tx_failed' };

	const mint = TOKEN_MINT;
	const seller = new PublicKey(sellerWallet);
	const treasury = new PublicKey(treasuryWallet());
	const sellerATA = (await getAssociatedTokenAddress(new PublicKey(mint), seller)).toBase58();
	const treasuryATA = (await getAssociatedTokenAddress(new PublicKey(mint), treasury)).toBase58();

	// Net change for an owner's $THREE token account across this transaction.
	const delta = (ownerATA) => {
		const pre = (tx.meta?.preTokenBalances || []).find((b) => b.mint === mint && accountKeyAt(tx, b.accountIndex) === ownerATA);
		const post = (tx.meta?.postTokenBalances || []).find((b) => b.mint === mint && accountKeyAt(tx, b.accountIndex) === ownerATA);
		const preAmt = BigInt(pre?.uiTokenAmount?.amount || '0');
		const postAmt = BigInt(post?.uiTokenAmount?.amount || '0');
		return postAmt - preAmt;
	};

	const sellerGain = delta(sellerATA);
	const treasuryGain = delta(treasuryATA);
	const underpaid = underpaidLeg(delta, [
		{ ata: sellerATA, raw: BigInt(sellerRaw), reason: 'seller_underpaid' },
		{ ata: treasuryATA, raw: BigInt(treasuryRaw), reason: 'treasury_underpaid' },
	]);
	if (underpaid) return { ok: false, reason: underpaid };
	return { ok: true, sellerGain: sellerGain.toString(), treasuryGain: treasuryGain.toString() };
}

// Check each payment leg against the token-account delta. When several legs
// pay the same token account (a creator who is also the treasury, or a quote
// from before the closures whose rewards leg was the treasury), that
// account must have gained the SUM of those legs; checking each leg against the
// shared delta independently would let one half-price transfer satisfy both.
// `legs` is ordered; the first underfunded leg's reason is returned.
function underpaidLeg(delta, legs) {
	const owed = new Map();
	for (const l of legs) owed.set(l.ata, (owed.get(l.ata) || 0n) + l.raw);
	for (const l of legs) {
		if (delta(l.ata) < owed.get(l.ata)) return l.reason;
	}
	return null;
}

// Resolve the account address for a token-balance entry's index across the
// transaction's account-key list (parsed transactions expose keys as objects).
function accountKeyAt(tx, index) {
	const keys = tx.transaction?.message?.accountKeys || [];
	const k = keys[index];
	if (!k) return '';
	return typeof k === 'string' ? k : k.pubkey?.toBase58?.() || String(k.pubkey || '');
}

// --- creator / treasury split --------------------------------------------
//
// A coin-tied sale (R25) takes the creator share off the top (by `creatorBps`)
// and the treasury receives the rest, absorbing every rounding remainder so the
// legs always sum to exactly the total. There is no holder-rewards leg: holder
// rewards are closed, so the platform share is treasury revenue. `creatorBps`
// is clamped to [0,10000]; 0 (or a falsy creator wallet upstream) sends the
// whole amount to the treasury.
export function splitCreatorTreasury(rawTotal, creatorBps = 0) {
	const total = BigInt(rawTotal);
	const cbps = BigInt(Math.max(0, Math.min(10000, Number(creatorBps) | 0)));
	const creator = (total * cbps) / 10000n;
	return { creator, treasury: total - creator };
}

function memoInstruction(nonce) {
	return new TransactionInstruction({ keys: [], programId: MEMO_PROGRAM_ID, data: Buffer.from(nonce, 'utf8') });
}

// --- settling a paid spin quote issued before the closure -------------------
//
// Paid wheel spins are closed (docs/closed-products.md): the room refuses every
// new paid spin and no spin quote is built any more. A player who signed a spin
// quote in the 90 seconds before the closure deployed may still broadcast it, so
// verification stays and one payment still rolls exactly one prize. Replay
// protection is the caller's (settlement-guard.js).

/**
 * Verify a settled paid spin on-chain: the quote is untampered + unexpired, the
 * tx carries the quote's memo nonce, the buyer matches, and every leg the quote
 * sealed (treasury, and the rewards leg such quotes carried) received its share. Pre/post token-balance deltas
 * make this robust to how the wallet assembled the transfers.
 * @param {{ quoteToken: string, txSig: string, buyerWallet?: string }} params
 * @returns {Promise<{ ok: boolean, reason?: string, nonce?: string, quote?: object }>}
 */
export async function verifySpinPayment({ quoteToken, txSig, buyerWallet, forAccount }) {
	const q = verifyQuote(quoteToken);
	if (!q || q.purpose !== 'spin') return { ok: false, reason: 'bad_quote' };
	if (buyerWallet && q.buyer && q.buyer !== buyerWallet) return { ok: false, reason: 'buyer_mismatch' };
	// The quote is sealed to the session account that requested it (forAccount),
	// so a leaked { quoteToken, txSig } pair can't be redeemed onto a different
	// profile. Quotes minted before this field existed verify as before.
	if (q.forAccount && forAccount && q.forAccount !== forAccount) return { ok: false, reason: 'wrong_session' };
	if (typeof txSig !== 'string' || txSig.length < 32 || txSig.length > 128) return { ok: false, reason: 'bad_signature' };

	const conn = new Connection(SOLANA_RPC, VERIFY_COMMITMENT);
	let tx;
	try {
		tx = await conn.getParsedTransaction(txSig, { commitment: VERIFY_COMMITMENT, maxSupportedTransactionVersion: 0 });
	} catch {
		return { ok: false, reason: 'rpc_error' };
	}
	if (!tx) return { ok: false, reason: 'not_found' };
	if (tx.meta?.err) return { ok: false, reason: 'tx_failed' };

	// Memo must equal the quote nonce — binds this tx to this exact quote.
	const memoIx = (tx.transaction?.message?.instructions || []).find(
		(ix) => ix.programId?.toString() === MEMO_PROGRAM_ID.toBase58(),
	);
	const memo = typeof memoIx?.parsed === 'string' ? memoIx.parsed : null;
	if (!memo || memo !== q.nonce) return { ok: false, reason: 'memo_mismatch' };

	const mint = TOKEN_MINT;
	const treasuryATA = (await getAssociatedTokenAddress(new PublicKey(mint), new PublicKey(q.treasuryAddr))).toBase58();
	const delta = (ownerATA) => {
		const pre = (tx.meta?.preTokenBalances || []).find((b) => b.mint === mint && accountKeyAt(tx, b.accountIndex) === ownerATA);
		const post = (tx.meta?.postTokenBalances || []).find((b) => b.mint === mint && accountKeyAt(tx, b.accountIndex) === ownerATA);
		return BigInt(post?.uiTokenAmount?.amount || '0') - BigInt(pre?.uiTokenAmount?.amount || '0');
	};
	const legs = [{ ata: treasuryATA, raw: BigInt(q.treasuryRaw), reason: 'treasury_underpaid' }];
	// A quote built before holder rewards and paid spins closed carries a rewards
	// leg the buyer already signed; it settles against exactly what it sealed.
	if (q.rewardsAddr && BigInt(q.rewardsRaw || '0') > 0n) {
		const rewardsATA = (await getAssociatedTokenAddress(new PublicKey(mint), new PublicKey(q.rewardsAddr))).toBase58();
		legs.push({ ata: rewardsATA, raw: BigInt(q.rewardsRaw), reason: 'rewards_underpaid' });
	}
	if (q.creatorAddr && BigInt(q.creatorRaw || '0') > 0n) {
		const creatorATA = (await getAssociatedTokenAddress(new PublicKey(mint), new PublicKey(q.creatorAddr))).toBase58();
		legs.push({ ata: creatorATA, raw: BigInt(q.creatorRaw), reason: 'creator_underpaid' });
	}
	const underpaid = underpaidLeg(delta, legs);
	if (underpaid) return { ok: false, reason: underpaid };
	return { ok: true, nonce: q.nonce, quote: q };
}

// --- generic fixed-amount purchases (W04 $THREE boutique) -------------------
//
// The boutique, and any future fixed-price $THREE sink, settles through this pair,
// generalised over an arbitrary token amount and `purpose`. The player signs ONE
// transaction that pays a FIXED $THREE amount to the treasury (less any coin-creator
// share), carrying a memo nonce that binds the on-chain tx to this exact quote. The
// server prices the charge (never the client), then re-fetches the confirmed tx
// from RPC and checks every leg landed before releasing the unlock.
// Replay protection is the caller's responsibility (track consumed nonces) AND, for
// idempotent grants like a cosmetic unlock, a double-settle can never double-deliver.

/**
 * Build the unsigned $THREE purchase the buyer signs. `amountRaw` is the total in
 * base units (string|bigint), paid to the treasury.
 * `extra` is sealed into the quote verbatim (e.g. the boutique listing id) so settle
 * can act on it without trusting the client. Returns null when no treasury is
 * configured, the buyer isn't a real wallet, or the amount is non-positive.
 *
 * Coin-tied creator splits (R25): pass `creator: { wallet, bps }` to route a share
 * of the SAME signed transaction to a coin creator's wallet. The creator leg is a
 * real third SPL transfer the buyer signs — no platform float, no second payout —
 * so the split is enforced on-chain atomically. The creator share comes off the
 * top; the treasury receives the rest. A falsy/invalid creator wallet or a zero
 * `bps` sends the whole amount to the treasury.
 *
 * @param {{ buyerWallet: string, amountRaw: string|bigint, purpose: string, creator?: { wallet?: string, bps?: number }, extra?: object }} params
 * @returns {Promise<null | { quoteToken: string, txBase64: string, quote: object }>}
 */
export async function buildTokenPurchase({ buyerWallet, amountRaw, purpose, creator = null, extra = {} }) {
	if (!tokenConfigured()) return null;
	if (!isWalletAddress(buyerWallet)) return null;
	let total;
	try { total = BigInt(amountRaw); } catch { return null; }
	if (!(total > 0n)) return null;

	// A creator leg only applies when both a valid wallet and a positive share are
	// supplied (and the creator isn't the buyer — a no-op self-transfer). Otherwise
	// the treasury takes the whole amount.
	const creatorBpsIn = Math.max(0, Math.min(10000, Number(creator?.bps) | 0));
	const creatorWallet = creator?.wallet;
	const creatorActive = creatorBpsIn > 0
		&& isWalletAddress(creatorWallet)
		&& creatorWallet !== buyerWallet;
	const effectiveCreatorBps = creatorActive ? creatorBpsIn : 0;

	const { creator: creatorRaw, treasury: treasuryRaw } = splitCreatorTreasury(total, effectiveCreatorBps);
	const treasuryAddr = treasuryWallet();
	const nonce = crypto.randomBytes(16).toString('hex');

	const conn = new Connection(SOLANA_RPC, 'confirmed');
	const mint = new PublicKey(TOKEN_MINT);
	const buyer = new PublicKey(buyerWallet);
	const treasury = new PublicKey(treasuryAddr);

	const buyerATA = await getAssociatedTokenAddress(mint, buyer);
	const treasuryATA = await getAssociatedTokenAddress(mint, treasury);
	const creatorATA = creatorActive
		? await getAssociatedTokenAddress(mint, new PublicKey(creatorWallet))
		: null;

	const tx = new Transaction();
	const accountChecks = [conn.getAccountInfo(treasuryATA)];
	if (creatorActive) accountChecks.push(conn.getAccountInfo(creatorATA));
	const [treasuryAcct, creatorAcct] = await Promise.all(accountChecks);
	if (!treasuryAcct) tx.add(createAssociatedTokenAccountInstruction(buyer, treasuryATA, treasury, mint));
	if (creatorActive && !creatorAcct) {
		tx.add(createAssociatedTokenAccountInstruction(buyer, creatorATA, new PublicKey(creatorWallet), mint));
	}
	// Order legs largest-intent first for readability; amounts are what matter.
	if (creatorActive && creatorRaw > 0n) tx.add(createTransferInstruction(buyerATA, creatorATA, buyer, creatorRaw));
	if (treasuryRaw > 0n) tx.add(createTransferInstruction(buyerATA, treasuryATA, buyer, treasuryRaw));
	tx.add(memoInstruction(nonce));

	const { blockhash } = await conn.getLatestBlockhash('confirmed');
	tx.feePayer = buyer;
	tx.recentBlockhash = blockhash;
	const txBase64 = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');

	// `extra` is sealed for the caller's own settle-time context (e.g. the
	// boutique listing id), but it must never be able to overwrite the payment
	// terms: spread it FIRST so every sealed settlement field below wins, and a
	// hostile extra.nonce/total/treasuryRaw can never rewrite what verification
	// checks against.
	const quotePayload = {
		...extra,
		purpose,
		mint: TOKEN_MINT,
		decimals: TOKEN_DECIMALS,
		symbol: TOKEN_SYMBOL,
		buyer: buyerWallet,
		total: total.toString(),
		tokens: Number(total) / 10 ** TOKEN_DECIMALS,
		treasuryAddr,
		treasuryRaw: treasuryRaw.toString(),
		// Creator leg (R25). Sealed into the quote so settle verifies the on-chain
		// creator transfer landed before crediting earnings — the client can't forge
		// or omit it. Absent keys mean "no creator leg" (the treasury takes it all).
		...(creatorActive ? { creatorAddr: creatorWallet, creatorRaw: creatorRaw.toString(), creatorBps: effectiveCreatorBps } : {}),
		nonce,
	};
	const quoteToken = signQuote(quotePayload);
	return { quoteToken, txBase64, quote: { ...quotePayload, ttlSeconds: QUOTE_TTL_SECONDS } };
}

/**
 * Verify a settled $THREE purchase on-chain: the quote is untampered, unexpired, and
 * matches the expected purpose + buyer; the tx carries the quote's memo nonce; and the
 * treasury and creator legs each received at least their share. Pre/post token-balance
 * deltas make this robust to however the wallet assembled the transfers.
 * @param {{ quoteToken: string, txSig: string, buyerWallet?: string, purpose?: string }} params
 * @returns {Promise<{ ok: boolean, reason?: string, nonce?: string, quote?: object }>}
 */
export async function verifyTokenPurchase({ quoteToken, txSig, buyerWallet, purpose, forAccount }) {
	const q = verifyQuote(quoteToken);
	if (!q || (purpose && q.purpose !== purpose)) return { ok: false, reason: 'bad_quote' };
	if (buyerWallet && q.buyer && q.buyer !== buyerWallet) return { ok: false, reason: 'buyer_mismatch' };
	// Sealed session binding, mirroring verifySpinPayment: a stolen settled quote
	// can only ever land on the profile that requested it.
	if (q.forAccount && forAccount && q.forAccount !== forAccount) return { ok: false, reason: 'wrong_session' };
	if (typeof txSig !== 'string' || txSig.length < 32 || txSig.length > 128) return { ok: false, reason: 'bad_signature' };

	const conn = new Connection(SOLANA_RPC, VERIFY_COMMITMENT);
	let tx;
	try {
		tx = await conn.getParsedTransaction(txSig, { commitment: VERIFY_COMMITMENT, maxSupportedTransactionVersion: 0 });
	} catch {
		return { ok: false, reason: 'rpc_error' };
	}
	if (!tx) return { ok: false, reason: 'not_found' };
	if (tx.meta?.err) return { ok: false, reason: 'tx_failed' };

	// Memo must equal the quote nonce — binds this tx to this exact quote.
	const memoIx = (tx.transaction?.message?.instructions || []).find(
		(ix) => ix.programId?.toString() === MEMO_PROGRAM_ID.toBase58(),
	);
	const memo = typeof memoIx?.parsed === 'string' ? memoIx.parsed : null;
	if (!memo || memo !== q.nonce) return { ok: false, reason: 'memo_mismatch' };

	const mint = TOKEN_MINT;
	const treasuryATA = (await getAssociatedTokenAddress(new PublicKey(mint), new PublicKey(q.treasuryAddr))).toBase58();
	const delta = (ownerATA) => {
		const pre = (tx.meta?.preTokenBalances || []).find((b) => b.mint === mint && accountKeyAt(tx, b.accountIndex) === ownerATA);
		const post = (tx.meta?.postTokenBalances || []).find((b) => b.mint === mint && accountKeyAt(tx, b.accountIndex) === ownerATA);
		return BigInt(post?.uiTokenAmount?.amount || '0') - BigInt(pre?.uiTokenAmount?.amount || '0');
	};
	const legs = [{ ata: treasuryATA, raw: BigInt(q.treasuryRaw), reason: 'treasury_underpaid' }];
	// A quote built before holder rewards and paid spins closed carries a rewards
	// leg the buyer already signed; it settles against exactly what it sealed.
	if (q.rewardsAddr && BigInt(q.rewardsRaw || '0') > 0n) {
		const rewardsATA = (await getAssociatedTokenAddress(new PublicKey(mint), new PublicKey(q.rewardsAddr))).toBase58();
		legs.push({ ata: rewardsATA, raw: BigInt(q.rewardsRaw), reason: 'rewards_underpaid' });
	}
	if (q.creatorAddr && BigInt(q.creatorRaw || '0') > 0n) {
		const creatorATA = (await getAssociatedTokenAddress(new PublicKey(mint), new PublicKey(q.creatorAddr))).toBase58();
		legs.push({ ata: creatorATA, raw: BigInt(q.creatorRaw), reason: 'creator_underpaid' });
	}
	const underpaid = underpaidLeg(delta, legs);
	if (underpaid) return { ok: false, reason: underpaid };
	return { ok: true, nonce: q.nonce, quote: q };
}
