// The twin server side on a real Postgres (PGlite with the production schema),
// a real Mosquitto broker and the real approvals library.
//
// The load-bearing assertions: a write proposal publishes NOTHING and parks an
// approval; approving it in the inbox is the only thing that makes the broker
// receive the message; denying it never does; ownership is a SQL predicate;
// the credential never leaves the store; history merges instead of duplicating.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import mqtt from 'mqtt';

import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { dockerAvailable, startMosquitto } from './_helpers/mosquitto.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
vi.mock('../api/_lib/approval-delivery.js', () => ({ deliverApprovalNotifications: async () => {} }), { virtual: true });

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.WALLET_ENCRYPTION_KEY ||= 'test-wallet-encryption-key-0123456789abcdef';
process.env.TWIN_ALLOW_LOCAL = '1';

let store;
let runtime;
let tools;
let approvals;
let writes;
let aas;
let userId;
let otherId;
let broker;
const haveDocker = dockerAvailable();

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	[{ id: userId }] = await holder.db.sql`insert into users (email, display_name) values ('plant@twin.test', 'Plant') returning id`;
	[{ id: otherId }] = await holder.db.sql`insert into users (email, display_name) values ('other@twin.test', 'Other') returning id`;
	store = await import('../api/_lib/twin/store.js');
	runtime = await import('../api/_lib/twin/runtime.js');
	tools = await import('../api/_lib/twin/tools.js');
	approvals = await import('../api/_lib/approvals.js');
	writes = await import('../api/_lib/twin/writes.js');
	aas = await import('../api/_lib/twin/aas.js');
	if (haveDocker) broker = await startMosquitto();
}, 300_000);

afterAll(async () => {
	await runtime?.closeAll();
	broker?.stop();
});

describe('store', () => {
	it('keeps the credential out of every read and scrubs it on revoke', async () => {
		const t = await store.createTwin({ userId, label: 'Secret line', kind: 'mqtt', config: { host: 'broker.example.com' }, secret: { password: 'hunter2-plant' } });
		expect(JSON.stringify(t)).not.toContain('hunter2');
		expect(JSON.stringify(await store.listTwins(userId))).not.toContain('secret_enc');
		expect(store.publicTwin(t).has_secret).toBe(true);
		expect(await store.getDecryptedSecret(t.id, userId)).toEqual({ password: 'hunter2-plant' });
		const [raw] = await holder.db.sql`select secret_enc from twin_connections where id = ${t.id}`;
		expect(raw.secret_enc).not.toContain('hunter2');
		expect(await store.revokeTwin(t.id, userId)).toBe(true);
		const [after] = await holder.db.sql`select secret_enc from twin_connections where id = ${t.id}`;
		expect(after.secret_enc).toBeNull();
	});

	it('treats another user\'s twin as absent', async () => {
		const t = await store.createTwin({ userId, label: 'Mine', kind: 'opcua', config: { endpointUrl: 'opc.tcp://x:4840' } });
		expect(await store.getTwin(t.id, otherId)).toBeNull();
		expect(await store.getTwin('not-a-uuid', userId)).toBeNull();
		expect((await store.setBindings(t.id, otherId, [])).ok).toBe(false);
		expect(await store.revokeTwin(t.id, otherId)).toBe(false);
	});

	it('validates bindings with the shared module before storing', async () => {
		const t = await store.createTwin({ userId, label: 'Bind', kind: 'mqtt', config: {} });
		const bad = await store.setBindings(t.id, userId, [{ id: 'a', target: 'Tank', tag: 't#x' }]);
		expect(bad.ok).toBe(false);
		expect(bad.errors[0]).toMatch(/at least one effect/);
		const good = await store.setBindings(t.id, userId, [{ id: 'a', target: 'Tank', tag: 't#x', readout: { label: 'T', unit: 'C' } }]);
		expect(good.ok).toBe(true);
		expect(good.twin.bindings[0].readout.decimals).toBe(1);
	});
});

