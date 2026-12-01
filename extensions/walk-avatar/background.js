// background.js — service worker for the three.ws Walk Avatar extension.
//
// Responsibilities:
//   • Seed and serve default settings (chrome.storage.sync, roams across installs).
//   • Relay the popup/options UI to the per-tab content scripts.
//   • Capture the session token from the three.ws auth-callback tab.
//   • Inject vendor/readability.js + content-narrator.js + content.js on demand
//     and keep their iframes in sync as settings change.
//   • Enforce the site allow/blocklist before an avatar is ever mounted.
//   • On Firefox, keep narration and the session token off whenever the user
//     has not granted (or has revoked) the data consent each one needs.

import {
	NARRATION_DATA,
	SIGN_IN_DATA,
	consentRequired,
	dataCategories,
	hasDataConsent,
} from './data-consent.js';

const THREEWS_ORIGIN = 'https://three.ws';
const AUTH_STATE_KEY = 'auth_pending_state';
// A sign-in waiting on Firefox's consent prompt. Kept in session storage, not
// memory, because the prompt can outlive an idle background script.
const PENDING_SIGNIN_KEY = 'signin_pending_consent';
const PENDING_SIGNIN_TTL_MS = 5 * 60 * 1000;

// Defaults are written on install and used as the merge base everywhere the UI
// reads settings, so a missing key never produces `undefined` downstream.
const DEFAULTS = {
	avatarId: '',
	walkSpeed: 1.0,
	position: 'bottom-right',
	sizePreset: 'medium',
	width: 180,
	height: 260,
	siteAllowlist: [],
	siteBlocklist: [],
	narrationEnabled: false,
	voice: 'nova',
	theme: 'auto',
};

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
	const existing = await chrome.storage.sync.get(null);
	// Merge so an upgrade keeps the user's choices but backfills new keys.
	const merged = { ...DEFAULTS, ...existing };
	await chrome.storage.sync.set(merged);
	if (reason === 'install') {
		chrome.tabs.create({ url: `${THREEWS_ORIGIN}/extension` }).catch(() => {});
	}
});

// ── Host filter ─────────────────────────────────────────────────────────────
// A blocklisted host always wins. An empty allowlist means "every site"; a
// non-empty allowlist restricts the avatar to those hosts only. Entries match
// the host and any subdomain (`example.com` covers `www.example.com`).
function hostMatches(host, pattern) {
	const p = pattern.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
	if (!p) return false;
	host = host.toLowerCase();
	return host === p || host.endsWith('.' + p);
}

function siteAllowed(url, settings) {
	let host;
	try {
		host = new URL(url).hostname;
	} catch {
		return false;
	}
	const block = settings.siteBlocklist || [];
	if (block.some((p) => hostMatches(host, p))) return false;
	const allow = settings.siteAllowlist || [];
	if (allow.length > 0 && !allow.some((p) => hostMatches(host, p))) return false;
	return true;
}

async function getSettings() {
	const sync = await chrome.storage.sync.get(null);
	return { ...DEFAULTS, ...sync };
}

// Inject the content modules in dependency order (idempotent — re-injection is
// a no-op once the guard flag is set inside content.js). vendor/readability.js
// (unmodified upstream) runs first: files injected together share one
// content-script global, so its top-level `function Readability` is what
// content-narrator.js reads. content.js mounts the iframe and owns the
// narrator lifecycle, so it goes last.
async function injectContent(tabId) {
	await chrome.scripting.executeScript({
		target: { tabId },
		files: ['vendor/readability.js', 'content-narrator.js', 'content.js'],
	});
}

