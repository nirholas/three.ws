// The splat_avatar content type end to end through the real avatar handlers, on
// the production schema in PGlite: presign, create (consent, file validation,
// safety screen of the rendered views), list in /api/avatars/mine, attach to an
// agent the same way a GLB is attached, thumbnail, delete (which removes the
// stored scan), the server size cap, the consent requirement, and no reads by
// another account. Only the network boundaries are stubbed: the object store
// (an in-memory bucket keyed by storage key), the vision model the content
// screen asks, and the ops alerter. Everything between them is the code that
// runs in production.

import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';
import { encodeTestImage } from '../_helpers/real-image.js';
import { writeSplatAvatarGlb, readGlb, SPLAT_MIME_PLY } from '../../src/splat-avatar/format.js';
import { LIKENESS_CONSENT_VERSION } from '../../src/splat-avatar/consent.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

const alerts = vi.hoisted(() => []);
vi.mock('../../api/_lib/alerts.js', () => ({ sendOpsAlert: async (...a) => { alerts.push(a); } }));
vi.mock('../../api/_lib/indexnow-queue.js', () => ({ announceIndexNow: () => {} }));

// The vision model behind the content screen: the reply text is what a model
// would send; the real rubric parser in content-safety.js judges it.
const vision = vi.hoisted(() => ({ reply: null, configured: true, calls: 0 }));
vi.mock('../../api/_lib/vision.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		visionConfigured: () => vision.configured,
		describeImage: async ({ accept }) => {
			vision.calls += 1;
			if (vision.reply instanceof Error) throw vision.reply;
			return { accepted: accept(vision.reply), model: 'vision-test' };
		},
		describeImageJson: async () => {
			throw new Error('vision lanes are not part of this test');
		},
	};
});

// The object store: an in-memory bucket. A presigned PUT is simulated by
// writing the bytes under the key the presign returned.
const bucket = vi.hoisted(() => ({ objects: new Map(), deleted: [] }));
vi.mock('../../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	const get = (key) => bucket.objects.get(key) || null;
	return {
		...actual,
		objectStorageConfigured: () => true,
		presignUpload: async ({ key }) => `https://bucket.splat.test/${key}?signature=test`,
		headObject: async (key) => {
			const o = get(key);
			return o ? { ContentLength: o.size ?? o.bytes.length, ContentType: o.contentType } : null;
		},
		getObjectRange: async (key, length) => {
			const o = get(key);
			if (!o) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
			return Buffer.from(o.bytes.subarray(0, length));
		},
		getObjectBuffer: async (key) => {
			const o = get(key);
			if (!o) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
			return Buffer.from(o.bytes);
		},
		putObject: async ({ key, body, contentType }) => {
			bucket.objects.set(key, { bytes: Buffer.from(body), contentType });
			return { key };
		},
		deleteObject: async (key) => {
			bucket.deleted.push(key);
			bucket.objects.delete(key);
		},
		r2: { send: async () => ({}) },
	};
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.JWT_SECRET ||= 'splat-avatar-api-test-secret-0123456789abcdef';
process.env.WALLET_ENCRYPTION_KEY ||= 'test-wallet-encryption-key-0123456789abcdef';
process.env.S3_PUBLIC_DOMAIN ||= 'https://bucket.splat.test';

const CLEAN = '{"sexual_explicit":false,"sexual_minors":false,"graphic_violence":false,"hate_symbols":false,"self_harm":false}';
const EXPLICIT = '{"sexual_explicit":true,"sexual_minors":false,"graphic_violence":false,"hate_symbols":false,"self_harm":false}';

let pg;
let auth;
let csrf;
let avatarsIndex;
let avatarsId;
let avatarsMine;
let avatarsThumb;
let agentsId;
let owner;
let ownerCookie;
let other;
let otherCookie;
let splatGlb;
let plainGlb;
let viewJpeg;
let posterPng;

/**
 * A real splat avatar in the 897 format: the CC0 parametric template is the
 * proxy (its 52-joint skin), and the payload is a 3DGS binary PLY of splats
 * placed on the template's own mesh vertices, each bound to its nearest joint
 * chain's root with full weight.
 */
function buildSplatAvatar(template, count = 600) {
	const { json, bin } = readGlb(template);
	const prim = json.meshes[0].primitives[0];
	const posAcc = json.accessors[prim.attributes.POSITION];
	const view = json.bufferViews[posAcc.bufferView];
	const pos = new Float32Array(bin.buffer, bin.byteOffset + (view.byteOffset || 0) + (posAcc.byteOffset || 0), posAcc.count * 3);
	const props = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
	const header = `ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${props.map((p) => `property float ${p}`).join('\n')}\nend_header\n`;
	const head = Buffer.from(header, 'ascii');
	const body = new Float32Array(count * props.length);
	const step = Math.max(1, Math.floor(posAcc.count / count));
	for (let i = 0; i < count; i++) {
		const v = (i * step) % posAcc.count;
		const o = i * props.length;
		body.set([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], 0.4, 0.3, 0.25, 4, -4.6, -4.6, -4.6, 1, 0, 0, 0], o);
	}
	const ply = Buffer.concat([head, Buffer.from(body.buffer)]);
	const joints = new Uint8Array(count * 4);
	const weights = new Uint8Array(count * 4);
	for (let i = 0; i < count; i++) weights[i * 4] = 255;
	return Buffer.from(writeSplatAvatarGlb({ glb: template, splatBytes: ply, splatMimeType: SPLAT_MIME_PLY, joints, weights, binding: { style: 'bone4', source: 'nearest-vertex' } }));
}

