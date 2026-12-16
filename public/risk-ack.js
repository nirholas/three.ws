// risk-ack.js: the real-funds agreement gate for three.ws.
//
// three.ws is experimental software. Before ANY feature commits real money
// (trades, snipes, withdrawals, launches, swaps, x402 payments, fiat onramp)
// and before an agent wallet's deposit address is revealed, the user must sign
// the three real-funds agreements: the Terms of Service (/legal/tos), the Risk
// Disclosure (/legal/risk), and the Agent Wallet Agreement
// (/legal/agent-wallet). Signing means confirming each document separately,
// attesting eligibility and that three.ws is not responsible for any loss, and
// typing a name as an electronic signature.
//
// This file is dependency-free on purpose. It lives in public/ so it is
// importable at runtime from BOTH worlds:
//   - Vite-bundled app modules, via the src/shared/risk-ack.js wrapper
//     (dynamic import of '/risk-ack.js')
//   - plain public/ scripts and third-party embeds (x402.js on merchant
//     sites), where root-relative import resolves against the three.ws origin
//
// Usage, gate any money-committing action:
//
//   import { ensureRiskAck } from '/risk-ack.js';
//   async function onTrade() {
//     if (!(await ensureRiskAck({ context: 'trade' }))) return; // declined
//     ... move real funds ...
//   }
//
// Or let a fetch re-prompt when the server refuses an unsigned account:
//
//   const res = await fetchWithRiskAck('/api/agents/x/solana/withdraw', init, { context: 'withdraw' });
//
// Enforcement is server-side. Every money-moving endpoint calls
// requireRealFundsAgreement() (api/_lib/real-funds-agreement.js) and answers
// 403 { error: 'risk_ack_required' } for a signed-in account with no current
// signature on file. The localStorage record here only saves a round trip; for
// a signed-in visitor the gate also asks the server once per page, so a record
// left in this browser by another account (or by an anonymous visit) never
// stands in for this account's signature.
//
// Versioned. Bump RISK_ACK_VERSION whenever any document in
// AGREEMENT_DOCUMENTS changes materially (bump that document's version too):
// every stored signature below the new bundle version stops counting, on the
// client and on the server, and every user signs again before their next
// real-funds action.

export const RISK_ACK_VERSION = 2;
export const RISK_ACK_STORAGE_KEY = 'threews:risk-ack';
export const RISK_ACK_ENDPOINT = '/api/legal/risk-ack';
export const RISK_ACK_REQUIRED_ERROR = 'risk_ack_required';

/** The documents a real-funds signature covers, with the version signed. */
export const AGREEMENT_DOCUMENTS = Object.freeze([
	Object.freeze({ key: 'tos', title: 'Terms of Service', path: '/legal/tos', version: 5 }),
	Object.freeze({ key: 'risk', title: 'Risk Disclosure', path: '/legal/risk', version: 2 }),
	Object.freeze({ key: 'agentWallet', title: 'Agent Wallet Agreement', path: '/legal/agent-wallet', version: 1 }),
]);

/** The statements a signer attests to, beyond reading each document. */
export const AGREEMENT_ATTESTATIONS = Object.freeze([
	Object.freeze({
		key: 'eligible',
		text:
			'I am at least 18 years old, I am not in a sanctioned jurisdiction or on a restricted-party list, ' +
			'and using real-funds features is lawful where I live.',
	}),
	Object.freeze({
		key: 'noLiability',
		text:
			'I understand this is experimental technology. Anything I deposit, trade, or send, into or from any ' +
			'agent wallet, can be lost completely and permanently for any reason, nothing is insured, and three.ws ' +
			'is not responsible for any loss. I use real funds entirely at my own risk.',
	}),
]);

export const SIGNATURE_NAME_MIN = 2;
export const SIGNATURE_NAME_MAX = 120;

/**
 * Normalize and validate a typed signature. Pure.
 * @param {unknown} raw
 * @returns {string|null} the normalized name, or null when it is not a usable signature
 */
export function normalizeSignatureName(raw) {
	if (typeof raw !== 'string') return null;
	const name = raw.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
	if (name.length < SIGNATURE_NAME_MIN || name.length > SIGNATURE_NAME_MAX) return null;
	if (!/\p{L}/u.test(name)) return null;
	return name;
}

