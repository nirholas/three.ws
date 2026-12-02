// Route table for /api/workspaces/*, in the v1 API contract (api/_lib/agents-v1/http.js).
// Mounted by api/workspaces/[...route].js. Guide: docs/asset-store.md.
//
//   GET    /                                    workspaces the caller belongs to
//   POST   /                                    create a workspace (the caller becomes its owner)
//   GET    /invites/:token                      what an invite link grants (no sign-in needed)
//   POST   /invites/:token/accept               join through a link
//   POST   /references/resolve                  status of the references a scene holds
//   GET    /:id                                 workspace, caller's role, facets
//   PATCH  /:id                                 rename (owner)
//   GET    /:id/members                         roster
//   PATCH  /:id/members/:userId                 change a role (owner)
//   DELETE /:id/members/:userId                 remove a member (owner), or leave (self)
//   POST   /:id/invites                         mint an invite link (owner)
//   DELETE /:id/invites                         revoke every invite link (owner)
//   GET    /:id/assets                          list and search (q, class, license, min_polycount, ...)
//   POST   /:id/assets                          add an asset: metadata plus its first GLB (editor)
//   GET    /:id/assets/:assetId                 one asset with every version
//   PATCH  /:id/assets/:assetId                 edit name, class, tags, description, archive (editor)
//   POST   /:id/assets/:assetId/versions        publish a new version (editor)
//   GET    /:id/assets/:assetId/references      every scene that uses the asset and how current it is
//   POST   /:id/uploads                         signed URL for a browser upload of a GLB (editor)
//   POST   /:id/references/sync                 register what a scene uses (editor)
//   POST   /:id/export/usd                      a scene's assets as an OpenUSD package (zip)

import { z } from 'zod';
import { apiError, created } from '../agents-v1/http.js';
import { limits } from '../rate-limit.js';
import { parse } from '../validate.js';
import * as r2 from '../r2.js';
import * as store from './store.js';
import * as ingest from './ingest.js';
import { searchAssets } from './search.js';
import { ASSIGNABLE_ROLES } from './roles.js';
import { targetVersion, POLICIES, PolicyError } from './policy.js';
import { buildSceneUsd, zipFiles } from './usd.js';
import { GlbError } from './glb.js';

const uuid = z.string().uuid();
const klass = z.enum(store.ASSET_CLASSES);

const sourceSchema = z
	.object({
		url: z.string().url().max(2000).optional(),
		storage_key: z.string().max(300).optional(),
	})
	.refine((s) => Boolean(s.url) !== Boolean(s.storage_key), { message: 'send exactly one of url or storage_key' });

const lineageSchema = z
	.object({
		forge_prompt: z.string().max(2000).optional(),
		forge_creation_id: z.string().max(80).optional(),
		scan_source: z.string().max(400).optional(),
		source_url: z.string().max(600).optional(),
		catalog_id: z.string().max(160).optional(),
		remix_parent: z.object({ asset_id: z.string().max(80).optional(), version: z.number().int().optional(), creation_id: z.string().max(80).optional() }).optional(),
	})
	.optional();

const versionFields = {
	label: z.string().max(80).optional(),
	note: z.string().max(1000).optional(),
	license: z.string().max(80).optional(),
	attribution: z.string().max(400).optional(),
	lineage: lineageSchema,
	thumbnail_url: z.string().url().max(800).optional(),
	thumbnail_data_url: z.string().max(600_000).optional(),
};

const createAssetSchema = z.object({
	name: z.string().trim().min(1).max(120),
	description: z.string().max(2000).optional(),
	class: klass.optional(),
	tags: z.array(z.string().max(32)).max(24).optional(),
	source: sourceSchema,
	...versionFields,
});
const versionSchema = z.object({ source: sourceSchema, ...versionFields });
const patchAssetSchema = z.object({
	name: z.string().trim().min(1).max(120).optional(),
	description: z.string().max(2000).optional(),
	class: klass.optional(),
	tags: z.array(z.string().max(32)).max(24).optional(),
	archived: z.boolean().optional(),
});

