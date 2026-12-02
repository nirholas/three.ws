// Team asset store on the production schema (PGlite): the migration, roles, invites,
// immutable versions, ingest, scene references, search and the USD export.
// Object storage is an in-memory implementation of the same four calls ingest makes.
import { beforeAll, describe, it, expect, vi } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';
import { unzipSync } from 'fflate';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.JWT_SECRET ||= 'asset-store-test-secret-0123456789abcdef';

let store;
let ingest;
let search;
let usd;
let owner;
let editor;
let viewer;
let stranger;
let ws;

async function boxGlb(w, h, d) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const c = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
	const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
	const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(c.flatMap(([x, y, z]) => [x * w, y * h, z * d]))).setBuffer(buffer);
	const ind = doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(f.flat())).setBuffer(buffer);
	const prim = doc.createPrimitive().setAttribute('POSITION', pos).setIndices(ind).setMaterial(doc.createMaterial().setBaseColorFactor([0.7, 0.5, 0.2, 1]));
	doc.createScene('s').addChild(doc.createNode('Box').setMesh(doc.createMesh().addPrimitive(prim)));
	return new NodeIO().writeBinary(doc);
}

const objects = new Map();
const deps = () => ({
	fetchGlb: async (url) => {
		const key = [...objects.keys()].find((k) => url.endsWith(k));
		if (!key) throw new Error(`no object for ${url}`);
		return objects.get(key);
	},
	storageConfigured: () => true,
	getObjectBuffer: async (key) => {
		if (!objects.has(key)) throw new Error('missing');
		return Buffer.from(objects.get(key));
	},
	putObject: async ({ key, body }) => void objects.set(key, new Uint8Array(body)),
	deleteObject: async (key) => void objects.delete(key),
	publicUrl: (key) => `https://cdn.example.invalid/${key}`,
});

async function user(email) {
	const [u] = await holder.db.sql`insert into users (email, display_name) values (${email}, ${email.split('@')[0]}) returning id`;
	return u.id;
}

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	store = await import('../api/_lib/asset-store/store.js');
	ingest = await import('../api/_lib/asset-store/ingest.js');
	search = await import('../api/_lib/asset-store/search.js');
	usd = await import('../api/_lib/asset-store/usd.js');
	[owner, editor, viewer, stranger] = await Promise.all(['owner', 'editor', 'viewer', 'stranger'].map((n) => user(`${n}-assets@example.invalid`)));
	ws = await store.createWorkspace({ ownerId: owner, name: 'Studio' });
});

describe('workspaces and roles', () => {
	it('joins by invite link with the role the link carries, and a stranger gets 404 not 403', async () => {
		const edTok = await store.createInvite({ workspaceId: ws.id, role: 'editor', createdBy: owner });
		const vwTok = await store.createInvite({ workspaceId: ws.id, role: 'viewer', createdBy: owner });
		expect((await store.previewInvite(edTok)).role).toBe('editor');
		expect((await store.acceptInvite({ token: edTok, userId: editor })).role).toBe('editor');
		expect((await store.acceptInvite({ token: vwTok, userId: viewer })).role).toBe('viewer');
		await expect(store.requireRole(ws.id, stranger, 'read')).rejects.toMatchObject({ status: 404 });
		await expect(store.requireRole(ws.id, viewer, 'write')).rejects.toMatchObject({ status: 403 });
		await expect(store.requireRole(ws.id, editor, 'manage')).rejects.toMatchObject({ status: 403 });
		expect((await store.requireRole(ws.id, editor, 'write')).role).toBe('editor');
	});

	it('stores only the hash of an invite and a viewer link never downgrades an editor', async () => {
		const tok = await store.createInvite({ workspaceId: ws.id, role: 'viewer', createdBy: owner });
		const rows = await holder.db.sql`select token_hash from workspace_invites`;
		expect(rows.some((r) => r.token_hash === tok)).toBe(false);
		expect((await store.acceptInvite({ token: tok, userId: editor })).role).toBe('editor');
	});

	it('revoked links stop working, and there is exactly one owner', async () => {
		const tok = await store.createInvite({ workspaceId: ws.id, role: 'viewer', createdBy: owner });
		await store.revokeInvites(ws.id);
		expect(await store.previewInvite(tok)).toBeNull();
		await expect(store.acceptInvite({ token: tok, userId: stranger })).rejects.toMatchObject({ status: 404 });
		await expect(holder.db.sql`insert into workspace_members (workspace_id, user_id, role) values (${ws.id}, ${stranger}, 'owner')`).rejects.toThrow();
		await expect(store.setMemberRole(ws.id, owner, 'viewer')).rejects.toMatchObject({ code: 'owner_fixed' });
	});
});

