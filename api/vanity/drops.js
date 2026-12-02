// /api/vanity/drops — sealed wallet drops (end-to-end-encrypted crypto gifting).
//
// A "drop" is a pre-funded Solana wallet handed to a recipient as an E2E-encrypted
// gift, claimable by link / QR / 3D agent. The wallet secret is ECIES-sealed so
// neither the operator, the database, a log, nor anyone but the holder of the
// matching X25519 key can open it. Funding is real on-chain (SOL / USDC / $THREE).
// Creating new drops is CLOSED (api/_lib/closed-products.js, key sealed_drops):
// the platform funded each drop from its own wallet, which is moving money for
// someone else. Drops that already exist can still be claimed exactly once,
// revealed, and reclaimed by the sender on-chain after expiry.
//
//   GET  ?view=config                  → assets, networks, funding availability, limits
//   GET  ?view=get&id=<id>             → one drop (public view; no secret, no envelope)
//   GET  ?view=stats                   → funded / claimed / reclaimed counts
//   GET  ?view=mine&senderTag=<tag>    → a sender's drops (to reclaim)
//   GET  ?view=balance&id=<id>         → live on-chain balance of the drop address
//
//   POST ?action=create                → 451 product_closed (sealed drops are closed).
//   POST ?action=claim                 → present the one-time claim token, atomically
//        claim, and receive the SEALED envelope to open client-side.
//        body: { id, claimToken (claim-time mode), claimRecipientPubKey? }
//   POST ?action=reveal                → direct-seal mode: fetch the sealed envelope
//        (useless without the recipient's private key) for client-side open.
//        body: { id }
//   POST ?action=reclaim               → sender sweeps an EXPIRED, unclaimed drop's
//        funds back on-chain (atomic, exactly-once). body: { id } — funds always
//        return to the reclaimAddress recorded at create time (never a body value).
//
// Money + key safety (see sealed-drop-store.js + sealed-drop-funding.js +
// src/solana/vanity/drop-protocol.js):
//   • The plaintext drop secret NEVER appears in a response, a log, or an
//     unsealed store field. It is sealed (ECIES) for delivery and held only as an
//     AES-256-GCM ciphertext at rest for the reclaim-sweep path.
//   • Funding is confirmed on-chain BEFORE the drop is persisted as claimable.
//   • A drop is claimed EXACTLY ONCE (atomic CAS, idempotent on the claim token)
//     OR reclaimed by the sender after expiry — never both.
//   • $THREE is the only coin featured as *a coin*; SOL/USDC are runtime rails.

import { wrap, cors, error, json, readJson, rateLimited } from '../_lib/http.js';
import { refuseClosedProduct, CLOSED_PRODUCTS_INFO_PATH } from '../_lib/closed-products.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { solanaSelfPayOnly } from '../_lib/x402-spec.js';
import { env } from '../_lib/env.js';
import { SEALED_ENVELOPE_SCHEME } from '../../src/solana/vanity/sealed-envelope.js';
import {
	DROP_PROTOCOL_VERSION,
	hashClaimToken,
	timingSafeHexEqual,
	isValidDropId,
	SEAL_MODES,
} from '../../src/solana/vanity/drop-protocol.js';
import {
	getDrop,
	getDropRecord,
	claimDrop,
	markReclaimable,
	recordClaimDelivery,
	listBySender,
	dropStats,
	isTransientDrop,
} from '../_lib/sealed-drop-store.js';
import { fundingConfigured, readDropBalance, sweepReclaim, atomicsToAmount } from '../_lib/sealed-drop-funding.js';
import { decryptSecret } from '../_lib/secret-box.js';

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const PUBLIC_ORIGIN = env.APP_ORIGIN || 'https://three.ws';

const MIN_EXPIRY_HOURS = 1;
const MAX_EXPIRY_HOURS = 24 * 90; // 90 days
const DEFAULT_EXPIRY_HOURS = 24 * 7; // a week
const READ_CACHE = 'public, max-age=10, s-maxage=30, stale-while-revalidate=120';

// Curate the themes the share card + claim page render. Coin-agnostic visuals.
const THEMES = new Set(['default', 'birthday', 'congrats', 'thanks', 'welcome', 'tip']);

function activeNetworks() {
	const nets = [];
	if (env.X402_PAY_TO_BASE && env.X402_ASSET_ADDRESS_BASE) nets.push('base');
	if (env.X402_PAY_TO_SOLANA && env.X402_ASSET_MINT_SOLANA && (env.X402_FEE_PAYER_SOLANA || solanaSelfPayOnly())) nets.push('solana');
	return nets;
}

// Every public path reads drops through here. A pending or voided record is a
// create that never completed (its fee never settled), so it is not a drop at
// all: it answers 404 exactly like an id that was never minted, and its sealed
// envelope stays unreachable.
async function getLiveDropRecord(id) {
	const record = await getDropRecord(id);
	return isTransientDrop(record) ? null : record;
}

