// Integration tests for the industrial twin: the real adapters against a real
// Mosquitto broker (Docker) and a real node-opcua server. Covers subscribe,
// reconnect, stale, disconnected, and a guarded write that refuses until a human
// approval record exists.

import mqtt from 'mqtt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TWIN_ERR, TwinError } from '../api/_lib/twin/adapter.js';
import { MqttAdapter } from '../api/_lib/twin/adapters/mqtt.js';
import { OpcUaAdapter } from '../api/_lib/twin/adapters/opcua.js';
import { TwinBridge } from '../api/_lib/twin/bridge.js';
import { encodePayload, SP_TYPE } from '../api/_lib/twin/sparkplug.js';

import { dockerAvailable, startMosquitto } from './_helpers/mosquitto.js';
import { startOpcUaServer } from './_helpers/opcua-server.js';

function until(predicate, { timeoutMs = 8_000, label = 'condition' } = {}) {
	const deadline = Date.now() + timeoutMs;
	return new Promise((resolve, reject) => {
		const tick = () => {
			let v;
			try {
				v = predicate();
			} catch (e) {
				return reject(e);
			}
			if (v) return resolve(v);
			if (Date.now() > deadline) return reject(new Error(`timed out waiting for ${label}`));
			setTimeout(tick, 40);
		};
		tick();
	});
}

function collect(bridge) {
	const samples = [];
	const statuses = [];
	bridge.on('sample', (s) => samples.push(s));
	bridge.on('status', (s) => statuses.push(s));
	return { samples, statuses };
}

const hasDocker = dockerAvailable();

