// @vitest-environment jsdom
//
// The homepage Forge (src/home-forge.js) is the first Forge many visitors see.
// Making a model needs a free account (api/forge.js answers 401
// sign_in_required), and the homepage used to show that refusal as a bare
// sentence with a "Try again" button and no link, so a signed-out visitor's
// first prompt simply died. These tests drive the real module against the real
// chamber markup from pages/home.html, stubbing only the network boundary.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { guardTimers, stopTimers, trackTimers } from './helpers/timer-hygiene.js';
import { readFileSync } from 'node:fs';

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
		{ id: 'high', label: 'High', blurb: '200k poly', price_usdc: '0.50' },
	],
	backends: [
		{ id: 'trellis_selfhost', label: 'TRELLIS', paths: ['image'], byok: null, free: true, configured: true, blurb: 'Free' },
	],
};

let net;
function stubNetwork({ user = null, forge = null } = {}) {
	net = { posts: [], calls: [] };
	global.fetch = vi.fn(async (url, init = {}) => {
		const u = String(url);
		net.calls.push(u);
		const reply = (status, body, headers = {}) => ({
			ok: status >= 200 && status < 300,
			status,
			headers: { get: (k) => headers[k.toLowerCase()] ?? null },
			json: async () => body,
		});
		if (u.startsWith('/api/auth/me')) return reply(200, { user });
		if (u.includes('catalog=1')) return reply(200, CATALOG);
		if (u.includes('health=1')) return reply(200, { backends: {} });
		if (u === '/api/forge' && init.method === 'POST') {
			net.posts.push(JSON.parse(init.body));
			return forge ? forge(net.posts.length) : reply(401, { error: 'sign_in_required', message: 'Sign in to make a 3D model. A three.ws account is free.' });
		}
		if (u.startsWith('/api/forge?job=')) return reply(200, { status: 'failed', error: 'The 3D engine could not finish this model.' });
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

describe('homepage Forge, signed out', () => {
	it('asks for an account with real links back here, before any generation request', async () => {
		stubNetwork();
		await boot();
		$('#hero-forge-input').value = 'a brass compass, weathered';
		$('#hero-forge-form').dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(chamberState()).toBe('error'));
		expect(net.posts).toHaveLength(0);
		const links = [...document.querySelectorAll('[data-hf-error] a')].map((a) => a.getAttribute('href'));
		expect(links).toContain('/login?next=%2F%23home-forge');
		expect(links).toContain('/register?next=%2F%23home-forge');
		expect($('[data-hf-error] h3').textContent).toMatch(/sign in/i);
		expect($('[data-hf-retry]').hidden).toBe(true);
	});

	it('keeps the prompt and chosen options when the visitor follows the sign-in link', async () => {
		stubNetwork();
		await boot();
		$('[data-hf-tier] button[data-tier="draft"]').click();
		$('[data-hf-prompt]').value = 'a low-poly red fox, sitting';
		$('[data-hf-form]').dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(chamberState()).toBe('error'));
		const link = document.querySelector('[data-hf-error] a[href^="/login"]');
		link.addEventListener('click', (e) => e.preventDefault());
		link.click();
		const saved = JSON.parse(localStorage.getItem('forge:home:sign-in-draft'));
		expect(saved).toMatchObject({ prompt: 'a low-poly red fox, sitting', tier: 'draft' });
	});

	it('closes Options when it asks for sign-in, so the open panel cannot cover the links', async () => {
		// The dock (with the panel open, up to 340px tall) sits above the state
		// layer. Seen in Chromium on 2026-12-08: a visitor who picked a tier and
		// then pressed Forge got the sign-in ask under the panel, its Sign in link
		// unclickable.
		stubNetwork();
		await boot();
		$('[data-hf-opts]').click();
		expect($('[data-hf-panel]').hidden).toBe(false);
		$('[data-hf-tier] button[data-tier="draft"]').click();
		$('[data-hf-prompt]').value = 'a brass ship compass';
		$('[data-hf-form]').dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(chamberState()).toBe('error'));
		expect($('[data-hf-panel]').hidden).toBe(true);
		expect($('[data-hf-opts]').getAttribute('aria-expanded')).toBe('false');
		expect($('[data-hf-opts]').classList.contains('is-open')).toBe(false);
		// The choice is kept, only the panel folds away.
		expect($('[data-hf-tier] button[data-tier="draft"]').getAttribute('aria-pressed')).toBe('true');
	});

	it('restores the prompt and options on return, ready to send and not sent', async () => {
		localStorage.setItem(
			'forge:home:sign-in-draft',
			JSON.stringify({ prompt: 'a glazed ceramic teapot', tier: 'draft', engineId: 'trellis_selfhost', aspect: '4:3', savedAt: Date.now() }),
		);
		stubNetwork({ user: { id: 'u1' } });
		await boot();
		await vi.waitFor(() => expect($('[data-hf-prompt]').value).toBe('a glazed ceramic teapot'));
		expect($('#hero-forge-input').value).toBe('a glazed ceramic teapot');
		await vi.waitFor(() =>
			expect($('[data-hf-tier] button[data-tier="draft"]').getAttribute('aria-pressed')).toBe('true'),
		);
		expect($('[data-hf-engine] button[data-engine="trellis_selfhost"]').getAttribute('aria-pressed')).toBe('true');
		expect($('[data-hf-aspect] button[data-aspect="4:3"]').getAttribute('aria-pressed')).toBe('true');
		expect(document.body.textContent).toMatch(/Welcome back\. Your prompt and settings are back/);
		expect(localStorage.getItem('forge:home:sign-in-draft')).toBeNull();
		expect(net.posts).toHaveLength(0);
		expect(chamberState()).toBe('idle');
	});

	it('says the session ended when a signed-in visitor is refused mid-visit', async () => {
		stubNetwork({ user: { id: 'u1' } });
		await boot();
		$('[data-hf-prompt]').value = 'a vintage film camera';
		$('[data-hf-form]').dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(chamberState()).toBe('error'));
		expect(net.posts).toHaveLength(1);
		expect($('[data-hf-error]').textContent).toMatch(/session ended/i);
		expect(document.querySelector('[data-hf-error] a[href^="/login"]')).toBeTruthy();
	});
});

