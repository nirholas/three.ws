// Tab state for the Hub: pure functions over a plain object, so the open/close/
// restore rules are unit tested without a DOM (tests/hub.test.js). main.js owns
// the iframes; this module only decides which tabs exist, which one is active,
// and which frames may stay loaded.
//
// state = { tabs: [{ id, path, title, used }], active: id | null, seq, clock }
// `active: null` means the Hub's own Home view is showing.

export const STATE_VERSION = 1;
export const MAX_TABS = 12;
/** How many tabs keep a loaded iframe. 3D pages are heavy; the rest reload on return. */
export const LIVE_FRAMES = 4;
/** Paths that are shells themselves and must never be framed inside the Hub. */
const SHELL_PATHS = new Set(['/', '/hub', '/index.html', '/hub.html']);

export function emptyState() {
	return { tabs: [], active: null, seq: 0, clock: 0 };
}

/** A same-origin absolute path with no control characters or backslashes. */
export function isFramablePath(path) {
	if (typeof path !== 'string' || !/^\/(?!\/)/.test(path) || /[\u0000-\u001f\\]/.test(path)) return false;
	return !SHELL_PATHS.has(path.split(/[?#]/)[0].replace(/(.)\/+$/, '$1'));
}

/** Two links are the same tab when their path and query match; the hash is ignored. */
export function tabKey(path) {
	const [noHash] = String(path || '').split('#');
	const [p, q = ''] = noHash.split('?');
	const clean = p.length > 1 ? p.replace(/\/+$/, '') : p;
	return q ? `${clean}?${q}` : clean;
}

/** `#/forge?prompt=cat` deep-links a tab. Anything else is not a tab link. */
export function hashPath(hash) {
	const raw = String(hash || '').replace(/^#/, '');
	if (!raw.startsWith('/')) return null;
	let path = raw;
	try {
		path = decodeURI(raw);
	} catch {
		/* a malformed escape: use it as written */
	}
	return isFramablePath(path) ? path : null;
}

/** Open a path: focus its tab if one exists, else add one (evicting the stalest over the cap). */
export function openTab(state, { path, title }) {
	if (!isFramablePath(path)) return state;
	const clock = state.clock + 1;
	const key = tabKey(path);
	const existing = state.tabs.find((t) => tabKey(t.path) === key);
	if (existing) {
		return {
			...state,
			clock,
			active: existing.id,
			tabs: state.tabs.map((t) => (t.id === existing.id ? { ...t, used: clock } : t)),
		};
	}
	const seq = state.seq + 1;
	const id = `t${seq}`;
	let tabs = [...state.tabs, { id, path, title: String(title || path), used: clock }];
	while (tabs.length > MAX_TABS) {
		const stalest = tabs.filter((t) => t.id !== id).reduce((a, b) => (a.used <= b.used ? a : b));
		tabs = tabs.filter((t) => t.id !== stalest.id);
	}
	return { tabs, active: id, seq, clock };
}

/** Show a tab, or the Home view with `null`. */
export function activateTab(state, id) {
	if (id === null) return { ...state, active: null };
	if (!state.tabs.some((t) => t.id === id)) return state;
	const clock = state.clock + 1;
	return { ...state, clock, active: id, tabs: state.tabs.map((t) => (t.id === id ? { ...t, used: clock } : t)) };
}

/** Close a tab. Closing the active one moves to its right neighbour, then left, then Home. */
export function closeTab(state, id) {
	const i = state.tabs.findIndex((t) => t.id === id);
	if (i < 0) return state;
	const tabs = state.tabs.filter((t) => t.id !== id);
	if (state.active !== id) return { ...state, tabs };
	const next = tabs[i] || tabs[i - 1] || null;
	return activateTab({ ...state, tabs, active: null }, next ? next.id : null);
}

/** A framed page navigated: follow it, unless it left for a shell page. */
export function updateTab(state, id, patch) {
	const next = {};
	if (typeof patch.path === 'string' && isFramablePath(patch.path)) next.path = patch.path;
	if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim();
	if (!Object.keys(next).length) return state;
	return { ...state, tabs: state.tabs.map((t) => (t.id === id ? { ...t, ...next } : t)) };
}

/** Ids of the tabs that should have a loaded frame: the active one, then most recently used. */
export function liveTabIds(state, budget = LIVE_FRAMES) {
	const order = [...state.tabs].sort((a, b) => b.used - a.used);
	const ids = [];
	if (state.active) ids.push(state.active);
	for (const t of order) {
		if (ids.length >= budget) break;
		if (!ids.includes(t.id)) ids.push(t.id);
	}
	return ids;
}

/** What goes to localStorage. */
export function serialize(state) {
	return {
		v: STATE_VERSION,
		tabs: state.tabs.map((t) => ({ path: t.path, title: t.title })),
		active: state.tabs.findIndex((t) => t.id === state.active),
	};
}

/**
 * Rebuild state from a stored blob. Anything malformed, from another version or
 * naming a path that cannot be framed is dropped, so a corrupt blob never
 * blocks the Hub from starting.
 */
export function restore(raw) {
	let state = emptyState();
	if (!raw || raw.v !== STATE_VERSION || !Array.isArray(raw.tabs)) return state;
	for (const t of raw.tabs.slice(0, MAX_TABS)) {
		if (!t || !isFramablePath(t.path)) continue;
		state = openTab(state, { path: t.path, title: typeof t.title === 'string' ? t.title.slice(0, 120) : t.path });
	}
	const wanted = Number.isInteger(raw.active) ? raw.tabs[raw.active] : null;
	const match = wanted && isFramablePath(wanted.path) ? state.tabs.find((t) => tabKey(t.path) === tabKey(wanted.path)) : null;
	return activateTab(state, match ? match.id : null);
}

/**
 * The state a visit starts in. The address bar decides what shows: a tab writes
 * itself into the hash, so a reload or a shared `#/path` link lands on that tab,
 * and plain `/hub` lands on Home. Saved tabs stay open in the strip either way.
 */
export function bootState(raw, hash, titleOf = (path) => path) {
	const state = restore(raw);
	const linked = hashPath(hash);
	return linked ? openTab(state, { path: linked, title: titleOf(linked) }) : activateTab(state, null);
}