describe.skipIf(!hasDocker)('twin bridge on a real Mosquitto broker', () => {
	let broker;
	let publisher;
	const publish = (topic, payload, opts = {}) =>
		new Promise((resolve, reject) => publisher.publish(topic, payload, { qos: 1, ...opts }, (e) => (e ? reject(e) : resolve())));

	beforeAll(async () => {
		broker = await startMosquitto();
		publisher = mqtt.connect(`mqtt://127.0.0.1:${broker.port}`, { reconnectPeriod: 200 });
		await new Promise((r) => publisher.once('connect', r));
	}, 60_000);

	afterAll(async () => {
		publisher?.end(true);
		broker?.stop();
	});

	it('streams JSON fields, plain scalars and Sparkplug B metrics as samples', async () => {
		const bridge = new TwinBridge(new MqttAdapter({ host: '127.0.0.1', port: broker.port }), { sweepMs: 100 });
		const { samples } = collect(bridge);
		const tags = ['plant/tank1#level', 'plant/pump1/rpm', 'plant/valve/open', 'spBv1.0/G1/DDATA/edge1/dev1#Boiler/Temp'];
		await bridge.start(tags);

		await publish('plant/tank1', JSON.stringify({ level: 41.5, unit: 'm3' }));
		await publish('plant/pump1/rpm', '1450');
		await publish('plant/valve/open', 'true');
		await publish('spBv1.0/G1/DBIRTH/edge1/dev1', encodePayload({ timestamp: Date.now(), seq: 0, metrics: [{ name: 'Boiler/Temp', alias: 5, value: 80.25, datatype: SP_TYPE.Double }] }));
		await publish('spBv1.0/G1/DDATA/edge1/dev1', encodePayload({ timestamp: Date.now(), seq: 1, metrics: [{ alias: 5, value: 83.5, datatype: SP_TYPE.Double }] }));

		await until(() => samples.some((s) => s.tag === 'spBv1.0/G1/DDATA/edge1/dev1#Boiler/Temp' && s.value === 83.5), { label: 'sparkplug alias data' });
		const latest = (tag) => bridge.sampleOf(tag);
		expect(latest('plant/tank1#level').value).toBe(41.5);
		expect(latest('plant/pump1/rpm').value).toBe(1450);
		expect(latest('plant/valve/open').value).toBe(true);
		expect(latest('spBv1.0/G1/DDATA/edge1/dev1#Boiler/Temp')).toMatchObject({ value: 83.5, quality: 'good' });
		await bridge.close();
	}, 30_000);

	it('browses topics and the fields inside JSON payloads, including retained ones', async () => {
		await publish('browse/site/pump', JSON.stringify({ rpm: 1200, running: true, nested: { temp: 55 } }), { retain: true });
		await publish('browse/site/flow', '12.5', { retain: true });
		const bridge = new TwinBridge(new MqttAdapter({ host: '127.0.0.1', port: broker.port }));
		await bridge.start();
		const { tags } = await bridge.browse('browse', { windowMs: 700 });
		const ids = tags.map((t) => t.id);
		expect(ids).toEqual(expect.arrayContaining(['browse/site/pump#rpm', 'browse/site/pump#running', 'browse/site/pump#nested.temp', 'browse/site/flow']));
		expect(tags.find((t) => t.id === 'browse/site/pump#running').dataType).toBe('boolean');
		await bridge.close();
		await publish('browse/site/pump', '', { retain: true });
		await publish('browse/site/flow', '', { retain: true });
	}, 20_000);

	it('marks a silent tag stale, and goes stale-to-good when it speaks again', async () => {
		const bridge = new TwinBridge(new MqttAdapter({ host: '127.0.0.1', port: broker.port }), { staleAfterMs: 500, sweepMs: 100 });
		const { samples } = collect(bridge);
		await bridge.start(['stale/t1']);
		await publish('stale/t1', '10');
		await until(() => bridge.sampleOf('stale/t1')?.quality === 'good');
		await until(() => samples.some((s) => s.tag === 'stale/t1' && s.quality === 'stale'), { label: 'stale event' });
		expect(bridge.sampleOf('stale/t1')).toMatchObject({ value: 10, quality: 'stale' });
		await publish('stale/t1', '11');
		await until(() => bridge.sampleOf('stale/t1')?.quality === 'good' && bridge.sampleOf('stale/t1').value === 11);
		await bridge.close();
	}, 20_000);

	it('keeps the last value as disconnected when the broker goes away, and recovers on its own', async () => {
		const bridge = new TwinBridge(new MqttAdapter({ host: '127.0.0.1', port: broker.port, reconnectPeriodMs: 300 }), { staleAfterMs: null });
		const { statuses } = collect(bridge);
		await bridge.start(['recon/v']);
		await publish('recon/v', '7');
		await until(() => bridge.sampleOf('recon/v')?.value === 7);

		await broker.restart();
		await until(() => statuses.some((s) => s.state === 'disconnected'), { label: 'disconnected status' });
		// The last value survives the outage and is honestly labelled.
		const during = bridge.sampleOf('recon/v');
		expect(during.value).toBe(7);
		expect(['disconnected', 'good']).toContain(during.quality);

		await until(() => bridge.state === 'connected', { timeoutMs: 15_000, label: 'reconnect' });
		await until(() => publisher.connected, { timeoutMs: 15_000, label: 'publisher reconnect' });
		// The bridge is "connected" a moment before its subscription is restored, and a
		// non-retained message in that gap is correctly lost. Republish until it lands.
		await until(
			() => {
				void publish('recon/v', '8');
				return bridge.sampleOf('recon/v')?.value === 8 && bridge.sampleOf('recon/v').quality === 'good';
			},
			{ timeoutMs: 15_000, label: 'value after reconnect' },
		);
		await bridge.close();
	}, 40_000);

	it('refuses a write with no approval, and publishes once an approval record exists', async () => {
		const adapter = new MqttAdapter({ host: '127.0.0.1', port: broker.port, writeTopics: ['cmd/pump1/setpoint', 'cmd/line/#'] });
		const bridge = new TwinBridge(adapter);
		await bridge.start();
		const spy = mqtt.connect(`mqtt://127.0.0.1:${broker.port}`);
		await new Promise((r) => spy.once('connect', r));
		const seen = [];
		spy.on('message', (t, p) => seen.push([t, p.toString()]));
		await new Promise((r) => spy.subscribe('cmd/#', r));

		await expect(bridge.write('cmd/pump1/setpoint', 55)).rejects.toMatchObject({ code: TWIN_ERR.NEEDS_APPROVAL });
		await new Promise((r) => setTimeout(r, 300));
		expect(seen).toEqual([]);

		await bridge.write('cmd/pump1/setpoint', 55, { approval: { id: 'appr-1', by: 'owner' } });
		await until(() => seen.length === 1, { label: 'published setpoint' });
		expect(seen[0]).toEqual(['cmd/pump1/setpoint', '55']);

		await expect(bridge.write('plant/not-listed', 1, { approval: { id: 'appr-2' } })).rejects.toMatchObject({ code: TWIN_ERR.NOT_WRITABLE });
		await bridge.write('cmd/line/a#speed', 3, { approval: { id: 'appr-3' } });
		await until(() => seen.length === 2);
		expect(seen[1]).toEqual(['cmd/line/a', '{"speed":3}']);
		spy.end(true);
		await bridge.close();
	}, 30_000);

	it('rejects a broker that wants credentials, then connects with them', async () => {
		const secured = await startMosquitto({ user: 'plant', password: 'correct horse' });
		try {
			const bad = new TwinBridge(new MqttAdapter({ host: '127.0.0.1', port: secured.port, username: 'plant', password: 'wrong' }));
			await expect(bad.start()).rejects.toMatchObject({ code: TWIN_ERR.AUTH_FAILED });
			const anon = new TwinBridge(new MqttAdapter({ host: '127.0.0.1', port: secured.port }));
			await expect(anon.start()).rejects.toBeInstanceOf(TwinError);
			const good = new TwinBridge(new MqttAdapter({ host: '127.0.0.1', port: secured.port, username: 'plant', password: 'correct horse' }));
			await good.start(['x/y']);
			expect(good.state).toBe('connected');
			await good.close();
		} finally {
			secured.stop();
		}
	}, 60_000);

	it('reports an unreachable broker as a coded connect failure', async () => {
		const bridge = new TwinBridge(new MqttAdapter({ host: '127.0.0.1', port: 1 }));
		await expect(bridge.start()).rejects.toMatchObject({ code: TWIN_ERR.CONNECT_FAILED });
	}, 20_000);
});