const refShape = {
	workspace_id: uuid,
	asset_id: uuid,
	policy: z.enum(POLICIES),
	pinned_version: z.number().int().min(1).nullable().optional(),
	applied_version: z.number().int().min(1),
};
const resolveSchema = z.object({ refs: z.array(z.object(refShape)).min(1).max(200) });
const syncSchema = z.object({
	surface: z.enum(['scene-studio', 'floorplan', 'play', 'product-shots']),
	scene_key: z.string().min(1).max(160),
	scene_label: z.string().max(120).optional(),
	refs: z
		.array(z.object({ object_key: z.string().min(1).max(160), asset_id: uuid, policy: z.enum(POLICIES), pinned_version: z.number().int().min(1).nullable().optional(), applied_version: z.number().int().min(1) }))
		.max(500),
});
const exportSchema = z.object({
	title: z.string().max(120).optional(),
	instances: z
		.array(
			z.object({
				asset_id: uuid,
				name: z.string().max(120).optional(),
				policy: z.enum(POLICIES).default('latest'),
				pinned_version: z.number().int().min(1).nullable().optional(),
				applied_version: z.number().int().min(1).optional(),
				matrix: z.array(z.number()).length(16).optional(),
			}),
		)
		.min(1)
		.max(200),
});

/** Store, policy and file errors carry a snake_case code and a message for the user. */
async function run(fn) {
	try {
		return await fn();
	} catch (err) {
		if (err instanceof store.StoreError) throw apiError(err.status, err.code, err.message);
		if (err instanceof PolicyError) throw apiError(422, err.code, err.message);
		if (err instanceof GlbError) throw apiError(422, err.code, err.message);
		throw err;
	}
}

const body = (schema, raw) => parse(schema, raw);
const ws = (principal, id, capability) => run(() => store.requireRole(id, principal.userId, capability));

async function publishLimit(principal) {
	const rl = await limits.workspacePublish(principal.userId);
	if (!rl.success) throw apiError(429, 'rate_limited', 'Too many uploads this hour. Try again shortly.');
}

const withRole = (w) => ({ id: w.id, name: w.name, owner_id: w.owner_id, role: w.role });