/**
 * Build the POST body for a signature. Pure.
 * @param {{name: string, context?: string, path?: string|null}} args
 */
export function buildSignaturePayload({ name, context = 'real-funds', path = null }) {
	return {
		version: RISK_ACK_VERSION,
		documents: Object.fromEntries(AGREEMENT_DOCUMENTS.map((d) => [d.key, d.version])),
		attestations: Object.fromEntries(AGREEMENT_ATTESTATIONS.map((a) => [a.key, true])),
		signatureName: name,
		context,
		path,
	};
}

/**
 * Parse a raw stored acceptance record. Pure, safe to unit-test.
 * @param {string|null|undefined} raw
 * @returns {{version:number, acceptedAt:string, context?:string}|null}
 */
export function parseAckRecord(raw) {
	if (!raw || typeof raw !== 'string') return null;
	try {
		const rec = JSON.parse(raw);
		if (!rec || typeof rec !== 'object') return null;
		const version = Number(rec.version);
		if (!Number.isInteger(version) || version < 1) return null;
		if (typeof rec.acceptedAt !== 'string' || Number.isNaN(Date.parse(rec.acceptedAt))) return null;
		const out = { version, acceptedAt: rec.acceptedAt };
		if (typeof rec.context === 'string') out.context = rec.context;
		return out;
	} catch {
		return null;
	}
}

/**
 * Is a parsed acceptance record current for the given bundle version? Pure.
 * @param {{version:number}|null} record
 * @param {number} [version]
 */
export function isAckCurrent(record, version = RISK_ACK_VERSION) {
	return !!record && Number.isInteger(record.version) && record.version >= version;
}

/**
 * Is a parsed JSON response body the server's "sign the agreements first"
 * refusal? Pure.
 * @param {unknown} body
 */
export function isRiskAckRequiredError(body) {
	return !!body && typeof body === 'object' && body.error === RISK_ACK_REQUIRED_ERROR;
}

// localStorage can be unavailable (private mode, embeds with blocked storage).
// Keep an in-memory fallback so one signature at least covers the page session.
let _sessionAck = null;

function _readStored() {
	try {
		return parseAckRecord(globalThis.localStorage?.getItem(RISK_ACK_STORAGE_KEY));
	} catch {
		return null;
	}
}

/** Has this browser a current real-funds signature on record? */
export function hasRiskAck() {
	return isAckCurrent(_readStored()) || isAckCurrent(_sessionAck);
}

/**
 * Like hasRiskAck(), but for a signed-in visitor also confirms the account's
 * server record, the same check ensureRiskAck() makes before trusting the
 * local cache. Never prompts, never rejects. Use it to decide what to render
 * (e.g. whether to reveal a deposit address) without opening the dialog.
 * @returns {Promise<boolean>}
 */
export async function hasRiskAckVerified() {
	if (!hasRiskAck()) return false;
	const status = await fetchRiskAckStatus();
	return !status || !status.authenticated || status.signed;
}

function _persist(record) {
	_sessionAck = record;
	try {
		globalThis.localStorage?.setItem(RISK_ACK_STORAGE_KEY, JSON.stringify(record));
	} catch {
		/* storage blocked; session fallback above still applies */
	}
}

function _clearStored() {
	_sessionAck = null;
	try {
		globalThis.localStorage?.removeItem(RISK_ACK_STORAGE_KEY);
	} catch {
		/* storage blocked */
	}
}

function _endpointUrl() {
	// Resolve against this module's origin so third-party embeds (x402.js on
	// merchant sites) record to three.ws, not the host page. Same-origin
	// requests carry the session cookie; cross-origin ones sign anonymously.
	return new URL(RISK_ACK_ENDPOINT, import.meta.url);
}

let _statusPromise = null;

/**
 * Ask the server whether the signed-in account (if any) has a current
 * signature. Cached per page; a new signature clears the cache.
 * Never rejects: a network failure resolves null.
 * @returns {Promise<{authenticated:boolean, signed:boolean, version:number, signedAt:string|null}|null>}
 */