describe('twin bridge on a real OPC UA server', () => {
	let server;
	const T = 'ns=1;s=Plant.Temperature';
	const SP = 'ns=1;s=Plant.Setpoint';

	beforeAll(async () => {
		server = await startOpcUaServer();
	}, 60_000);
	afterAll(async () => {
		await server?.stop();
	});

	it('browses the address space and streams monitored values', async () => {
		const bridge = new TwinBridge(new OpcUaAdapter({ endpointUrl: server.endpointUrl }));
		const { samples } = collect(bridge);
		await bridge.start([T]);
		const root = await bridge.browse('i=85');
		const plant = root.tags.find((t) => t.name === 'Plant');
		expect(plant).toMatchObject({ container: true });
		const children = await bridge.browse(plant.id);
		const names = children.tags.map((t) => t.name);
		expect(names).toEqual(expect.arrayContaining(['Temperature', 'Level', 'PumpRunning', 'Setpoint']));
		expect(children.tags.find((t) => t.name === 'Setpoint')).toMatchObject({ writable: true, dataType: 'number' });
		expect(children.tags.find((t) => t.name === 'Temperature')).toMatchObject({ writable: false });
		await until(() => samples.filter((s) => s.tag === T).length >= 2, { label: 'two data changes' });
		const [a, b] = samples.filter((s) => s.tag === T);
		expect(b.value).toBeGreaterThan(a.value);
		await bridge.close();
	}, 40_000);

	it('applies an absolute deadband at the server so small changes are not sent', async () => {
		const level = 'ns=1;s=Plant.Level';
		const bridge = new TwinBridge(new OpcUaAdapter({ endpointUrl: server.endpointUrl, samplingIntervalMs: 100, publishingIntervalMs: 100 }), { deadband: 1000 });
		const { samples } = collect(bridge);
		await bridge.start([level]);
		await new Promise((r) => setTimeout(r, 1500));
		// Level swings across 60 units; a 1000 unit deadband leaves only the initial value.
		expect(samples.filter((s) => s.tag === level).length).toBe(1);
		await bridge.close();
	}, 30_000);

	it('writes only with an approval and reads the new value back', async () => {
		const bridge = new TwinBridge(new OpcUaAdapter({ endpointUrl: server.endpointUrl }));
		await bridge.start();
		await expect(bridge.write(SP, 80)).rejects.toMatchObject({ code: TWIN_ERR.NEEDS_APPROVAL });
		expect(server.writes).toEqual([]);
		await bridge.write(SP, 80, { approval: { id: 'appr-opc-1' } });
		expect(server.writes).toEqual([{ tag: 's=Plant.Setpoint', value: 80 }]);
		expect((await bridge.read(SP)).value).toBe(80);
		await expect(bridge.write(T, 1, { approval: { id: 'appr-opc-2' } })).rejects.toMatchObject({ code: expect.stringMatching(/not_writable|write_failed/) });
		await bridge.close();
	}, 30_000);

	it('calls a method only with an approval', async () => {
		const bridge = new TwinBridge(new OpcUaAdapter({ endpointUrl: server.endpointUrl }));
		await bridge.start();
		const root = await bridge.browse('i=85');
		const plant = root.tags.find((t) => t.name === 'Plant');
		await expect(bridge.callMethod(plant.id, 'ns=1;s=Plant.ResetCounters', [{ dataType: 'UInt32', value: 4 }])).rejects.toMatchObject({ code: TWIN_ERR.NEEDS_APPROVAL });
		expect(server.calls).toEqual([]);
		const res = await bridge.callMethod(plant.id, 'ns=1;s=Plant.ResetCounters', [{ dataType: 'UInt32', value: 4 }], { approval: { id: 'appr-opc-3' } });
		expect(res.outputs).toEqual([8]);
		expect(server.calls).toEqual([4]);
		await bridge.close();
	}, 30_000);

	it('rejects a wrong password and an unreachable endpoint with coded errors', async () => {
		const secured = await startOpcUaServer({ users: { operator: 'secret' } });
		try {
			await expect(new TwinBridge(new OpcUaAdapter({ endpointUrl: secured.endpointUrl, username: 'operator', password: 'nope' })).start()).rejects.toMatchObject({ code: TWIN_ERR.AUTH_FAILED });
			const ok = new TwinBridge(new OpcUaAdapter({ endpointUrl: secured.endpointUrl, username: 'operator', password: 'secret' }));
			await ok.start([T]);
			expect(ok.state).toBe('connected');
			await ok.close();
		} finally {
			await secured.stop();
		}
		expect(() => new OpcUaAdapter({ endpointUrl: 'http://x' })).toThrow(TwinError);
	}, 60_000);

	it('goes disconnected when the server stops, keeps the last value, and recovers when it returns', async () => {
		const own = await startOpcUaServer();
		const bridge = new TwinBridge(new OpcUaAdapter({ endpointUrl: own.endpointUrl }));
		const { statuses } = collect(bridge);
		await bridge.start([T]);
		await until(() => bridge.sampleOf(T), { label: 'first value' });
		const before = bridge.sampleOf(T).value;
		await own.stop();
		await until(() => statuses.some((s) => s.state === 'disconnected'), { timeoutMs: 20_000, label: 'disconnected' });
		expect(bridge.sampleOf(T)).toMatchObject({ value: before, quality: 'disconnected' });
		const again = await startOpcUaServer({ port: own.port });
		try {
			await until(() => bridge.state === 'connected', { timeoutMs: 40_000, label: 'reconnect' });
			again.setTemperature(500);
			await until(() => bridge.sampleOf(T)?.value >= 500 && bridge.sampleOf(T).quality === 'good', { timeoutMs: 15_000, label: 'value after reconnect' });
		} finally {
			await bridge.close();
			await again.stop();
		}
	}, 120_000);
});