// ── Message relay ─────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
	(async () => {
		try {
			switch (msg.type) {
				case 'get-state': {
					const [local, settings] = await Promise.all([
						chrome.storage.local.get(['threews_session']),
						getSettings(),
					]);
					sendResponse({ session: local.threews_session || null, settings });
					break;
				}

				case 'begin-signin': {
					// The UI has already asked for consent (see openLogin). If it is
					// not granted yet, the prompt is still open: park the sign-in and
					// let permissions.onAdded start it, because a Firefox popup can
					// close while its prompt is showing and take its callbacks along.
					if (await hasDataConsent(SIGN_IN_DATA)) {
						await beginSignin();
						sendResponse({ ok: true });
					} else {
						await chrome.storage.session.set({ [PENDING_SIGNIN_KEY]: Date.now() });
						sendResponse({ ok: true, pending: 'consent' });
					}
					break;
				}

				case 'set-avatar': {
					await chrome.storage.sync.set({ avatarId: msg.avatarId });
					broadcast({ type: 'walk:setAvatar', avatarId: msg.avatarId });
					sendResponse({ ok: true });
					break;
				}

				case 'toggle-tab': {
					const { tabId, enabled, avatarId } = msg;
					if (enabled) {
						const tab = await chrome.tabs.get(tabId);
						const settings = await getSettings();
						if (!siteAllowed(tab.url || '', settings)) {
							sendResponse({ ok: false, error: 'blocked', reason: 'site filtered' });
							break;
						}
						await injectContent(tabId);
						await chrome.tabs.sendMessage(tabId, {
							type: 'walk:mount',
							avatarId: avatarId || settings.avatarId,
						}).catch(() => {});
						sendResponse({ ok: true });
					} else {
						await chrome.tabs.sendMessage(tabId, { type: 'walk:unmount' }).catch(() => {});
						sendResponse({ ok: true });
					}
					break;
				}

				case 'store-session': {
					await chrome.storage.local.set({ threews_session: msg.token });
					sendResponse({ ok: true });
					break;
				}

				case 'clear-session': {
					await chrome.storage.local.remove('threews_session');
					sendResponse({ ok: true });
					break;
				}

				case 'update-settings': {
					await chrome.storage.sync.set(msg.settings);
					const settings = await getSettings();
					// Push the full settings object so every open iframe re-applies
					// speed, position, size, theme, and narration state at once.
					broadcast({ type: 'walk:applySettings', settings });
					sendResponse({ ok: true });
					break;
				}

				case 'reset-settings': {
					// Clear everything and re-seed the canonical defaults, then push
					// them to every mounted iframe. The session token lives in
					// storage.local and is intentionally left untouched.
					await chrome.storage.sync.clear();
					await chrome.storage.sync.set(DEFAULTS);
					broadcast({ type: 'walk:applySettings', settings: { ...DEFAULTS } });
					sendResponse({ ok: true, settings: { ...DEFAULTS } });
					break;
				}

				case 'check-site': {
					const settings = await getSettings();
					sendResponse({ allowed: siteAllowed(msg.url || '', settings) });
					break;
				}

				default:
					sendResponse({ ok: false, error: 'unknown_message' });
			}
		} catch (err) {
			sendResponse({ ok: false, error: String(err?.message || err) });
		}
	})();
	return true; // keep the channel open for the async response
});

// Open three.ws/login with a one-time state nonce the auth-callback capture
// below checks before it accepts a token.
async function beginSignin() {
	const bytes = crypto.getRandomValues(new Uint8Array(24));
	const state = btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
	await chrome.storage.session.set({ [AUTH_STATE_KEY]: state });
	const next = `/extension/auth-callback?state=${state}`;
	await chrome.tabs.create({
		url: `${THREEWS_ORIGIN}/login?next=${encodeURIComponent(next)}`,
	});
}

// ── Firefox data consent ────────────────────────────────────────────────────
// Invariant: narration is on only while websiteContent is granted, and a
// session token exists only while authenticationInfo is granted. Enforced at
// startup, when a grant is revoked from about:addons, and when synced settings
// from another Firefox install switch narration on here. Every check resolves
// true on Chromium, so none of this changes anything there.
async function enforceDataConsent() {
	if (consentRequired(NARRATION_DATA) && !(await hasDataConsent(NARRATION_DATA))) {
		const { narrationEnabled } = await chrome.storage.sync.get('narrationEnabled');
		if (narrationEnabled) {
			await chrome.storage.sync.set({ narrationEnabled: false });
			broadcast({ type: 'walk:applySettings', settings: await getSettings() });
		}
	}
	if (consentRequired(SIGN_IN_DATA) && !(await hasDataConsent(SIGN_IN_DATA))) {
		const { threews_session } = await chrome.storage.local.get('threews_session');
		if (threews_session) await chrome.storage.local.remove('threews_session');
	}
}

enforceDataConsent().catch(() => {});

