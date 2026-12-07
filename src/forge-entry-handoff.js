// Forge's other front doors hand off like the main one.
//
// Many visitors never open /forge first: they type into the homepage hero bar
// or the homepage chamber (src/home-forge.js), or use /forge-spark. Each of
// those re-implements the first step of the flow, and each used to lose the
// visitor at it: a signed-out prompt died on a bare "Sign in" sentence with no
// link and no way back, and the hero bar, pressed before its script loaded,
// reloaded the page and dropped the prompt. This module holds the pure parts
// every entry point shares:
//
//   - entryReturnPath / entryAuthHref: where sign-in sends the visitor back to.
//     The page they left, minus the auto-run flags (?remix=1 would otherwise
//     start a generation on return without the visitor pressing anything), with
//     a hash that lands them on the composer. Validated by safeNext.
//   - saveEntryDraft / takeEntryDraft: the composer (prompt, tier, engine,
//     aspect) parked in localStorage when a sign-in or registration link is
//     followed, and read back once on return. Same rules as the /forge draft
//     (src/forge-sign-in-return.js): validated field by field, two-hour expiry,
//     removed the moment it is read. Each surface has its own key so a draft
//     typed on the homepage never surfaces on /forge, and the reverse.
//   - forgeHandoffUrl: the /forge address that carries a prompt, tier and
//     engine over when an entry point meets a state only the full page can
//     handle (holding a place in the waiting line, photos, a different engine).
//   - promptFromQuery: read ?prompt= without throwing on a literal "%".

import { normalizeSignInDraft, isAuthLink, SIGN_IN_DRAFT_TTL_MS } from './forge-sign-in-return.js';
import { safeNext } from './safe-next.js';

export const ENTRY_DRAFT_KEYS = Object.freeze({
	home: 'forge:home:sign-in-draft',
	spark: 'forge:spark:sign-in-draft',
});

// Query flags that start a generation on arrival (src/home-forge.js
// parseForgeIntent) plus the prompt itself, which the draft carries instead.
const HANDOFF_STRIPPED_PARAMS = ['remix', 'forge', 'auto', 'prompt', 'p'];
const PROMPT_MAX = 1000;
const LANE_ID = /^[a-z0-9_]{1,40}$/;
const TIERS = ['draft', 'standard', 'high'];

function keyFor(surface) {
	return Object.hasOwn(ENTRY_DRAFT_KEYS, surface) ? ENTRY_DRAFT_KEYS[surface] : null;
}

/**
 * The address sign-in returns to: this page without its auto-run flags, landing
 * on `hash` (the composer) when given. Falls back to `fallback` for anything
 * that is not a plain same-site path.
 * @param {{ pathname?: string, search?: string, hash?: string } | null | undefined} loc
 * @param {{ hash?: string, fallback?: string }} [opts]
 */
export function entryReturnPath(loc, { hash = '', fallback = '/' } = {}) {
	if (!loc || typeof loc.pathname !== 'string') return fallback;
	let search = '';
	try {
		const params = new URLSearchParams(loc.search || '');
		for (const k of HANDOFF_STRIPPED_PARAMS) params.delete(k);
		const s = params.toString();
		search = s ? `?${s}` : '';
	} catch {
		search = '';
	}
	const anchor = hash && /^#[A-Za-z][\w-]{0,63}$/.test(hash) ? hash : '';
	return safeNext(`${loc.pathname}${search}${anchor}`, fallback);
}

/**
 * Sign-in or registration link that returns to this entry point.
 * @param {'login' | 'register'} page
 * @param {{ pathname?: string, search?: string, hash?: string }} loc
 * @param {{ hash?: string, fallback?: string }} [opts]
 */
export function entryAuthHref(page, loc, opts) {
	const path = page === 'register' ? '/register' : '/login';
	return `${path}?next=${encodeURIComponent(entryReturnPath(loc, opts))}`;
}

/**
 * Remember an entry point's composer before the visitor leaves for sign-in.
 * Never throws. An empty prompt with default options removes any old draft.
 * @param {Storage | null | undefined} storage
 * @param {'home' | 'spark'} surface
 * @param {{ prompt?: string, tier?: string, engineId?: string | null, aspect?: string }} draft
 */
