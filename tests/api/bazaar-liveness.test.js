// Liveness on the arbitrage tape (api/_lib/x402/bazaar-liveness.js).
//
// "Pay cheapest" used to send the buyer to the lowest price whether or not
// that endpoint answered. These pin the verdict rule (the same one the
// external service uptime monitor uses), that probes stay unpaid and never
// block the response, and that the pay target skips a listing known to be
// down but not one that is merely unchecked.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const calls = [];
let responder = () => ({ status: 402 });

vi.mock('../../api/_lib/ssrf-guard.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		fetchSafePublicUrlPinned: async (url, init) => {
			calls.push({ url, method: init.method, headers: init.headers, body: init.body });
			const r = responder(url, init.method);
			if (r instanceof Error) throw r;
			return new Response(null, { status: r.status });
		},
	};
});

const { SsrfBlockedError } = await import('../../api/_lib/ssrf-guard.js');
const { classifyStatus, clearLiveness, livenessOf, probesIdle, requestProbes, withLiveness } = await import(
	'../../api/_lib/x402/bazaar-liveness.js'
);

const CHEAP = 'https://cheap.example/api/weather';
const MID = 'https://mid.example/api/weather';
const DEAR = 'https://dear.example/api/weather';

function listing(resource, priceAtomic) {
	return { host: new URL(resource).host, facilitator: 'fac.example', resource, toolName: null, method: 'GET', priceAtomic, priceLabel: `${priceAtomic / 1e6} USDC` };
}

function opportunity() {
	const providers = [listing(CHEAP, 1_000), listing(MID, 5_000), listing(DEAR, 9_000)];
	return { key: 'http:weather', type: 'http', cheapest: { ...providers[0] }, providers };
}

beforeEach(() => {
	clearLiveness();
	calls.length = 0;
	responder = () => ({ status: 402 });
});

describe('classifyStatus', () => {
	it('counts a paywall, success, redirect or 4xx as live and a 5xx or no answer as down', () => {
		for (const s of [402, 200, 301, 404, 405]) expect(classifyStatus(s)).toBe(true);
		for (const s of [500, 502, 503, null]) expect(classifyStatus(s)).toBe(false);
	});
});

describe('withLiveness', () => {
	it('returns at once with unknown verdicts and probes in the background, cheapest first', async () => {
		const [o] = withLiveness([opportunity()]);
		expect(o.providers.map((p) => p.live)).toEqual([null, null, null]);
		// Unknown is not down: the pay target stays the cheapest listing.
		expect(o.payTarget).toMatchObject({ resource: CHEAP, isCheapest: true, live: null });

		await probesIdle();
		expect(calls[0].url).toBe(CHEAP);
		expect(new Set(calls.map((c) => c.url))).toEqual(new Set([CHEAP, MID, DEAR]));
	});

	it('never pays, posts or sends a body while probing', async () => {
		withLiveness([opportunity()]);
		await probesIdle();
		for (const c of calls) {
			expect(['HEAD', 'GET']).toContain(c.method);
			expect(c.body).toBeUndefined();
			const names = Object.keys(c.headers || {}).map((h) => h.toLowerCase());
			expect(names).not.toContain('x-payment');
			expect(names).not.toContain('payment-signature');
		}
	});

	it('points Pay cheapest at the cheapest listing that answers when the cheapest is down', async () => {
		responder = (url) => (url === CHEAP ? { status: 503 } : { status: 402 });
		withLiveness([opportunity()]);
		await probesIdle();

		const [o] = withLiveness([opportunity()]);
		expect(o.cheapest.live).toBe(false);
		expect(o.providers.map((p) => p.live)).toEqual([false, true, true]);
		expect(o.payTarget).toMatchObject({ resource: MID, isCheapest: false, live: true, priceAtomic: 5_000 });
	});

	it('falls back to the cheapest listing when every listing is down', async () => {
		responder = () => new Error('connect ECONNREFUSED');
		withLiveness([opportunity()]);
		await probesIdle();

		const [o] = withLiveness([opportunity()]);
		expect(o.providers.every((p) => p.live === false)).toBe(true);
		expect(o.payTarget).toMatchObject({ resource: CHEAP, isCheapest: true });
	});

	it('does not mutate the opportunities it is given', () => {
		const input = opportunity();
		const before = JSON.stringify(input);
		withLiveness([input], { probe: false });
		expect(JSON.stringify(input)).toBe(before);
	});
});

describe('probe verdicts', () => {
	it('tries GET when HEAD is refused or dropped', async () => {
		responder = (url, method) => (method === 'HEAD' ? { status: 405 } : { status: 402 });
		requestProbes([CHEAP]);
		await probesIdle();
		expect(calls.map((c) => c.method)).toEqual(['HEAD', 'GET']);
		expect(livenessOf(CHEAP)).toBe(true);

		clearLiveness();
		calls.length = 0;
		responder = (url, method) => (method === 'HEAD' ? new Error('socket hang up') : { status: 200 });
		requestProbes([CHEAP]);
		await probesIdle();
		expect(livenessOf(CHEAP)).toBe(true);
	});

	it('marks a host whose name does not resolve as down, and a private address as unknown', async () => {
		responder = (url) => {
			const e = new SsrfBlockedError('blocked');
			if (url === CHEAP) e.dnsCode = 'ENOTFOUND';
			return e;
		};
		requestProbes([CHEAP, MID]);
		await probesIdle();
		expect(livenessOf(CHEAP)).toBe(false);
		expect(livenessOf(MID)).toBe(null);
	});

	it('probes each URL once per window', async () => {
		requestProbes([CHEAP, CHEAP]);
		await probesIdle();
		requestProbes([CHEAP]);
		await probesIdle();
		expect(calls.length).toBe(1);
	});
});