function sanitizeTag(raw) {
	const s = String(raw || '').trim();
	if (!s) return null;
	return s.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64) || null;
}

// ── POST: claim (present claim token → atomic claim → release sealed envelope) ─

async function handleClaim(req, res) {
	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	let body;
	try {
		body = await readJson(req);
	} catch (err) {
		return error(res, err.status || 400, 'validation_error', err.message || 'invalid JSON body');
	}

	const id = String(body?.id || '').trim();
	if (!isValidDropId(id)) return error(res, 400, 'validation_error', 'id must be a 24-char hex drop id');

	const record = await getLiveDropRecord(id);
	if (!record) return error(res, 404, 'not_found', 'no drop with that id');

	if (record.status !== 'funded') {
		return json(res, 409, {
			claimed: false,
			status: record.status,
			reason: record.status === 'claimed' ? 'this drop was already claimed' : `this drop is ${record.status}`,
		});
	}
	if (record.expiresAt && Date.now() > record.expiresAt) {
		return json(res, 409, { claimed: false, status: 'expired', reason: 'this drop expired before it was claimed — the sender can reclaim it' });
	}

	// Authorize the claim.
	let claimerTag;
	if (record.sealMode === 'claim-time') {
		const claimToken = String(body?.claimToken || '').trim().toLowerCase();
		if (!/^[0-9a-f]{64}$/.test(claimToken)) {
			return error(res, 400, 'claim_token_required', 'claimToken (64-char hex) is required to claim this bearer drop');
		}
		const presentedHash = hashClaimToken(claimToken);
		if (!timingSafeHexEqual(presentedHash, record.claimTokenHash || '')) {
			return error(res, 403, 'wrong_claim_token', 'this claim token does not match the drop — you need the original claim link');
		}
		// The claimerTag dedups idempotent retries of the SAME winning claim.
		claimerTag = presentedHash;
	} else {
		// direct mode: anyone may fetch the envelope; it's useless without the
		// recipient's private key. The claim simply marks the gift "opened". The
		// claimerTag is a constant so an idempotent re-claim returns the envelope.
		claimerTag = 'direct';
	}

	const claimRecipient = String(body?.claimRecipientPubKey || '').trim().slice(0, 64) || '';

	// Atomic single-claim CAS.
	let outcome;
	try {
		outcome = await claimDrop({ id, claimerTag, claimRecipient });
	} catch (err) {
		return error(res, err.status || 500, err.code || 'claim_failed', err.message);
	}

	if (outcome === 'missing') return error(res, 404, 'not_found', 'drop disappeared during claim');
	if (outcome === 'closed') {
		const fresh = await getDrop(id);
		return json(res, 409, { claimed: false, status: fresh?.status || 'closed', reason: 'drop closed/expired during claim' });
	}
	if (outcome === 'lost') {
		return json(res, 409, { claimed: false, status: 'claimed', reason: 'this drop was already claimed by someone else' });
	}

	// outcome === 'won' (first claim, or an idempotent re-claim with the same
	// token). Release the SEALED envelope for client-side opening. The plaintext
	// secret NEVER appears here — only the ECIES ciphertext.
	if (claimRecipient) {
		await recordClaimDelivery({ id, claimRecipient }).catch(() => {});
	}
	const fresh = await getDrop(id);
	return json(res, 200, {
		claimed: true,
		status: 'claimed',
		id,
		address: record.address,
		asset: record.asset,
		amount: record.amount,
		sealMode: record.sealMode,
		recipient: record.recipient || null,
		sealedSecret: record.sealedSecret,
		sealedScheme: SEALED_ENVELOPE_SCHEME,
		message: record.message || null,
		theme: record.theme || 'default',
		senderLabel: record.senderLabel || null,
		explorerUrl: `https://solscan.io/account/${record.address}`,
		drop: fresh,
		notice: record.sealMode === 'claim-time'
			? 'Open this envelope in your browser with the claim key from your link (#k=…). three.ws never saw that key.'
			: 'Open this envelope in your browser with your X25519 private key. three.ws never held it.',
	}, { 'cache-control': 'no-store' });
}

// ── POST: reveal (direct-seal: fetch the sealed envelope without claiming) ────

