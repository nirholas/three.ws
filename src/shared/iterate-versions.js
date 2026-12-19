// iterate-versions.js: how an Iterate version history is named, explained,
// stored and recovered, shared by both Iterate panels (/forge in
// src/forge-conversational-refine.js and /forge-studio in
// src/forge-studio/forge-iterate.js) so the two pages describe the same
// version the same way and keep one history per model.
//
// The lineage itself comes from POST /api/forge-iterate (api/forge-iterate.js):
// an immutable array of versions, each with { index, parentIndex, glbUrl,
// prompt, instruction, refKind, inputs }. Nothing here mutates it.
//
// DOM-free, so it runs in the browser and under vitest unchanged. The kind copy
// reads through the Forge bridge (src/forge-i18n.js) each time it is shown, so
// it follows the reader's language; keys live under forge.iterate_kind.

import { t as ft } from '../forge-i18n.js';

export const HISTORY_KEY = 'forge:iterate-history';
export const HISTORY_MAX = 20;

// What each kind of iteration is, in the words the panels show. The hint is
// shown before a request, so it has to match what the server will do
// (src/shared/iterate-plan.js decides the kind on both sides).
export const KIND_COPY = {
	look: {
		get badge() {
			return ft('forge.iterate_kind.look.badge', 'Surface');
		},
		get hint() {
			return ft('forge.iterate_kind.look.hint', 'Surface change: restyles the materials and keeps this exact shape. Usually under 30 s.');
		},
		get busy() {
			return ft('forge.iterate_kind.look.busy', 'Restyling the surface');
		},
		get done() {
			return ft('forge.iterate_kind.look.done', 'Restyled the surface, shape kept');
		},
	},
	shape: {
		get badge() {
			return ft('forge.iterate_kind.shape.badge', 'Shape');
		},
		get hint() {
			return ft('forge.iterate_kind.shape.hint', "Shape change: rebuilds the model from this version's prompt plus your change, so details beyond your change can differ. Usually 2 to 3 min.");
		},
		get busy() {
			return ft('forge.iterate_kind.shape.busy', 'Rebuilding the shape');
		},
		get done() {
			return ft('forge.iterate_kind.shape.done', 'Shape rebuilt');
		},
	},
	region: {
		get badge() {
			return ft('forge.iterate_kind.region.badge', 'Part');
		},
		get hint() {
			return ft('forge.iterate_kind.region.hint', 'Part edit: rebuilds only the part you selected and keeps the rest of the model exactly as it was.');
		},
		get busy() {
			return ft('forge.iterate_kind.region.busy', 'Rebuilding the part');
		},
		get done() {
			return ft('forge.iterate_kind.region.done', 'Part rebuilt, the rest kept');
		},
	},
	variation: {
		get badge() {
			return ft('forge.iterate_kind.variation.badge', 'Take');
		},
		get hint() {
			return ft('forge.iterate_kind.variation.hint', 'Another take on the same subject with a new seed. Usually 2 to 3 min.');
		},
		get busy() {
			return ft('forge.iterate_kind.variation.busy', 'Making another take');
		},
		get done() {
			return ft('forge.iterate_kind.variation.done', 'New take ready');
		},
	},
};

export const IDLE_HINT = 'Colours and materials keep the shape. New parts or proportions rebuild it.';
export const EMPTY_INSTRUCTION = 'Describe the change first, for example "make it red" or "add a small backpack".';
export const NO_SUBJECT_REASON =
	'More like this needs the prompt that made this model. This one came from a photo or an upload, so describe it in the prompt box instead.';

export const versionName = (i) => (i === 0 ? 'Original' : `v${i}`);

export function versionLabel(v) {
	if (!v || v.index === 0) return 'Original';
	if (v.refKind === 'variation') return 'Another take';
	return v.instruction || `Version ${v.index}`;
}

/** look, shape or variation for a version; null for the original. */
export function versionKind(v) {
	if (!v || v.index === 0) return null;
	if (v.inputs?.mode && KIND_COPY[v.inputs.mode]) return v.inputs.mode;
	if (v.refKind === 'restyle') return 'look';
	if (v.refKind === 'region') return 'region';
	if (v.refKind === 'variation') return 'variation';
	return 'shape';
}

/** The versions from the original down to `index`, following parent links. */
export function chainOf(lineage, index) {
	const chain = [];
	const seen = new Set();
	let cursor = index;
	while (Number.isInteger(cursor) && lineage?.[cursor] && !seen.has(cursor)) {
		seen.add(cursor);
		chain.unshift(lineage[cursor]);
		cursor = lineage[cursor].parentIndex;
	}
	return chain;
}