export function fetchRiskAckStatus() {
	if (_statusPromise) return _statusPromise;
	if (typeof fetch !== 'function') return Promise.resolve(null);
	_statusPromise = (async () => {
		try {
			const res = await fetch(_endpointUrl(), { credentials: 'same-origin', headers: { accept: 'application/json' } });
			if (!res.ok) return null;
			const body = await res.json();
			if (!body || typeof body !== 'object') return null;
			return {
				authenticated: body.authenticated === true,
				signed: body.signed === true,
				version: Number(body.version) || RISK_ACK_VERSION,
				signedAt: typeof body.signedAt === 'string' ? body.signedAt : null,
			};
		} catch {
			return null;
		}
	})();
	const settled = _statusPromise;
	settled.then((s) => {
		if (s === null && _statusPromise === settled) _statusPromise = null;
	});
	return settled;
}

/**
 * Record a signature server-side. Awaited: the gate only opens once the
 * durable record exists, because the server refuses real-funds actions
 * without it.
 * @returns {Promise<{ok:true}|{ok:false, message:string}>}
 */
async function _recordSignature(payload) {
	if (typeof fetch !== 'function') return { ok: false, message: 'This browser cannot reach three.ws to record your signature.' };
	try {
		const res = await fetch(_endpointUrl(), {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify(payload),
		});
		let body = null;
		try {
			body = await res.json();
		} catch {
			body = null;
		}
		if (res.ok && body?.recorded === true) return { ok: true };
		if (res.status === 429) return { ok: false, message: 'Too many attempts. Wait a minute, then sign again.' };
		const detail = typeof body?.error_description === 'string' ? body.error_description : null;
		return {
			ok: false,
			message: detail
				? `Your signature was not recorded: ${detail}`
				: 'We could not record your signature. Nothing was charged. Check your connection and sign again.',
		};
	} catch {
		return { ok: false, message: 'We could not reach three.ws to record your signature. Nothing was charged. Try again.' };
	}
}

function _commitSigned({ context, name }) {
	_persist({ version: RISK_ACK_VERSION, acceptedAt: new Date().toISOString(), context, name });
	_statusPromise = Promise.resolve({ authenticated: true, signed: true, version: RISK_ACK_VERSION, signedAt: new Date().toISOString() });
}

const STYLE_ID = 'risk-ack-styles';