async function handleReveal(req, res) {
	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	let body;
	try {
		body = await readJson(req);
	} catch (err) {
		return error(res, err.status || 400, 'validation_error', err.message || 'invalid JSON body');
	}
	const id = String(body?.id || '').trim();
	if (!isValidDropId(id)) return error(res, 400, 'validation_error', 'id must be a 24-char hex drop id');

	const record = await getLiveDropRecord(id);
	if (!record) return error(res, 404, 'not_found', 'no drop with that id');
	if (record.sealMode !== 'direct') {
		return error(res, 409, 'wrong_mode', 'reveal is for direct-seal drops; bearer drops claim with their claim token');
	}

	// The envelope is ECIES ciphertext addressed to record.recipient — returning
	// it leaks nothing without the recipient's private key. The open is client-side.
	return json(res, 200, {
		revealed: true,
		id,
		address: record.address,
		asset: record.asset,
		amount: record.amount,
		recipient: record.recipient,
		sealedSecret: record.sealedSecret,
		sealedScheme: SEALED_ENVELOPE_SCHEME,
		message: record.message || null,
		theme: record.theme || 'default',
		senderLabel: record.senderLabel || null,
		status: record.status,
		explorerUrl: `https://solscan.io/account/${record.address}`,
		notice: 'Open this envelope client-side with your X25519 private key (openSealed). three.ws cannot — it never held your key.',
	}, { 'cache-control': 'no-store' });
}

// ── POST: reclaim (sender sweeps an expired, unclaimed drop on-chain) ──────────

async function handleReclaim(req, res) {
	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	let body;
	try {
		body = await readJson(req);
	} catch (err) {
		return error(res, err.status || 400, 'validation_error', err.message || 'invalid JSON body');
	}
	const id = String(body?.id || '').trim();
	if (!isValidDropId(id)) return error(res, 400, 'validation_error', 'id must be a 24-char hex drop id');

	const record = await getLiveDropRecord(id);
	if (!record) return error(res, 404, 'not_found', 'no drop with that id');

	// Atomic funded→reclaimed CAS, only for EXPIRED drops. Mutually exclusive with
	// claim — a claimed drop can never be reclaimed.
	const eligibility = await markReclaimable(id);
	if (eligibility === 'missing') return error(res, 404, 'not_found', 'drop disappeared');
	if (eligibility === 'ineligible') {
		const fresh = await getDrop(id);
		const why = fresh?.status === 'claimed'
			? 'this drop was already claimed — nothing to reclaim'
			: 'this drop has not expired yet';
		return json(res, 409, { reclaimed: false, status: fresh?.status, reason: why });
	}

	// Reclaim destination is BOUND to the address recorded when the drop was
	// created — never a value supplied in this (unauthenticated) request. A drop id
	// leaks through share links / OG cards, so trusting a body-supplied address
	// would let anyone who sees an id sweep the funded drop wallet to themselves.
	const refundTo = record.reclaimAddress;
	if (!refundTo || !BASE58_RE.test(refundTo)) {
		return error(res, 409, 'no_reclaim_address', 'this drop was created without a reclaim address; a self-service reclaim requires one set at create time');
	}

	// Reconstruct the drop wallet's key from the at-rest ciphertext ONLY to sign
	// the sweep. Never returned, never logged.
	let dropSecretKey;
	try {
		const bundle = JSON.parse(await decryptSecret(record.encryptedAtRest));
		dropSecretKey = Uint8Array.from(bundle.secretKey);
	} catch (err) {
		return error(res, 500, 'reclaim_key_error', 'could not reconstruct the drop key for the sweep');
	}

	let sweep;
	try {
		sweep = await sweepReclaim({ record: { ...record, status: 'reclaimed' }, dropSecretKey, toAddress: refundTo });
	} catch (err) {
		return json(res, 502, { reclaimed: false, status: 'reclaimed', reason: `reclaim sweep failed: ${err.message}. Retry to complete the reclaim.`, retryable: true });
	} finally {
		dropSecretKey?.fill?.(0);
	}

	return json(res, 200, {
		reclaimed: true,
		id,
		asset: record.asset,
		amount: record.amount,
		reclaimTx: sweep.reclaimTx,
		alreadyReclaimed: sweep.alreadyReclaimed,
		reclaimAddress: refundTo,
		explorerUrl: sweep.reclaimTx === 'empty' ? null : `https://solscan.io/tx/${sweep.reclaimTx}`,
		notice: sweep.reclaimTx === 'empty' ? 'The drop wallet was already empty; nothing to sweep.' : 'Funds swept back to your reclaim address.',
	}, { 'cache-control': 'no-store' });
}

// ── GET handlers ──────────────────────────────────────────────────────────────

