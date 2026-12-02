// The Home Assistant twin adapter against a real Home Assistant.
//
// Proves two things the pure tests cannot: the adapter carries a real service
// call through the twin pipeline as a sample, with a measured latency, and
// reading a house through the adapter leaves the house itself untouched (the
// home bridge keeps serving its own state, one socket, nothing written).
//
// Self-skipping exactly like tests/home-runtime-live.test.js:
//   HOME_LIVE=1 HOME_ALLOW_LOCAL_INSTANCE=1 npx vitest run tests/twin-homeassistant-live.test.js

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HomeBridge } from '@three-ws/home-bridge';

import { HomeAssistantAdapter } from '../api/_lib/twin/adapters/homeassistant.js';
import { TwinBridge } from '../api/_lib/twin/bridge.js';
import { acquireHomeInstance, liveHomeAvailable, pickEntity, readState, setState, waitForState } from './_helpers/home-instance.js';

const live = describe.skipIf(!liveHomeAvailable() || process.env.HOME_ALLOW_LOCAL_INSTANCE !== '1');

live('home twin through the Home Assistant adapter, against a real house', () => {
	let instance;
	let homeBridge;
	let twin;
	let entityId;
	const samples = [];

	beforeAll(async () => {
		instance = await acquireHomeInstance();
		entityId = await pickEntity(instance, 'light');
		expect(entityId, 'the harness house has a light').toBeTruthy();
		await setState(instance, 'light', 'turn_off', entityId);
		await waitForState(instance, entityId, 'off');
		homeBridge = new HomeBridge({ baseUrl: instance.baseUrl, token: instance.token, allowedEntities: [] });
		twin = new TwinBridge(new HomeAssistantAdapter(homeBridge));
		twin.on('sample', (s) => samples.push({ ...s, heard: performance.now() }));
		await twin.start([entityId]);
	}, 600_000);

	afterAll(async () => {
		await twin?.close();
		if (instance && entityId) await setState(instance, 'light', 'turn_off', entityId).catch(() => {});
	});

	it('browses the real house as tags', async () => {
		const { tags } = await twin.browse('light');
		expect(tags.map((t) => t.id)).toContain(entityId);
		expect(tags.find((t) => t.id === entityId).writable).toBe(true);
	});

	it('turns a real service call into a good sample and reports the latency', async () => {
		const timings = [];
		for (let i = 0; i < 6; i++) {
			const want = i % 2 === 0 ? 'on' : 'off';
			const before = samples.length;
			const started = performance.now();
			await setState(instance, 'light', want === 'on' ? 'turn_on' : 'turn_off', entityId);
			const deadline = Date.now() + 10_000;
			while (!samples.slice(before).some((s) => s.tag === entityId && s.value === want) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
			const hit = samples.slice(before).find((s) => s.tag === entityId && s.value === want);
			expect(hit, `sample "${want}" arrived`).toBeTruthy();
			expect(hit.quality).toBe('good');
			timings.push(Math.round(hit.heard - started));
		}
		timings.sort((a, b) => a - b);
		const median = timings[Math.floor(timings.length / 2)];
		console.log(`[twin-ha-latency] service call (including the REST round trip) to twin sample: median ${median} ms, worst ${timings.at(-1)} ms, all ${timings.join(', ')}`);
		expect(median).toBeLessThan(1000);
	}, 120_000);

	it('leaves the house exactly as the home bridge sees it', async () => {
		const state = await readState(instance, entityId);
		expect(homeBridge.states[entityId].state).toBe(typeof state === 'string' ? state : state.state);
		expect(homeBridge.connected).toBe(true);
	});
});
