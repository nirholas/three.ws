// @vitest-environment jsdom
//
// /forge-spark (pages/forge-spark.html, driven by src/forge-spark.js) is a
// second way into Forge: a sentence goes through the prompt helper, then
// POST /api/forge. It used to skip everything the front door does: a signed-out
// visitor spent a prompt-helper call and then met the API's bare 401 sentence
// with no link and lost the prompt; throttle, daily-limit, outage and failed-job
// refusals showed raw server text; the request carried no x-forge-client id; a
// queued job timed out after 210 seconds; and the stage list claimed FLUX and
// TRELLIS whatever actually ran. These tests drive the real module against the
// page's own markup, stubbing only the network boundary.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { guardTimers, stopTimers, trackTimers } from './helpers/timer-hygiene.js';
import { readFileSync } from 'node:fs';
import { ENTRY_DRAFT_KEYS, saveEntryDraft } from '../src/forge-entry-handoff.js';

const PAGE = readFileSync('pages/forge-spark.html', 'utf8');
const MAIN = PAGE.match(/<main class="spark-main">[\s\S]*?<\/main>/)[0];

const reply = (status, body, headers = {}) => ({
	ok: status >= 200 && status < 300,
	status,
	headers: { get: (k) => headers[k.toLowerCase()] ?? null },
	json: async () => body,
});

let net;
function stubNetwork({ user = null, forge = null, poll = null } = {}) {
	net = { posts: [], postHeaders: [], enhance: 0, polls: 0 };
	global.fetch = vi.fn(async (url, init = {}) => {
		const u = String(url);
		if (u.startsWith('/api/auth/me')) return reply(200, { user });
		if (u === '/api/forge-enhance') {
			net.enhance += 1;
			return reply(200, {
				prompt: 'a worn brass pocket watch, studio lit',
				provider: 'nvidia',
				model: 'nvidia/nemotron',
			});
		}
		if (u === '/api/forge' && init.method === 'POST') {
			net.posts.push(JSON.parse(init.body));
			net.postHeaders.push(init.headers || {});
			return forge
				? forge(net.posts.length)
				: reply(401, {
						error: 'sign_in_required',
						message: 'Sign in to make a 3D model. A three.ws account is free.',
					});
		}
		if (u.startsWith('/api/forge?job=')) {
			net.polls += 1;
			return poll ? poll(net.polls) : reply(200, { status: 'running' });
		}
		return reply(200, {});
	});
}

async function boot() {
	document.body.innerHTML = MAIN;
	vi.resetModules();
	await import('../src/forge-spark.js');
}

const $ = (s) => document.querySelector(s);
const submit = (prompt = 'a worn brass pocket watch') => {
	$('#prompt').value = prompt;
	$('#composer').dispatchEvent(new Event('submit', { cancelable: true }));
};
const errorShown = () =>
	vi.waitFor(() => expect($('#error').hidden).toBe(false), { timeout: 6000 });
const actionHrefs = () =>
	[...document.querySelectorAll('#error-actions a')].map((a) => a.getAttribute('href'));

beforeEach(() => {
	localStorage.clear();
	window.history.replaceState(null, '', '/forge-spark');
	trackTimers();
});
afterEach(() => {
	document.body.innerHTML = '';
	vi.useRealTimers();
	stopTimers();
});

describe('/forge-spark, signed out', () => {
	it('asks for an account with links back here, before the prompt helper or a generation runs', async () => {
		stubNetwork();
		await boot();
		submit();
		await errorShown();
		expect($('#error-title').textContent).toBe('Sign in to make a 3D model');
		expect(actionHrefs()).toEqual([
			'/login?next=%2Fforge-spark',
			'/register?next=%2Fforge-spark',
		]);
		expect(net.enhance).toBe(0);
		expect(net.posts).toHaveLength(0);
		expect($('#retry').hidden).toBe(true);
	});

	it('parks the prompt when the visitor follows the sign-in link', async () => {
		stubNetwork();
		await boot();
		submit('a glazed ceramic teapot');
		await errorShown();
		document
			.querySelector('#error-actions a')
			.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		expect(JSON.parse(localStorage.getItem(ENTRY_DRAFT_KEYS.spark))).toMatchObject({
			prompt: 'a glazed ceramic teapot',
		});
	});

	it('restores the parked prompt after sign-in, ready to send, once', async () => {
		saveEntryDraft(localStorage, 'spark', { prompt: 'a vintage film camera' });
		stubNetwork({ user: { id: 'u1' } });
		await boot();
		await vi.waitFor(() => expect($('#prompt').value).toBe('a vintage film camera'));
		expect($('#refined').textContent).toBe(
			'Welcome back. Your prompt is back: press Generate 3D model when you are ready.',
		);
		expect(localStorage.getItem(ENTRY_DRAFT_KEYS.spark)).toBeNull();
		expect(net.posts).toHaveLength(0);
	});

	it('names an expired session instead of a bare refusal', async () => {
		stubNetwork({ user: { id: 'u1' } });
		await boot();
		submit();
		await errorShown();
		expect($('#error-title').textContent).toBe('Your session ended');
		expect(actionHrefs()).toEqual(['/login?next=%2Fforge-spark']);
	});
});