describe('history', () => {
	it('merges flushes into one bucket and re-buckets to the requested size', async () => {
		const t = await store.createTwin({ userId, label: 'Hist', kind: 'mqtt', config: {} });
		const base = Math.floor(Date.now() / 60_000) * 60_000 - 10 * 60_000;
		const agg = new Map();
		for (let i = 0; i < 20; i++) store.aggregateSample(agg, 'k#v', i, base + i * 30_000);
		expect(store.aggregateSample(agg, 'k#v', 'closed', base)).toBe(false);
		await store.flushSamples(t.id, [...agg.values()]);
		const again = new Map();
		store.aggregateSample(again, 'k#v', 100, base + 5_000);
		await store.flushSamples(t.id, [...again.values()]);
		const pts = await store.readHistory(t.id, userId, 'k#v', { from: new Date(base - 1000), to: new Date(base + 11 * 60_000), maxPoints: 300 });
		expect(pts).toHaveLength(10);
		expect(pts[0].max).toBe(100);
		expect(pts[0].min).toBe(0);
		expect(pts[0].n).toBe(3);
		const merged = await store.readHistory(t.id, userId, 'k#v', { from: new Date(base - 1000), to: new Date(base + 11 * 60_000), maxPoints: 10 });
		expect(merged.length).toBeLessThanOrEqual(10);
		expect(await store.readHistory(t.id, otherId, 'k#v')).toBeNull();
	});

	it('exports CSV that a spreadsheet cannot execute', () => {
		const csv = store.historyCsv('=HYPERLINK("x")', [{ t: 0, avg: 1, min: 0, max: 2, last: 2, n: 3 }]);
		expect(csv.split('\n')[1]).toContain(`"'=HYPERLINK(""x"")"`);
	});
});

describe('AAS import', () => {
	const shell = {
		assetAdministrationShells: [{ id: 'urn:shell:1', idShort: 'Pump3', displayName: [{ language: 'en', text: 'Pump 3' }] }],
		submodels: [
			{
				idShort: 'Operation',
				submodelElements: [
					{
						modelType: 'SubmodelElementCollection',
						idShort: 'Motor',
						displayName: [{ language: 'en', text: 'Motor' }],
						value: [
							{ modelType: 'Property', idShort: 'Temperature', valueType: 'xs:double', extensions: [{ name: 'tag', value: 'plant/pump3#motor.temp' }], embeddedDataSpecifications: [{ dataSpecificationContent: { unit: 'degC' } }], description: [{ language: 'en', text: 'Winding temperature' }] },
							{ modelType: 'Property', idShort: 'Speed', valueType: 'xs:double', qualifiers: [{ type: 'nodeId', value: 'ns=2;s=Pump3.Speed' }] },
							{ modelType: 'Property', idShort: 'Orphan', valueType: 'xs:string' },
						],
					},
				],
			},
		],
	};

	it('names tags that carry a source address and skips the rest', () => {
		const r = aas.parseAas(shell);
		expect(r.ok).toBe(true);
		expect(Object.keys(r.model.tags).sort()).toEqual(['ns=2;s=Pump3.Speed', 'plant/pump3#motor.temp']);
		expect(r.model.tags['plant/pump3#motor.temp']).toMatchObject({ name: 'Temperature', unit: 'degC', group: 'Operation', description: 'Winding temperature' });
		expect(r.model.assets[0].name).toBe('Pump 3');
	});

	it('refuses a file with nothing to name', () => {
		expect(aas.parseAas({}).ok).toBe(false);
		expect(aas.parseAas({ submodels: [{ idShort: 'S', submodelElements: [{ modelType: 'Property', idShort: 'P' }] }] }).ok).toBe(false);
	});
});