async function handleGet(req, res, url) {
	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const view = (url.searchParams.get('view') || 'config').toLowerCase();

	if (view === 'config') {
		return json(res, 200, {
			// Creating drops is closed (see api/_lib/closed-products.js). Claim,
			// reveal and reclaim of existing drops still work.
			createClosed: true,
			closedInfoPath: CLOSED_PRODUCTS_INFO_PATH,
			fundingConfigured: fundingConfigured(),
			assets: ['SOL', 'USDC', 'THREE'],
			networks: activeNetworks(),
			expiry: { minHours: MIN_EXPIRY_HOURS, maxHours: MAX_EXPIRY_HOURS, defaultHours: DEFAULT_EXPIRY_HOURS },
			themes: [...THEMES],
			sealModes: SEAL_MODES,
			protocol: DROP_PROTOCOL_VERSION,
			sealedScheme: SEALED_ENVELOPE_SCHEME,
		}, { 'cache-control': READ_CACHE });
	}

	if (view === 'get') {
		const id = (url.searchParams.get('id') || '').trim();
		if (!isValidDropId(id)) return error(res, 400, 'validation_error', 'id must be a 24-char hex drop id');
		const record = await getLiveDropRecord(id);
		if (!record) return error(res, 404, 'not_found', 'no drop with that id');
		// Public view + a claimable flag so the page knows which path to render,
		// WITHOUT exposing the envelope or token hash.
		const pub = await getDrop(id);
		const expired = record.expiresAt && Date.now() > record.expiresAt && record.status === 'funded';
		return json(res, 200, {
			drop: pub,
			claimable: record.status === 'funded' && !expired,
			expired,
			sealMode: record.sealMode,
		}, { 'cache-control': 'no-store' });
	}

	if (view === 'balance') {
		const id = (url.searchParams.get('id') || '').trim();
		if (!isValidDropId(id)) return error(res, 400, 'validation_error', 'id must be a 24-char hex drop id');
		const record = await getLiveDropRecord(id);
		if (!record) return error(res, 404, 'not_found', 'no drop with that id');
		const { atomics } = await readDropBalance({ address: record.address, asset: record.asset });
		return json(res, 200, {
			id,
			address: record.address,
			asset: record.asset,
			atomics,
			amount: atomics != null ? atomicsToAmount(atomics, record.asset) : null,
			explorerUrl: `https://solscan.io/account/${record.address}`,
		}, { 'cache-control': 'no-store' });
	}

	if (view === 'stats') {
		return json(res, 200, await dropStats(), { 'cache-control': READ_CACHE });
	}

	if (view === 'mine') {
		const tag = sanitizeTag(url.searchParams.get('senderTag'));
		if (!tag) return error(res, 400, 'validation_error', 'senderTag is required');
		const drops = await listBySender(tag, Number(url.searchParams.get('limit')) || 50);
		return json(res, 200, { drops, count: drops.length }, { 'cache-control': 'no-store' });
	}

	if (view === 'qr') {
		const id = (url.searchParams.get('id') || '').trim();
		if (!isValidDropId(id)) return error(res, 400, 'validation_error', 'id must be a 24-char hex drop id');
		const record = await getLiveDropRecord(id);
		if (!record) return error(res, 404, 'not_found', 'no drop with that id');
		// The QR encodes the share URL (no fragment — the fragment claim key never
		// goes server-side, so the QR shown server-side is the share landing only;
		// the page re-renders a QR WITH the fragment client-side for the holder).
		const target = `${PUBLIC_ORIGIN}/drop/${id}`;
		try {
			const QRCode = (await import('qrcode')).default;
			const svg = await QRCode.toString(target, { type: 'svg', margin: 1, width: 320, color: { dark: '#000000', light: '#ffffff' } });
			res.setHeader('content-type', 'image/svg+xml; charset=utf-8');
			res.setHeader('cache-control', 'public, max-age=3600, s-maxage=86400');
			res.statusCode = 200;
			return res.end(svg);
		} catch (err) {
			return error(res, 500, 'qr_failed', 'could not render QR');
		}
	}

	return error(res, 400, 'unknown_view', 'view must be config, get, balance, stats, mine, or qr');
}

// ── dispatch ──────────────────────────────────────────────────────────────────

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', origins: '*' })) return;
	const url = new URL(req.url, `http://${req.headers.host || 'three.ws'}`);

	if (req.method === 'GET') return handleGet(req, res, url);

	if (req.method === 'POST') {
		const action = (url.searchParams.get('action') || 'create').toLowerCase();
		// Closed product: the platform funded every drop from its own wallet for a
		// flat fee, which is moving money for someone else (and let a creator claim
		// their own drop to drain the funding wallet). Refuse before any payment
		// challenge, grind or funding. The exits below stay open.
		if (action === 'create') return refuseClosedProduct(res, 'sealed_drops');
		if (action === 'claim') return handleClaim(req, res);
		if (action === 'reveal') return handleReveal(req, res);
		if (action === 'reclaim') return handleReclaim(req, res);
		return error(res, 400, 'unknown_action', 'action must be create, claim, reveal, or reclaim');
	}

	res.setHeader('allow', 'GET, POST, OPTIONS');
	return error(res, 405, 'method_not_allowed', 'use GET or POST');
});
