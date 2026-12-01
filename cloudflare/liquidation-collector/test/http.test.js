// The Worker must answer exactly like the Node service so
// api/coin/liquidations.js needs only LIQUIDATION_COLLECTOR_URL swapped.

import { describe, it, expect } from 'vitest';

import { route } from '../src/http.js';
import { buildSnapshot } from '../../../services/liquidation-collector/src/collector.js';

const BASE = 'https://collector.example';

function collector({ health = { ok: true }, snapshot = buildSnapshot([], 0) } = {}) {
	const calls = { health: 0, snapshot: 0 };
	return {
		calls,
		health: async () => {
			calls.health++;
			return health;
		},
		snapshot: async () => {
			calls.snapshot++;
			return snapshot;
		},
	};
}

describe('route', () => {
	it('answers CORS preflight with 204 and the same headers as the Node service', async () => {
		const res = await route(new Request(`${BASE}/liquidations`, { method: 'OPTIONS' }), collector());
		expect(res.status).toBe(204);
		expect(res.headers.get('access-control-allow-origin')).toBe('*');
		expect(res.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS');
		expect(await res.text()).toBe('');
	});

	it('rejects non-GET methods with 405 method_not_allowed', async () => {
		for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) {
			const c = collector();
			const res = await route(new Request(`${BASE}/liquidations`, { method }), c);
			expect(res.status).toBe(405);
			if (method !== 'HEAD') expect(await res.json()).toEqual({ error: 'method_not_allowed' });
			expect(c.calls.snapshot).toBe(0);
		}
	});

	it('serves /health from the collector as JSON with CORS', async () => {
		const health = {
			ok: true,
			cached: 3,
			uptime: 12.5,
			okxContracts: 446,
			streams: {
				Binance: { state: 'restricted', events: 0, lastEventAt: null, note: 'x' },
				Bybit: { state: 'connected', events: 2, lastEventAt: 1, note: '' },
				OKX: { state: 'connected', events: 1, lastEventAt: 2, note: '' },
			},
		};
		const res = await route(new Request(`${BASE}/health`), collector({ health }));
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
		expect(res.headers.get('access-control-allow-origin')).toBe('*');
		expect(await res.json()).toEqual(health);
	});

	it('serves /liquidations with the buildSnapshot body unchanged', async () => {
		const now = Date.UTC(2026, 10, 25);
		const snapshot = buildSnapshot(
			[{ exchange: 'OKX', price: 100, qty: 2, severity: 'SMALL', side: 'LONG', symbol: 'SOL', time: now - 1000, value: 200 }],
			now,
		);
		const res = await route(new Request(`${BASE}/liquidations?x=1`), collector({ snapshot }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toEqual(snapshot);
		expect(Object.keys(body)).toEqual(['liquidations', 'summary', 'symbolStats', 'timestamp']);
	});

	it('answers unknown paths with 404 not_found without touching the collector', async () => {
		const c = collector();
		const res = await route(new Request(`${BASE}/nope`), c);
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: 'not_found' });
		expect(c.calls).toEqual({ health: 0, snapshot: 0 });
	});

	it('is reachable the way api/coin/liquidations.js builds its upstream URL', async () => {
		// The proxy does new URL('/liquidations', LIQUIDATION_COLLECTOR_URL).
		const upstream = new URL('/liquidations', 'https://three-ws-liquidation-collector.acct.workers.dev').toString();
		const res = await route(new Request(upstream), collector());
		expect(res.status).toBe(200);
	});
});