describe('/forge-spark, signed in', () => {
	it('sends the anonymous Forge client id with the generation request', async () => {
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				reply(200, {
					status: 'done',
					glb_url: 'https://three.ws/cdn/m.glb',
					backend: 'trellis_selfhost',
				}),
		});
		await boot();
		submit();
		await vi.waitFor(() => expect(net.posts).toHaveLength(1));
		expect(net.postHeaders[0]['x-forge-client']).toMatch(/^[\w-]{8,}$/);
		expect(net.postHeaders[0]['x-forge-client']).toBe(localStorage.getItem('forge:cid'));
	});

	it('shows the /forge throttle copy with a live countdown', async () => {
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				reply(
					429,
					{ error: 'rate_limited', message: 'rate limited', retry_after: 40 },
					{ 'retry-after': '40' },
				),
		});
		await boot();
		submit();
		await errorShown();
		expect($('#error-title').textContent).toBe('Slow down for a moment');
		expect($('#retry').disabled).toBe(true);
		expect($('#retry').textContent).toMatch(/40s/);
	});

	it('shows when the daily limit resets', async () => {
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				reply(429, {
					error: 'daily_limit_reached',
					message: 'limit',
					limit: 10,
					reset_at: '2026-12-08T00:00:00.000Z',
					retry_after: 3600,
				}),
		});
		await boot();
		submit();
		await errorShown();
		expect($('#error-title').textContent).toBe('Daily limit reached');
		expect($('#error-text').textContent).toMatch(/00:00 UTC/);
	});

	it('hands an outage off to /forge with the prompt kept', async () => {
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				reply(503, { error: 'free_lane_unavailable', message: 'busy', retry_after: 30 }),
		});
		await boot();
		submit('a potted monstera plant');
		await errorShown();
		expect($('#error-title').textContent).toBe('The free engines are busy');
		expect(actionHrefs()).toContain('/forge?prompt=a+potted+monstera+plant');
	});

	it('never shows a failed job raw provider sentence', async () => {
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				reply(202, { job_id: 'j1', status: 'queued', backend: 'trellis_selfhost' }),
			poll: () =>
				reply(200, {
					status: 'failed',
					error: 'CUDA out of memory at /opt/worker/trellis.py:214',
				}),
		});
		await boot();
		submit();
		await errorShown();
		expect($('#error-text').textContent).not.toMatch(/CUDA|trellis\.py/);
		expect($('#error-title').textContent.length).toBeGreaterThan(0);
	});

	it('names the models that actually ran', async () => {
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				reply(200, {
					status: 'done',
					glb_url: 'https://three.ws/cdn/m.glb',
					backend: 'trellis_selfhost',
					text_to_image_model: 'vertex-ai/imagen-4.0-fast-generate-001',
				}),
		});
		await boot();
		submit();
		await vi.waitFor(() => expect($('#actions').hidden).toBe(false));
		expect($('[data-stage="flux"] .who').textContent).toBe('Imagen');
		expect($('[data-stage="trellis"] .who').textContent).toBe('TRELLIS');
	});

	it('does not claim a reference image when the engine read the text directly', async () => {
		// The hosted NVIDIA TRELLIS lane (first for text on production, with
		// FORGE_HOSTED_FIRST) builds the mesh from the prompt; no image is painted
		// and the response carries no text_to_image_model.
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				reply(200, {
					status: 'done',
					glb_url: 'https://three.ws/cdn/m.glb',
					backend: 'nvidia',
				}),
		});
		await boot();
		submit();
		await vi.waitFor(() => expect($('#actions').hidden).toBe(false));
		const flux = $('[data-stage="flux"]');
		expect(flux.dataset.state).toBe('skipped');
		expect(flux.querySelector('.state').textContent).toBe('not needed');
		expect(flux.textContent).not.toMatch(/FLUX|paints a reference/);
		expect($('[data-stage="trellis"]').dataset.state).toBe('done');

		// The next run on an image-intermediate lane puts the painter back.
		global.fetch.mockClear();
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				reply(200, {
					status: 'done',
					glb_url: 'https://three.ws/cdn/m2.glb',
					backend: 'trellis_selfhost',
					text_to_image_model: 'pollinations/flux',
				}),
		});
		submit('a second prompt');
		await vi.waitFor(() => expect($('[data-stage="flux"]').dataset.state).toBe('done'));
		expect($('[data-stage="flux"] .who').textContent).toBe('FLUX');
		expect($('[data-stage="flux"] .does').textContent).toBe('paints a reference image');
	});

	it('does not say it is painting before the server says what runs', async () => {
		let release;
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				new Promise((r) => {
					release = () =>
						r(
							reply(200, {
								status: 'done',
								glb_url: 'https://three.ws/cdn/m.glb',
								backend: 'nvidia',
							}),
						);
				}),
		});
		await boot();
		submit();
		await vi.waitFor(() => expect(net.posts).toHaveLength(1));
		expect($('#viewer-status-text').textContent).not.toMatch(/Painting/);
		expect($('[data-stage="flux"] .state').textContent).not.toBe('painting');
		release();
		await vi.waitFor(() => expect($('#actions').hidden).toBe(false));
	});

	it('waits out a long queue instead of timing out at 210 seconds', async () => {
		vi.useFakeTimers({
			toFake: [
				'setTimeout',
				'clearTimeout',
				'setInterval',
				'clearInterval',
				'Date',
				'performance',
			],
		});
		const queuedUntil = 120; // polls, about five minutes at 2.5s
		stubNetwork({
			user: { id: 'u1' },
			forge: () =>
				reply(202, { job_id: 'j1', status: 'queued', backend: 'trellis_selfhost' }),
			poll: (n) =>
				n < queuedUntil
					? reply(200, { status: 'queued', queue_position: 3 })
					: reply(200, { status: 'done', glb_url: 'https://three.ws/cdn/m.glb' }),
		});
		await boot();
		submit();
		for (let i = 0; i < queuedUntil + 10 && $('#actions').hidden; i++) {
			await vi.advanceTimersByTimeAsync(2600);
		}
		expect($('#error').hidden).toBe(true);
		expect($('#actions').hidden).toBe(false);
	});
});

guardTimers('forge-spark');
