// Scene Studio co-editing server: the real websocket server, the real store and
// the real sessions on an in-process Postgres (PGlite) with the production
// schema. Clients are the real y-websocket provider.
//
// Proves: the owner joins by session and anyone else needs a live invite link;
// a viewer's document writes are dropped on the server; edits reach the other
// editor; updates are persisted and survive a cold load; a second API instance
// (another writer to the same log) converges through the poll; revoking links
// shuts the door for new joiners.
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import http from 'node:http';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.JWT_SECRET ||= 'scene-collab-test-secret-0123456789abcdef';
process.env.WALLET_ENCRYPTION_KEY ||= 'test-wallet-encryption-key-0123456789abcdef';

let server;
let port;
let store;
let auth;
let owner;
let ownerCookie;
let room;
const providers = [];

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	store = await import('../api/_lib/scene-collab-store.js');
	auth = await import('../api/_lib/auth.js');
	const { attachSceneCollab } = await import('../api/_lib/scene-collab-server.js');
	const [u] = await holder.db.sql`insert into users (email, display_name) values ('collab-test@example.invalid', 'Owner') returning id`;
	owner = u.id;
	ownerCookie = `__Host-sid=${await auth.createSession({ userId: owner, userAgent: 'test', ip: '127.0.0.1', recordActivity: false })}`;
	server = http.createServer();
	attachSceneCollab(server);
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	port = server.address().port;
	room = await store.createRoom({ ownerId: owner, title: 'Test room' });
}, 120_000);

afterAll(async () => {
	for (const p of providers) {
		p.destroy();
		p.doc.destroy();
	}
	await new Promise((r) => server.close(r));
});

function client({ roomId = room.id, token, cookie } = {}) {
	const doc = new Y.Doc();
	class Ws extends WebSocket {
		constructor(url, protocols) {
			super(url, protocols, { headers: cookie ? { cookie } : {} });
		}
	}
	const provider = new WebsocketProvider(`ws://127.0.0.1:${port}/api/scene/collab`, roomId, doc, {
		params: token ? { k: token } : {},
		WebSocketPolyfill: Ws,
		disableBc: true,
	});
	providers.push(provider);
	return { doc, provider, synced: new Promise((r) => provider.once('sync', r)) };
}

const until = async (fn, ms = 6000) => {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (await fn()) return true;
		await new Promise((r) => setTimeout(r, 25));
	}
	return false;
};

describe('scene collab server', () => {
	it('lets the owner in by session and an editor in by link, and shares edits both ways', async () => {
		const a = client({ cookie: ownerCookie });
		const b = client({ token: room.links.editor });
		await Promise.all([a.synced, b.synced]);
		a.doc.getMap('objects').set('box', 'from-a');
		expect(await until(() => b.doc.getMap('objects').get('box') === 'from-a')).toBe(true);
		b.doc.getMap('objects').set('sphere', 'from-b');
		expect(await until(() => a.doc.getMap('objects').get('sphere') === 'from-b')).toBe(true);
	});

	it('drops a viewer write on the server but lets the viewer read', async () => {
		const a = client({ token: room.links.editor });
		const v = client({ token: room.links.viewer });
		await Promise.all([a.synced, v.synced]);
		expect(await until(() => v.doc.getMap('objects').get('box') === 'from-a')).toBe(true);
		v.doc.getMap('objects').set('forged', 'nope');
		a.doc.getMap('objects').set('after', 'ok');
		expect(await until(() => v.doc.getMap('objects').get('after') === 'ok')).toBe(true);
		await new Promise((r) => setTimeout(r, 400));
		expect(a.doc.getMap('objects').has('forged')).toBe(false);
		const cold = new Y.Doc();
		const state = await store.loadState(room.id);
		Y.applyUpdate(cold, Y.mergeUpdates(state.updates));
		expect(cold.getMap('objects').has('forged')).toBe(false);
	});

	it('persists edits so a cold load rebuilds the document', async () => {
		const a = client({ token: room.links.editor });
		await a.synced;
		a.doc.getMap('objects').set('persisted', 'yes');
		await until(async () => {
			const s = await store.loadState(room.id);
			const d = new Y.Doc();
			Y.applyUpdate(d, Y.mergeUpdates(s.updates));
			return d.getMap('objects').get('persisted') === 'yes';
		});
		const s = await store.loadState(room.id);
		const d = new Y.Doc();
		Y.applyUpdate(d, Y.mergeUpdates(s.updates));
		expect(d.getMap('objects').get('persisted')).toBe('yes');
		expect(d.getMap('objects').get('box')).toBe('from-a');
	});

	it('converges with a write made by another API instance through the update log', async () => {
		const a = client({ token: room.links.editor });
		await a.synced;
		const other = new Y.Doc();
		const s = await store.loadState(room.id);
		Y.applyUpdate(other, Y.mergeUpdates(s.updates));
		const before = Y.encodeStateVector(other);
		other.getMap('objects').set('from-other-instance', 1);
		await store.appendUpdate({ roomId: room.id, update: Y.encodeStateAsUpdate(other, before), instance: 'another-instance' });
		expect(await until(() => a.doc.getMap('objects').get('from-other-instance') === 1, 8000)).toBe(true);
	});

	it('compacts the log into a snapshot without losing state', async () => {
		await store.compact(room.id);
		const s = await store.loadState(room.id);
		const d = new Y.Doc();
		Y.applyUpdate(d, Y.mergeUpdates(s.updates));
		expect(d.getMap('objects').get('from-other-instance')).toBe(1);
		expect(d.getMap('objects').get('box')).toBe('from-a');
	});

	it('rejects strangers, bad tokens and revoked links', async () => {
		const closed = (opts) =>
			new Promise((resolve) => {
				const c = client(opts);
				c.provider.on('connection-close', () => resolve('closed'));
				c.provider.once('sync', () => resolve('synced'));
			});
		expect(await closed({ token: 'x'.repeat(24) })).toBe('closed');
		expect(await closed({ roomId: 'does-not-exist' })).toBe('closed');
		await store.revokeLinks({ roomId: room.id });
		expect(await closed({ token: room.links.editor })).toBe('closed');
		const owner2 = client({ cookie: ownerCookie });
		await owner2.synced;
		expect(owner2.provider.synced).toBe(true);
	});

	it('knows its roles', async () => {
		expect((await store.resolveAccess({ roomId: room.id, userId: owner })).owner).toBe(true);
		expect(await store.resolveAccess({ roomId: room.id, token: room.links.viewer })).toBeNull();
	});
});
