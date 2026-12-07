// The /forge-nim page: what it tells a visitor has to match what the API does.
//
//   - The quality labels name the sampling steps the API really sends.
//   - The wait is honest: the NIM answers once, so the page shows a real elapsed
//     timer and says there is no partial progress, instead of cycling invented
//     stage names on a clock.
//   - A deployment with no NIM explains what the demo shows when one is
//     connected and points to /forge.
//   - Every failure the API can answer becomes a plain title, message and, for
//     busy / rate-limited / timed-out answers, a cooldown that holds the retry.
//   - The older /nim-forge page is folded into this one: its address redirects
//     here and it is gone from the page index.

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { JSDOM } from 'jsdom';
import { nimFailure, isGlbBytes, formatCountdown } from '../src/forge-nim-failure.js';

const ROOT = resolve(import.meta.dirname, '..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');
const PAGE = read('pages/forge-nim.html');
const doc = new JSDOM(PAGE).window.document;

vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'creator-test-user' }),
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { forgeNim: async () => ({ success: true }) },
	clientIp: () => '127.0.0.1',
}));

const ORIGINAL_FETCH = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

let handler;
beforeAll(async () => {
	process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
	handler = (await import('../api/forge-nim.js')).default;
});

// The steps /api/forge-nim puts on the wire for a tier, read from the request
// the NIM actually receives.
async function stepsSentFor(tier) {
	let sent = null;
	globalThis.fetch = vi.fn(async (_u, init) => {
		sent = JSON.parse(init.body);
		return new Response('busy', { status: 503 });
	});
	const raw = JSON.stringify({ mode: 'text', prompt: 'a brass pocket watch', tier });
	const req = Readable.from([Buffer.from(raw)]);
	Object.assign(req, { method: 'POST', url: '/api/forge-nim', headers: { host: 'x', 'content-type': 'application/json' } });
	const res = { statusCode: 200, _h: {}, setHeader(k, v) { this._h[k] = v; }, getHeader(k) { return this._h[k]; }, end() {} };
	await handler(req, res);
	return sent.ss_sampling_steps;
}

describe('/forge-nim copy matches the API', () => {
	it('each quality button names the sampling steps the API sends for it', async () => {
		const buttons = [...doc.querySelectorAll('.tier button[data-tier]')];
		expect(buttons.map((b) => b.dataset.tier)).toEqual(['draft', 'high']);
		for (const b of buttons) {
			const labelled = Number(b.textContent.match(/(\d+)\s*steps/)?.[1]);
			expect(labelled, b.dataset.tier).toBe(await stepsSentFor(b.dataset.tier));
		}
	});

	it('the translated labels carry the same step counts as the page', () => {
		const en = JSON.parse(read('public/locales/en.json'));
		for (const b of doc.querySelectorAll('.tier button[data-tier]')) {
			const value = b.dataset.i18n.split('.').reduce((o, k) => o?.[k], en);
			expect(value, b.dataset.i18n).toBe(b.textContent.trim());
		}
	});

	it('shows no invented progress: no stage names cycling on a timer', () => {
		for (const fake of ['sparse structure sampling', 'structured latent sampling', 'baking texture', 'encoding GLB']) {
			expect(PAGE).not.toContain(fake);
		}
		expect(PAGE).not.toMatch(/stepTimer/);
		const wait = doc.getElementById('loading-steps').textContent.replace(/\s+/g, ' ');
		expect(wait).toMatch(/no partial progress/i);
		expect(wait).toMatch(/2 minutes/);
	});

	it('with no NIM wired, says what the demo shows when one is connected and links to /forge', () => {
		const card = doc.getElementById('state-unconfigured');
		expect(card.querySelector('#unconfigured-connected')?.textContent).toMatch(/when a NIM is connected/i);
		expect(card.querySelector('a[href="/forge"]')).not.toBeNull();
	});

	it('names the container correctly (Microsoft TRELLIS, served as an NVIDIA NIM)', () => {
		expect(PAGE).toContain('nvcr.io/nim/microsoft/trellis');
		expect(PAGE).not.toMatch(/NVIDIA TRELLIS/);
	});

	it('writes no em or en dash in the page', () => {
		expect(PAGE).not.toMatch(/[\u2013\u2014]/);
	});
});

