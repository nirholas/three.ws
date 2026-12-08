// The Forge art-director switch, remembered per browser.
//
// On (the default): api/forge.js runs its art-director pass, which rewrites the
// prompt into a single-subject brief with material and lighting cues before the
// reference image is painted; the page shows what it used after the run
// (src/forge-directed-prompt.js). Off: the job is sent with director:false and
// the reference painter gets the user's exact words.
//
// Read by src/forge.js when it builds a text job and written by the switch in
// src/forge-enhance.js. Storage can be unavailable (private mode, a blocked
// third-party frame); then the switch still works for the visit and the
// default stays on.

const KEY = 'forge.director';
export const DIRECTOR_PREF_EVENT = 'forge:director-pref';

function defaultStorage() {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

let sessionValue = null; // only consulted when storage is missing or refuses access

export function directorEnabled(storage = defaultStorage()) {
	if (storage) {
		try {
			return storage.getItem(KEY) !== 'off';
		} catch {
			// Storage denied: fall through to this visit's value.
		}
	}
	return sessionValue ?? true;
}

export function setDirectorEnabled(on, storage = defaultStorage()) {
	sessionValue = Boolean(on);
	try {
		if (on) storage?.removeItem(KEY);
		else storage?.setItem(KEY, 'off');
	} catch {
		// Storage denied: the in-memory value above carries the visit.
	}
	try {
		globalThis.document?.dispatchEvent(new CustomEvent(DIRECTOR_PREF_EVENT, { detail: { enabled: Boolean(on) } }));
	} catch {
		// No DOM (server-side import): nothing to notify.
	}
}