function call(handler, { method = 'GET', url = '/', cookie, body, headers = {} } = {}) {
	return new Promise((resolve, reject) => {
		const sent = {};
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader(k, v) { sent[k.toLowerCase()] = v; },
			getHeader(k) { return sent[k.toLowerCase()]; },
			removeHeader(k) { delete sent[k.toLowerCase()]; },
			writeHead(code, h) { this.statusCode = code; Object.entries(h || {}).forEach(([k, v]) => this.setHeader(k, v)); return this; },
			write() { return true; },
			end(out) {
				this.headersSent = true;
				const text = out ? String(out) : '';
				let parsed = null;
				try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
				resolve({ status: this.statusCode, headers: sent, body: parsed, text });
			},
		};
		const req = {
			method,
			url,
			headers: { host: 'three.ws', ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
			socket: { remoteAddress: '203.0.113.20' },
			...(body !== undefined ? { body } : {}),
		};
		Promise.resolve(handler(req, res)).catch(reject);
	});
}

const consent = (over = {}) => ({ subject: 'self', version: LIKENESS_CONSENT_VERSION, accepted: true, ...over });

/** Presign, then "PUT" the bytes under the returned key, as the browser does. */
async function upload(cookie, bytes, { declaredSize } = {}) {
	const r = await call(avatarsId, { method: 'POST', url: '/api/avatars/presign', cookie, body: { size_bytes: bytes.length, content_type: 'model/gltf-binary' } });
	expect(r.status, r.text).toBe(200);
	bucket.objects.set(r.body.storage_key, { bytes, contentType: 'model/gltf-binary', size: declaredSize });
	return r.body.storage_key;
}

async function createSplat(cookie, key, size, splat = { consent: consent(), views: [viewJpeg, viewJpeg], quality: { overall: 0.83, proxy: { score: 0.99 }, pose: { pose: 'A' } } }) {
	return call(avatarsIndex, {
		method: 'POST',
		url: '/api/avatars',
		cookie,
		body: { name: 'My scan', storage_key: key, size_bytes: size, content_type: 'model/gltf-binary', visibility: 'public', tags: ['splat-avatar'], ...(splat ? { splat_avatar: splat } : {}) },
	});
}

const flush = () => new Promise((r) => setTimeout(r, 50));

beforeAll(async () => {
	({ pg } = await createFullSchemaDb());
	holder.db = createPgliteSql({ pg });
	auth = await import('../../api/_lib/auth.js');
	csrf = await import('../../api/_lib/csrf.js');
	avatarsIndex = (await import('../../api/avatars/index.js')).default;
	avatarsId = (await import('../../api/avatars/[id].js')).default;
	avatarsMine = (await import('../../api/avatars/mine.js')).default;
	avatarsThumb = (await import('../../api/avatars/thumbnail.js')).default;
	agentsId = (await import('../../api/agents/[id].js')).default;
	const [a] = await holder.db.sql`insert into users (email, display_name) values ('splat-owner@example.invalid', 'Owner') returning id`;
	const [b] = await holder.db.sql`insert into users (email, display_name) values ('splat-other@example.invalid', 'Other') returning id`;
	owner = a.id;
	other = b.id;
	ownerCookie = `__Host-sid=${await auth.createSession({ userId: owner, userAgent: 'test', ip: '127.0.0.1', recordActivity: false })}`;
	otherCookie = `__Host-sid=${await auth.createSession({ userId: other, userAgent: 'test', ip: '127.0.0.1', recordActivity: false })}`;
	const template = readFileSync(new URL('../../public/avatars/parametric-base.glb', import.meta.url));
	splatGlb = buildSplatAvatar(template);
	plainGlb = Buffer.from(template);
	viewJpeg = `data:image/jpeg;base64,${await encodeTestImage({ width: 256, height: 384, format: 'jpeg' })}`;
	posterPng = await encodeTestImage({ width: 256, height: 256, format: 'png' });
}, 300_000);

