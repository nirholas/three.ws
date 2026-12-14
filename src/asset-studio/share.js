// Share links: a plant, building or procedural material is a pure function
// of its parameters and seed, so the whole design fits in a URL. The link
// carries `?asset=<code>`, where the code is deflated JSON in base64url.
//
// Decoding never trusts the link. Every value is checked against the
// workspace's own control schema (ranges clamped and snapped to their step,
// selects limited to their options, colours to #rrggbb, booleans to
// booleans) and laid over the preset it came from, so a hand-made link can
// neither hang the generators with huge numbers nor make the page fetch a
// URL. Photo leaves, photo materials and imported models stay out of links:
// they are pictures and meshes, not parameters.

import { deflateSync, inflateSync, strToU8, strFromU8 } from 'fflate';
import { SPECIES, SCHEMAS, speciesById, getParam, setParam, cloneParams } from './species.js';
import { BUILDING_PRESETS, BUILDING_SCHEMA } from './building.js';
import { MATERIAL_FAMILIES, familyById } from './pbr.js';

export const SHARE_PARAM = 'asset';
export const SHARE_VERSION = 1;
/** Longest code accepted; real designs encode to well under 2 KB. */
export const MAX_CODE_LENGTH = 6000;
const MAX_JSON_BYTES = 64 * 1024;

export const MATERIAL_SIZES = Object.freeze([256, 512, 1024, 2048]);
const MATERIAL_EXTRA_SCHEMA = Object.freeze([{ key: 'tiling', type: 'range', min: 0.25, max: 8, step: 0.05 }]);

/** Workspaces whose designs can travel in a link. */
export const SHAREABLE_WORKSPACES = Object.freeze(['plants', 'buildings', 'materials']);

// ── base64url ────────────────────────────────────────────────────────────────

