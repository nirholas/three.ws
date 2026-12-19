// Share a world: the scene Grok built on /voice/grok/world, packed into the
// link's #fragment so anyone who opens it sees the same objects in the same
// places under the same light, with or without a live Grok session.
//
// What a link holds (JSON, base64url, version 1):
//   { v: 1, m: <mood>, p: [ { c: <catalog id> | u: <model url>, t: <title>,
//     s: <slot>, o: <index of the prop it sits on>, z: <size> } ] }
// Props replay in order, so a slot that was taken when a prop arrived is taken
// again on replay and the prop lands on the same further ring.
// Catalog objects travel by catalog id and are resolved again through the
// studio's get_catalog_item when the link opens, so a link never names a
// model host for them. A made model travels by its URL, and only when that
// URL is on a host three.ws serves models from (TRUSTED_MODEL_HOSTS, plus the
// page's own origin); anything else is left out of the link and counted, so
// a crafted link can never make the page load a model from an arbitrary host.
// The fragment never reaches a server, so a shared world is not logged.

import { WORLD_MOODS, WORLD_SIZES } from '../voice/world-tools.js';
import { PROP_SLOTS } from './prop-stage.js';

export const SHARE_VERSION = 1;
export const SHARE_PARAM = 'w';
export const SHARE_MAX_PROPS = 12;
const MAX_ENCODED = 6_000;
const MAX_TITLE = 80;
const CATALOG_ID_RE = /^[a-z0-9][a-z0-9_:\-./]{0,159}$/i;

/** Hosts three.ws serves catalog and Forge models from (the platform's public R2 bucket). */
export const TRUSTED_MODEL_HOSTS = Object.freeze(['three.ws', 'pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev']);

/** A model URL a shared world may carry: https on a trusted host or this page's own origin. */
export function isTrustedModelUrl(url, origin = globalThis.location?.origin) {
	let u;
	try {
		u = new URL(String(url));
	} catch {
		return false;
	}
	if (u.protocol !== 'https:' || u.username || u.password) return false;
	if (TRUSTED_MODEL_HOSTS.includes(u.hostname.toLowerCase())) return true;
	try {
		return Boolean(origin) && u.origin === new URL(origin).origin;
	} catch {
		return false;
	}
}

/**
 * Pack the props (from <agent-3d>.getProps(), oldest first) and the mood into
 * a link fragment value. Resolves { value, included, skipped }.
 */
export function encodeWorld({ mood, props }, { origin = globalThis.location?.origin } = {}) {
	const out = [];
	const index = new Map();
	let skipped = 0;
	for (const p of props || []) {
		if (out.length >= SHARE_MAX_PROPS) {
			skipped++;
			continue;
		}
		const entry = {};
		const catalogId = p?.meta?.catalog_id;
		if (catalogId && CATALOG_ID_RE.test(String(catalogId))) entry.c = String(catalogId);
		else if (p?.url && isTrustedModelUrl(p.url, origin)) entry.u = String(p.url);
		else {
			skipped++;
			continue;
		}
		entry.t = String(p.title || '').slice(0, MAX_TITLE);
		if (p.onTopOf && index.has(p.onTopOf)) entry.o = index.get(p.onTopOf);
		else if (p.slot && PROP_SLOTS.includes(p.slot)) entry.s = p.slot;
		const size = p?.meta?.size;
		if (WORLD_SIZES.includes(size)) entry.z = size;
		index.set(p.id, out.length);
		out.push(entry);
	}
	const doc = { v: SHARE_VERSION, m: WORLD_MOODS.includes(mood) ? mood : 'studio', p: out };
	return { value: toBase64Url(JSON.stringify(doc)), included: out.length, skipped };
}

/**
 * Unpack a fragment value. Returns { mood, props } with every field checked,
 * or throws ShareError with a sentence a visitor can read.
 */
export function decodeWorld(value, { origin = globalThis.location?.origin } = {}) {
	const raw = String(value || '');
	if (!raw) throw new ShareError('This link has no world in it.');
	if (raw.length > MAX_ENCODED) throw new ShareError('This world link is too long to be one three.ws made.');
	let doc;
	try {
		doc = JSON.parse(fromBase64Url(raw));
	} catch {
		throw new ShareError('This world link is damaged. Ask for the link again.');
	}
	if (!doc || typeof doc !== 'object' || doc.v !== SHARE_VERSION || !Array.isArray(doc.p)) {
		throw new ShareError('This world link comes from a different version of the page.');
	}
	const props = [];
	for (const e of doc.p.slice(0, SHARE_MAX_PROPS)) {
		if (!e || typeof e !== 'object') continue;
		const prop = { title: plainTitle(e.t), catalogId: null, url: null, slot: null, onTopOf: null, size: null };
		if (typeof e.c === 'string' && CATALOG_ID_RE.test(e.c)) prop.catalogId = e.c;
		else if (typeof e.u === 'string' && isTrustedModelUrl(e.u, origin)) prop.url = e.u;
		else continue;
		if (Number.isInteger(e.o) && e.o >= 0 && e.o < props.length) prop.onTopOf = e.o;
		else if (PROP_SLOTS.includes(e.s)) prop.slot = e.s;
		if (WORLD_SIZES.includes(e.z)) prop.size = e.z;
		props.push(prop);
	}
	return { mood: WORLD_MOODS.includes(doc.m) ? doc.m : 'studio', props };
}

/** The world value in a URL's fragment (`#w=...`), or null. */
export function worldFromHash(hash) {
	const h = String(hash || '').replace(/^#/, '');
	if (!h) return null;
	return new URLSearchParams(h).get(SHARE_PARAM);
}

export class ShareError extends Error {}

// A title from a link is someone else's text, and titles reach Grok inside
// tool results, so keep plain words only: no colons, brackets, quotes or
// markup that could read like an instruction. Catalog items take their
// catalog title on replay anyway.
function plainTitle(raw) {
	const words = String(typeof raw === 'string' ? raw : '')
		.replace(/[^\p{L}\p{N}\p{M} .,'’·-]+/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, MAX_TITLE)
		.trim();
	return /[\p{L}\p{N}]/u.test(words) ? words : 'a made model';
}

function toBase64Url(text) {
	const bytes = new TextEncoder().encode(text);
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
	const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
	return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
