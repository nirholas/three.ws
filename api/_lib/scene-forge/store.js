// Scene Forge persistence: scenes, their files, and gym episodes.
//
// One row per scene in `scene_forge_scenes`: the three-live script, the
// compiler's scene summary and diagnostics, and the public URLs of its files
// in object storage under scene-forge/<id>/ (scene.glb, scene.usdz, scene.js,
// sheet.png, hero.png). Refinements and hand edits are scenes too, linked by
// parent_id, so a scene's history is a chain of real, compilable scripts.
//
// `scene_forge_gym_sessions` holds closed-loop gym episodes for the MCP gym
// tools: the worker is stateless, so the episode state it returns lives here
// between steps, keyed by an opaque id the agent holds. Episodes idle for a
// day are swept on the next reset.
//
// Tables are created lazily, the same contract as the CAD store: without
// DATABASE_URL every read returns null/empty and every write returns null.

import { randomUUID } from 'node:crypto';
import { sql } from '../db.js';
import { databaseConfigured } from '../env.js';
import { objectStorageConfigured, putObject, cdnUrl, normalizeStoredUrl } from '../r2.js';
import { recordDailyActivity, maybeAwardFirstCreation } from '../streaks.js';

export function sceneStoreEnabled() {
	return databaseConfigured() && objectStorageConfigured();
}

let _ensured = null;
async function ensureTables() {
	if (!databaseConfigured()) return false;
	if (_ensured) return _ensured;
	_ensured = (async () => {
		await sql`
			create table if not exists scene_forge_scenes (
				id           uuid primary key,
				parent_id    uuid,
				source       text not null default 'ai',
				title        text not null,
				summary      text,
				prompt       text,
				code         text not null,
				stats        jsonb not null default '{}'::jsonb,
				diagnostics  jsonb not null default '[]'::jsonb,
				files        jsonb not null,
				link_hash    text,
				model        text,
				user_id      uuid,
				views        bigint not null default 0,
				created_at   timestamptz not null default now()
			)
		`;
		await sql`create index if not exists scene_forge_scenes_created_idx on scene_forge_scenes (created_at desc)`;
		await sql`create index if not exists scene_forge_scenes_user_idx on scene_forge_scenes (user_id, created_at desc)`;
		await sql`create index if not exists scene_forge_scenes_parent_idx on scene_forge_scenes (parent_id)`;
		await sql`
			create table if not exists scene_forge_gym_sessions (
				id           uuid primary key,
				scene_id     uuid,
				session      jsonb not null,
				steps        integer not null default 0,
				user_id      uuid,
				created_at   timestamptz not null default now(),
				updated_at   timestamptz not null default now()
			)
		`;
		await sql`create index if not exists scene_forge_gym_updated_idx on scene_forge_gym_sessions (updated_at)`;
		return true;
	})().catch((err) => {
		console.error('[scene-forge-store] ensureTables failed:', err?.message);
		_ensured = null;
		return false;
	});
	return _ensured;
}

const FILES = Object.freeze({
	glb: { file: 'scene.glb', type: 'model/gltf-binary' },
	usdz: { file: 'scene.usdz', type: 'model/vnd.usdz+zip' },
	sheet: { file: 'sheet.png', type: 'image/png' },
	hero: { file: 'hero.png', type: 'image/png' },
});

/**
 * Upload a build's files and the script under `prefix`. Returns public URLs:
 * { glb, usdz?, sheet?, hero?, js }.
 */
export async function uploadSceneFiles(prefix, build, code) {
	const blobs = [];
	for (const [key, { file, type }] of Object.entries(FILES)) {
		const b64 = build?.[key]?.base64;
		if (typeof b64 === 'string' && b64) blobs.push({ key, file, type, body: Buffer.from(b64, 'base64') });
	}
	blobs.push({ key: 'js', file: 'scene.js', type: 'text/javascript; charset=utf-8', body: Buffer.from(code.endsWith('\n') ? code : `${code}\n`, 'utf8') });
	const urls = {};
	await Promise.all(
		blobs.map(async ({ key, file, type, body }) => {
			const objectKey = `${prefix}/${file}`;
			await putObject({ key: objectKey, body, contentType: type, metadata: { source: 'scene-forge' } });
			urls[key] = cdnUrl(objectKey);
		}),
	);
	return urls;
}

const TOOL_FILE_NAME = /^[\w.-]{1,80}$/;

/**
 * Upload the files a compiler tool wrote (three_live_convert's .glb or .usdz,
 * three_live_bake_textures' texture pack) under scene-forge/tools/<uuid>/.
 * Returns [{ name, mime, bytes, url }]; files with unusable names are skipped.
 */
