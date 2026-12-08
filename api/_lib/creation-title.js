// The owner-chosen name of a Forge model (forge_creations.title).
//
// A rename is free text from the maker that then heads the public model page
// and its link preview, so it is normalized before it is stored: Unicode NFC,
// control and bidirectional-override characters removed (they can reorder or
// hide what a reader sees), runs of whitespace collapsed to one space, trimmed.
// An empty result means "go back to the name the prompt gives it" and is
// stored as null.

export const MAX_CREATION_TITLE = 120;

// C0/C1 controls, zero-width joiners and marks, and the bidi embedding,
// override and isolate controls.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/**
 * @param {unknown} raw
 * @returns {{ ok: true, title: string | null } | { ok: false, reason: 'type' | 'length' }}
 */
export function normalizeCreationTitle(raw) {
	if (raw === null) return { ok: true, title: null };
	if (typeof raw !== 'string') return { ok: false, reason: 'type' };
	const text = raw.normalize('NFC').replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
	if (!text) return { ok: true, title: null };
	if ([...text].length > MAX_CREATION_TITLE) return { ok: false, reason: 'length' };
	return { ok: true, title: text };
}