function _ensureStyles() {
	if (document.getElementById(STYLE_ID)) return;
	const style = document.createElement('style');
	style.id = STYLE_ID;
	style.textContent = `
.risk-ack {
	border: none; padding: 0; background: transparent; color: inherit;
	width: min(600px, calc(100vw - 2rem));
	max-width: min(600px, calc(100vw - 2rem));
	max-height: calc(100svh - 2rem);
	opacity: 1; transform: scale(1) translateY(0);
	transition: opacity .2s ease, transform .2s ease;
	font-family: var(--sans, -apple-system, system-ui, 'Segoe UI', sans-serif);
}
.risk-ack::backdrop { background: var(--modal-backdrop, rgba(0, 0, 0, .72)); }
@starting-style {
	.risk-ack[open] { opacity: 0; transform: scale(.96) translateY(10px); }
}
.risk-ack--closing { opacity: 0 !important; transform: scale(.96) translateY(10px) !important; }
.risk-ack-inner {
	background: var(--modal-bg, rgba(10, 11, 18, .97));
	border: 1px solid var(--modal-border, rgba(255, 255, 255, .14));
	border-radius: var(--modal-radius, 16px);
	box-shadow: var(--modal-shadow, 0 24px 64px rgba(0, 0, 0, .6));
	display: flex; flex-direction: column;
	max-height: calc(100svh - 4rem); overflow: hidden;
}
.risk-ack-header {
	display: flex; align-items: center; gap: .6rem;
	padding: 1rem 1.5rem;
	border-bottom: 1px solid var(--modal-border, rgba(255, 255, 255, .14));
}
.risk-ack-badge { font-size: 1.15rem; line-height: 1; color: var(--amber, #f2c063); }
.risk-ack-title { margin: 0; font-size: 1.05rem; font-weight: 600; color: var(--ink, #f5f7fa); line-height: 1.25; }
.risk-ack-body {
	padding: 1.25rem 1.5rem; overflow-y: auto; overscroll-behavior: contain;
	color: var(--ink-dim, rgba(245, 247, 250, .68));
	font-size: .92rem; line-height: 1.55;
}
.risk-ack-body p { margin: 0 0 .75rem; }
.risk-ack-body ul { margin: 0 0 .9rem; padding-left: 1.2rem; }
.risk-ack-body li { margin-bottom: .4rem; }
.risk-ack-body strong { color: var(--ink, #f5f7fa); font-weight: 600; }
.risk-ack-body a { color: var(--accent, #a4f0bc); }
.risk-ack-section { margin: 1rem 0 .5rem; font-size: .72rem; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-dim, rgba(245, 247, 250, .55)); }
.risk-ack-checks { display: grid; gap: .5rem; }
.risk-ack-check {
	display: flex; align-items: flex-start; gap: .6rem;
	padding: .65rem .8rem;
	background: var(--surface-2, rgba(255, 255, 255, .05));
	border: 1px solid var(--line, rgba(255, 255, 255, .12));
	border-radius: var(--radius-md, 10px);
	cursor: pointer; user-select: none;
	color: var(--ink, #f5f7fa); font-size: .86rem; line-height: 1.45;
	transition: border-color .15s, background .15s;
}
.risk-ack-check:hover { border-color: var(--ink-dim, rgba(245, 247, 250, .4)); }
.risk-ack-check:focus-within { outline: 2px solid var(--accent, #a4f0bc); outline-offset: 2px; }
.risk-ack-check:has(input:checked) { border-color: color-mix(in srgb, var(--accent, #a4f0bc) 45%, transparent); }
.risk-ack-check input {
	margin: .15rem 0 0; flex-shrink: 0; width: 1rem; height: 1rem;
	accent-color: var(--accent, #a4f0bc); cursor: pointer;
}
.risk-ack-sign { display: grid; gap: .35rem; margin-top: .25rem; }
.risk-ack-sign label { color: var(--ink, #f5f7fa); font-size: .86rem; font-weight: 600; }
.risk-ack-sign input {
	font: inherit; font-size: 1.05rem; font-style: italic;
	padding: .6rem .75rem; border-radius: var(--radius-md, 10px);
	background: var(--surface-1, rgba(255, 255, 255, .03));
	color: var(--ink, #f5f7fa);
	border: 1px solid var(--line, rgba(255, 255, 255, .16));
	transition: border-color .15s;
}
.risk-ack-sign input:hover { border-color: var(--ink-dim, rgba(245, 247, 250, .4)); }
.risk-ack-sign input:focus-visible { outline: 2px solid var(--accent, #a4f0bc); outline-offset: 2px; }
.risk-ack-hint { font-size: .78rem; color: var(--ink-dim, rgba(245, 247, 250, .55)); }
.risk-ack-error {
	margin: .9rem 0 0; padding: .6rem .8rem; border-radius: var(--radius-md, 10px);
	border: 1px solid color-mix(in srgb, var(--danger, #ff7a7a) 45%, transparent);
	background: color-mix(in srgb, var(--danger, #ff7a7a) 10%, transparent);
	color: var(--ink, #f5f7fa); font-size: .85rem;
}
.risk-ack-error[hidden] { display: none; }
.risk-ack-actions {
	display: flex; justify-content: flex-end; gap: .75rem; flex-wrap: wrap;
	padding: 1rem 1.5rem;
	border-top: 1px solid var(--modal-border, rgba(255, 255, 255, .14));
}
.risk-ack-btn {
	font: inherit; font-size: .9rem; font-weight: 600;
	padding: .55rem 1.1rem; border-radius: var(--radius-md, 10px);
	cursor: pointer; transition: background .15s, color .15s, opacity .15s;
	border: 1px solid var(--line, rgba(255, 255, 255, .16));
	background: transparent; color: var(--ink-dim, rgba(245, 247, 250, .68));
}
.risk-ack-btn:hover { color: var(--ink, #f5f7fa); background: var(--surface-2, rgba(255, 255, 255, .06)); }
.risk-ack-btn:active { transform: translateY(1px); }
.risk-ack-btn:focus-visible { outline: 2px solid var(--accent, #a4f0bc); outline-offset: 2px; }
.risk-ack-btn--accept { border-color: transparent; background: var(--accent, #a4f0bc); color: var(--accent-ink, #08130c); }
.risk-ack-btn--accept:hover:not(:disabled) { background: var(--accent, #a4f0bc); color: var(--accent-ink, #08130c); opacity: .88; }
.risk-ack-btn--accept:disabled { opacity: .4; cursor: not-allowed; }
.risk-ack-btn--accept[aria-busy="true"] { cursor: progress; }
@media (prefers-reduced-motion: reduce) { .risk-ack, .risk-ack-btn { transition: none; } }
`;
	(document.head || document.documentElement).appendChild(style);
}