export async function uploadToolFiles(files) {
	if (!Array.isArray(files) || !files.length) return [];
	if (!objectStorageConfigured()) throw new Error('object storage is not configured');
	const prefix = `scene-forge/tools/${randomUUID()}`;
	const usable = files.filter((f) => f && TOOL_FILE_NAME.test(String(f.name || '')) && typeof f.base64 === 'string' && f.base64);
	return Promise.all(
		usable.map(async (f) => {
			const body = Buffer.from(f.base64, 'base64');
			const key = `${prefix}/${f.name}`;
			await putObject({ key, body, contentType: f.mime || 'application/octet-stream', metadata: { source: 'scene-forge-tool' } });
			return { name: f.name, mime: f.mime || 'application/octet-stream', bytes: body.length, url: cdnUrl(key) };
		}),
	);
}

export function newSceneId() {
	return randomUUID();
}

function normalizeFiles(files) {
	if (!files || typeof files !== 'object') return {};
	const out = {};
	for (const [key, url] of Object.entries(files)) {
		out[key] = typeof url === 'string' ? (normalizeStoredUrl(url) ?? url) : url;
	}
	return out;
}

const iso = (v) => (v instanceof Date ? v.toISOString() : v);

function toScene(row) {
	if (!row) return null;
	return {
		id: row.id,
		parentId: row.parent_id || null,
		source: row.source || 'ai',
		title: row.title,
		summary: row.summary || null,
		prompt: row.prompt || null,
		code: row.code,
		stats: row.stats || {},
		diagnostics: Array.isArray(row.diagnostics) ? row.diagnostics : [],
		files: normalizeFiles(row.files),
		linkHash: row.link_hash || null,
		model: row.model || null,
		views: Number(row.views) || 0,
		creatorUsername: row.creator_username || null,
		createdAt: iso(row.created_at),
	};
}

/** Persist a compiled scene. Returns the stored scene, or null when storage is off. */
export async function saveScene(scene) {
	if (!sceneStoreEnabled() || !(await ensureTables())) return null;
	const createdAt = new Date().toISOString();
	try {
		await sql`
			insert into scene_forge_scenes (id, parent_id, source, title, summary, prompt, code, stats, diagnostics, files, link_hash, model, user_id, created_at)
			values (
				${scene.id}, ${scene.parentId || null}, ${scene.source || 'ai'}, ${scene.title}, ${scene.summary || null},
				${scene.prompt || null}, ${scene.code}, ${JSON.stringify(scene.stats || {})}::jsonb,
				${JSON.stringify(scene.diagnostics || [])}::jsonb, ${JSON.stringify(scene.files)}::jsonb,
				${scene.linkHash || null}, ${scene.model || null}, ${scene.userId || null}, ${createdAt}
			)
		`;
	} catch (err) {
		console.error('[scene-forge-store] saveScene failed:', err?.message);
		return null;
	}
	if (scene.userId) {
		recordDailyActivity(scene.userId).catch(() => {});
		maybeAwardFirstCreation(scene.userId).catch(() => {});
	}
	return { ...scene, views: 0, createdAt };
}

export async function getScene(id) {
	if (!id || !(await ensureTables())) return null;
	try {
		const rows = await sql`
			select s.*, u.username as creator_username
			from scene_forge_scenes s
			left join users u on u.id = s.user_id and u.deleted_at is null
			where s.id = ${id}
			limit 1
		`;
		return toScene(rows[0]);
	} catch (err) {
		console.error('[scene-forge-store] getScene failed:', err?.message);
		return null;
	}
}

/**
 * Point a saved scene at a re-rendered hero frame and, optionally, a new
 * title (scripts/scene-forge-rehero.mjs). The old hero object is left where it
 * is. Returns true when a row changed.
 */
export async function updateSceneCard(id, { hero, title } = {}) {
	if (!id || !hero || !(await ensureTables())) return false;
	const rows = await sql`
		update scene_forge_scenes
		set files = jsonb_set(files, '{hero}', to_jsonb(${hero}::text)),
		    title = coalesce(${title || null}, title)
		where id = ${id}
		returning id
	`;
	return rows.length > 0;
}