beforeEach(() => {
	vision.reply = CLEAN;
	vision.configured = true;
	vision.calls = 0;
	alerts.length = 0;
	bucket.deleted.length = 0;
});

describe('creating a splat avatar', () => {
	it('stores a consented, screened scan with its metadata, lists it in mine, and gives it an agent', async () => {
		const key = await upload(ownerCookie, splatGlb);
		const r = await createSplat(ownerCookie, key, splatGlb.length);
		expect(r.status, r.text).toBe(201);
		expect(r.body.moderation).toEqual({ verdict: 'clear' });
		expect(vision.calls).toBe(2);
		const id = r.body.avatar.id;
		expect(r.body.avatar.visibility).toBe('public');

		const [row] = await holder.db.sql`select source_meta, tags, storage_key from avatars where id = ${id}`;
		expect(row.source_meta.kind).toBe('splat_avatar');
		expect(row.source_meta.is_rigged).toBe(true);
		expect(row.source_meta.splat_avatar).toMatchObject({ version: 1, count: 600, splat_mime: SPLAT_MIME_PLY, joints: 52, binding_source: 'nearest-vertex' });
		expect(row.source_meta.splat_avatar.quality).toEqual({ overall: 0.83, proxy: 0.99, pose: 'A' });
		expect(row.source_meta.likeness_consent).toMatchObject({ subject: 'self', version: LIKENESS_CONSENT_VERSION });
		expect(row.source_meta.likeness_consent.text_sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(row.tags).toContain('splat-avatar');

		const mine = await call(avatarsMine, { url: '/api/avatars/mine', cookie: ownerCookie });
		expect(mine.status, mine.text).toBe(200);
		const listed = (mine.body.avatars || mine.body.items || []).find((a) => a.id === id);
		expect(listed).toMatchObject({ id, kind: 'splat_avatar' });

		// Every new avatar is attached to an agent (provisionAvatarAgent runs after the 201).
		await flush();
		const agents = await holder.db.sql`select id from agent_identities where user_id = ${owner} and avatar_id = ${id} and deleted_at is null`;
		expect(agents).toHaveLength(1);
	});

	it('attaches to another agent through PUT /api/agents/:id exactly like a GLB', async () => {
		const key = await upload(ownerCookie, splatGlb);
		const created = await createSplat(ownerCookie, key, splatGlb.length);
		const id = created.body.avatar.id;
		await flush();
		const [agent] = await holder.db.sql`insert into agent_identities (user_id, name, is_public) values (${owner}, 'Second agent', false) returning id`;
		const { token } = await csrf.issueCsrf(owner);
		const put = await call(agentsId, { method: 'PUT', url: `/api/agents/${agent.id}`, cookie: ownerCookie, headers: { 'x-csrf-token': token }, body: { avatar_id: id } });
		expect(put.status, put.text).toBe(200);
		const [row] = await holder.db.sql`select avatar_id from agent_identities where id = ${agent.id}`;
		expect(row.avatar_id).toBe(id);
	});

	it('stores the thumbnail rendered in the browser', async () => {
		const key = await upload(ownerCookie, splatGlb);
		const id = (await createSplat(ownerCookie, key, splatGlb.length)).body.avatar.id;
		const t = await call(avatarsThumb, { method: 'POST', url: '/api/avatars/thumbnail', cookie: ownerCookie, body: { avatar_id: id, png_base64: `data:image/png;base64,${posterPng}` } });
		expect(t.status, t.text).toBe(200);
		const [row] = await holder.db.sql`select thumbnail_key from avatars where id = ${id}`;
		expect(row.thumbnail_key).toBeTruthy();
		expect(bucket.objects.has(row.thumbnail_key)).toBe(true);
	});

	it('keeps a scan private and refuses sharing when the screen blocks a view', async () => {
		vision.reply = EXPLICIT;
		const key = await upload(ownerCookie, splatGlb);
		const r = await createSplat(ownerCookie, key, splatGlb.length);
		expect(r.status, r.text).toBe(201);
		expect(r.body.moderation.verdict).toBe('blocked');
		expect(r.body.avatar.visibility).toBe('private');
		await flush();
		expect(alerts.some(([title]) => /blocked a scanned splat avatar/.test(title))).toBe(true);

		const { token } = await csrf.issueCsrf(owner);
		const share = await call(avatarsId, { method: 'PATCH', url: `/api/avatars/${r.body.avatar.id}`, cookie: ownerCookie, headers: { 'x-csrf-token': token }, body: { visibility: 'public' } });
		expect(share.status, share.text).toBe(403);
		expect(share.body.error).toBe('splat_avatar_unscreened');
	});

	it('keeps a scan private when the screen cannot answer, then shares it once a rescreen of the thumbnail clears', async () => {
		vision.configured = false;
		const key = await upload(ownerCookie, splatGlb);
		const r = await createSplat(ownerCookie, key, splatGlb.length);
		expect(r.body.moderation.verdict).toBe('undecided');
		expect(r.body.avatar.visibility).toBe('private');
		const id = r.body.avatar.id;
		await call(avatarsThumb, { method: 'POST', url: '/api/avatars/thumbnail', cookie: ownerCookie, body: { avatar_id: id, png_base64: posterPng } });

		vision.configured = true;
		const { token } = await csrf.issueCsrf(owner);
		const share = await call(avatarsId, { method: 'PATCH', url: `/api/avatars/${id}`, cookie: ownerCookie, headers: { 'x-csrf-token': token }, body: { visibility: 'public' } });
		expect(share.status, share.text).toBe(200);
		expect(share.body.avatar.visibility).toBe('public');
		const [row] = await holder.db.sql`select source_meta from avatars where id = ${id}`;
		expect(row.source_meta.splat_avatar.moderation).toMatchObject({ verdict: 'clear', rescreened_from: 'thumbnail' });
	});
});

describe('what the server refuses', () => {
	it('refuses a splat GLB uploaded without the consent and safety block', async () => {
		const key = await upload(ownerCookie, splatGlb);
		const r = await createSplat(ownerCookie, key, splatGlb.length, null);
		expect(r.status, r.text).toBe(400);
		expect(r.body.error).toBe('splat_avatar_consent_required');
	});

	it('refuses an unticked consent box and an unknown subject', async () => {
		const key = await upload(ownerCookie, splatGlb);
		const unticked = await createSplat(ownerCookie, key, splatGlb.length, { consent: consent({ accepted: false }), views: [viewJpeg] });
		expect(unticked.status).toBe(400);
		expect(unticked.body.error).toBe('consent_required');
		const stranger = await createSplat(ownerCookie, key, splatGlb.length, { consent: consent({ subject: 'someone_i_found_online' }), views: [viewJpeg] });
		expect(stranger.status).toBe(400);
		expect(stranger.body.error).toBe('consent_subject');
		const outdated = await createSplat(ownerCookie, key, splatGlb.length, { consent: consent({ version: '0' }), views: [viewJpeg] });
		expect(outdated.status).toBe(409);
		expect(outdated.body.error).toBe('consent_outdated');
	});

	it('refuses a scan over the splat-avatar size cap before reading it', async () => {
		const { SPLAT_AVATAR_MAX_BYTES } = await import('../../api/_lib/splat-avatar-store.js');
		const size = SPLAT_AVATAR_MAX_BYTES + 1;
		const key = await upload(ownerCookie, splatGlb, { declaredSize: size });
		const r = await createSplat(ownerCookie, key, size);
		expect(r.status, r.text).toBe(413);
		expect(r.body.error).toBe('payload_too_large');
		expect(vision.calls).toBe(0);
	});

	it('refuses a plain mesh GLB claimed as a splat avatar', async () => {
		const key = await upload(ownerCookie, plainGlb);
		const r = await createSplat(ownerCookie, key, plainGlb.length);
		expect(r.status, r.text).toBe(422);
		expect(r.body.error).toBe('not_splat_avatar');
	});

	it('does not let a client write the server-owned scan metadata on a plain upload', async () => {
		const key = await upload(ownerCookie, plainGlb);
		const r = await call(avatarsIndex, {
			method: 'POST',
			url: '/api/avatars',
			cookie: ownerCookie,
			body: { name: 'mesh', storage_key: key, size_bytes: plainGlb.length, content_type: 'model/gltf-binary', source_meta: { kind: 'splat_avatar', splat_avatar: { moderation: { verdict: 'clear' } }, likeness_consent: { subject: 'self' } } },
		});
		expect(r.status, r.text).toBe(201);
		const [row] = await holder.db.sql`select source_meta from avatars where id = ${r.body.avatar.id}`;
		expect(row.source_meta?.kind).toBeUndefined();
		expect(row.source_meta?.splat_avatar).toBeUndefined();
		expect(row.source_meta?.likeness_consent).toBeUndefined();
	});

	it('never shows one account a private scan of another, nor lets it delete, register or attach it', async () => {
		const key = await upload(ownerCookie, splatGlb);
		const created = await createSplat(ownerCookie, key, splatGlb.length);
		const id = created.body.avatar.id;
		await call(avatarsId, { method: 'PATCH', url: `/api/avatars/${id}`, cookie: ownerCookie, headers: { 'x-csrf-token': (await csrf.issueCsrf(owner)).token }, body: { visibility: 'private' } });

		const read = await call(avatarsId, { url: `/api/avatars/${id}`, cookie: otherCookie });
		expect(read.status).toBe(404);
		const anon = await call(avatarsId, { url: `/api/avatars/${id}` });
		expect(anon.status).toBe(404);
		const mine = await call(avatarsMine, { url: '/api/avatars/mine', cookie: otherCookie });
		expect((mine.body.avatars || mine.body.items || []).some((a) => a.id === id)).toBe(false);

		const del = await call(avatarsId, { method: 'DELETE', url: `/api/avatars/${id}`, cookie: otherCookie, headers: { 'x-csrf-token': (await csrf.issueCsrf(other)).token } });
		expect(del.status).toBe(404);
		expect(bucket.objects.has(key)).toBe(true);

		const claim = await createSplat(otherCookie, key, splatGlb.length);
		expect(claim.status).toBe(400);
		expect(claim.body.error).toBe('invalid_storage_key');

		const [agent] = await holder.db.sql`insert into agent_identities (user_id, name, is_public) values (${other}, 'Thief agent', false) returning id`;
		const attach = await call(agentsId, { method: 'PUT', url: `/api/agents/${agent.id}`, cookie: otherCookie, headers: { 'x-csrf-token': (await csrf.issueCsrf(other)).token }, body: { avatar_id: id } });
		expect(attach.status).toBe(404);
	});
});

describe('deleting a splat avatar', () => {
	it('removes the stored scan and its thumbnail', async () => {
		const key = await upload(ownerCookie, splatGlb);
		const id = (await createSplat(ownerCookie, key, splatGlb.length)).body.avatar.id;
		await call(avatarsThumb, { method: 'POST', url: '/api/avatars/thumbnail', cookie: ownerCookie, body: { avatar_id: id, png_base64: posterPng } });
		const [{ thumbnail_key: thumbKey }] = await holder.db.sql`select thumbnail_key from avatars where id = ${id}`;

		const { token } = await csrf.issueCsrf(owner);
		const del = await call(avatarsId, { method: 'DELETE', url: `/api/avatars/${id}`, cookie: ownerCookie, headers: { 'x-csrf-token': token } });
		expect(del.status, del.text).toBe(200);
		await flush();
		expect(bucket.deleted).toEqual(expect.arrayContaining([key, thumbKey]));
		expect(bucket.objects.has(key)).toBe(false);
		const mine = await call(avatarsMine, { url: '/api/avatars/mine', cookie: ownerCookie });
		expect((mine.body.avatars || mine.body.items || []).some((a) => a.id === id)).toBe(false);
	});

	it('keeps the object as evidence when the screen found a minor', async () => {
		vision.reply = '{"sexual_explicit":true,"sexual_minors":true,"graphic_violence":false,"hate_symbols":false,"self_harm":false}';
		const key = await upload(ownerCookie, splatGlb);
		const r = await createSplat(ownerCookie, key, splatGlb.length);
		expect(r.body.moderation.verdict).toBe('blocked');
		const { token } = await csrf.issueCsrf(owner);
		const del = await call(avatarsId, { method: 'DELETE', url: `/api/avatars/${r.body.avatar.id}`, cookie: ownerCookie, headers: { 'x-csrf-token': token } });
		expect(del.status).toBe(200);
		await flush();
		expect(bucket.objects.has(key)).toBe(true);
		expect(bucket.deleted).not.toContain(key);
		expect(alerts.some(([title, , opts]) => /CSAM/.test(title) && opts?.severity === 'critical')).toBe(true);
	});
});