function _esc(s) {
	return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function _docHref(path) {
	try {
		return new URL(path, import.meta.url).href;
	} catch {
		return path;
	}
}

function _buildDialog({ resign }) {
	const dialog = document.createElement('dialog');
	dialog.className = 'risk-ack';
	dialog.setAttribute('aria-modal', 'true');
	dialog.setAttribute('aria-labelledby', 'risk-ack-title');
	dialog.setAttribute('aria-describedby', 'risk-ack-lede');
	const docChecks = AGREEMENT_DOCUMENTS.map(
		(d) => `
				<label class="risk-ack-check">
					<input type="checkbox" data-risk-ack-check />
					<span>I have read and agree to the
					<a href="${_esc(_docHref(d.path))}" target="_blank" rel="noopener">${_esc(d.title)}</a>
					(version ${d.version}).</span>
				</label>`,
	).join('');
	const attestChecks = AGREEMENT_ATTESTATIONS.map(
		(a) => `
				<label class="risk-ack-check">
					<input type="checkbox" data-risk-ack-check />
					<span>${_esc(a.text)}</span>
				</label>`,
	).join('');
	const title = resign ? 'Sign the real-funds agreements for this account' : 'Sign before using real funds';
	dialog.innerHTML = `
		<form method="dialog" class="risk-ack-inner" novalidate>
			<div class="risk-ack-header">
				<span class="risk-ack-badge" aria-hidden="true">&#9888;</span>
				<h2 class="risk-ack-title" id="risk-ack-title">${_esc(title)}</h2>
			</div>
			<div class="risk-ack-body">
				<p id="risk-ack-lede"><strong>three.ws is experimental technology</strong>, provided
				&ldquo;as is&rdquo; with no warranties. Agent wallets are custodial software, not bank
				accounts. Before you deposit, trade, send, or pay with real funds, you must sign these
				agreements.</p>
				<ul>
					<li><strong>You can lose everything.</strong> Bugs, hacks, lost keys, autonomous agent
					decisions, market moves, third-party failures, or the service shutting down can each
					wipe out funds, permanently.</li>
					<li><strong>Nothing is insured or guaranteed.</strong> Deposits are irreversible, and
					withdrawal or recovery is never guaranteed.</li>
					<li><strong>three.ws is not responsible for any loss</strong>, for any reason.</li>
					<li><strong>Nothing here is financial advice.</strong> Use only funds you can afford to lose entirely.</li>
				</ul>
				<p class="risk-ack-section">Agreements</p>
				<div class="risk-ack-checks">${docChecks}</div>
				<p class="risk-ack-section">Confirmations</p>
				<div class="risk-ack-checks">${attestChecks}</div>
				<p class="risk-ack-section">Signature</p>
				<div class="risk-ack-sign">
					<label for="risk-ack-name">Type your full name to sign</label>
					<input id="risk-ack-name" type="text" autocomplete="name" spellcheck="false"
						maxlength="${SIGNATURE_NAME_MAX}" data-risk-ack-name aria-describedby="risk-ack-name-hint" />
					<span class="risk-ack-hint" id="risk-ack-name-hint">Typing your name and pressing Sign is your
					electronic signature, with the same effect as signing by hand. We record it with the date,
					the document versions, your IP address, and your browser.</span>
				</div>
				<p class="risk-ack-error" role="alert" data-risk-ack-error hidden></p>
			</div>
			<div class="risk-ack-actions">
				<button type="button" class="risk-ack-btn" data-risk-ack-decline>Not now</button>
				<button type="submit" class="risk-ack-btn risk-ack-btn--accept" data-risk-ack-accept disabled>
					Sign and continue
				</button>
			</div>
		</form>
	`;
	return dialog;
}

let _inFlight = null;

/**
 * Ensure the user has signed the current real-funds agreements. Resolves true
 * immediately when a current signature is on record; otherwise shows the
 * signing dialog and resolves with the user's decision.
 *
 * Concurrent calls share one dialog and one resulting promise. Never rejects.
 *
 * @param {object} [opts]
 * @param {string} [opts.context] short slug of the gated action ('trade',
 *   'snipe', 'withdraw', 'swap', 'launch', 'x402-pay', 'onramp', 'deposit', ...),
 *   stored with the signature record for audit.
 * @param {boolean} [opts.force] ignore any local record and ask again. Used
 *   after the server answered risk_ack_required.
 * @returns {Promise<boolean>} true = signed (now or previously), false = declined
 */
export function ensureRiskAck({ context = 'real-funds', force = false } = {}) {
	// Inside the three.ws iOS app, money-moving steps open in Safari instead
	// (ios/src/native-bridge.js decides which contexts stay). The caller sees a
	// decline and stops; the visitor sees a sheet that takes them to Safari.
	if (globalThis.threeWsNative?.requireSafari?.(undefined, { context }) === true) return Promise.resolve(false);
	if (_inFlight) return _inFlight;
	_inFlight = (async () => {
		try {
			if (force) {
				_clearStored();
				_statusPromise = null;
			} else if (hasRiskAck()) {
				// The local record is a cache. For a signed-in visitor the account's
				// server record is the truth; a record another account (or an
				// anonymous visit) left in this browser must not stand in for it.
				const status = await fetchRiskAckStatus();
				if (!status || !status.authenticated || status.signed) return true;
				_clearStored();
			}
			if (typeof document === 'undefined') return false;
			return await _prompt({ context, resign: force });
		} finally {
			_inFlight = null;
		}
	})();
	return _inFlight;
}

function _prompt({ context, resign }) {
	return new Promise((resolve) => {
		// The gate must never brick a feature: if the dialog can't render or open
		// (no <dialog> support, detached document, CSP on injected styles), fall
		// back to the native-prompt signature instead of throwing.
		try {
			_openDialog({ context, resign, resolve });
		} catch {
			try {
				document.querySelectorAll('dialog.risk-ack').forEach((d) => d.remove());
				document.body.style.overflow = '';
			} catch {
				/* detached document, nothing to clean */
			}
			resolve(fallbackConfirmAck({ context }));
		}
	});
}

export const RISK_ACK_CONFIRM_TEXT =
	'Real funds: sign the agreements\n\n' +
	'three.ws is experimental technology. By pressing OK you agree to the Terms of Service (three.ws/legal/tos), ' +
	'the Risk Disclosure (three.ws/legal/risk), and the Agent Wallet Agreement (three.ws/legal/agent-wallet). ' +
	'You confirm you are 18 or older and that real-funds use is lawful where you live. You accept that anything ' +
	'you deposit, trade, or send can be lost completely for any reason, nothing is insured, and three.ws is not ' +
	'responsible for any loss.\n\n' +
	'Press OK to continue to your signature, or Cancel to stop.';

export const RISK_ACK_NAME_PROMPT_TEXT =
	'Type your full name to sign. This is your electronic signature, with the same effect as signing by hand.';

/**
 * Last-resort signing when the dialog cannot render: a native confirm()
 * carrying the agreement text, then a native prompt() for the typed name.
 * Signing records exactly like the dialog path. Exported so wrappers
 * (src/shared/risk-ack.js, x402.js) can reuse the wording.
 * @param {{context?: string}} [opts]
 * @returns {Promise<boolean>}
 */
export async function fallbackConfirmAck({ context = 'real-funds' } = {}) {
	try {
		if (globalThis.confirm?.(RISK_ACK_CONFIRM_TEXT) !== true) return false;
		const name = normalizeSignatureName(globalThis.prompt?.(RISK_ACK_NAME_PROMPT_TEXT, ''));
		if (!name) return false;
		const recorded = await _recordSignature(
			buildSignaturePayload({ name, context, path: globalThis.location ? globalThis.location.pathname : null }),
		);
		if (!recorded.ok) {
			try {
				globalThis.alert?.(recorded.message);
			} catch {
				/* alert blocked */
			}
			return false;
		}
		_commitSigned({ context, name });
		return true;
	} catch {
		return false;
	}
}

function _openDialog({ context, resign, resolve }) {
	_ensureStyles();
	const dialog = _buildDialog({ resign });
	document.body.appendChild(dialog);

	const form = dialog.querySelector('form');
	const checks = [...dialog.querySelectorAll('[data-risk-ack-check]')];
	const nameInput = dialog.querySelector('[data-risk-ack-name]');
	const acceptBtn = dialog.querySelector('[data-risk-ack-accept]');
	const declineBtn = dialog.querySelector('[data-risk-ack-decline]');
	const errorEl = dialog.querySelector('[data-risk-ack-error]');
	const prevOverflow = document.body.style.overflow;
	const trigger = document.activeElement;
	let settled = false;
	let submitting = false;

	const ready = () => checks.every((c) => c.checked) && normalizeSignatureName(nameInput.value) !== null;
	const sync = () => {
		acceptBtn.disabled = submitting || !ready();
	};
	const showError = (msg) => {
		errorEl.textContent = msg;
		errorEl.hidden = !msg;
	};

	const finish = (accepted) => {
		if (settled) return;
		settled = true;
		dialog.classList.add('risk-ack--closing');
		// Removal waits out the 200ms exit transition in the stylesheet above.
		setTimeout(() => {
			if (dialog.open) dialog.close();
			dialog.remove();
			document.body.style.overflow = prevOverflow;
			if (trigger instanceof Element) trigger.focus?.();
		}, 210);
		resolve(accepted);
	};

	checks.forEach((c) => c.addEventListener('change', sync));
	nameInput.addEventListener('input', () => {
		showError('');
		sync();
	});

	form.addEventListener('submit', async (e) => {
		e.preventDefault();
		if (settled || submitting || !ready()) return;
		const name = normalizeSignatureName(nameInput.value);
		submitting = true;
		acceptBtn.setAttribute('aria-busy', 'true');
		acceptBtn.textContent = 'Recording signature';
		showError('');
		sync();
		const result = await _recordSignature(
			buildSignaturePayload({ name, context, path: globalThis.location ? globalThis.location.pathname : null }),
		);
		submitting = false;
		acceptBtn.removeAttribute('aria-busy');
		acceptBtn.textContent = 'Sign and continue';
		if (!result.ok) {
			showError(result.message);
			sync();
			acceptBtn.focus();
			return;
		}
		_commitSigned({ context, name });
		finish(true);
	});
	declineBtn.addEventListener('click', () => finish(false));
	dialog.addEventListener('cancel', (e) => {
		e.preventDefault();
		if (!submitting) finish(false);
	});
	dialog.addEventListener('click', (e) => {
		// Only a click on the <dialog> element itself can be a ::backdrop click.
		// Checking coordinates alone misfires on keyboard/programmatic
		// activations, which report (0,0).
		if (e.target !== dialog || submitting) return;
		const rect = dialog.getBoundingClientRect();
		const outside = e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
		if (outside) finish(false);
	});

	document.body.style.overflow = 'hidden';
	dialog.showModal();
	checks[0]?.focus();
}

/**
 * fetch() that handles the server's real-funds refusal: when the response is
 * 403 risk_ack_required, it opens the signing dialog (forced, since the
 * server just said this account has no current signature) and, once signed,
 * retries the request exactly once. Declining returns the original 403.
 *
 * The request body must be replayable (a string, not a stream).
 *
 * @param {RequestInfo|URL} input
 * @param {RequestInit} [init]
 * @param {{context?: string}} [opts]
 * @returns {Promise<Response>}
 */
export async function fetchWithRiskAck(input, init, { context = 'real-funds' } = {}) {
	const res = await fetch(input, init);
	if (res.status !== 403) return res;
	let body = null;
	try {
		body = await res.clone().json();
	} catch {
		return res;
	}
	if (!isRiskAckRequiredError(body)) return res;
	const signed = await ensureRiskAck({ context, force: true });
	if (!signed) return res;
	return fetch(input, init);
}