/** A scene's lineage: its parent (if any) and its direct refinements. */
export async function getLineage(id) {
	if (!id || !(await ensureTables())) return { parent: null, children: [] };
	try {
		const rows = await sql`
			select id, title, prompt, files->>'hero' as thumb, created_at, 'child' as rel
			from scene_forge_scenes where parent_id = ${id}
			union all
			select p.id, p.title, p.prompt, p.files->>'hero', p.created_at, 'parent'
			from scene_forge_scenes c join scene_forge_scenes p on p.id = c.parent_id
			where c.id = ${id}
			order by created_at asc
			limit 40
		`;
		const card = (r) => ({ id: r.id, title: r.title, prompt: r.prompt, thumb: r.thumb ? (normalizeStoredUrl(r.thumb) ?? r.thumb) : null });
		return {
			parent: rows.filter((r) => r.rel === 'parent').map(card)[0] || null,
			children: rows.filter((r) => r.rel === 'child').map(card),
		};
	} catch (err) {
		console.error('[scene-forge-store] getLineage failed:', err?.message);
		return { parent: null, children: [] };
	}
}

export async function bumpViews(id) {
	if (!id || !(await ensureTables())) return;
	try {
		await sql`update scene_forge_scenes set views = views + 1 where id = ${id}`;
	} catch {
		/* a missed view count is not worth surfacing */
	}
}

/** Gallery cards, newest first: index columns and the hero frame, never the script. */
export async function listScenes({ limit = 24, q } = {}) {
	if (!(await ensureTables())) return [];
	const lim = Math.min(60, Math.max(1, Number(limit) || 24));
	const search = typeof q === 'string' && q.trim() ? `%${q.trim().slice(0, 120)}%` : null;
	try {
		const rows = search
			? await sql`
					select id, title, summary, prompt, source, files->>'hero' as thumb, stats->'meshCount' as mesh_count, views, created_at
					from scene_forge_scenes where title ilike ${search} or prompt ilike ${search}
					order by created_at desc limit ${lim}`
			: await sql`
					select id, title, summary, prompt, source, files->>'hero' as thumb, stats->'meshCount' as mesh_count, views, created_at
					from scene_forge_scenes
					order by created_at desc limit ${lim}`;
		return rows.map((r) => ({
			id: r.id,
			title: r.title,
			summary: r.summary || null,
			prompt: r.prompt || null,
			source: r.source || 'ai',
			thumb: r.thumb ? (normalizeStoredUrl(r.thumb) ?? r.thumb) : null,
			meshCount: Number(r.mesh_count) || 0,
			views: Number(r.views) || 0,
			createdAt: iso(r.created_at),
		}));
	} catch (err) {
		console.error('[scene-forge-store] listScenes failed:', err?.message);
		return [];
	}
}

// ── Gym episodes ────────────────────────────────────────────────────────────

const GYM_IDLE_SWEEP = '1 day';

/** Store a new episode. Returns its id, or null when the database is off. */
export async function createGymSession({ session, sceneId = null, userId = null }) {
	if (!(await ensureTables())) return null;
	const id = randomUUID();
	try {
		await sql`delete from scene_forge_gym_sessions where updated_at < now() - ${GYM_IDLE_SWEEP}::interval`;
		await sql`
			insert into scene_forge_gym_sessions (id, scene_id, session, user_id)
			values (${id}, ${sceneId}, ${JSON.stringify(session)}::jsonb, ${userId})
		`;
		return id;
	} catch (err) {
		console.error('[scene-forge-store] createGymSession failed:', err?.message);
		return null;
	}
}

export async function getGymSession(id) {
	if (!id || !(await ensureTables())) return null;
	try {
		const rows = await sql`select id, scene_id, session, steps, user_id from scene_forge_gym_sessions where id = ${id} limit 1`;
		const r = rows[0];
		return r ? { id: r.id, sceneId: r.scene_id || null, session: r.session, steps: Number(r.steps) || 0, userId: r.user_id || null } : null;
	} catch (err) {
		console.error('[scene-forge-store] getGymSession failed:', err?.message);
		return null;
	}
}

export async function updateGymSession(id, session) {
	if (!id || !(await ensureTables())) return false;
	try {
		await sql`
			update scene_forge_gym_sessions
			set session = ${JSON.stringify(session)}::jsonb, steps = steps + 1, updated_at = now()
			where id = ${id}
		`;
		return true;
	} catch (err) {
		console.error('[scene-forge-store] updateGymSession failed:', err?.message);
		return false;
	}
}

export async function deleteGymSession(id) {
	if (!id || !(await ensureTables())) return false;
	try {
		const rows = await sql`delete from scene_forge_gym_sessions where id = ${id} returning id`;
		return rows.length > 0;
	} catch (err) {
		console.error('[scene-forge-store] deleteGymSession failed:', err?.message);
		return false;
	}
}