describe.skipIf(!haveDocker)('guarded write over a real broker', () => {
	async function twinWithBroker() {
		const t = await store.createTwin({
			userId,
			label: 'Line 1',
			kind: 'mqtt',
			config: { host: '127.0.0.1', port: broker.port, protocol: 'mqtt', writeTopics: ['plant/line1/setpoint'] },
			status: 'connected',
		});
		const bound = await store.setBindings(t.id, userId, [{ id: 'sp', target: 'Valve', tag: 'plant/line1/setpoint#', readout: { label: 'SP', unit: 'bar' }, alarm: { highAmber: 8, highRed: 10 } }]);
		return bound.twin;
	}

	function listen(topic) {
		const messages = [];
		const c = mqtt.connect(`mqtt://127.0.0.1:${broker.port}`);
		return new Promise((resolve) => {
			c.on('connect', () => c.subscribe(topic, () => resolve({ messages, close: () => c.end(true) })));
			c.on('message', (_t, payload) => messages.push(payload.toString()));
		});
	}

	it('publishes nothing on a proposal, and exactly once after the inbox approves it', async () => {
		const twin = await twinWithBroker();
		const spy = await listen('plant/line1/setpoint');
		const proposed = await tools.proposeSetpoint(twin, userId, { tag: 'plant/line1/setpoint#', value: 7, reason: 'Pressure is drifting high' });
		expect(proposed.approval_required).toBe(true);
		await new Promise((r) => setTimeout(r, 600));
		expect(spy.messages).toEqual([]);

		const [row] = await holder.db.sql`select id, payload_hash, status, source, venue from approval_requests where id = ${proposed.approval_id}`;
		expect(row).toMatchObject({ status: 'pending', source: 'twin_write', venue: 'twin_write' });

		const { request } = await approvals.decideApproval({ userId, id: row.id, decision: 'approve', payloadHash: row.payload_hash, via: 'web' });
		expect(request.status).toBe('executed');
		await vi.waitFor(() => expect(spy.messages).toEqual(['7']), { timeout: 5000 });
		const log = await holder.db.sql`select outcome, approval_id from twin_write_log where twin_id = ${twin.id}`;
		expect(log).toHaveLength(1);
		expect(log[0].outcome).toBe('written');
		spy.close();
	}, 60_000);

	it('never publishes a denied write', async () => {
		const twin = await twinWithBroker();
		const spy = await listen('plant/line1/setpoint');
		const proposed = await tools.proposeSetpoint(twin, userId, { tag: 'plant/line1/setpoint#', value: 9 });
		await approvals.decideApproval({ userId, id: proposed.approval_id, decision: 'deny' });
		await new Promise((r) => setTimeout(r, 800));
		expect(spy.messages).toEqual([]);
		spy.close();
	}, 60_000);

	it('refuses a tag outside the owner\'s write topics even when approved', async () => {
		const twin = await twinWithBroker();
		const proposed = await tools.proposeSetpoint(twin, userId, { tag: 'plant/other/valve#', value: 1 });
		const [row] = await holder.db.sql`select payload_hash from approval_requests where id = ${proposed.approval_id}`;
		const { request } = await approvals.decideApproval({ userId, id: proposed.approval_id, decision: 'approve', payloadHash: row.payload_hash });
		expect(request.status).toBe('failed');
		const log = await holder.db.sql`select outcome from twin_write_log where twin_id = ${twin.id} and tag = 'plant/other/valve#'`;
		expect(log[0].outcome).toBe('failed');
	}, 60_000);

	it('explains an alarm from the live value, the threshold and recorded history', async () => {
		const twin = await twinWithBroker();
		const pub = mqtt.connect(`mqtt://127.0.0.1:${broker.port}`);
		await new Promise((r) => pub.on('connect', r));
		pub.publish('plant/line1/setpoint', '11', { retain: true });
		const first = await tools.readValues(twin, {});
		expect(first.values).toHaveLength(1);
		await vi.waitFor(async () => {
			const r = await tools.readValues(twin, {});
			expect(r.values[0].value).toBe(11);
		}, { timeout: 5000 });
		await runtime.flushHistory(twin.id);
		const why = await tools.explainAlarm(twin, userId, { bindingId: 'sp' });
		expect(why.alarm).toBe('red');
		expect(why.crossed).toMatchObject({ threshold: 'highRed', limit: 10, direction: 'above' });
		expect(why.explanation).toMatch(/above the highRed limit of 10/);
		pub.end(true);
	}, 60_000);
});

describe('writes without an approval', () => {
	it('the executor reports an unknown twin instead of throwing', async () => {
		const out = await writes.executeApprovedTwinWrite({ id: '00000000-0000-0000-0000-000000000000', user_id: userId, payload: { twin_id: '00000000-0000-0000-0000-000000000000', tag: 'a', value: 1 } });
		expect(out.status).toBe('error');
	});
});