chrome.permissions.onAdded.addListener((granted) => {
	if (!dataCategories(granted).includes(SIGN_IN_DATA)) return;
	chrome.storage.session.get(PENDING_SIGNIN_KEY).then(async (stored) => {
		const at = stored[PENDING_SIGNIN_KEY];
		if (!at) return;
		await chrome.storage.session.remove(PENDING_SIGNIN_KEY);
		if (Date.now() - at <= PENDING_SIGNIN_TTL_MS) await beginSignin();
	}).catch(() => {});
});

chrome.permissions.onRemoved.addListener((revoked) => {
	if (dataCategories(revoked).length) enforceDataConsent().catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
	if (area === 'sync' && changes.narrationEnabled?.newValue === true) {
		enforceDataConsent().catch(() => {});
	}
});

// Send a message to every tab that has a mounted avatar. Tabs without the
// content script simply reject — swallowed here.
function broadcast(message) {
	chrome.tabs.query({}, (tabs) => {
		for (const tab of tabs) {
			if (tab.id == null) continue;
			chrome.tabs.sendMessage(tab.id, message).catch(() => {});
		}
	});
}

// ── Re-mount after full page loads ──────────────────────────────────────────
// The popup records per-tab enable state in chrome.storage.session
// (tab_enabled_<tabId>). A full navigation wipes the content scripts, so when
// an enabled tab loads, re-inject and re-mount the avatar. Fire on BOTH
// 'loading' (commit) and 'complete': a reload that interrupts an in-flight
// load can swallow the 'complete' transition entirely, and the injection
// guard in content.js makes the double fire a no-op. The allow/blocklist is
// re-evaluated against the new URL, so navigating an enabled tab onto a
// filtered site keeps the avatar off it.
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
	if ((changeInfo.status !== 'loading' && changeInfo.status !== 'complete') || !tab.url) return;
	if (!/^https?:/i.test(tab.url)) return;
	if (tab.url.startsWith(THREEWS_ORIGIN + '/extension/auth-callback')) return;

	const key = `tab_enabled_${tabId}`;
	chrome.storage.session.get(key).then(async (stored) => {
		if (!stored[key]) return;
		const settings = await getSettings();
		if (!siteAllowed(tab.url, settings)) return;
		await injectContent(tabId);
		await chrome.tabs.sendMessage(tabId, {
			type: 'walk:mount',
			avatarId: settings.avatarId,
		}).catch(() => {});
	}).catch(() => {});
});

// Drop the per-tab enable flag once its tab is gone, so session storage never
// accumulates keys for closed tabs.
chrome.tabs.onRemoved.addListener((tabId) => {
	chrome.storage.session.remove(`tab_enabled_${tabId}`).catch(() => {});
});

// ── Auth callback capture ─────────────────────────────────────────────────────
// The popup asks us to 'begin-signin', which opens three.ws/login with
// next=/extension/auth-callback?state=<one-time nonce>. After a
// successful sign-in the site lands on /extension/auth-callback, which mints a
// Bearer token (POST /api/auth/extension-token) and redirects to
// /extension/auth-callback?token=<token>. We read the token out of that tab's
// URL, persist it, close the tab, and notify any open popup so it can re-render
// the signed-in state.
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
	if (changeInfo.status !== 'complete' || !tab.url) return;
	if (!tab.url.startsWith(THREEWS_ORIGIN + '/extension/auth-callback')) return;

	let token = null;
	let state = null;
	try {
		const u = new URL(tab.url);
		token = u.searchParams.get('token') || u.hash.replace(/^#token=/, '') || null;
		state = u.searchParams.get('state');
	} catch {
		token = null;
	}
	if (!token || !state) return;

	// Accept the token only for a sign-in this extension started: the state must
	// match the one-time value minted by 'begin-signin', and it is consumed here
	// so a replayed or attacker-supplied callback URL cannot swap the session.
	chrome.storage.session.get(AUTH_STATE_KEY).then(async (stored) => {
		const expected = stored[AUTH_STATE_KEY];
		if (!expected || expected !== state) return;
		await chrome.storage.session.remove(AUTH_STATE_KEY);
		// Consent revoked mid sign-in: drop the token rather than store it.
		if (!(await hasDataConsent(SIGN_IN_DATA))) return;
		await chrome.storage.local.set({ threews_session: token });
		chrome.runtime.sendMessage({ type: 'session-updated', token }).catch(() => {});
		chrome.tabs.remove(tabId).catch(() => {});
	}).catch(() => {});
});
