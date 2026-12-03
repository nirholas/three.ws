// Scene Studio co-editing server: the real websocket server, the real store and
// the real sessions on an in-process Postgres (PGlite) with the production
// schema. Clients are the real y-websocket provider.
//
// Proves: the owner joins by session and anyone else needs a live invite link;
// a viewer's document writes are dropped on the server; edits reach the other
// editor; updates are persisted and survive a cold load; a second API instance
// (another writer to the same log) converges through the poll; revoking links
// shuts the door for new joiners and closes the links' live connections; a
// connection may only announce presence for its own one awareness client, so a
// viewer can neither forge nor erase someone else's cursor, and an oversized
// presence state is never relayed.
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import http from 'node:http';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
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
process.env.SCENE_COLLAB_RECHECK_MS = '200';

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

/** A bare websocket on a room, for sending frames the y-websocket client never would. */
function rawSocket({ roomId, token }) {
	const ws = new WebSocket(`ws://127.0.0.1:${port}/api/scene/collab/${roomId}?k=${token}`);
	return new Promise((resolve, reject) => {
		ws.once('open', () => resolve(ws));
		ws.once('error', reject);
	});
}

/** One awareness frame (message type 1) carrying the given entries. */
function awarenessFrame(entries) {
	const inner = encoding.createEncoder();
	encoding.writeVarUint(inner, entries.length);
	for (const { clientID, clock, state } of entries) {
		encoding.writeVarUint(inner, clientID);
		encoding.writeVarUint(inner, clock);
		encoding.writeVarString(inner, JSON.stringify(state));
	}
	const enc = encoding.createEncoder();
	encoding.writeVarUint(enc, 1);
	encoding.writeVarUint8Array(enc, encoding.toUint8Array(inner));
	return encoding.toUint8Array(enc);
}

/** Every awareness state an observer ever saw, as JSON strings. */
function recordPresence(provider) {
	const seen = [];
	provider.awareness.on('change', ({ added, updated }) => {
		for (const id of [...added, ...updated]) seen.push([id, JSON.stringify(provider.awareness.getStates().get(id) ?? null)]);
	});
	return seen;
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

	it('closes a live editor connection when its link is revoked, and its later writes go nowhere', async () => {
		const r = await store.createRoom({ ownerId: owner, title: 'Revoke live' });
		const a = client({ roomId: r.id, cookie: ownerCookie });
		const e = client({ roomId: r.id, token: r.links.editor });
		await Promise.all([a.synced, e.synced]);
		let closed = false;
		e.provider.on('connection-close', () => (closed = true));
		await store.revokeLinks({ roomId: r.id });
		expect(await until(() => closed, 4000)).toBe(true);
		e.doc.getMap('objects').set('after-revoke', 'nope');
		await new Promise((res) => setTimeout(res, 600));
		expect(a.doc.getMap('objects').has('after-revoke')).toBe(false);
	});

	it('refuses a viewer forging or erasing another client\'s presence', async () => {
		const r = await store.createRoom({ ownerId: owner, title: 'Presence' });
		const a = client({ roomId: r.id, cookie: ownerCookie });
		const b = client({ roomId: r.id, token: r.links.editor });
		await Promise.all([a.synced, b.synced]);
		a.provider.awareness.setLocalStateField('user', { name: 'Owner' });
		const aid = a.doc.clientID;
		expect(await until(() => b.provider.awareness.getStates().get(aid)?.user?.name === 'Owner')).toBe(true);
		const seen = recordPresence(b.provider);

		const ws = await rawSocket({ roomId: r.id, token: r.links.viewer });
		ws.send(awarenessFrame([{ clientID: aid, clock: 10_000, state: { user: { name: 'forged' } } }]));
		ws.send(awarenessFrame([{ clientID: aid, clock: 10_001, state: null }]));
		// A legitimate own client still works, so the frames above were really delivered.
		ws.send(awarenessFrame([{ clientID: 424242, clock: 1, state: { user: { name: 'viewer' } } }]));
		expect(await until(() => b.provider.awareness.getStates().get(424242)?.user?.name === 'viewer')).toBe(true);
		await new Promise((res) => setTimeout(res, 300));
		expect(seen.some(([, s]) => s.includes('forged'))).toBe(false);
		expect(b.provider.awareness.getStates().get(aid)?.user?.name).toBe('Owner');

		// One connection, one presence: a second invented client id is ignored.
		ws.send(awarenessFrame([{ clientID: 525252, clock: 1, state: { user: { name: 'second' } } }]));
		await new Promise((res) => setTimeout(res, 300));
		expect(b.provider.awareness.getStates().has(525252)).toBe(false);
		ws.close();
		expect(await until(() => !b.provider.awareness.getStates().has(424242))).toBe(true);
	});

	it('never relays an oversized presence state', async () => {
		const r = await store.createRoom({ ownerId: owner, title: 'Big presence' });
		const b = client({ roomId: r.id, token: r.links.editor });
		await b.synced;
		const seen = recordPresence(b.provider);
		const ws = await rawSocket({ roomId: r.id, token: r.links.viewer });
		ws.send(awarenessFrame([{ clientID: 626262, clock: 1, state: { blob: 'x'.repeat(256 * 1024) } }]));
		ws.send(awarenessFrame([{ clientID: 626262, clock: 2, state: { user: { name: 'small' } } }]));
		expect(await until(() => b.provider.awareness.getStates().get(626262)?.user?.name === 'small')).toBe(true);
		expect(seen.some(([, s]) => s.length > 64 * 1024)).toBe(false);
		ws.close();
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
