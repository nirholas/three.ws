// @vitest-environment jsdom
//
// The "3D generation" panel on /dashboard and /dashboard/billing
// (src/dashboard-next/components/generation-usage.js), for each answer
// GET /api/forge/usage can give.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const three = vi.hoisted(() => ({ level: 0, getTierPass: null }));
vi.mock('../src/three-access.js', () => ({
	getAccess: vi.fn(async () => ({ tier: { level: three.level } })),
	getTierPass: () => three.getTierPass(),
	attachTierPass: (h) => ({ ...h, 'x-three-tier-pass': 'signed' }),
}));

const { getAccess } = await import('../src/three-access.js');
const { mountGenerationUsage } = await import('../src/dashboard-next/components/generation-usage.js');

const NONE = { window_days: 7, finished: 0, running: 0, failed: 0, last_at: null };
const ok = (body) => ({ ok: true, json: async () => body });

let host;
let stop;
let usage;
let requests;

beforeEach(() => {
	three.level = 0;
	three.getTierPass = vi.fn(async () => ({ pass: 'signed' }));
	getAccess.mockClear();
	requests = [];
	host = document.body.appendChild(document.createElement('div'));
	vi.stubGlobal('fetch', async (url, init) => {
		if (url.startsWith('/api/forge?status')) return ok({ state: 'healthy', code: 'ready' });
		requests.push(init.headers);
		return usage(init.headers);
	});
});
afterEach(() => {
	stop?.();
	host.remove();
	vi.unstubAllGlobals();
});

const mount = async () => {
	stop = mountGenerationUsage(host);
	await vi.waitFor(() => {
		if (host.querySelector('[aria-busy]') || !host.textContent.includes('Free generation is up')) throw new Error('loading');
	});
	return host.textContent.replace(/\s+/g, ' ');
};

describe('generation usage panel', () => {
	it('shows a user with no usage a full allowance and where to start', async () => {
		usage = () => ok({ free: { limit: 60, remaining: 60 }, recent: NONE });
		const text = await mount();
		expect(text).toContain('60 of 60');
		expect(text).toContain('No generations in the last 7 days.');
		expect(host.querySelector('.gu-note a').getAttribute('href')).toBe('/forge');
		expect(host.querySelector('.gu-fill').style.width).toBe('100%');
	});

	it('sums up the week and only names what happened', async () => {
		usage = () => ok({ free: { limit: 60, remaining: 47 }, recent: { ...NONE, finished: 1, failed: 2, last_at: new Date().toISOString() } });
		const text = await mount();
		expect(text).toContain('Last 7 days: 1 model made, 2 failed.');
		expect(text).not.toContain('running');
		expect(host.querySelector('[role="meter"]').getAttribute('aria-valuenow')).toBe('47');
	});

	it('says when the hour is used up', async () => {
		usage = () => ok({ free: { limit: 60, remaining: 0 }, recent: NONE });
		expect(await mount()).toContain('More open up within the hour.');
	});

	it('says one half is unknown without inventing a number for it', async () => {
		usage = () => ok({ free: null, recent: NONE });
		expect(await mount()).toContain('Your free allowance could not be read');
		expect(host.querySelector('[role="meter"]')).toBeNull();
	});

	it('keeps the generation status when usage fails, and retries', async () => {
		usage = () => ({ ok: false, status: 500 });
		expect(await mount()).toContain('Your usage could not be loaded.');
		usage = () => ok({ free: { limit: 60, remaining: 59 }, recent: NONE });
		host.querySelector('[data-gu-retry]').click();
		await vi.waitFor(() => expect(host.textContent).toMatch(/59\s*of 60/));
	});

	it('never asks for a holder pass for someone who holds nothing', async () => {
		usage = () => ok({ free: { limit: 60, remaining: 60 }, recent: NONE });
		await mount();
		await vi.waitFor(() => expect(getAccess).toHaveBeenCalled());
		await getAccess.mock.results[0].value;
		await new Promise((r) => setTimeout(r, 0));
		expect(three.getTierPass).not.toHaveBeenCalled();
		expect(requests).toHaveLength(1);
	});

	it("shows a holder the ceiling their pass earns them", async () => {
		three.level = 1;
		usage = (h) => ok({ free: h['x-three-tier-pass'] ? { limit: 120, remaining: 120 } : { limit: 60, remaining: 60 }, recent: NONE });
		await mount();
		await vi.waitFor(() => expect(host.textContent).toMatch(/120\s*of 120/));
		expect(requests).toHaveLength(2);
	});
});