export function saveEntryDraft(storage, surface, draft, now = Date.now()) {
	const key = keyFor(surface);
	if (!key) return;
	const d = normalizeSignInDraft({ ...draft, mode: 'text' });
	try {
		if (!d || !(d.prompt.trim() || d.tier !== 'standard' || d.engineId || d.aspect !== '1:1')) {
			storage?.removeItem(key);
			return;
		}
		storage?.setItem(
			key,
			JSON.stringify({ prompt: d.prompt, tier: d.tier, engineId: d.engineId, aspect: d.aspect, savedAt: now }),
		);
	} catch {
		// Private mode or a full quota: sign-in still works, only the restore is lost.
	}
}

/** Whether a draft is waiting for this surface (does not consume it). */
export function hasEntryDraft(storage, surface) {
	const key = keyFor(surface);
	try {
		return Boolean(key && storage?.getItem(key));
	} catch {
		return false;
	}
}

/**
 * Read an entry point's saved composer once and forget it.
 * @returns {null | { prompt: string, tier: string, engineId: string | null, aspect: string }}
 */
export function takeEntryDraft(storage, surface, now = Date.now()) {
	const key = keyFor(surface);
	if (!key) return null;
	let raw = null;
	try {
		raw = storage?.getItem(key) ?? null;
		if (raw !== null) storage.removeItem(key);
	} catch {
		return null;
	}
	if (!raw) return null;
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	const savedAt = Number(parsed?.savedAt);
	if (!Number.isFinite(savedAt) || now - savedAt > SIGN_IN_DRAFT_TTL_MS || now < savedAt) return null;
	const d = normalizeSignInDraft({ ...parsed, mode: 'text' });
	if (!d) return null;
	return { prompt: d.prompt, tier: d.tier, engineId: d.engineId, aspect: d.aspect };
}

/** The line shown on an entry point after its draft came back. */
export function restoredEntryNote(buttonLabel = 'Forge', { settings = true } = {}) {
	const what = settings ? 'Your prompt and settings are back' : 'Your prompt is back';
	return `Welcome back. ${what}: press ${buttonLabel} when you are ready.`;
}

/**
 * Save the composer whenever the visitor follows any sign-in or registration
 * link on the page (the in-place prompt, the site nav). Capture phase, so it
 * runs before navigation.
 * @param {'home' | 'spark'} surface
 * @param {() => object} readDraft
 * @returns {() => void} uninstall
 */
export function installEntryDraftCapture(surface, readDraft, { doc = document, storage = globalThis.localStorage } = {}) {
	const origin = doc.defaultView?.location?.origin || globalThis.location?.origin;
	const onClick = (e) => {
		const anchor = e.target?.closest?.('a[href]');
		if (!isAuthLink(anchor, origin)) return;
		saveEntryDraft(storage, surface, readDraft());
	};
	doc.addEventListener('click', onClick, true);
	doc.addEventListener('auxclick', onClick, true);
	return () => {
		doc.removeEventListener('click', onClick, true);
		doc.removeEventListener('auxclick', onClick, true);
	};
}

/**
 * The /forge address that carries this composer over: /forge reads ?prompt=,
 * ?tier= and ?engine= (src/forge.js, src/forge-engine-link.js). Unknown or
 * default values are left off.
 * @param {{ prompt?: string, tier?: string, backend?: string | null }} state
 */
export function forgeHandoffUrl({ prompt = '', tier = '', backend = null } = {}) {
	const q = new URLSearchParams();
	const clean = typeof prompt === 'string' ? prompt.trim().slice(0, PROMPT_MAX) : '';
	if (clean) q.set('prompt', clean);
	if (TIERS.includes(tier) && tier !== 'standard') q.set('tier', tier);
	if (typeof backend === 'string' && LANE_ID.test(backend)) q.set('engine', backend);
	const s = q.toString();
	return s ? `/forge?${s}` : '/forge';
}

/**
 * The ?prompt= value of a query string, already decoded by URLSearchParams.
 * Decoding it a second time threw a URIError on any prompt with a literal "%"
 * ("a 100% cotton tee"), which stopped the page's boot script cold.
 */
export function promptFromQuery(search, max = PROMPT_MAX) {
	try {
		const raw = new URLSearchParams(search || '').get('prompt');
		return typeof raw === 'string' ? raw.slice(0, max) : '';
	} catch {
		return '';
	}
}
