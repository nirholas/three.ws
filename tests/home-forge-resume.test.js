// @vitest-environment jsdom
//
// The homepage Forge (src/home-forge.js) forgot a generation the moment the page
// reloaded. Measured on 2026-12-08: a signed-in run from the homepage chamber
// reloaded 25 s into its POST, the chamber came back at "Nothing forged yet",
// and the model (creation 15b2e684) finished on the server unseen. Its own
// "Lost the connection" copy told the visitor to reload to pick it back up,
// which threw the job away. /forge and Studio keep a record of the one run in
// flight (src/forge-inflight.js); these tests hold the homepage to the same
// promise, driving the real module against the real chamber markup and
// stubbing only the network boundary.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { guardTimers, stopTimers, trackTimers } from './helpers/timer-hygiene.js';
import { readFileSync } from 'node:fs';
import { HOME_INFLIGHT_KEY } from '../src/forge-inflight.js';

vi.mock('../src/three-access.js', () => ({
	getAccess: vi.fn(async () => ({ access: { eligible: false, feature: 'forge.high' }, tier: { level: 0 } })),
	getTierPass: vi.fn(async () => null),
	attachTierPass: vi.fn((h) => h),
	primeTierPass: vi.fn(),
}));
vi.mock('../src/shared/model-viewer-loader.js', () => ({ ensureModelViewer: vi.fn(async () => undefined) }));

const HOME = readFileSync('pages/home.html', 'utf8');
const HERO = HOME.match(/<form class="hero-forge" id="hero-forge-form"[\s\S]*?<\/form>/)[0];
const CHAMBER = HOME.match(/<section class="block" id="home-forge">[\s\S]*?\n<\/section>/)[0];

const CATALOG = {
	paths: ['image'],
	default_tier: 'standard',
	tiers: [
		{ id: 'draft', label: 'Draft', blurb: 'Fast', price_usdc: '0.00' },
		{ id: 'standard', label: 'Standard', blurb: 'Balanced', price_usdc: '0.00' },
		{ id: 'high', label: 'High', blurb: 'Best', price_usdc: '0.50' },
	],
	backends: [
		{ id: 'trellis_selfhost', label: 'TRELLIS', paths: ['image'], byok: null, free: true, configured: true, blurb: 'Free' },
	],
};

const GLB = 'https://three.ws/cdn/forge/test/c1.glb';
const reply = (status, body, headers = {}) => ({
	ok: status >= 200 && status < 300,
	status,
	headers: { get: (k) => headers[k.toLowerCase()] ?? null },
	json: async () => body,
});

let net;
function stubNetwork({ user = { id: 'u1' }, forge, job } = {}) {
	net = { posts: [], keys: [], jobCalls: [] };
	global.fetch = vi.fn(async (url, init = {}) => {
		const u = String(url);
		if (u.startsWith('/api/auth/me')) return reply(200, { user });
		if (u.includes('catalog=1')) return reply(200, CATALOG);
		if (u.includes('health=1')) return reply(200, { backends: {} });
		if (u === '/api/forge' && init.method === 'POST') {
			net.posts.push(JSON.parse(init.body));
			net.keys.push(init.headers?.['idempotency-key'] ?? null);
			return forge ? forge(net.posts.length) : reply(200, { status: 'queued', job_id: 'j1', creation_id: 'c1' });
		}
		if (u.startsWith('/api/forge?job=')) {
			net.jobCalls.push(u);
			return job ? job(net.jobCalls.length) : reply(200, { status: 'done', glb_url: GLB, creation_id: 'c1' });
		}
		return reply(200, {});
	});
}

async function boot() {
	document.body.innerHTML = `${HERO}${CHAMBER}`;
	vi.resetModules();
	await import('../src/home-forge.js');
	await vi.waitFor(() => expect(document.querySelector('[data-hf-tier] button')).toBeTruthy());
}

const $ = (s) => document.querySelector(s);
const chamberState = () => $('[data-hf-chamber]').dataset.hfState;
const record = () => JSON.parse(localStorage.getItem(HOME_INFLIGHT_KEY) || 'null');
const BODY = { prompt: 'a weathered copper rain gauge', aspect_ratio: '1:1', path: 'image', tier: 'standard', director: true };

beforeEach(() => {
	localStorage.clear();
	window.history.replaceState(null, '', '/');
	Element.prototype.scrollIntoView = vi.fn();
	trackTimers();
});
afterEach(() => {
	document.body.innerHTML = '';
	vi.useRealTimers();
	stopTimers();
});

