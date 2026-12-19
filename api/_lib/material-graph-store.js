// Scene Studio material library: each signed-in user's saved material graphs.
// Schema: api/_lib/migrations/20261219152245_material_graphs.sql. Every query
// is scoped to the owner's user id; there is no cross-user read.
//
// Inputs are checked here, not only in the route, so the MCP tool and any
// later caller get the same rules: the graph must pass validateGraph after
// migration, names and tags are trimmed and capped, and the thumbnail must be
// a small image data: URL.

import { sql, isDbUnavailableError } from './db.js';
import { migrateGraph, validateGraph } from '../../src/scene-studio/tsl-graph-schema.js';

export const MAX_MATERIALS_PER_USER = 500;
export const MAX_THUMBNAIL_CHARS = 120_000;
// Graphs can hold texture images as data URLs (up to 2 MB each), so the count
// cap alone would allow about 1 GB per account. This bounds the total.
export const MAX_LIBRARY_BYTES = 50_000_000;
const MAX_NAME = 80;
const MAX_TAGS = 8;
const MAX_TAG = 24;

export class MaterialLibraryError extends Error {
	constructor(message, { status = 400, code = 'bad_request', errors = null } = {}) {
		super(message);
		this.name = 'MaterialLibraryError';
		this.status = status;
		this.code = code;
		this.errors = errors;
	}
}

/** Turn "table missing" and "database down" into an honest 503 instead of a 500. */
function storeError(err) {
	if (err?.code === '42P01') {
		return new MaterialLibraryError('The material library is not set up on this server yet. Copy the graph as JSON to keep it for now.', { status: 503, code: 'library_unavailable' });
	}
	if (isDbUnavailableError(err)) {
		return new MaterialLibraryError('The material library is unreachable right now. Try again in a minute.', { status: 503, code: 'library_unavailable' });
	}
	return err;
}

async function run(query) {
	try {
		return await query();
	} catch (err) {
		throw storeError(err);
	}
}

export function cleanName(name) {
	const s = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '';
	if (!s) throw new MaterialLibraryError('Give the material a name.', { code: 'missing_name' });
	return s;
}

export function cleanTags(tags) {
	const list = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(',') : [];
	const out = [];
	for (const t of list) {
		const tag = String(t).toLowerCase().replace(/[^a-z0-9 _-]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG);
		if (tag && !out.includes(tag)) out.push(tag);
		if (out.length >= MAX_TAGS) break;
	}
	return out;
}

export function cleanThumbnail(thumbnail) {
	if (thumbnail == null || thumbnail === '') return null;
	if (typeof thumbnail !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(thumbnail)) {
		throw new MaterialLibraryError('The thumbnail must be a PNG, JPEG or WebP data URL.', { code: 'bad_thumbnail' });
	}
	if (thumbnail.length > MAX_THUMBNAIL_CHARS) throw new MaterialLibraryError('The thumbnail is too large.', { code: 'bad_thumbnail' });
	return thumbnail;
}

export function cleanGraph(raw) {
	const graph = migrateGraph(raw);
	const res = validateGraph(graph);
	if (!res.ok) throw new MaterialLibraryError(`The graph is not valid: ${res.errors[0].message}`, { code: 'invalid_graph', errors: res.errors });
	return graph;
}

function row(r) {
	return {
		id: r.id,
		name: r.name,
		tags: r.tags || [],
		thumbnail: r.thumbnail || null,
		node_count: r.node_count,
		created_at: r.created_at,
		updated_at: r.updated_at,
		...(r.graph ? { graph: r.graph } : {}),
	};
}

/**
 * The user's materials, newest edit first. `q` matches the name or a tag.
 * Graphs are left out (each can be megabytes); getMaterial returns one.
 */
export async function listMaterials(userId, { q = '', limit = 100 } = {}) {
	const lim = Math.min(200, Math.max(1, Number(limit) || 100));
	const term = typeof q === 'string' ? q.trim().toLowerCase().slice(0, 60) : '';
	const rows = await run(() =>
		term
			? sql`
				select id, name, tags, thumbnail, node_count, created_at, updated_at
				from material_graphs
				where user_id = ${userId}
				  and (lower(name) like ${`%${term}%`} or exists (select 1 from unnest(tags) t where t like ${`%${term}%`}))
				order by updated_at desc limit ${lim}`
			: sql`
				select id, name, tags, thumbnail, node_count, created_at, updated_at
				from material_graphs
				where user_id = ${userId}
				order by updated_at desc limit ${lim}`,
	);
	return rows.map(row);
}