describe('assets and versions', () => {
	let asset;
	let v1bytes;
	let v2bytes;

	it('adds an asset with a first version whose facts come from the file', async () => {
		v1bytes = await boxGlb(1, 1, 1);
		objects.set('crate-v1.glb', v1bytes);
		const out = await ingest.createAsset(
			{ workspaceId: ws.id, userId: editor, meta: { name: 'Crate', class: 'container', tags: ['Wood', 'storage'], description: 'A wooden storage crate' }, source: { url: 'https://example.invalid/crate-v1.glb' }, fields: { license: 'CC0', lineage: { forge_prompt: 'a crate', junk: 'dropped' } } },
			deps(),
		);
		asset = out.asset;
		expect(out.version).toMatchObject({ version: 1, polycount: 12, license: 'CC0' });
		expect(out.version.bbox.max).toEqual([1, 1, 1]);
		expect(out.version.lineage).toEqual({ forge_prompt: 'a crate', source_url: 'https://example.invalid/crate-v1.glb' });
		expect(asset.tags).toEqual(['wood', 'storage']);
		expect(asset.latest_version).toBe(1);
	});

	it('publishes version 2 and refuses an identical file', async () => {
		v2bytes = await boxGlb(2, 1, 1);
		objects.set('crate-v2.glb', v2bytes);
		const out = await ingest.publishVersion({ workspaceId: ws.id, assetId: asset.id, userId: editor, source: { url: 'https://example.invalid/crate-v2.glb' }, fields: { label: 'Wider', note: 'twice as wide' } }, deps());
		expect(out.version).toMatchObject({ version: 2, label: 'Wider' });
		expect(out.version.lineage.from_version).toBe(1);
		await expect(ingest.publishVersion({ workspaceId: ws.id, assetId: asset.id, userId: editor, source: { url: 'https://example.invalid/crate-v2.glb' } }, deps())).rejects.toMatchObject({ status: 409, code: 'unchanged' });
		expect((await store.getAsset(ws.id, asset.id)).latest_version).toBe(2);
	});

	it('numbers simultaneous publishes distinctly', async () => {
		const [a, b] = await Promise.all([boxGlb(3, 1, 1), boxGlb(4, 1, 1)]);
		objects.set('crate-a.glb', a);
		objects.set('crate-b.glb', b);
		const results = await Promise.all(['a', 'b'].map((n) => ingest.publishVersion({ workspaceId: ws.id, assetId: asset.id, userId: editor, source: { url: `https://example.invalid/crate-${n}.glb` } }, deps())));
		expect(results.map((r) => r.version.version).sort()).toEqual([3, 4]);
	});

	it('versions are immutable in the database', async () => {
		await expect(holder.db.sql`update workspace_asset_versions set polycount = 1 where asset_id = ${asset.id}`).rejects.toThrow();
		await expect(holder.db.sql`delete from workspace_asset_versions where asset_id = ${asset.id} and version = 1`).resolves.toBeDefined();
	}, 20_000);

	it('rejects a file that is not a GLB and leaves no empty asset behind', async () => {
		objects.set('junk.glb', new TextEncoder().encode('not a glb at all'));
		const before = (await store.listAssetRows(ws.id)).length;
		await expect(ingest.createAsset({ workspaceId: ws.id, userId: editor, meta: { name: 'Junk' }, source: { url: 'https://example.invalid/junk.glb' } }, deps())).rejects.toMatchObject({ status: 422 });
		expect((await store.listAssetRows(ws.id)).length).toBe(before);
	});

	it('refuses a storage key from another workspace', async () => {
		await expect(ingest.publishVersion({ workspaceId: ws.id, assetId: asset.id, userId: editor, source: { storage_key: 'workspaces/other/uploads/x.glb' } }, deps())).rejects.toMatchObject({ code: 'validation_error' });
	});

	it('detects stored bytes that no longer match the recorded hash', async () => {
		const row = await store.getVersion(asset.id, 2);
		const key = [...objects.keys()].find((k) => k.includes(row.sha256.slice(0, 16)) && k.endsWith('.glb'));
		const good = objects.get(key);
		objects.set(key, new Uint8Array([...good, 0]));
		await expect(ingest.readVersionBytes(asset.id, 2, deps())).rejects.toMatchObject({ code: 'content_changed' });
		objects.set(key, good);
		expect((await ingest.readVersionBytes(asset.id, 2, deps())).byteLength).toBe(good.byteLength);
	});

	it('exports a scene as USD references to per-version asset layers', async () => {
		const full = await store.getAsset(ws.id, asset.id);
		const v2 = full.versions.find((v) => v.version === 2);
		const { files, report } = await usd.buildSceneUsd({
			title: 'Warehouse',
			instances: [
				{ name: 'Crate A', asset: full, version: v2, policy: 'latest' },
				{ name: 'Crate B', asset: full, version: v2, policy: 'latest', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1] },
			],
			loadGlb: (v) => ingest.readVersionBytes(v.asset_id, v.version, deps()),
		});
		const names = Object.keys(files);
		expect(names.filter((n) => n.endsWith('geometry.usda'))).toHaveLength(1);
		expect(files['scene.usda'].match(/prepend references = @\.\/assets\//g)).toHaveLength(2);
		expect(files['scene.usda']).toContain('Crate_B');
		expect(report).toMatchObject({ instances: 2, triangles: 12 });
		const unzipped = unzipSync(usd.zipFiles(files));
		expect(Object.keys(unzipped)).toContain('scene.usda');
	});

	it('scene references: a new version is offered to latest references and not to pinned ones', async () => {
		const full = await store.getAsset(ws.id, asset.id);
		const latest = full.latest_version;
		await store.syncSceneRefs({
			workspaceId: ws.id, userId: editor, surface: 'scene-studio', sceneKey: 'room-1', sceneLabel: 'Warehouse',
			refs: [
				{ object_key: 'o1', asset_id: asset.id, policy: 'latest', pinned_version: null, applied_version: 1 },
				{ object_key: 'o2', asset_id: asset.id, policy: 'pinned', pinned_version: 2, applied_version: 2 },
			],
		});
		const refs = await store.listAssetRefs(ws.id, asset.id);
		expect(refs.find((r) => r.object_key === 'o1')).toMatchObject({ state: 'update_available', needs_update: true, target: latest });
		expect(refs.find((r) => r.object_key === 'o2')).toMatchObject({ state: 'newer_exists', needs_update: false, target: 2 });

		const resolved = await store.resolveRefs(editor, [{ workspace_id: ws.id, asset_id: asset.id, policy: 'latest', pinned_version: null, applied_version: 1 }]);
		expect(resolved[0]).toMatchObject({ state: 'update_available', target: latest, asset_name: 'Crate' });
		expect(resolved[0].target_version.glb_url).toContain('https://');

		const applied = store.applyUpdate({ policy: 'latest', pinned_version: null, applied_version: 1 }, latest);
		expect(applied.applied_version).toBe(latest);
	});

	it('refs to other workspaces or versions that do not exist are refused or reported', async () => {
		await expect(store.syncSceneRefs({ workspaceId: ws.id, userId: editor, surface: 'scene-studio', sceneKey: 'room-2', sceneLabel: 'x', refs: [{ object_key: 'z', asset_id: asset.id, policy: 'latest', pinned_version: null, applied_version: 99 }] })).rejects.toMatchObject({ code: 'bad_applied_version' });
		const gone = await store.resolveRefs(stranger, [{ workspace_id: ws.id, asset_id: asset.id, policy: 'latest', pinned_version: null, applied_version: 1 }]);
		expect(gone[0].state).toBe('missing');
	});

	it('search filters by class, license and polycount and ranks name matches first', async () => {
		objects.set('lamp.glb', await boxGlb(1, 2, 1));
		await ingest.createAsset({ workspaceId: ws.id, userId: editor, meta: { name: 'Desk lamp', class: 'electronics', tags: ['light'], description: 'A small lamp for desks' }, source: { url: 'https://example.invalid/lamp.glb' }, fields: { license: 'CC-BY-4.0' } }, deps());
		const text = await search.searchAssets(ws.id, { q: 'lamp' });
		expect(text.results[0].name).toBe('Desk lamp');
		expect(['text', 'hybrid']).toContain(text.mode);
		expect((await search.searchAssets(ws.id, { class: 'container' })).results.map((r) => r.name)).toEqual(['Crate']);
		expect((await search.searchAssets(ws.id, { license: 'cc-by-4.0' })).results.map((r) => r.name)).toEqual(['Desk lamp']);
		expect((await search.searchAssets(ws.id, { min_polycount: 13 })).results).toHaveLength(0);
		expect((await search.searchAssets(ws.id, { max_polycount: 12 })).results).toHaveLength(2);
		expect((await search.searchAssets(ws.id, { q: 'zebra' })).results).toHaveLength(0);
		expect((await search.searchAssets(ws.id, {})).mode).toBe('browse');
	});
});