describe('homepage Forge keeps a run through a reload', () => {
	it('writes the request down before the POST and sends it under that key', async () => {
		stubNetwork({ forge: () => new Promise(() => {}) });
		await boot();
		$('[data-hf-prompt]').value = BODY.prompt;
		$('[data-hf-form]').dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(net.posts).toHaveLength(1));
		const rec = record();
		expect(rec).toMatchObject({ phase: 'submitting', body: { prompt: BODY.prompt, tier: 'standard' } });
		expect(rec.key).toBeTruthy();
		expect(net.keys[0]).toBe(rec.key);
	});

	it('a reload while the POST was open resends the same request under the same key and shows the model', async () => {
		localStorage.setItem(
			HOME_INFLIGHT_KEY,
			JSON.stringify({ phase: 'submitting', key: 'home-key-1', body: BODY, label: BODY.prompt, jobId: null, startedAt: Date.now() - 25_000 }),
		);
		stubNetwork();
		await boot();
		await vi.waitFor(() => expect(chamberState()).toBe('result'), { timeout: 6000 });
		expect(net.posts).toEqual([BODY]);
		expect(net.keys).toEqual(['home-key-1']);
		expect($('[data-hf-prompt]').value).toBe(BODY.prompt);
		expect(record()).toBeNull();
	});

	it('a reload after the job started polls that job and sends nothing', async () => {
		localStorage.setItem(
			HOME_INFLIGHT_KEY,
			JSON.stringify({ phase: 'polling', key: 'home-key-2', body: BODY, label: BODY.prompt, jobId: 'j9', creationId: 'c9', startedAt: Date.now() - 60_000 }),
		);
		stubNetwork();
		await boot();
		await vi.waitFor(() => expect(chamberState()).toBe('result'), { timeout: 6000 });
		expect(net.posts).toHaveLength(0);
		expect(net.jobCalls[0]).toBe('/api/forge?job=j9');
		expect(record()).toBeNull();
	});

	it('the elapsed timer counts from when the run started, not from the reload', async () => {
		localStorage.setItem(
			HOME_INFLIGHT_KEY,
			JSON.stringify({ phase: 'polling', key: 'k', body: BODY, label: BODY.prompt, jobId: 'j9', startedAt: Date.now() - 90_000 }),
		);
		stubNetwork({ job: () => reply(200, { status: 'running' }) });
		await boot();
		await vi.waitFor(() => expect(chamberState()).toBe('generating'));
		const shown = parseInt($('[data-hf-elapsed]').textContent, 10);
		expect(shown).toBeGreaterThanOrEqual(90);
		$('[data-hf-cancel]').click();
	});

	it('a failed job lets the record go', async () => {
		localStorage.setItem(
			HOME_INFLIGHT_KEY,
			JSON.stringify({ phase: 'polling', key: 'k', body: BODY, label: BODY.prompt, jobId: 'j9', startedAt: Date.now() - 30_000 }),
		);
		stubNetwork({ job: () => reply(200, { status: 'failed', error: 'The 3D engine could not finish this model.' }) });
		await boot();
		await vi.waitFor(() => expect(chamberState()).toBe('error'), { timeout: 6000 });
		expect($('[data-hf-error-message]').textContent).toBe('The 3D engine could not finish this model.');
		expect(record()).toBeNull();
	});

	it('Cancel stops watching and forgets the run', async () => {
		localStorage.setItem(
			HOME_INFLIGHT_KEY,
			JSON.stringify({ phase: 'polling', key: 'k', body: BODY, label: BODY.prompt, jobId: 'j9', startedAt: Date.now() - 30_000 }),
		);
		stubNetwork({ job: () => reply(200, { status: 'running' }) });
		await boot();
		await vi.waitFor(() => expect(chamberState()).toBe('generating'));
		$('[data-hf-cancel]').click();
		expect(chamberState()).toBe('idle');
		expect(record()).toBeNull();
	});

	it('a signed-out visitor with a saved run is neither polled nor resent', async () => {
		localStorage.setItem(
			HOME_INFLIGHT_KEY,
			JSON.stringify({ phase: 'polling', key: 'k', body: BODY, label: BODY.prompt, jobId: 'j9', startedAt: Date.now() - 30_000 }),
		);
		stubNetwork({ user: null });
		await boot();
		await new Promise((r) => setTimeout(r, 300));
		expect(net.posts).toHaveLength(0);
		expect(net.jobCalls).toHaveLength(0);
		expect(chamberState()).toBe('idle');
	});

	it('Try again after a lost connection joins the first request instead of starting a second', async () => {
		stubNetwork({
			forge: (n) => {
				if (n === 1) throw new TypeError('Failed to fetch');
				return reply(200, { status: 'queued', job_id: 'j1', creation_id: 'c1' });
			},
		});
		await boot();
		$('[data-hf-prompt]').value = BODY.prompt;
		$('[data-hf-form]').dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(chamberState()).toBe('error'));
		expect($('[data-hf-error] h3').textContent).toBe('Connection lost');
		expect(record()).toMatchObject({ phase: 'submitting' });
		$('[data-hf-retry]').click();
		await vi.waitFor(() => expect(chamberState()).toBe('result'), { timeout: 6000 });
		expect(net.posts).toHaveLength(2);
		expect(net.keys[1]).toBe(net.keys[0]);
		expect(record()).toBeNull();
	});
});

guardTimers('homepage Forge resume');