describe('homepage Forge says what the main page says', () => {
	const reply = (status, body, headers = {}) => ({
		ok: status >= 200 && status < 300,
		status,
		headers: { get: (k) => headers[k.toLowerCase()] ?? null },
		json: async () => body,
	});

	// A failed job surfaces on the first status poll, 2.5 s after the POST.
	async function submitWith(forge, { timeout = 1000 } = {}) {
		stubNetwork({ user: { id: 'u1' }, forge });
		await boot();
		$('[data-hf-prompt]').value = 'a sci-fi combat helmet';
		$('[data-hf-form]').dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(chamberState()).toBe('error'), { timeout });
	}

	it('a throttle shows the shared copy and holds Try again until the stated wait is over', async () => {
		await submitWith(() => reply(429, { error: 'rate_limited', retry_after: 40, message: 'raw server text' }));
		expect($('[data-hf-error] h3').textContent).toBe('Slow down for a moment');
		expect($('[data-hf-error-message]').textContent).toMatch(/Wait about 40 seconds/);
		expect($('[data-hf-retry]').disabled).toBe(true);
		expect($('[data-hf-retry]').textContent).toMatch(/40s/);
	});

	it('a daily limit says when it resets', async () => {
		await submitWith(() => reply(429, { error: 'daily_limit_reached', retry_after: 3600, reset_at: '2026-12-08T00:00:00Z' }));
		expect($('[data-hf-error] h3').textContent).toBe('Daily limit reached');
		expect($('[data-hf-error-message]').textContent).toMatch(/resets at 00:00 UTC/);
	});

	it('an outage says so and offers the full Forge with the prompt carried over', async () => {
		await submitWith(() => reply(503, { error: 'free_lane_unavailable', retry_after: 30 }));
		expect($('[data-hf-error] h3').textContent).toBe('The free engines are busy');
		// /forge?..., not the /forge-local on-device offer the same panel can carry.
		const handoff = document.querySelector('[data-hf-error] a[href^="/forge?"]');
		expect(handoff.getAttribute('href')).toBe('/forge?prompt=a+sci-fi+combat+helmet');
	});

	it('a place in the waiting line hands off to /forge, which can hold it', async () => {
		await submitWith(() => reply(429, { error: 'forge_queued', position: 3, ahead: 2, depth: 4, eta_seconds: 90, check_again_seconds: 10 }));
		expect($('[data-hf-error] h3').textContent).toBe('You are in line');
		// /forge?..., not the /forge-local on-device offer the same panel can carry.
		const handoff = document.querySelector('[data-hf-error] a[href^="/forge?"]');
		expect(handoff.getAttribute('href')).toBe('/forge?prompt=a+sci-fi+combat+helmet');
		expect(handoff.textContent).toMatch(/hold your place/i);
	});

	it('an outage with Options open folds the panel so the hand-off link is reachable', async () => {
		stubNetwork({ user: { id: 'u1' }, forge: () => reply(503, { error: 'free_lane_unavailable', retry_after: 30 }) });
		await boot();
		$('[data-hf-opts]').click();
		$('[data-hf-prompt]').value = 'a sci-fi combat helmet';
		$('[data-hf-form]').dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(chamberState()).toBe('error'));
		expect($('[data-hf-panel]').hidden).toBe(true);
		expect($('[data-hf-opts]').getAttribute('aria-expanded')).toBe('false');
	});

	it('a failed job shows the masked sentence, never a raw provider error', async () => {
		await submitWith(() => reply(200, { status: 'queued', job_id: 'job-1' }), { timeout: 6000 });
		expect($('[data-hf-error-message]').textContent).toBe('The 3D engine could not finish this model.');
		expect($('[data-hf-retry]').hidden).toBe(false);
	});
});

// src/home-forge.js runs page-lifetime timers (the hero placeholder rotation
// every 3.2 s, toast and countdown timers), and every boot() imports a fresh
// copy. Left running they outlived jsdom, one fired after the file's teardown,
// read `document`, and Vitest failed a run in which every test passed.
guardTimers('homepage Forge');