/** "Made with seed 4242, trellis_selfhost, prompt "..."" or '' when nothing is recorded. */
export function inputsSummary(v) {
	const parts = [];
	if (v?.inputs?.seed) parts.push(`seed ${v.inputs.seed}`);
	if (v?.inputs?.backend) parts.push(v.inputs.backend === 'material-restyle' ? 'material restyle' : v.inputs.backend);
	if (v?.inputs?.replacedFaces) parts.push(`${v.inputs.replacedFaces} faces replaced`);
	if (v?.prompt) parts.push(`prompt "${v.prompt}"`);
	return parts.length ? `Made with ${parts.join(', ')}` : '';
}

/**
 * "Do that again": the version's own change, from its own parent, with a new
 * seed, so the result is a sibling and history is never rewritten.
 * @returns {{ instruction: string, mode: string, parentIndex: number, allowNewSubject: true } | null}
 */
export function tryAgainRequest(v) {
	// A part edit is made from a selection on the model, which Iterate cannot resend.
	if (!v || !v.index || versionKind(v) === 'region') return null;
	const isVariation = v.refKind === 'variation';
	return {
		instruction: isVariation ? '' : v.instruction || '',
		mode: isVariation ? 'variation' : versionKind(v) || 'shape',
		parentIndex: v.parentIndex,
		allowNewSubject: true,
	};
}

/** The status line for a failed request; always says the version on screen is unchanged. */
export function failureMessage(status, data = {}) {
	if (status === 401) return 'Sign in to iterate on a model. Your current version is unchanged.';
	if (status === 429) {
		const secs = Number(data.retry_after) > 0 ? Math.ceil(Number(data.retry_after)) : 20;
		return `Iteration is busy right now. Your current version is unchanged. Try again in about ${secs} s.`;
	}
	const base = data.message || `Iteration failed (${status}).`;
	return /unchanged|nothing was changed/i.test(base) ? base : `${base} Your current version is unchanged.`;
}

/**
 * The recovery actions a failure deserves, as ids each panel maps to its own
 * handlers: generate (a new model from suggested_prompt), anyway (iterate into
 * the new object on purpose), again (Try again on the selected version),
 * rebuild (send the same change as a shape change), materials (open the preset
 * looks), retry (resend the identical request). Input errors get none: the
 * message says what to fix.
 * @returns {Array<{ id: string, label: string, primary?: boolean }>}
 */
export function recoveryFor(status, data = {}, { active = null, hasMaterials = false } = {}) {
	const code = data?.error;
	if (code === 'different_object' && data.suggested_prompt) {
		return [
			{ id: 'generate', label: `Generate "${data.suggested_prompt}"`, primary: true },
			{ id: 'anyway', label: 'Iterate anyway' },
		];
	}
	if (code === 'same_instruction') {
		return active?.index ? [{ id: 'again', label: `Try ${versionName(active.index)} again`, primary: true }] : [];
	}
	if (code === 'look_unavailable') {
		const out = [{ id: 'rebuild', label: 'Rebuild the shape instead', primary: true }];
		if (hasMaterials) out.push({ id: 'materials', label: 'Open Materials' });
		return out;
	}
	if (code === 'no_subject' || code === 'missing_instruction' || code === 'instruction_too_long' || status === 401) return [];
	return [{ id: 'retry', label: 'Retry this step', primary: true }];
}

/** The status line for a finished request. */
export function successMessage(kind, index) {
	const what = (KIND_COPY[kind] || KIND_COPY.shape).done;
	return `${what}: ${versionName(index)}. Keep going, or pick any version above to branch or compare.`;
}

// ── per-model history in localStorage ───────────────────────────────────────

function readAll(storage) {
	try {
		const all = JSON.parse(storage.getItem(HISTORY_KEY) || '{}');
		return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
	} catch {
		return {};
	}
}

/**
 * The saved lineage for a model, or null. Only a lineage whose original is
 * this exact model is returned, so a stale or foreign entry never shows.
 */
export function loadHistory(originalGlbUrl, storage = globalThis.localStorage) {
	if (!originalGlbUrl || !storage) return null;
	const saved = readAll(storage)[originalGlbUrl];
	if (!saved || !Array.isArray(saved.lineage) || saved.lineage[0]?.glbUrl !== originalGlbUrl) return null;
	return saved.lineage;
}

/** Save a model's lineage, most recent last, keeping the newest HISTORY_MAX models. */
export function saveHistory(originalGlbUrl, lineage, activeIndex, storage = globalThis.localStorage) {
	if (!originalGlbUrl || !Array.isArray(lineage) || !storage) return;
	try {
		const all = readAll(storage);
		delete all[originalGlbUrl];
		all[originalGlbUrl] = { lineage, activeIndex, savedAt: Date.now() };
		const keys = Object.keys(all);
		for (const k of keys.slice(0, Math.max(0, keys.length - HISTORY_MAX))) delete all[k];
		storage.setItem(HISTORY_KEY, JSON.stringify(all));
	} catch {
		// Storage full or disabled: the history still lives for this page view.
	}
}

export function restoredMessage(lineage) {
	const n = Array.isArray(lineage) ? lineage.length - 1 : 0;
	return `${n} earlier change${n === 1 ? '' : 's'} restored from this browser.`;
}