export const assetStoreRoutes = [
	{
		method: 'GET', path: '/', name: 'workspaces.list', auth: 'required', scope: 'agents:read',
		handler: async ({ principal }) => ({ workspaces: await store.listWorkspaces(principal.userId) }),
	},
	{
		method: 'POST', path: '/', name: 'workspaces.create', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, body: raw }) => {
			const { name } = body(z.object({ name: z.string().trim().min(1).max(80) }), raw);
			const row = await run(() => store.createWorkspace({ ownerId: principal.userId, name }));
			return created({ workspace: { ...row, role: 'owner', asset_count: 0, member_count: 1 } });
		},
	},
	{
		method: 'GET', path: '/invites/:token', name: 'workspaces.invite.preview', auth: 'public',
		handler: async ({ params }) => {
			const inv = await store.previewInvite(params.token);
			if (!inv) throw apiError(404, 'invite_not_found', 'This invite link is not valid any more. Ask for a new one.');
			return inv;
		},
	},
	{
		method: 'POST', path: '/invites/:token/accept', name: 'workspaces.invite.accept', auth: 'required', scope: 'agents:write',
		handler: ({ principal, params }) => run(() => store.acceptInvite({ token: params.token, userId: principal.userId })),
	},
	{
		method: 'POST', path: '/references/resolve', name: 'workspaces.references.resolve', auth: 'required', scope: 'agents:read',
		handler: async ({ principal, body: raw }) => {
			const { refs } = body(resolveSchema, raw);
			return { refs: await run(() => store.resolveRefs(principal.userId, refs.map((r) => ({ ...r, pinned_version: r.pinned_version ?? null })))) };
		},
	},
	{
		method: 'GET', path: '/:id', name: 'workspaces.get', auth: 'required', scope: 'agents:read',
		handler: async ({ principal, params }) => {
			const w = await ws(principal, params.id, 'read');
			return { workspace: withRole(w), facets: await store.facets(w.id), can: { write: w.role !== 'viewer', manage: w.role === 'owner' } };
		},
	},
	{
		method: 'PATCH', path: '/:id', name: 'workspaces.rename', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params, body: raw }) => {
			const w = await ws(principal, params.id, 'manage');
			const { name } = body(z.object({ name: z.string().trim().min(1).max(80) }), raw);
			return { workspace: { ...withRole(w), ...(await run(() => store.renameWorkspace(w.id, name))) } };
		},
	},
	{
		method: 'GET', path: '/:id/members', name: 'workspaces.members.list', auth: 'required', scope: 'agents:read',
		handler: async ({ principal, params }) => {
			const w = await ws(principal, params.id, 'read');
			return { members: await store.listMembers(w.id) };
		},
	},
	{
		method: 'PATCH', path: '/:id/members/:userId', name: 'workspaces.members.role', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params, body: raw }) => {
			const w = await ws(principal, params.id, 'manage');
			const { role } = body(z.object({ role: z.enum(ASSIGNABLE_ROLES) }), raw);
			return run(() => store.setMemberRole(w.id, body(uuid, params.userId), role));
		},
	},
	{
		method: 'DELETE', path: '/:id/members/:userId', name: 'workspaces.members.remove', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params }) => {
			const self = params.userId === principal.userId;
			await ws(principal, params.id, self ? 'read' : 'manage');
			await run(() => store.removeMember(params.id, body(uuid, params.userId)));
			return { removed: true };
		},
	},
	{
		method: 'POST', path: '/:id/invites', name: 'workspaces.invites.create', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params, body: raw }) => {
			const w = await ws(principal, params.id, 'manage');
			const { role } = body(z.object({ role: z.enum(ASSIGNABLE_ROLES) }), raw);
			const token = await store.createInvite({ workspaceId: w.id, role, createdBy: principal.userId });
			return { role, token, path: `/workspace/join?token=${token}` };
		},
	},
	{
		method: 'DELETE', path: '/:id/invites', name: 'workspaces.invites.revoke', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params }) => {
			const w = await ws(principal, params.id, 'manage');
			await store.revokeInvites(w.id);
			return { revoked: true };
		},
	},
	{
		method: 'GET', path: '/:id/assets', name: 'workspaces.assets.search', auth: 'required', scope: 'agents:read',
		handler: async ({ principal, params, query }) => {
			const w = await ws(principal, params.id, 'read');
			const num = (v) => (v === undefined || v === '' ? undefined : Number(v));
			const min = num(query.min_polycount);
			const max = num(query.max_polycount);
			if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max))) {
				throw apiError(400, 'invalid_parameter', 'min_polycount and max_polycount must be numbers.');
			}
			if (query.class && !store.ASSET_CLASSES.includes(query.class)) {
				throw apiError(400, 'invalid_parameter', `class must be one of ${store.ASSET_CLASSES.join(', ')}.`, { parameter: 'class' });
			}
			return run(() => searchAssets(w.id, { q: query.q, class: query.class, license: query.license, tag: query.tag, min_polycount: min, max_polycount: max, limit: num(query.limit) }));
		},
	},
	{
		method: 'POST', path: '/:id/assets', name: 'workspaces.assets.create', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params, body: raw }) => {
			const w = await ws(principal, params.id, 'write');
			const b = body(createAssetSchema, raw);
			await publishLimit(principal);
			const { source, name, description, class: cls, tags, ...fields } = b;
			const out = await run(() => ingest.createAsset({ workspaceId: w.id, userId: principal.userId, meta: { name, description, class: cls, tags }, source, fields }));
			return created({ asset: out.asset, version: out.version });
		},
	},
	{
		method: 'GET', path: '/:id/assets/:assetId', name: 'workspaces.assets.get', auth: 'required', scope: 'agents:read',
		handler: async ({ principal, params }) => {
			const w = await ws(principal, params.id, 'read');
			const asset = await store.getAsset(w.id, params.assetId);
			if (!asset) throw apiError(404, 'asset_not_found', 'No such asset in this workspace.');
			return { asset };
		},
	},
	{
		method: 'PATCH', path: '/:id/assets/:assetId', name: 'workspaces.assets.update', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params, body: raw }) => {
			const w = await ws(principal, params.id, 'write');
			return { asset: await run(() => store.updateAsset(w.id, params.assetId, body(patchAssetSchema, raw))) };
		},
	},
	{
		method: 'POST', path: '/:id/assets/:assetId/versions', name: 'workspaces.assets.publish', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params, body: raw }) => {
			const w = await ws(principal, params.id, 'write');
			const { source, ...fields } = body(versionSchema, raw);
			await publishLimit(principal);
			const out = await run(() => ingest.publishVersion({ workspaceId: w.id, assetId: params.assetId, userId: principal.userId, source, fields }));
			return created({ version: out.version, asset: await store.getAsset(w.id, params.assetId) });
		},
	},
	{
		method: 'GET', path: '/:id/assets/:assetId/references', name: 'workspaces.assets.references', auth: 'required', scope: 'agents:read',
		handler: async ({ principal, params }) => {
			const w = await ws(principal, params.id, 'read');
			const refs = await store.listAssetRefs(w.id, params.assetId);
			if (!refs) throw apiError(404, 'asset_not_found', 'No such asset in this workspace.');
			return { references: refs };
		},
	},
	{
		method: 'POST', path: '/:id/uploads', name: 'workspaces.uploads.sign', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params }) => {
			const w = await ws(principal, params.id, 'write');
			if (!r2.objectStorageConfigured()) {
				throw apiError(503, 'storage_unavailable', 'Object storage is not configured here. Add the model by public link instead.');
			}
			await publishLimit(principal);
			const key = `${ingest.uploadPrefix(w.id)}${crypto.randomUUID()}.glb`;
			const url = await r2.presignUpload({ key, contentType: 'model/gltf-binary' });
			return { storage_key: key, upload_url: url, method: 'PUT', headers: { 'content-type': 'model/gltf-binary' }, max_bytes: ingest.MAX_GLB_BYTES, expires_in: 300 };
		},
	},
	{
		method: 'POST', path: '/:id/references/sync', name: 'workspaces.references.sync', auth: 'required', scope: 'agents:write',
		handler: async ({ principal, params, body: raw }) => {
			const w = await ws(principal, params.id, 'use');
			const b = body(syncSchema, raw);
			return run(() => store.syncSceneRefs({ workspaceId: w.id, userId: principal.userId, surface: b.surface, sceneKey: b.scene_key, sceneLabel: b.scene_label, refs: b.refs.map((r) => ({ ...r, pinned_version: r.pinned_version ?? null })) }));
		},
	},
	{
		method: 'POST', path: '/:id/export/usd', name: 'workspaces.export.usd', auth: 'required', scope: 'agents:read',
		handler: async ({ principal, params, body: raw, res }) => {
			const w = await ws(principal, params.id, 'use');
			const b = body(exportSchema, raw);
			const rl = await limits.workspaceExport(principal.userId);
			if (!rl.success) throw apiError(429, 'rate_limited', 'Too many exports this hour. Try again shortly.');
			const instances = [];
			for (const inst of b.instances) {
				const asset = await store.getAsset(w.id, inst.asset_id);
				if (!asset || !asset.versions.length) throw apiError(404, 'asset_not_found', `Asset ${inst.asset_id} is not in this workspace.`);
				const latest = asset.latest_version;
				const ref = { policy: inst.policy, pinned_version: inst.pinned_version ?? null };
				const target = await run(async () => targetVersion(ref, latest));
				const shown = inst.applied_version ?? target;
				const version = asset.versions.find((v) => v.version === shown);
				if (!version) throw apiError(422, 'version_not_found', `Version ${shown} of "${asset.name}" does not exist.`);
				instances.push({ name: inst.name, asset, version, policy: inst.policy, matrix: inst.matrix });
			}
			const { files, report } = await run(() => buildSceneUsd({ title: b.title, instances, loadGlb: (v) => ingest.readVersionBytes(v.asset_id, v.version) }));
			const zip = zipFiles(files);
			const safe = String(b.title || 'scene').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'scene';
			res.statusCode = 200;
			res.setHeader('content-type', 'application/zip');
			res.setHeader('content-disposition', `attachment; filename="${safe}-usd.zip"`);
			res.setHeader('x-usd-report', encodeURIComponent(JSON.stringify(report)).slice(0, 4000));
			res.setHeader('access-control-expose-headers', 'content-disposition, x-usd-report');
			res.setHeader('cache-control', 'no-store');
			res.end(Buffer.from(zip));
		},
	},
];
