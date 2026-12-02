// The dial-out relay on real parts: a real node-opcua server that the platform
// cannot reach (the twin's endpoint host does not resolve, and the server is only
// reachable from the "plant side"), the real relay agent dialling OUT over a real
// WebSocket to a real HTTP server running attachTwinRelay, PGlite with the full
// schema, and the real approvals library.
//
// Load-bearing: values, browse and an approved write all travel through the
// outbound tunnel; the twin does not work without the agent; a wrong token is
// refused; rotating the token disconnects the old agent.

import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';

import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { startOpcUaServer } from './_helpers/opcua-server.js';
import { freePort } from './_helpers/mosquitto.js';
import { TWIN_ERR } from '../api/_lib/twin/adapter.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
vi.mock('../api/_lib/approval-delivery.js', () => ({ deliverApprovalNotifications: async () => {} }), { virtual: true });

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.WALLET_ENCRYPTION_KEY ||= 'test-wallet-encryption-key-0123456789abcdef';
// The relay needs no dial-guard seam: TWIN_ALLOW_LOCAL stays unset on purpose.
delete process.env.TWIN_ALLOW_LOCAL;

let store;
let runtime;
let tools;
let relay;
let approvals;
let agentMod;
let userId;
let plant;
let httpServer;
let base;

const T = 'ns=1;s=Plant.Temperature';
const SP = 'ns=1;s=Plant.Setpoint';

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	[{ id: userId }] = await holder.db.sql`insert into users (email, display_name) values ('relay@twin.test', 'Relay') returning id`;
	store = await import('../api/_lib/twin/store.js');
	runtime = await import('../api/_lib/twin/runtime.js');
	tools = await import('../api/_lib/twin/tools.js');
	relay = await import('../api/_lib/twin/relay.js');
	approvals = await import('../api/_lib/approvals.js');
	agentMod = await import('../scripts/twin-relay-agent.mjs');
	plant = await startOpcUaServer();
	httpServer = http.createServer((_req, res) => res.end('ok'));
	relay.attachTwinRelay(httpServer, store.relayTokenHashOf);
	const port = await freePort();
	await new Promise((r) => httpServer.listen(port, '127.0.0.1', r));
	base = `ws://127.0.0.1:${port}${relay.RELAY_PATH}`;
}, 120_000);

afterAll(async () => {
	await runtime?.closeAll();
	relay?.closeAllRelays();
	await plant?.stop();
	httpServer?.close();
});

async function relayedTwin() {
	const twin = await store.createTwin({
		userId,
		label: 'Plant behind NAT',
		kind: 'opcua',
		// The host cannot resolve from anywhere: only the outbound tunnel reaches this plant.
		config: { endpointUrl: 'opc.tcp://plc.plant-lan.invalid:4840/UA/twin', relay: true, securityMode: 'None' },
		bindings: undefined,
	});
	const token = relay.newRelayToken();
	expect(await store.setRelayTokenHash(twin.id, userId, relay.hashRelayToken(token))).toBe(true);
	return { twin: await store.getTwin(twin.id, userId), token };
}

const agentTarget = () => `127.0.0.1:${plant.port}`;

describe('dial-out relay', () => {
	it('never exposes the token hash and mints only for relayed twins', async () => {
		const { twin } = await relayedTwin();
		const pub = store.publicTwin(twin);
		expect(pub.config.relayTokenHash).toBeUndefined();
		expect(pub.config.relayTokenSet).toBe(true);
		const plain = await store.createTwin({ userId, label: 'Direct', kind: 'opcua', config: { endpointUrl: 'opc.tcp://x:4840' } });
		expect(await store.setRelayTokenHash(plain.id, userId, 'abc')).toBe(false);
	});

	it('cannot reach the plant at all until the agent connects', async () => {
		const { twin } = await relayedTwin();
		await expect(tools.listTags(twin, { path: 'i=85' })).rejects.toMatchObject({ code: TWIN_ERR.CONNECT_FAILED });
	});

	it('refuses a wrong or missing token', async () => {
		const { twin } = await relayedTwin();
		const attempt = (headers) =>
			new Promise((resolve) => {
				const ws = new WebSocket(`${base}/${twin.id}`, { headers });
				ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
				ws.on('open', () => resolve('open'));
				ws.on('error', () => {});
			});
		expect(await attempt({ authorization: 'Bearer twr_wrong' })).toBe(401);
		expect(await attempt({})).toBe(401);
		expect(relay.relayStatus(twin.id).connected).toBe(false);
	});

	it('reaches a plant behind NAT through the outbound relay: browse, live values and an approved write', async () => {
		const { twin, token } = await relayedTwin();
		const agent = agentMod.runRelayAgent({ url: `${base}/${twin.id}`, token, target: agentTarget() });
		try {
			await vi.waitFor(() => expect(relay.relayStatus(twin.id).connected).toBe(true), { timeout: 10_000 });

			const root = await tools.listTags(twin, { path: 'i=85' });
			const plantNode = root.tags.find((t) => t.name === 'Plant');
			expect(plantNode).toBeTruthy();
			const kids = await tools.listTags(twin, { path: plantNode.id });
			expect(kids.tags.map((t) => t.name)).toEqual(expect.arrayContaining(['Temperature', 'Setpoint']));

			const first = await tools.readValues(twin, { tags: [T] });
			expect(first.values[0].tag).toBe(T);
			let a;
			await vi.waitFor(async () => {
				const r = await tools.readValues(twin, { tags: [T] });
				a = r.values[0];
				expect(a.quality).toBe('good');
				expect(typeof a.value).toBe('number');
			}, { timeout: 15_000 });
			await vi.waitFor(async () => {
				const r = await tools.readValues(twin, { tags: [T] });
				expect(r.values[0].value).toBeGreaterThan(a.value);
			}, { timeout: 15_000 });

			const proposed = await tools.proposeSetpoint(twin, userId, { tag: SP, value: 81, reason: 'Relay write check' });
			expect(plant.writes).toEqual([]);
			const [row] = await holder.db.sql`select payload_hash from approval_requests where id = ${proposed.approval_id}`;
			const { request } = await approvals.decideApproval({ userId, id: proposed.approval_id, decision: 'approve', payloadHash: row.payload_hash, via: 'web' });
			expect(request.status).toBe('executed');
			expect(plant.writes).toEqual([{ tag: 's=Plant.Setpoint', value: 81 }]);
		} finally {
			await runtime.closeTwin(twin.id);
			agent.stop();
		}
	}, 120_000);

	it('drops the live session when the token is rotated', async () => {
		const { twin, token } = await relayedTwin();
		const agent = agentMod.runRelayAgent({ url: `${base}/${twin.id}`, token, target: agentTarget() });
		try {
			await vi.waitFor(() => expect(relay.relayStatus(twin.id).connected).toBe(true), { timeout: 10_000 });
			await store.setRelayTokenHash(twin.id, userId, relay.hashRelayToken(relay.newRelayToken()));
			relay.dropRelay(twin.id);
			expect(relay.relayStatus(twin.id).connected).toBe(false);
			// The old token no longer authenticates, so the agent's reconnect is refused.
			await new Promise((r) => setTimeout(r, 2500));
			expect(relay.relayStatus(twin.id).connected).toBe(false);
		} finally {
			agent.stop();
		}
	}, 60_000);
});