describe('nimFailure: every API answer becomes a plain message and, where it applies, a cooldown', () => {
	it('busy NIM: holds the retry for the wait the API states', () => {
		const f = nimFailure({
			status: 503,
			body: { error: 'nim_busy', error_description: 'The NIM is busy with other work right now. Try again in 45 seconds.', retry_after: 45 },
		});
		expect(f.title).toMatch(/busy/i);
		expect(f.message).toContain('45 seconds');
		expect(f.waitSeconds).toBe(45);
	});

	it('falls back to the Retry-After header when the body has no wait', () => {
		expect(nimFailure({ status: 503, body: { error: 'nim_busy' }, retryAfter: '12' }).waitSeconds).toBe(12);
	});

	it('own rate limit: holds the retry and says so', () => {
		const f = nimFailure({ status: 429, body: { error: 'rate_limited', error_description: 'x', retry_after: 900 } });
		expect(f.title).toMatch(/limit/i);
		expect(f.waitSeconds).toBe(900);
	});

	it('timeout: holds the retry', () => {
		const f = nimFailure({ status: 504, body: { error: 'nim_timeout', error_description: 'slow', retry_after: 20 } });
		expect(f.title).toMatch(/too long|time/i);
		expect(f.waitSeconds).toBe(20);
	});

	it('no NIM wired: no cooldown, and it says where to go instead', () => {
		const f = nimFailure({ status: 503, body: { error: 'nim_unconfigured', error_description: 'No self-hosted TRELLIS NIM is configured.' } });
		expect(f.waitSeconds).toBe(0);
		expect(f.unconfigured).toBe(true);
	});

	it('signed out: offers sign-in, no cooldown', () => {
		const f = nimFailure({ status: 401, body: { error: 'sign_in_required', message: 'Sign in to make a 3D model.', sign_in_url: '/login' } });
		expect(f.signInUrl).toBe('/login');
		expect(f.waitSeconds).toBe(0);
		expect(f.message).toMatch(/sign in/i);
	});

	it('a raw 500 with no JSON never shows as a bare status code', () => {
		const f = nimFailure({ status: 500, body: {} });
		expect(f.message).not.toMatch(/^500$|internal_error/);
		expect(f.message).toMatch(/\/forge/);
	});

	it('a model that is not a GLB is named as such', () => {
		expect(nimFailure({ status: 502, body: { error: 'nim_bad_artifact', error_description: 'not a GLB' } }).title).toMatch(/model/i);
	});

	it('bounds a wait so a broken header cannot freeze the page', () => {
		expect(nimFailure({ status: 503, body: { error: 'nim_busy', retry_after: 999999 } }).waitSeconds).toBe(3600);
		expect(nimFailure({ status: 503, body: { error: 'nim_busy', retry_after: -5 } }).waitSeconds).toBe(20);
	});

	it('counts down in words a visitor reads at a glance', () => {
		expect(formatCountdown(9)).toBe('9s');
		expect(formatCountdown(125)).toBe('2:05');
	});

	it('checks the decoded result is a GLB before the viewer gets it', () => {
		const ok = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
		expect(isGlbBytes(ok)).toBe(true);
		expect(isGlbBytes(new TextEncoder().encode('<html>oops</html>'))).toBe(false);
		expect(isGlbBytes(new Uint8Array(4))).toBe(false);
	});
});

describe('/nim-forge is folded into /forge-nim', () => {
	it('redirects the old address permanently to /forge-nim', () => {
		const routes = JSON.parse(read('vercel.json')).routes;
		// The first route that ends the match, as server/index.mjs walks them:
		// header-only routes marked `continue` let the walk go on.
		const r = routes.find((x) => x.src && !x.continue && new RegExp(`^${x.src}$`).test('/nim-forge'));
		expect(r?.status).toBe(308);
		expect(r?.headers?.Location).toBe('/forge-nim');
		expect(new RegExp(`^${r.src}$`).test('/nim-forge/')).toBe(true);
	});

	it('is gone from the page index, the build inputs and the source tree', () => {
		const paths = [];
		JSON.parse(read('data/pages.json'), (k, v) => {
			if (k === 'path' && typeof v === 'string') paths.push(v);
			return v;
		});
		expect(paths).toContain('/forge-nim');
		expect(paths).not.toContain('/nim-forge');
		expect(read('vite.config.js')).not.toMatch(/pages\/nim-forge\.html/);
		expect(existsSync(resolve(ROOT, 'pages/nim-forge.html'))).toBe(false);
		expect(existsSync(resolve(ROOT, 'src/nim-forge.js'))).toBe(false);
	});
});

describe('/forge-nim builds', () => {
	it('every inline script parses, so the production build does not fail on the page', async () => {
		const { parse } = await import('acorn');
		const scripts = [...doc.querySelectorAll('script:not([src])')].filter(
			(s) => !s.type || s.type === 'module' || s.type === 'text/javascript',
		);
		expect(scripts.length).toBeGreaterThan(0);
		for (const s of scripts) {
			expect(() => parse(s.textContent, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
		}
	});
});
