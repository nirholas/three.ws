// Library search: words plus meaning, with exact filters.
//
// Every asset is scored on its text (name, tags, description, class) and, when an
// embedding provider is configured, on meaning too. The two blend; with no provider
// the result says `mode: "text"` instead of pretending it searched by meaning.

import { embedPassagesAny, embeddingsConfigured, scoreRowsBySpace } from '../embeddings.js';
import * as store from './store.js';

const WORD = /[\p{L}\p{N}]+/gu;
const tokens = (s) => (String(s || '').toLowerCase().match(WORD) || []).filter((t) => t.length > 1);

export function embeddedTextOf(a) {
	return [a.name, a.class, (a.tags || []).join(' '), a.description].filter(Boolean).join('. ').slice(0, 1500);
}

/** 0..1 word score: name hits count most, then tags, then everything else. */
export function textScore(asset, query) {
	const q = tokens(query);
	if (!q.length) return 0;
	const name = new Set(tokens(asset.name));
	const tags = new Set((asset.tags || []).flatMap((t) => tokens(t)));
	const rest = new Set([...tokens(asset.description), ...tokens(asset.class), ...tokens(asset.attribution)]);
	const prefix = (set, t) => [...set].some((w) => w.startsWith(t) || (t.length > 3 && t.startsWith(w) && w.length > 3));
	let sum = 0;
	for (const t of q) {
		if (name.has(t)) sum += 1;
		else if (tags.has(t)) sum += 0.8;
		else if (prefix(name, t)) sum += 0.7;
		else if (prefix(tags, t)) sum += 0.55;
		else if (rest.has(t)) sum += 0.4;
		else if (prefix(rest, t)) sum += 0.25;
	}
	return Math.min(1, sum / q.length);
}

const publicRow = ({ embedding, embedder, embedded_text, ...row }) => row;

/**
 * Best-effort: embed assets that have no vector yet (new, or edited since). Never
 * throws; a missing provider just leaves the library on text search.
 */
export async function refreshEmbeddings(rows, { limit = 24 } = {}) {
	if (!embeddingsConfigured()) return { embedded: 0, available: false };
	const stale = rows.filter((r) => !r.embedding || r.embedded_text !== embeddedTextOf(r)).slice(0, limit);
	if (!stale.length) return { embedded: 0, available: true };
	try {
		const texts = stale.map(embeddedTextOf);
		const { tag, vectors } = await embedPassagesAny(null, texts);
		await Promise.all(stale.map((r, i) => store.saveEmbedding(r.id, { vector: Array.from(vectors[i]), embedder: tag, text: texts[i] })));
		stale.forEach((r, i) => {
			r.embedding = Array.from(vectors[i]);
			r.embedder = tag;
			r.embedded_text = texts[i];
		});
		return { embedded: stale.length, available: true };
	} catch {
		return { embedded: 0, available: false };
	}
}

/**
 * @param {string} workspaceId
 * @param {{ q?: string, class?: string, license?: string, min_polycount?: number, max_polycount?: number, tag?: string, limit?: number }} params
 */
export async function searchAssets(workspaceId, params = {}) {
	const rows = await store.listAssetRows(workspaceId, {
		assetClass: params.class,
		license: params.license,
		minPoly: params.min_polycount,
		maxPoly: params.max_polycount,
		tag: params.tag,
	});
	const limit = Math.min(Math.max(Number(params.limit) || 50, 1), 200);
	const q = String(params.q || '').trim();
	if (!q) return { mode: 'browse', total: rows.length, results: rows.slice(0, limit).map(publicRow) };

	const emb = await refreshEmbeddings(rows);
	let semantic = new Map();
	let mode = 'text';
	if (emb.available) {
		try {
			const withVectors = rows.filter((r) => r.embedding);
			const { scored } = await scoreRowsBySpace(withVectors, q);
			semantic = new Map(scored.map((r) => [r.id, r.score]));
			if (semantic.size) mode = 'hybrid';
		} catch {
			semantic = new Map();
		}
	}

	const ranked = rows
		.map((r) => {
			const t = textScore(r, q);
			const s = semantic.get(r.id);
			const score = s === undefined ? t : 0.6 * Math.max(0, s) + 0.4 * t;
			return { r, t, s, score };
		})
		.filter((x) => x.t > 0 || (x.s !== undefined && x.s >= 0.35))
		.sort((a, b) => b.score - a.score || +new Date(b.r.updated_at) - +new Date(a.r.updated_at));

	return {
		mode,
		total: ranked.length,
		results: ranked.slice(0, limit).map(({ r, score }) => ({ ...publicRow(r), score: Math.round(score * 1000) / 1000 })),
	};
}
