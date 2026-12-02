// Persistence for the team asset store. Schema:
// api/_lib/migrations/20261202130000_asset_store.sql. Behavior: docs/asset-store.md.
//
// Every read and write of a workspace goes through `requireRole`, which resolves
// the caller's membership once and applies the role table in ./roles.js. Nothing
// here falls back to "the creator may do it": a role system with a bypass is
// decoration.

import { sql } from '../db.js';
import { randomToken, sha256 } from '../crypto.js';
import { can } from './roles.js';
import { refStatus, applyUpdate, targetVersion, PolicyError } from './policy.js';

export class StoreError extends Error {
	constructor(status, code, message) {
		super(message);
		this.name = 'StoreError';
		this.status = status;
		this.code = code;
	}
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (v) => typeof v === 'string' && UUID.test(v);

export const ASSET_CLASSES = Object.freeze([
	'prop', 'furniture', 'character', 'vehicle', 'machine', 'building', 'vegetation', 'tool', 'electronics', 'decor', 'container', 'other',
]);

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function cleanTags(tags) {
	const list = Array.isArray(tags) ? tags : String(tags || '').split(',');
	const seen = new Set();
	for (const t of list) {
		const v = clean(t, 32).toLowerCase();
		if (v) seen.add(v);
		if (seen.size >= 24) break;
	}
	return [...seen];
}

// ---- Workspaces and members ------------------------------------------------

export async function createWorkspace({ ownerId, name }) {
	const title = clean(name, 80);
	if (!title) throw new StoreError(400, 'validation_error', 'A workspace needs a name.');
	const rows = await sql`insert into workspaces (name, owner_id) values (${title}, ${ownerId}) returning id, name, owner_id, created_at`;
	await sql`insert into workspace_members (workspace_id, user_id, role, added_by) values (${rows[0].id}, ${ownerId}, 'owner', ${ownerId})`;
	return rows[0];
}

/** Workspaces the user belongs to, with their role and the asset count. */
export async function listWorkspaces(userId) {
	return sql`
		select w.id, w.name, w.owner_id, w.created_at, m.role,
			(select count(*)::int from workspace_assets a where a.workspace_id = w.id and a.archived_at is null) as asset_count,
			(select count(*)::int from workspace_members x where x.workspace_id = w.id) as member_count
		from workspace_members m join workspaces w on w.id = m.workspace_id
		where m.user_id = ${userId}
		order by w.created_at`;
}

/**
 * Resolve the caller's role in a workspace and require a capability.
 * A workspace the caller is not in answers 404, never 403, so ids do not leak.
 */
export async function requireRole(workspaceId, userId, capability = 'read') {
	if (!isId(workspaceId) || !userId) throw new StoreError(404, 'workspace_not_found', 'No such workspace on your account.');
	const rows = await sql`
		select w.id, w.name, w.owner_id, m.role
		from workspaces w join workspace_members m on m.workspace_id = w.id
		where w.id = ${workspaceId} and m.user_id = ${userId} limit 1`;
	const ws = rows[0];
	if (!ws) throw new StoreError(404, 'workspace_not_found', 'No such workspace on your account.');
	if (!can(ws.role, capability)) {
		const need = capability === 'manage' ? 'the workspace owner' : 'an editor';
		throw new StoreError(403, 'forbidden', `Your role here is ${ws.role}. This needs ${need}.`);
	}
	return ws;
}

export async function renameWorkspace(workspaceId, name) {
	const title = clean(name, 80);
	if (!title) throw new StoreError(400, 'validation_error', 'A workspace needs a name.');
	const rows = await sql`update workspaces set name = ${title}, updated_at = now() where id = ${workspaceId} returning id, name`;
	return rows[0];
}

export async function listMembers(workspaceId) {
	return sql`
		select m.user_id, m.role, m.created_at, u.display_name, u.email
		from workspace_members m join users u on u.id = m.user_id
		where m.workspace_id = ${workspaceId}
		order by case m.role when 'owner' then 0 when 'editor' then 1 else 2 end, m.created_at`;
}

export async function setMemberRole(workspaceId, userId, role) {
	const target = await sql`select role from workspace_members where workspace_id = ${workspaceId} and user_id = ${userId}`;
	if (!target[0]) throw new StoreError(404, 'member_not_found', 'That person is not in this workspace.');
	if (target[0].role === 'owner') throw new StoreError(409, 'owner_fixed', 'The owner role cannot be changed.');
	await sql`update workspace_members set role = ${role} where workspace_id = ${workspaceId} and user_id = ${userId}`;
	return { user_id: userId, role };
}

export async function removeMember(workspaceId, userId) {
	const target = await sql`select role from workspace_members where workspace_id = ${workspaceId} and user_id = ${userId}`;
	if (!target[0]) throw new StoreError(404, 'member_not_found', 'That person is not in this workspace.');
	if (target[0].role === 'owner') throw new StoreError(409, 'owner_fixed', 'The owner cannot leave. Delete the workspace instead.');
	await sql`delete from workspace_members where workspace_id = ${workspaceId} and user_id = ${userId}`;
}

/** Mint an invite link token. Only the hash is stored; the token is returned once. */
export async function createInvite({ workspaceId, role, createdBy }) {
	const token = randomToken(24);
	const hash = await sha256(token);
	await sql`insert into workspace_invites (token_hash, workspace_id, role, created_by) values (${hash}, ${workspaceId}, ${role}, ${createdBy})`;
	return token;
}

export async function revokeInvites(workspaceId) {
	await sql`update workspace_invites set revoked_at = now() where workspace_id = ${workspaceId} and revoked_at is null`;
}

async function liveInvite(token) {
	if (typeof token !== 'string' || token.length < 16 || token.length > 200) return null;
	const hash = await sha256(token);
	const rows = await sql`
		select i.role, i.workspace_id, w.name
		from workspace_invites i join workspaces w on w.id = i.workspace_id
		where i.token_hash = ${hash} and i.revoked_at is null and i.expires_at > now() limit 1`;
	return rows[0] || null;
}

/** What a link would grant, for the join screen. Null when the link is dead. */
export async function previewInvite(token) {
	const inv = await liveInvite(token);
	return inv ? { workspace_id: inv.workspace_id, workspace_name: inv.name, role: inv.role } : null;
}

/** Join through a link. A member keeps the stronger of the roles they already hold. */
export async function acceptInvite({ token, userId }) {
	const inv = await liveInvite(token);
	if (!inv) throw new StoreError(404, 'invite_not_found', 'This invite link is not valid any more. Ask for a new one.');
	await sql`
		insert into workspace_members (workspace_id, user_id, role) values (${inv.workspace_id}, ${userId}, ${inv.role})
		on conflict (workspace_id, user_id) do update set role = case
			when workspace_members.role = 'owner' then 'owner'
			when workspace_members.role = 'editor' or excluded.role = 'editor' then 'editor'
			else 'viewer' end`;
	const role = (await sql`select role from workspace_members where workspace_id = ${inv.workspace_id} and user_id = ${userId}`)[0].role;
	return { workspace_id: inv.workspace_id, workspace_name: inv.name, role };
}

// ---- Assets and versions ---------------------------------------------------

const ASSET_COLUMNS = sql`
	a.id, a.workspace_id, a.name, a.description, a.class, a.tags, a.license, a.attribution,
	a.latest_version, a.archived_at, a.created_by, a.created_at, a.updated_at`;

const VERSION_COLUMNS = sql`
	v.asset_id, v.version, v.label, v.note, v.glb_url, v.sha256, v.size_bytes, v.thumbnail_url,
	v.polycount, v.bbox, v.license, v.attribution, v.lineage, v.created_by, v.created_at`;

const publicVersion = (v) => (v ? { ...v, size_bytes: Number(v.size_bytes) } : v);

export async function insertAsset({ workspaceId, userId, name, description, assetClass, tags, license, attribution }) {
	const title = clean(name, 120);
	if (!title) throw new StoreError(400, 'validation_error', 'An asset needs a name.');
	const klass = ASSET_CLASSES.includes(assetClass) ? assetClass : 'prop';
	const rows = await sql`
		insert into workspace_assets (workspace_id, name, description, class, tags, license, attribution, created_by)
		values (${workspaceId}, ${title}, ${clean(description, 2000)}, ${klass}, ${cleanTags(tags)}::text[], ${clean(license, 80) || 'proprietary'}, ${clean(attribution, 400)}, ${userId})
		returning id`;
	return getAsset(workspaceId, rows[0].id);
}

export async function deleteAssetRow(assetId) {
	await sql`delete from workspace_assets where id = ${assetId}`;
}

/**
 * Publish the next version. The counter bump and the insert are one statement,
 * so two simultaneous publishes get different numbers.
 */
export async function insertVersion({ assetId, userId, label, note, glbUrl, storageKey, sha256: digest, sizeBytes, thumbnailUrl, polycount, bbox, license, attribution, lineage }) {
	const rows = await sql`
		with bumped as (
			update workspace_assets set latest_version = latest_version + 1, updated_at = now(),
				license = ${license}, attribution = ${attribution}
			where id = ${assetId} returning latest_version
		)
		insert into workspace_asset_versions
			(asset_id, version, label, note, glb_url, storage_key, sha256, size_bytes, thumbnail_url, polycount, bbox, license, attribution, lineage, created_by)
		select ${assetId}, bumped.latest_version, ${clean(label, 80)}, ${clean(note, 1000)}, ${glbUrl}, ${storageKey}, ${digest}, ${sizeBytes},
			${thumbnailUrl}, ${polycount}, ${bbox ? JSON.stringify(bbox) : null}::jsonb, ${license}, ${attribution}, ${JSON.stringify(lineage || {})}::jsonb, ${userId}
		from bumped
		returning asset_id, version, label, note, glb_url, sha256, size_bytes, thumbnail_url, polycount, bbox, license, attribution, lineage, created_by, created_at`;
	return publicVersion(rows[0]);
}

export async function getAsset(workspaceId, assetId) {
	if (!isId(assetId)) return null;
	const rows = await sql`select ${ASSET_COLUMNS} from workspace_assets a where a.id = ${assetId} and a.workspace_id = ${workspaceId} limit 1`;
	if (!rows[0]) return null;
	const versions = await sql`select ${VERSION_COLUMNS} from workspace_asset_versions v where v.asset_id = ${assetId} order by v.version desc`;
	return { ...rows[0], versions: versions.map(publicVersion) };
}

export async function getVersion(assetId, version) {
	const rows = await sql`select ${VERSION_COLUMNS}, v.storage_key from workspace_asset_versions v where v.asset_id = ${assetId} and v.version = ${version} limit 1`;
	return rows[0] ? publicVersion(rows[0]) : null;
}

/** Metadata edits. Versions are immutable; this changes the library entry only. */
export async function updateAsset(workspaceId, assetId, patch) {
	const cur = await getAsset(workspaceId, assetId);
	if (!cur) throw new StoreError(404, 'asset_not_found', 'No such asset in this workspace.');
	const name = patch.name !== undefined ? clean(patch.name, 120) : cur.name;
	if (!name) throw new StoreError(400, 'validation_error', 'An asset needs a name.');
	const klass = patch.class !== undefined ? (ASSET_CLASSES.includes(patch.class) ? patch.class : cur.class) : cur.class;
	const tags = patch.tags !== undefined ? cleanTags(patch.tags) : cur.tags;
	const description = patch.description !== undefined ? clean(patch.description, 2000) : cur.description;
	const archived = patch.archived === undefined ? cur.archived_at : patch.archived ? new Date().toISOString() : null;
	await sql`
		update workspace_assets set name = ${name}, class = ${klass}, tags = ${tags}::text[], description = ${description},
			archived_at = ${archived}, updated_at = now(),
			embedding = case when name <> ${name} or description <> ${description} or class <> ${klass} or tags <> ${tags}::text[] then null else embedding end
		where id = ${assetId} and workspace_id = ${workspaceId}`;
	return getAsset(workspaceId, assetId);
}

/** Library rows for search and the grid, newest activity first. Filters are exact. */
export async function listAssetRows(workspaceId, { assetClass, license, minPoly, maxPoly, tag, includeArchived = false } = {}) {
	return sql`
		select ${ASSET_COLUMNS}, v.thumbnail_url, v.polycount, v.bbox, v.size_bytes, v.lineage, v.label as version_label,
			a.embedding, a.embedder, a.embedded_text
		from workspace_assets a
		left join workspace_asset_versions v on v.asset_id = a.id and v.version = a.latest_version
		where a.workspace_id = ${workspaceId}
			and (${includeArchived}::boolean or a.archived_at is null)
			and (${assetClass || null}::text is null or a.class = ${assetClass || null})
			and (${license || null}::text is null or lower(a.license) = lower(${license || null}))
			and (${tag || null}::text is null or ${tag || null} = any(a.tags))
			and (${Number.isFinite(minPoly) ? minPoly : null}::int is null or v.polycount >= ${Number.isFinite(minPoly) ? minPoly : null})
			and (${Number.isFinite(maxPoly) ? maxPoly : null}::int is null or v.polycount <= ${Number.isFinite(maxPoly) ? maxPoly : null})
		order by a.updated_at desc`;
}

export async function saveEmbedding(assetId, { vector, embedder, text }) {
	await sql`update workspace_assets set embedding = ${JSON.stringify(vector)}::jsonb, embedder = ${embedder}, embedded_text = ${text} where id = ${assetId}`;
}

export async function facets(workspaceId) {
	const [classes, licenses] = await Promise.all([
		sql`select class as value, count(*)::int as count from workspace_assets where workspace_id = ${workspaceId} and archived_at is null group by class order by count desc`,
		sql`select license as value, count(*)::int as count from workspace_assets where workspace_id = ${workspaceId} and archived_at is null group by license order by count desc`,
	]);
	return { classes, licenses };
}

// ---- References ------------------------------------------------------------

/**
 * Replace the registry of one scene's references on one surface. The registry is
 * what lets an update find every scene that uses an asset; the scene itself keeps
 * the authoritative copy.
 */
export async function syncSceneRefs({ workspaceId, userId, surface, sceneKey, sceneLabel, refs }) {
	const keep = [];
	for (const r of refs) {
		const asset = await sql`select id, latest_version from workspace_assets where id = ${r.asset_id} and workspace_id = ${workspaceId}`;
		if (!asset[0]) throw new StoreError(404, 'asset_not_found', `Asset ${r.asset_id} is not in this workspace.`);
		const latest = asset[0].latest_version;
		try {
			targetVersion({ policy: r.policy, pinned_version: r.pinned_version }, latest);
		} catch (err) {
			if (err instanceof PolicyError) throw new StoreError(422, err.code, err.message);
			throw err;
		}
		if (!Number.isInteger(r.applied_version) || r.applied_version < 1 || r.applied_version > latest) {
			throw new StoreError(422, 'bad_applied_version', `applied_version ${r.applied_version} does not exist for ${r.asset_id}.`);
		}
		keep.push(r.object_key);
		await sql`
			insert into workspace_asset_refs (workspace_id, asset_id, surface, scene_key, scene_label, object_key, policy, pinned_version, applied_version, registered_by)
			values (${workspaceId}, ${r.asset_id}, ${surface}, ${sceneKey}, ${clean(sceneLabel, 120)}, ${r.object_key}, ${r.policy}, ${r.pinned_version}, ${r.applied_version}, ${userId})
			on conflict (surface, scene_key, object_key) do update set
				workspace_id = excluded.workspace_id, asset_id = excluded.asset_id, scene_label = excluded.scene_label,
				policy = excluded.policy, pinned_version = excluded.pinned_version, applied_version = excluded.applied_version,
				registered_by = excluded.registered_by, updated_at = now()`;
	}
	await sql`delete from workspace_asset_refs where workspace_id = ${workspaceId} and surface = ${surface} and scene_key = ${sceneKey} and not (object_key = any(${keep}::text[]))`;
	return { registered: keep.length };
}

/** Every scene that uses an asset, and whether each has the newest version. */
export async function listAssetRefs(workspaceId, assetId) {
	const asset = await sql`select latest_version from workspace_assets where id = ${assetId} and workspace_id = ${workspaceId}`;
	if (!asset[0]) return null;
	const rows = await sql`
		select surface, scene_key, scene_label, object_key, policy, pinned_version, applied_version, updated_at
		from workspace_asset_refs where asset_id = ${assetId} order by updated_at desc`;
	return rows.map((r) => ({ ...r, ...refStatus(r, asset[0].latest_version) }));
}

/**
 * Status of references a scene holds, for every workspace the caller can read.
 * Each input is `{ workspace_id, asset_id, policy, pinned_version, applied_version }`.
 * An asset that no longer exists, or a workspace the caller left, answers `missing`
 * so the scene can say so instead of silently keeping a dead reference.
 */
export async function resolveRefs(userId, refs) {
	const out = [];
	for (const r of refs) {
		let ws;
		try {
			ws = await requireRole(r.workspace_id, userId, 'use');
		} catch {
			out.push({ ...r, state: 'missing', reason: 'You are not in that workspace any more.' });
			continue;
		}
		const asset = await getAsset(ws.id, r.asset_id);
		if (!asset || !asset.latest_version) {
			out.push({ ...r, state: 'missing', reason: 'The asset was removed from the workspace.' });
			continue;
		}
		try {
			const status = refStatus(r, asset.latest_version);
			const target = asset.versions.find((v) => v.version === status.target);
			out.push({
				...r,
				...status,
				asset_name: asset.name,
				archived: Boolean(asset.archived_at),
				target_version: target ? { version: target.version, label: target.label, note: target.note, glb_url: target.glb_url, thumbnail_url: target.thumbnail_url, polycount: target.polycount, license: target.license, created_at: target.created_at } : null,
			});
		} catch (err) {
			if (!(err instanceof PolicyError)) throw err;
			out.push({ ...r, state: 'missing', reason: err.message });
		}
	}
	return out;
}

export { applyUpdate };