export function bytesToBase64Url(bytes) {
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(text) {
	if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('The link is damaged: it has characters a share code never contains.');
	const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

// ── Schema validation ────────────────────────────────────────────────────────

const HEX = /^#[0-9a-f]{6}$/i;

function snap(v, ctrl) {
	const lo = Number(ctrl.min);
	const hi = Number(ctrl.max);
	const step = Number(ctrl.step) || 0;
	let x = Math.min(hi, Math.max(lo, v));
	if (step > 0) {
		x = lo + Math.round((x - lo) / step) * step;
		// Undo float drift (0.1 * 3 = 0.30000000000000004) to the step's precision.
		const decimals = Math.min(6, Math.max(0, Math.ceil(-Math.log10(step)) + 1));
		x = Number(Math.min(hi, x).toFixed(decimals));
	}
	return x;
}

/**
 * The value `ctrl` accepts for `v`, or undefined when `v` is not acceptable
 * (wrong type, unknown option, malformed colour). Ranges are clamped rather
 * than rejected so an out-of-range link still opens.
 */
export function acceptValue(ctrl, v) {
	switch (ctrl.type) {
		case 'range':
			return typeof v === 'number' && Number.isFinite(v) ? snap(v, ctrl) : undefined;
		case 'select':
			return ctrl.options.some((o) => o.id === v) ? v : undefined;
		case 'color':
			return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : undefined;
		case 'bool':
			return typeof v === 'boolean' ? v : undefined;
		default:
			return undefined;
	}
}

/** `base` with every schema value from `incoming` that passes acceptValue. */
export function applySchema(base, incoming, schema) {
	let params = cloneParams(base);
	if (!incoming || typeof incoming !== 'object') return params;
	for (const ctrl of schema) {
		const v = acceptValue(ctrl, getParam(incoming, ctrl.key));
		if (v !== undefined) params = setParam(params, ctrl.key, v);
	}
	return params;
}

/** Only the schema-controlled values of `params`: what a link carries. */
export function pickSchema(params, schema) {
	let out = {};
	for (const ctrl of schema) {
		const v = getParam(params, ctrl.key);
		if (v === undefined || (typeof v === 'string' && (v.length > 64 || /^(data|blob):|:\/\//i.test(v)))) continue;
		out = setParam(out, ctrl.key, v);
	}
	return out;
}

const cleanName = (name, fallback) =>
	String(typeof name === 'string' ? name : fallback)
		// Control characters and bidi overrides would let a link disguise its name.
		.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
		.trim()
		.slice(0, 60) || fallback;

const cleanSeed = (seed) => (typeof seed === 'number' && Number.isFinite(seed) ? Math.min(999999, Math.max(0, Math.round(seed))) : Math.floor(Math.random() * 1e6));
const cleanMaterialSeed = (seed) => (typeof seed === 'string' && /^[A-Za-z0-9:_-]{1,32}$/.test(seed) ? seed : 'm1');

// ── Per-workspace codecs ─────────────────────────────────────────────────────

function plantSpecies(entry) {
	const sp = speciesById(entry.speciesId);
	if (sp && sp.params.kind === entry.params.kind) return sp;
	return SPECIES.find((s) => s.params.kind === entry.params.kind) || null;
}

const CODECS = {
	plants: {
		why(entry) {
			if (!SCHEMAS[entry.params?.kind] || entry.params.kind === 'model') return 'Only plants made from the catalog can be shared as a link.';
			return null;
		},
		pack(entry) {
			const sp = plantSpecies(entry);
			const dropped = [];
			if (entry.params.customLeaf) dropped.push('photo leaf');
			if (entry.params.customPetal) dropped.push('photo petal');
			return { payload: { b: sp?.id, k: entry.params.kind, p: pickSchema(entry.params, SCHEMAS[entry.params.kind]), s: entry.seed }, dropped };
		},
		unpack(d) {
			const kind = typeof d.k === 'string' && SCHEMAS[d.k] && d.k !== 'model' ? d.k : null;
			let sp = typeof d.b === 'string' ? speciesById(d.b) : null;
			if (sp && kind && sp.params.kind !== kind) sp = null;
			if (!sp && kind) sp = SPECIES.find((s) => s.params.kind === kind) || null;
			if (!sp) throw new Error('The link names a kind of plant this studio does not know.');
			const params = applySchema(sp.params, d.p, SCHEMAS[sp.params.kind]);
			return { id: null, name: cleanName(d.n, sp.name), speciesId: sp.id, params, seed: cleanSeed(d.s) };
		},
	},
	buildings: {
		why: (entry) => (entry.params?.kind === 'building' ? null : 'That is not a building.'),
		pack(entry) {
			const preset = BUILDING_PRESETS.find((p) => p.id === entry.presetId) || BUILDING_PRESETS[0];
			return { payload: { b: preset.id, p: pickSchema(entry.params, BUILDING_SCHEMA), s: entry.seed }, dropped: [] };
		},
		unpack(d) {
			const preset = BUILDING_PRESETS.find((p) => p.id === d.b) || BUILDING_PRESETS[0];
			const params = applySchema(preset.params, d.p, BUILDING_SCHEMA);
			return { id: null, name: cleanName(d.n, preset.name), presetId: preset.id, params, seed: cleanSeed(d.s) };
		},
	},
	materials: {
		why(entry) {
			if (entry.params?.kind !== 'material') return 'That is not a material.';
			if (entry.params.family === 'photo') return 'A material made from a photo carries the photo itself, which is too big for a link. Export it instead.';
			return null;
		},
		pack(entry) {
			const f = familyById(entry.params.family);
			const p = pickSchema(entry.params, [...f.schema, ...MATERIAL_EXTRA_SCHEMA]);
			return { payload: { b: f.id, p, z: entry.params.size, s: entry.params.seed }, dropped: [] };
		},
		unpack(d) {
			const f = MATERIAL_FAMILIES.find((x) => x.id === d.b);
			if (!f) throw new Error('The link names a material family this studio does not know.');
			const base = { kind: 'material', family: f.id, ...f.defaults, tiling: 1, size: 1024, seed: 'm1' };
			const params = applySchema(base, d.p, [...f.schema, ...MATERIAL_EXTRA_SCHEMA]);
			params.size = MATERIAL_SIZES.includes(d.z) ? d.z : 1024;
			params.seed = cleanMaterialSeed(d.s);
			return { id: null, name: cleanName(d.n, f.label), params };
		},
	},
};

/** Why `entry` in workspace `ws` cannot be shared, or null when it can. */
export function shareBlocker(ws, entry) {
	const codec = CODECS[ws];
	if (!codec) return 'Only plants, buildings and materials can be shared as a link.';
	if (!entry?.params) return 'Open something to share first.';
	return codec.why(entry);
}

/**
 * Encodes a design. Returns { code, dropped } where `dropped` lists what the
 * link leaves out (a photo leaf, say), so the UI can say so.
 */
export function encodeShare(ws, entry) {
	const blocker = shareBlocker(ws, entry);
	if (blocker) throw new Error(blocker);
	const { payload, dropped } = CODECS[ws].pack(entry);
	const doc = { v: SHARE_VERSION, w: ws, n: cleanName(entry.name, 'Asset'), ...payload };
	const code = bytesToBase64Url(deflateSync(strToU8(JSON.stringify(doc)), { level: 9 }));
	return { code, dropped };
}

/** Decodes a code into { ws, entry }; throws a readable Error for bad links. */
export function decodeShare(code) {
	if (typeof code !== 'string' || !code) throw new Error('The link has no design in it.');
	if (code.length > MAX_CODE_LENGTH) throw new Error('The link is too long to be a design from Asset Studio.');
	let doc;
	try {
		const bytes = inflateSync(base64UrlToBytes(code), { out: undefined });
		if (bytes.length > MAX_JSON_BYTES) throw new Error('too large');
		doc = JSON.parse(strFromU8(bytes));
	} catch {
		throw new Error('The link is damaged or was cut short. Ask for it again.');
	}
	if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('The link is damaged or was cut short. Ask for it again.');
	if (doc.v !== SHARE_VERSION) throw new Error('The link was made by a newer version of Asset Studio. Reload the page and try again.');
	const codec = Object.hasOwn(CODECS, doc.w) ? CODECS[doc.w] : null;
	if (!codec) throw new Error('The link names a workspace this studio does not have.');
	return { ws: doc.w, entry: codec.unpack(doc) };
}

/** The full URL that opens `entry` for anyone. */
export function shareUrl(ws, entry, base = location.href) {
	const { code, dropped } = encodeShare(ws, entry);
	const url = new URL(base);
	url.search = '';
	url.hash = '';
	url.searchParams.set('ws', ws);
	url.searchParams.set(SHARE_PARAM, code);
	return { url: url.toString(), dropped };
}
