// The words of the free generation status, for every place that shows it.
//
// GET /api/forge?status=1 (api/_lib/forge-free-status.js) answers with a `code`
// and the English copy below; the page (src/forge-free-status.js) renders the
// same code in the reader's language. Both read this file, so the API and the
// page can never say different things. Without a browser runtime the bridge
// returns the English source, which is what the API sends.

import { t as ft } from './forge-i18n.js';

/** Code to { headline, advice }: what is true now, then the one thing to do. */
const COPY = Object.freeze({
	ready: () => ({
		headline: ft('forge.status.ready', 'Free generation is up.'),
		advice: ft('forge.status.ready_do', 'Describe an object or add a photo, then generate.'),
	}),
	starting: () => ({
		headline: ft('forge.status.starting', 'Free engines are starting up.'),
		advice: ft('forge.status.starting_do', 'You can still generate. The first model takes longer.'),
	}),
	busy: () => ({
		headline: ft('forge.status.busy', 'Free generation is busy.'),
		advice: ft('forge.status.busy_do', 'You can still generate. Expect a wait.'),
	}),
	failing: () => ({
		headline: ft('forge.status.failing', 'Some free builds are failing.'),
		advice: ft('forge.status.failing_do', 'If yours fails, try again in a few minutes.'),
	}),
	photos_only: () => ({
		headline: ft('forge.status.photos_only', 'Prompts are down. Photos still work.'),
		advice: ft('forge.status.photos_only_do', 'Add a photo instead of a prompt.'),
	}),
	text_only: () => ({
		headline: ft('forge.status.text_only', 'Photo builds are down. Prompts still work.'),
		advice: ft('forge.status.text_only_do', 'Describe the object instead of adding a photo.'),
	}),
	down: () => ({
		headline: ft('forge.status.down', 'Free generation is down right now.'),
		advice: ft('forge.status.down_do', 'Try later, or use your own computer.'),
	}),
	// Page only: the status could not be read, which says nothing about the engines.
	unknown: () => ({
		headline: ft('forge.status.unknown', 'Could not check free generation.'),
		advice: ft('forge.status.unknown_do', 'You can still try to generate.'),
	}),
});

export const FREE_STATUS_CODES = Object.freeze(Object.keys(COPY));

export function freeStatusCopy(code) {
	return (Object.hasOwn(COPY, code) ? COPY[code] : COPY.unknown)();
}
