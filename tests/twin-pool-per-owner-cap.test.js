// The twin bridge pool is shared by every user on an instance
// (api/_lib/twin/runtime.js). The bug this pins: the pool had one global cap
// (40) and no per-owner cap, so one account holding streams open on 40 twins it
// owns (each an MQTT or OPC UA source it points anywhere) filled the pool with
// leased bridges that cannot be evicted, and every other user on that instance
// was refused a live twin until those streams closed. The fix caps the bridges
// one owner can hold in the pool: at the cap, the owner's own oldest idle
// bridge is evicted, and when all of theirs are leased the owner is refused,
// never anyone else.
//
// The adapters and the bridge are stubbed (no broker); the pool, its eviction
// and its refusal are the real runtime.

import { afterEach, describe, expect, it, vi } from 'vitest';

const opened = vi.hoisted(() => ({ live: new Set() }));

vi.mock('../api/_lib/twin/store.js', () => ({
	aggregateSample: () => {},
	flushSamples: async () => {},
	getDecryptedSecret: async () => ({}),
	pruneSamples: async () => {},
	recordStatus: async () => {},
	TWIN_STATUS: { CONNECTED: 'connected', AUTH_FAILED: 'auth_failed', UNREACHABLE: 'unreachable' },
}));
vi.mock('../api/_lib/twin/guard.js', () => ({ dialConfig: async (_kind, cfg) => cfg }));
vi.mock('../api/_lib/twin/adapters/mqtt.js', () => ({ MqttAdapter: class { constructor(cfg) { this.cfg = cfg; } } }));
vi.mock('../api/_lib/twin/bridge.js', () => ({
	TwinBridge: class {
		constructor(adapter) {
			this.id = adapter.cfg.id;
		}
		on() {}
		async start() {
			opened.live.add(this.id);
		}
		async close() {
			opened.live.delete(this.id);
		}
	},
}));

const runtime = await import('../api/_lib/twin/runtime.js');
const { TwinError } = await import('../api/_lib/twin/adapter.js');

const twin = (owner, n) => ({ id: `${owner}-twin-${n}`, user_id: owner, kind: 'mqtt', config: { id: `${owner}-twin-${n}` }, bindings: [] });

afterEach(async () => {
	await runtime.closeAll();
});

describe('twin pool per-owner cap', () => {
	it('refuses the owner, not other users, once every bridge the owner holds is leased', async () => {
		const cap = runtime.stats().maxPerOwner;
		expect(cap).toBeGreaterThan(0);
		expect(cap).toBeLessThan(runtime.stats().max);
		const leases = [];
		for (let i = 0; i < cap; i++) leases.push(await runtime.acquire(twin('hog', i)));
		await expect(runtime.acquire(twin('hog', cap))).rejects.toBeInstanceOf(TwinError);
		const other = await runtime.acquire(twin('neighbour', 0));
		expect(opened.live.has('neighbour-twin-0')).toBe(true);
		other.release();
		for (const l of leases) l.release();
	});

	it('evicts the owner\'s own oldest idle bridge at the cap instead of refusing', async () => {
		const cap = runtime.stats().maxPerOwner;
		for (let i = 0; i < cap; i++) (await runtime.acquire(twin('busy', i))).release();
		const next = await runtime.acquire(twin('busy', cap));
		expect(opened.live.has(`busy-twin-${cap}`)).toBe(true);
		expect(opened.live.has('busy-twin-0')).toBe(false);
		expect(runtime.stats().pooled).toBe(cap);
		next.release();
	});

	it('still reuses a pooled bridge for a twin the owner already holds', async () => {
		const cap = runtime.stats().maxPerOwner;
		const leases = [];
		for (let i = 0; i < cap; i++) leases.push(await runtime.acquire(twin('reuse', i)));
		const again = await runtime.acquire(twin('reuse', 0));
		expect(again.bridge).toBe(leases[0].bridge);
		again.release();
		for (const l of leases) l.release();
	});
});

describe('twin pool per-owner cap under concurrency', () => {
	it('never lets concurrent acquires carry one owner past the cap', async () => {
		const cap = runtime.stats().maxPerOwner;
		for (let i = 0; i < cap; i++) (await runtime.acquire(twin('burst', i))).release();
		const leases = await Promise.allSettled([1, 2, 3, 4].map((n) => runtime.acquire(twin('burst', cap + n))));
		expect(leases.every((r) => r.status === 'fulfilled')).toBe(true);
		expect(runtime.stats().pooled).toBe(cap);
		for (const r of leases) r.value.release();
	});
});