/** One of the user's materials, graph included. */
export async function getMaterial(userId, id) {
	if (!isUuid(id)) throw new MaterialLibraryError('Unknown material.', { status: 404, code: 'not_found' });
	const [r] = await run(
		() => sql`
			select id, name, tags, graph, thumbnail, node_count, created_at, updated_at
			from material_graphs
			where id = ${id} and user_id = ${userId}`,
	);
	if (!r) throw new MaterialLibraryError('Unknown material.', { status: 404, code: 'not_found' });
	return row(r);
}

const sizeOf = (graph, thumbnail) => (graph ? JSON.stringify(graph).length : 0) + (thumbnail ? thumbnail.length : 0);
const usage = (userId, exceptId = null) =>
	run(
		() => sql`
			select count(*)::int as count,
				coalesce(sum(octet_length(graph::text) + coalesce(octet_length(thumbnail), 0)), 0)::bigint as bytes
			from material_graphs
			where user_id = ${userId} and (${exceptId}::uuid is null or id <> ${exceptId}::uuid)`,
	).then(([u]) => ({ count: Number(u.count), bytes: Number(u.bytes) }));

function overBudget() {
	return new MaterialLibraryError(
		`Your library is full (${Math.round(MAX_LIBRARY_BYTES / 1e6)} MB, mostly texture images). Delete some materials to save more.`,
		{ status: 409, code: 'library_full' },
	);
}

export async function saveMaterial(userId, { name, tags, graph, thumbnail }) {
	const clean = { name: cleanName(name), tags: cleanTags(tags), graph: cleanGraph(graph), thumbnail: cleanThumbnail(thumbnail) };
	const { count, bytes } = await usage(userId);
	if (count >= MAX_MATERIALS_PER_USER) {
		throw new MaterialLibraryError(`Your library holds ${MAX_MATERIALS_PER_USER} materials. Delete some to save more.`, { status: 409, code: 'library_full' });
	}
	if (bytes + sizeOf(clean.graph, clean.thumbnail) > MAX_LIBRARY_BYTES) throw overBudget();
	const [r] = await run(
		() => sql`
			insert into material_graphs (user_id, name, tags, graph, thumbnail, node_count)
			values (${userId}, ${clean.name}, ${clean.tags}, ${JSON.stringify(clean.graph)}::jsonb, ${clean.thumbnail}, ${clean.graph.nodes.length})
			returning id, name, tags, thumbnail, node_count, created_at, updated_at`,
	);
	return row(r);
}

/** Rename, retag, or replace the graph of one of the user's materials. */
export async function updateMaterial(userId, id, { name, tags, graph, thumbnail }) {
	if (!isUuid(id)) throw new MaterialLibraryError('Unknown material.', { status: 404, code: 'not_found' });
	const patch = {
		name: name === undefined ? null : cleanName(name),
		tags: tags === undefined ? null : cleanTags(tags),
		graph: graph === undefined ? null : cleanGraph(graph),
		thumbnail: thumbnail === undefined ? undefined : cleanThumbnail(thumbnail),
	};
	if (patch.graph || patch.thumbnail) {
		// Counted without this row, so replacing a graph only charges its new size.
		const { bytes } = await usage(userId, id);
		if (bytes + sizeOf(patch.graph, patch.thumbnail) > MAX_LIBRARY_BYTES) throw overBudget();
	}
	const [r] = await run(
		() => sql`
			update material_graphs set
				name = coalesce(${patch.name}, name),
				tags = coalesce(${patch.tags}, tags),
				graph = coalesce(${patch.graph ? JSON.stringify(patch.graph) : null}::jsonb, graph),
				node_count = coalesce(${patch.graph ? patch.graph.nodes.length : null}, node_count),
				thumbnail = case when ${patch.thumbnail !== undefined} then ${patch.thumbnail ?? null} else thumbnail end,
				updated_at = now()
			where id = ${id} and user_id = ${userId}
			returning id, name, tags, thumbnail, node_count, created_at, updated_at`,
	);
	if (!r) throw new MaterialLibraryError('Unknown material.', { status: 404, code: 'not_found' });
	return row(r);
}

export async function deleteMaterial(userId, id) {
	if (!isUuid(id)) throw new MaterialLibraryError('Unknown material.', { status: 404, code: 'not_found' });
	const rows = await run(() => sql`delete from material_graphs where id = ${id} and user_id = ${userId} returning id`);
	if (!rows.length) throw new MaterialLibraryError('Unknown material.', { status: 404, code: 'not_found' });
	return { id };
}

function isUuid(v) {
	return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}
