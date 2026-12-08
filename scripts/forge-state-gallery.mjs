#!/usr/bin/env node
/**
 * forge-state-gallery.mjs: drive /forge into every state it can show, screenshot
 * each one at desktop and phone width, and prove the console stays clean.
 *
 * A page is judged by its worst moment, and most of Forge's moments (throttled,
 * failed, storage down, offline mid-job, a model that will not load) never show
 * up on a happy-path click-through. This script forces each of them without
 * spending a generation: it answers /api/forge inside the browser with the exact
 * response shapes api/forge.js sends (page.route, test instrumentation only, the
 * product code is untouched), and lets every other call reach the real API
 * through the dev server's proxy. The editing tools on the finished model
 * (Stylize, Split into parts, Optimize, Rig) get their own states the same way:
 * each starts from the finished screen, presses the tool's control, and has the
 * tool's endpoint answered with working, done, failed, throttled or a status
 * check that keeps failing.
 *
 * The cookie banner is pre-answered (analytics denied) for every state except
 * the first visit, so it does not cover the stage in the other screenshots.
 *
 * Per state and width it records:
 *   - a screenshot of the stage, scrolled into view
 *   - console errors and warnings, uncaught page errors, failed requests;
 *     on a Vite dev base each forwarded message is traced back to the script
 *     that logged it, so a library's warning is filed as third-party, and an
 *     unhandled rejection whose reason is a DOM Event names the event and the
 *     element that fired it instead of the bare word "Event"
 *   - cumulative layout shift since the page loaded (unexpected jumps only)
 *   - for the states marked `audit`, at the first width only: every visible
 *     control in the composer or stage that no :hover or :focus-visible rule
 *     styles (read from the page's live stylesheets, inline <style> included)
 *
 * Safety: any POST to a generation or editing endpoint that a state did not
 * answer itself is aborted, so a bug in this script can never start a real job
 * or spend the shared editing budget. Nothing is ever paid for.
 *
 * Usage:
 *   npx vite --port 4160 --strictPort &                 # the dev server (any port)
 *   node scripts/forge-state-gallery.mjs                 # every state, 1440 and 390 wide
 *   node scripts/forge-state-gallery.mjs --base http://localhost:4160 --out /tmp/forge-states
 *   node scripts/forge-state-gallery.mjs --base https://three.ws   # the live build
 *   node scripts/forge-state-gallery.mjs --only throttled-account,finished
 *   node scripts/forge-state-gallery.mjs --list          # print the state ids and exit
 *   node scripts/forge-state-gallery.mjs --headed
 *
 * Signed-in states use the QA session in .auth/audit-state.json (refresh it with
 * `npm run audit:web:login`). On a localhost base the session cookie is set on
 * the dev server's host so the dev proxy forwards it to the API.
 *
 * Exit code 0 only when no state produced a console error, a console warning or
 * an uncaught exception from page code, and every state reached its screen.
 * Output: <out>/<state>@<width>.png plus <out>/report.json.
 */

import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUTH_STATE = resolve(ROOT, '.auth/audit-state.json');

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BASE = opt('base', 'http://localhost:4160').replace(/\/+$/, '');
const OUT = resolve(opt('out', join(tmpdir(), 'forge-state-gallery')));
const ONLY = opt('only', '')
	.split(',')
	.map((s) => s.trim())
	.filter(Boolean);
const WIDTHS = opt('widths', '1440,390')
	.split(',')
	.map((n) => Number(n))
	.filter((n) => n > 0);
const HEADED = flag('headed');

// Endpoints that start paid or rate-limited work. A POST to one of these that no
// state answered is aborted (see the header).
const GUARDED_POST = [
	'/api/forge',
	'/api/gpt-forge',
	'/api/forge-stylize',
	'/api/forge-remesh',
	'/api/forge-segment',
	'/api/forge-gameready',
	'/api/forge-iterate',
	'/api/forge-upload',
	'/api/forge-pay',
	'/api/x402',
];

// A real finished model from the public feed, read once at startup.
let FEED_MODEL = null;

// ── Response shapes (mirroring api/forge.js) ────────────────────────────────

const JOB_ID = 'gallery-job-0001';

function queuedSubmit(extra = {}) {
	return {
		job_id: JOB_ID,
		creation_id: null,
		status: 'queued',
		mode: 'text_to_3d',
		path: 'text',
		tier: 'standard',
		backend: 'trellis_selfhost',
		prompt: GALLERY_PROMPT,
		directed_prompt: null,
		reference_image_urls: [],
		cold_start: false,
		eta_seconds: 150,
		...extra,
	};
}

function poll(status, extra = {}) {
	return { status, backend: 'trellis_selfhost', elapsed_seconds: 12, ...extra };
}

const GALLERY_PROMPT = 'a brass desk lamp with a green glass shade, soft studio light';

const json = (status, body, headers = {}) => ({
	status,
	contentType: 'application/json',
	headers,
	body: JSON.stringify(body),
});

// ── Driving helpers ─────────────────────────────────────────────────────────

async function typePromptAndGenerate(page, prompt = GALLERY_PROMPT) {
	await page.fill('#prompt', prompt);
	await page.click('#generate');
}

const visible = (sel) => `${sel}:not(.is-hidden)`;

// ── States ──────────────────────────────────────────────────────────────────
//
// Each state: id, label, auth (signed in?), forge (answers /api/forge by method
// and query), drive (what the visitor does), ready (selector or function that
// proves the screen is up), shot (what to scroll into view), audit (run the
// hover/focus pass), expected (HTTP statuses this state forces on purpose).

const STATES = [
	{
		id: 'first-visit-signed-out',
		label: 'First visit, signed out',
		auth: false,
		ready: async (page) => page.waitForFunction(() => document.documentElement.dataset.forgeAccount === 'out'),
		shot: '.forge-main',
		audit: true,
	},
	{
		id: 'signed-out-generate',
		label: 'Signed out, presses Generate',
		auth: false,
		drive: (page) => typePromptAndGenerate(page),
		ready: visible('#state-error'),
		shot: '#stage',
	},
	{
		id: 'idle-signed-in',
		label: 'Signed in and idle',
		auth: true,
		ready: async (page) => page.waitForFunction(() => document.documentElement.dataset.forgeAccount === 'in'),
		shot: '.forge-main',
		audit: true,
	},
	{
		id: 'prompt-empty-submit',
		label: 'Generate pressed with an empty prompt',
		auth: true,
		drive: (page) => page.click('#generate'),
		ready: '#prompt-coach',
		shot: '#prompt',
	},
	{
		id: 'prompt-too-short',
		label: 'Generate pressed with a two-letter prompt',
		auth: true,
		drive: async (page) => {
			await page.fill('#prompt', 'ab');
			await page.click('#generate');
		},
		ready: '#prompt-coach',
		shot: '#prompt',
	},
	{
		id: 'prompt-at-limit',
		label: 'Prompt at the 1000 character limit',
		auth: true,
		drive: (page) => page.fill('#prompt', `a brass desk lamp ${'with fine engraved detail '.repeat(60)}`.slice(0, 1000)),
		ready: '#prompt-count',
		shot: '#prompt',
	},
	{
		id: 'submitting',
		label: 'Submitting (request still open)',
		auth: true,
		forge: { post: 'hang' },
		drive: (page) => typePromptAndGenerate(page),
		ready: visible('#state-generating'),
		shot: '#stage',
	},
	{
		id: 'stage-queued-cold',
		label: 'Waiting: queued behind a GPU cold start',
		auth: true,
		forge: {
			post: () => json(200, queuedSubmit({ cold_start: true, cold_start_seconds: 240, eta_seconds: 390 })),
			poll: () => json(200, poll('queued', { cold_start: true, cold_start_seconds: 240 })),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: async (page) => page.waitForSelector('#gen-warming:not(.is-hidden)', { timeout: 20_000 }),
		shot: '#stage',
	},
	{
		id: 'stage-queued-busy',
		label: 'Waiting: queued behind earlier jobs',
		auth: true,
		forge: {
			post: () => json(200, queuedSubmit()),
			poll: () => json(200, poll('queued')),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: async (page) => page.waitForSelector('#gen-note:not(.is-hidden)', { timeout: 30_000 }),
		shot: '#stage',
	},
	{
		id: 'stage-running',
		label: 'Waiting: building the mesh',
		auth: true,
		forge: {
			post: () => json(200, queuedSubmit({ status: 'running' })),
			poll: () => json(200, poll('running', { elapsed_seconds: 64 })),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: async (page) =>
			page.waitForFunction(() => document.querySelector('#gen-stages .step[data-state="active"]'), null, {
				timeout: 20_000,
			}),
		shot: '#stage',
	},
	{
		id: 'stage-failover',
		label: 'Waiting: moved to a backup engine',
		auth: true,
		forge: {
			post: () => json(200, queuedSubmit({ backend: 'pixal3d', path: 'image' })),
			poll: () => json(200, poll('running', { backend: 'trellis_selfhost', failover_from: 'hunyuan3d' })),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: async (page) => page.waitForSelector('#gen-note:not(.is-hidden)', { timeout: 20_000 }),
		shot: '#stage',
	},
	{
		id: 'offline-while-waiting',
		label: 'Offline while the job runs',
		auth: true,
		forge: {
			post: () => json(200, queuedSubmit({ status: 'running' })),
			poll: () => json(200, poll('running')),
		},
		drive: async (page, net) => {
			await typePromptAndGenerate(page);
			await page.waitForSelector(visible('#state-generating'));
			await net.setOffline(true);
		},
		ready: async (page) => page.waitForSelector('#gen-note:not(.is-hidden)', { timeout: 30_000 }),
		shot: '#stage',
		expectOfflineNoise: true,
	},
	{
		id: 'throttled-image-step',
		label: 'Throttled: reference image pacing',
		auth: true,
		expected: [429],
		forge: {
			post: () =>
				json(
					429,
					{
						error: 'rate_limited',
						queued: true,
						retry_after: 45,
						message: 'The reference image step is busy. Your request can run in 45 seconds.',
					},
					{ 'retry-after': '45' },
				),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: visible('#state-error'),
		shot: '#stage',
		audit: true,
	},
	{
		id: 'line-place',
		label: 'Waiting line: a place for the image step, moving up',
		auth: true,
		expected: [429],
		forge: {
			// The answers api/_lib/forge-line.js sends (lineAnswer, lineStatusBody):
			// third in line on submit, then each check-in moves one place up. The
			// turn never comes, so the card stays on screen for the shot.
			post: () =>
				json(
					429,
					{
						error: 'forge_queued',
						limit: 'provider_busy',
						queued: true,
						position: 3,
						ahead: 2,
						depth: 5,
						eta_seconds: 135,
						interval_seconds: 45,
						retry_after: 2,
						check_again_seconds: 2,
						line_url: '/api/forge?line=1',
						message: "You're number 3 in line. Your generation starts in about 2 minutes.",
					},
					{ 'retry-after': '2', 'ratelimit-limit': '1', 'ratelimit-remaining': '0', 'ratelimit-reset': '2' },
				),
			line: (() => {
				let checks = 0;
				return () => {
					checks += 1;
					const position = checks >= 2 ? 1 : 2;
					return json(200, {
						in_line: true,
						your_turn: false,
						position,
						ahead: position - 1,
						depth: 4,
						eta_seconds: position * 45,
						interval_seconds: 45,
						check_again_seconds: 2,
					});
				};
			})(),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: async (page) =>
			page.waitForFunction(() => /You're next/i.test(document.querySelector('.forge-line')?.textContent || ''), null, {
				timeout: 30_000,
			}),
		shot: '#stage',
		audit: true,
	},
	{
		id: 'line-full',
		label: 'Waiting line: full, with when to come back',
		auth: true,
		expected: [503],
		forge: {
			post: () =>
				json(
					503,
					{
						error: 'forge_full',
						queued: false,
						depth: 20,
						max_depth: 20,
						retry_after: 900,
						message: 'Forge is full right now: 20 people are already waiting for the image step. Come back in about 15 minutes.',
					},
					{ 'retry-after': '900' },
				),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: async (page) =>
			page.waitForFunction(() => /Forge is full right now/.test(document.querySelector('#stage')?.textContent || ''), null, {
				timeout: 20_000,
			}),
		shot: '#stage',
	},
	{
		id: 'throttled-account',
		label: 'Throttled: account rate limit',
		auth: true,
		expected: [429],
		forge: {
			post: () =>
				json(
					429,
					{ error: 'rate_limited', message: 'Too many generations in a short time.', retry_after: 600 },
					{ 'ratelimit-limit': '10', 'ratelimit-reset': '600', 'retry-after': '600' },
				),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: visible('#state-error'),
		shot: '#stage',
	},
	{
		id: 'daily-limit',
		label: 'Daily limit reached',
		auth: true,
		expected: [429],
		forge: {
			post: () => json(429, { error: 'daily_limit_reached', message: 'You have used today’s generations.' }),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: visible('#state-error'),
		shot: '#stage',
	},
	{
		id: 'provider-outage',
		label: 'Provider outage (503)',
		auth: true,
		expected: [503],
		forge: {
			post: () =>
				json(503, {
					error: 'generation_unavailable',
					message: 'Every image provider is unavailable right now.',
					retry_after: 120,
				}),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: visible('#state-error'),
		shot: '#stage',
	},
	{
		id: 'storage-down',
		label: 'Object storage unavailable',
		auth: true,
		expected: [503],
		forge: { post: () => json(503, { error: 'storage_unavailable', retry_after: 90 }) },
		drive: (page) => typePromptAndGenerate(page),
		ready: visible('#state-error'),
		shot: '#stage',
	},
	{
		id: 'unconfigured',
		label: 'No engine configured',
		auth: true,
		expected: [503],
		forge: { post: () => json(503, { error: 'unconfigured' }) },
		drive: (page) => typePromptAndGenerate(page),
		ready: visible('#state-unconfigured'),
		shot: '#stage',
	},
	{
		id: 'job-failed',
		label: 'Job failed on the engine',
		auth: true,
		forge: {
			post: () => json(200, queuedSubmit({ status: 'running' })),
			poll: () => json(200, poll('failed', { error: 'The engine could not build a mesh from this image.' })),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: visible('#state-error'),
		shot: '#stage',
	},
	{
		id: 'lane-failed',
		label: 'Engine failed, other engines offered',
		auth: true,
		forge: {
			post: () => json(200, queuedSubmit({ status: 'running' })),
			poll: () =>
				json(
					200,
					poll('failed', {
						error: 'The engine hit a snag.',
						retryable: true,
						retry_backends: ['hunyuan3d', 'triposg'],
					}),
				),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: async (page) => page.waitForSelector('#error-lanes:not(.is-hidden)', { timeout: 30_000 }),
		shot: '#stage',
		audit: true,
	},
	{
		id: 'finished',
		label: 'Finished model in the viewer',
		auth: true,
		forge: {
			post: () => json(200, queuedSubmit({ status: 'running' })),
			poll: () => json(200, poll('done', { glb_url: FEED_MODEL, tier: 'standard', path: 'text' })),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: (page) => waitForFinished(page),
		shot: '#stage',
		audit: true,
	},
	{
		id: 'viewer-load-failed',
		label: 'Finished, but the model file will not load',
		auth: true,
		expected: [404],
		forge: {
			post: () => json(200, queuedSubmit({ status: 'running' })),
			poll: () =>
				json(200, poll('done', { glb_url: `${BASE}/cdn/forge/gallery-missing-model.glb`, tier: 'standard' })),
		},
		drive: (page) => typePromptAndGenerate(page),
		ready: async (page) =>
			page.waitForFunction(
				() => {
					const e = document.getElementById('viewer-load-error');
					return e && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
				},
				null,
				{ timeout: 60_000 },
			),
		shot: '#stage',
	},
	...toolStates(),
];

// ── Editing tools ───────────────────────────────────────────────────────────
//
// Each tool works on the finished model, so its states start from the finished
// screen and then press the tool's own control. The tool endpoints are answered
// with the shapes api/forge-stylize.js, api/forge-segment.js, api/forge-remesh.js
// and the rig action of api/forge.js send. A tool state never reaches the real
// worker (the POST guard below aborts anything not answered here), so the shared
// editing budget is untouched.

function toolStates() {
	const FINISHED = {
		post: () => json(200, queuedSubmit({ status: 'running' })),
		poll: () => json(200, poll('done', { glb_url: FEED_MODEL, tier: 'standard', path: 'text' })),
	};
	const TOOL_JOB = 'gallery-tool-0001';
	const accepted = (extra = {}) => json(202, { job_id: TOOL_JOB, status: 'queued', ...extra });
	const toolPoll = (status, extra = {}) => json(200, { job_id: TOOL_JOB, status, ...extra });
	const finishThen = async (page, act) => {
		await typePromptAndGenerate(page);
		await waitForFinished(page);
		// The site-wide "What now?" card (public/feature-discovery.js) and the
		// first-creation card (public/forge-celebrate.js) open once the model
		// is actually on screen (tws:feature-done waits for whenModelShown),
		// and on a phone they sit over the result's tools. Wait for that event,
		// then close both as a visitor would before pressing a tool.
		await page.waitForFunction(() => window.__galleryFeatureDone === true, null, { timeout: 30_000 }).catch(() => {});
		// The first-creation card follows the event after a 450 ms settle.
		await page.locator('.twfc-close').first().waitFor({ state: 'visible', timeout: 2_000 }).catch(() => {});
		for (const sel of ['.tws-disc-x:visible', '.twfc-close:visible']) {
			const close = page.locator(sel);
			if (await close.count()) await close.first().click().catch(() => {});
		}
		await act(page);
	};
	const statusHas = (sel, kind) => async (page) =>
		page.waitForFunction(
			([s, k]) => {
				const el = document.querySelector(s);
				return el && el.textContent.trim() && (!k || el.dataset.kind === k);
			},
			[sel, kind],
			{ timeout: 60_000 },
		);
	const openStylize = (page) => page.click('#stylize-panel .stylize-card');
	const openSegment = async (page) => {
		await page.click('.segmentp-toggle');
		await page.click('.segmentp .seg-run');
	};
	const openOptimize = async (page) => {
		await page.click('.optimize-toggle');
		await page.click('.optimize .opt-run');
	};
	const pressRig = (page) => page.click('#forge-rig-btn');
	const rigJob = (pollBody) => ({
		...FINISHED,
		rig: () => json(202, { job_id: TOOL_JOB, status: 'queued', backend: 'rig' }),
		rigPoll: () => json(200, pollBody),
	});
	return [
		{
			id: 'tool-stylize-working',
			label: 'Stylize: working',
			auth: true,
			forge: FINISHED,
			tools: { '/api/forge-stylize': { post: () => accepted(), poll: () => toolPoll('running') } },
			drive: (page) => finishThen(page, openStylize),
			ready: statusHas('#stylize-status', 'busy'),
			shot: '#stylize-panel',
			audit: true,
		},
		{
			id: 'tool-stylize-done',
			label: 'Stylize: done',
			auth: true,
			forge: FINISHED,
			tools: {
				'/api/forge-stylize': {
					post: () => accepted(),
					poll: () => toolPoll('done', { result_url: FEED_MODEL, face_count: 4096 }),
				},
			},
			drive: (page) => finishThen(page, openStylize),
			ready: statusHas('#stylize-status', 'done'),
			shot: '#stylize-panel',
		},
		{
			id: 'tool-stylize-failed',
			label: 'Stylize: failed on the worker',
			auth: true,
			forge: FINISHED,
			tools: {
				'/api/forge-stylize': {
					post: () => accepted(),
					poll: () => toolPoll('failed', { error: 'The stylize worker could not read this mesh.' }),
				},
			},
			drive: (page) => finishThen(page, openStylize),
			ready: statusHas('#stylize-status', 'error'),
			shot: '#stylize-panel',
		},
		{
			id: 'tool-stylize-throttled',
			label: 'Stylize: hourly editing budget used up',
			auth: true,
			expected: [429],
			forge: FINISHED,
			tools: {
				'/api/forge-stylize': {
					post: () =>
						json(
							429,
							{ error: 'rate_limited', message: 'Editing tools are limited to 30 calls an hour.', retry_after: 1800 },
							{ 'retry-after': '1800' },
						),
				},
			},
			drive: (page) => finishThen(page, openStylize),
			ready: statusHas('#stylize-status', 'error'),
			shot: '#stylize-panel',
		},
		{
			id: 'tool-segment-working',
			label: 'Split into parts: working',
			auth: true,
			forge: FINISHED,
			tools: { '/api/forge-segment': { post: () => accepted(), poll: () => toolPoll('running') } },
			drive: (page) => finishThen(page, openSegment),
			ready: statusHas('.segmentp .seg-status', 'busy'),
			shot: '.segmentp',
			audit: true,
		},
		{
			id: 'tool-segment-failed',
			label: 'Split into parts: failed on the worker',
			auth: true,
			forge: FINISHED,
			tools: { '/api/forge-segment': { post: () => accepted(), poll: () => toolPoll('failed', { error: 'segment_failed' }) } },
			drive: (page) => finishThen(page, openSegment),
			ready: statusHas('.segmentp .seg-status', 'error'),
			shot: '.segmentp',
		},
		{
			id: 'tool-optimize-working',
			label: 'Optimize: working',
			auth: true,
			forge: FINISHED,
			tools: { '/api/forge-remesh': { post: () => accepted(), poll: () => toolPoll('running') } },
			drive: (page) => finishThen(page, openOptimize),
			ready: async (page) =>
				page.waitForFunction(() => /Optimizing topology/.test(document.querySelector('.optimize .opt-status')?.textContent || ''), null, {
					timeout: 60_000,
				}),
			shot: '.optimize',
			audit: true,
		},
		{
			id: 'tool-optimize-failed',
			label: 'Optimize: failed on the worker',
			auth: true,
			forge: FINISHED,
			tools: { '/api/forge-remesh': { post: () => accepted(), poll: () => toolPoll('failed', { error: 'remesh_failed' }) } },
			drive: (page) => finishThen(page, openOptimize),
			ready: statusHas('.optimize .opt-status', 'error'),
			shot: '.optimize',
		},
		{
			id: 'tool-optimize-status-error',
			label: 'Optimize: the status check keeps answering an error',
			auth: true,
			expected: [502],
			forge: FINISHED,
			tools: { '/api/forge-remesh': { post: () => accepted(), poll: () => json(502, { error: 'remesh_status_failed' }) } },
			drive: (page) => finishThen(page, openOptimize),
			// Three status checks, 2.5 seconds apart, then read what the panel says.
			ready: (page) => page.waitForTimeout(9_000),
			shot: '.optimize',
		},
		{
			id: 'tool-rig-working',
			label: 'Rig: working',
			auth: true,
			forge: rigJob({ status: 'running', backend: 'rig' }),
			drive: (page) => finishThen(page, pressRig),
			ready: async (page) => page.waitForSelector('#forge-rig-btn[data-state="working"]', { timeout: 60_000 }),
			shot: '#forge-rig-btn',
			audit: true,
		},
		{
			id: 'tool-rig-failed',
			label: 'Rig: failed on the rigger',
			auth: true,
			forge: rigJob({ status: 'failed', error: 'rig_failed', backend: 'rig' }),
			drive: (page) => finishThen(page, pressRig),
			ready: async (page) => page.waitForSelector('#forge-rig-btn[data-state="failed"]', { timeout: 60_000 }),
			shot: '#forge-rig-btn',
		},
	];
}

// The result panel is up and the viewer has its model: the load skeleton is
// shown only while the viewer shell carries .is-loading (display, not opacity).
// Polled on a timer, since a software-rendered model can starve animation frames.
// The catalog tool id behind each tool endpoint the states answer
// (api/_lib/forge-tool-availability.js), plus Rig, which runs through
// /api/forge itself.
const TOOL_ID_FOR_PATH = { '/api/forge-stylize': 'stylize', '/api/forge-segment': 'segment', '/api/forge-remesh': 'remesh' };
function toolIdsFor(state) {
	const ids = Object.keys(state.tools || {})
		.map((p) => TOOL_ID_FOR_PATH[p])
		.filter(Boolean);
	if (state.forge?.rig) ids.push('rig');
	return ids;
}

async function waitForFinished(page) {
	await page.waitForFunction(
		() => {
			const s = document.getElementById('viewer-skeleton');
			return !document.getElementById('state-result')?.classList.contains('is-hidden') && s && getComputedStyle(s).display === 'none';
		},
		null,
		{ timeout: 240_000, polling: 1000 },
	);
}

// ── Instrumentation ─────────────────────────────────────────────────────────

// Layout shifts the visitor did not cause, summed (the CLS definition without
// session windows: stricter, which is what a state gallery wants).
const CLS_INIT = `
	window.__gallery = { cls: 0, shifts: [] };
	try {
		new PerformanceObserver((list) => {
			for (const e of list.getEntries()) {
				if (e.hadRecentInput) continue;
				window.__gallery.cls += e.value;
				if (e.value >= 0.01) {
					window.__gallery.shifts.push({
						value: Math.round(e.value * 1000) / 1000,
						at: Math.round(e.startTime),
						nodes: (e.sources || []).map((s) => {
							const n = s.node;
							if (!n || !n.nodeType) return '?';
							if (n.nodeType !== 1) return n.parentElement ? describe(n.parentElement) : '#text';
							return describe(n);
						}),
					});
				}
			}
		}).observe({ type: 'layout-shift', buffered: true });
	} catch {}
	function describe(el) {
		return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
	}
`;

// Console noise that is not page code: the software GL driver's performance
// advisories (see docs/ops/page-audit.md) and Chromium's own network log line,
// which is judged by the request it names instead (failed requests below).
function classifyConsole(msg) {
	const text = msg.text();
	if (/GL Driver Message \(OpenGL, Performance/i.test(text)) return 'ignore';
	if (/^Failed to load resource/i.test(text)) return 'network';
	return classifyUrl(msg.location()?.url || '');
}

const classifyUrl = (url) => (url && !url.startsWith(BASE) && !url.startsWith('https://three.ws') ? 'third-party' : 'page');

// The Vite dev server forwards browser warnings and errors to its terminal by
// wrapping console.warn and console.error, so on a dev base every message
// reports @vite/client as its source and a library's warning (model-viewer's
// RGBELoader notice, say) would count against Forge. This init script wraps
// both first, so it sits underneath Vite's wrapper, and records the real
// caller's script URL from the stack for each message.
const CONSOLE_SOURCE_INIT = `
(() => {
	const seen = (window.__galleryConsoleSrc = []);
	for (const level of ['warn', 'error']) {
		const original = console[level];
		console[level] = function (...args) {
			const frames = String(new Error().stack || '').split('\\n').slice(1);
			let url = '';
			for (const line of frames) {
				const m = line.match(/(https?:\\/\\/[^\\s()]+?):\\d+:\\d+/);
				if (m && !m[1].includes('/@vite/client')) {
					url = m[1];
					break;
				}
			}
			// An Error argument prints as its stack, whose first line can name a
			// minified class instead of err.name, so keep the bare message too.
			const msg = args[0] instanceof Error ? String(args[0].message || '').slice(0, 120) : '';
			seen.push({ head: String(args[0] ?? '').slice(0, 120), msg, url });
			return original.apply(this, args);
		};
	}
	// A promise rejected with a DOM Event (a script or image that failed to
	// load) reaches Playwright's pageerror as the bare word "Event". Name the
	// event and what fired it so the report says which file to fix.
	document.addEventListener('tws:feature-done', () => (window.__galleryFeatureDone = true));
	const rejected = (window.__galleryEventRejections = []);
	window.addEventListener('unhandledrejection', (e) => {
		const r = e.reason;
		if (!(r instanceof Event)) return;
		const t = r.target;
		const what = t ? (t.tagName ? t.tagName.toLowerCase() : t.constructor?.name || '') : '';
		const src = t?.src || t?.href || t?.url || '';
		rejected.push(r.type + ' event from ' + (what || 'unknown target') + (src ? ' ' + src : ''));
	});
})();
`;

// Re-attribute messages that Vite's wrapper claimed, by matching each one's
// opening text to the caller recorded underneath it.
async function reattributeViteConsole(page, record) {
	if (record.pageErrors.some((e) => /^Event\b/.test(e))) {
		const named = await page.evaluate(() => window.__galleryEventRejections || []).catch(() => []);
		let i = 0;
		record.pageErrors = record.pageErrors.map((e) => (/^Event\b/.test(e) && named[i] ? `Unhandled rejection: ${named[i++]}` : e));
	}
	// With the wrapper underneath Vite's, Chromium reports either @vite/client
	// or no URL at all for a forwarded message; both get the recorded caller.
	const viaVite = record.console.filter((c) => !c.at || c.at.includes('/@vite/client'));
	if (!viaVite.length) return;
	const seen = await page.evaluate(() => window.__galleryConsoleSrc || []).catch(() => []);
	for (const c of viaVite) {
		const hit = seen.find((s) => (s.head && c.text.startsWith(s.head)) || (s.msg && c.text.includes(s.msg)));
		if (!hit?.url) continue;
		c.at = hit.url;
		c.kind = classifyUrl(hit.url);
	}
}

// Every visible control in the Forge main column that shows no change on a
// forced :hover or :focus-visible. Compares the element and its first few
// descendants, because many controls style an icon or label on hover.
async function auditInteractiveStates(page) {
	// Reads the page's own rules in one pass instead of forcing each state over
	// the DevTools protocol: with 3D viewers rendering in software, every round
	// trip waits behind a frame, and a state took minutes. A control is covered
	// for a state when some rule carrying that pseudo-class (inline <style>
	// included, media queries that do not match skipped) puts a visual
	// declaration on the control or something inside it, with the pseudo-class on
	// the control itself (`.chip:hover`, `.card:hover .thumb`) or a selector
	// broad enough to include it (the platform focus ring floor).
	return page.evaluate(() => {
		const VISUAL = /^(background|color|border|outline|box-shadow|text-decoration|opacity|transform|filter|fill|stroke|translate|scale)/;
		const STATES = ['hover', 'focus-visible'];
		const rules = { hover: [], 'focus-visible': [] };
		const walk = (list) => {
			for (const r of list) {
				// `@import url('/buttons.css')` in style.css carries the platform
				// button states; its rules live on the import's own sheet.
				if (r.styleSheet && !r.selectorText) {
					const media = r.media?.mediaText;
					if (!media || matchMedia(media).matches) {
						try {
							walk(r.styleSheet.cssRules);
						} catch {
							// A cross-origin import cannot be read; it is not Forge's.
						}
					}
					continue;
				}
				if (r.media && r.cssRules && !r.selectorText) {
					if (matchMedia(r.media.mediaText).matches) walk(r.cssRules);
					continue;
				}
				if (r.cssRules && !r.selectorText) {
					walk(r.cssRules);
					continue;
				}
				if (!r.selectorText || !r.style) continue;
				const visual = [...r.style].some((prop) => VISUAL.test(prop));
				if (!visual) continue;
				for (const state of STATES) {
					if (!r.selectorText.includes(`:${state}`)) continue;
					for (const one of r.selectorText.split(/,(?![^(]*\))/)) {
						const at = one.indexOf(`:${state}`);
						if (at < 0) continue;
						// Cut after the compound that carries the pseudo-class, past any
						// parentheses it sits in (`.btn:is(:hover, :focus-visible)`).
						let end = at + state.length + 1;
						let depth = (one.slice(0, end).match(/\(/g) || []).length - (one.slice(0, end).match(/\)/g) || []).length;
						while (depth > 0 && end < one.length) {
							if (one[end] === '(') depth += 1;
							if (one[end] === ')') depth -= 1;
							end += 1;
						}
						// `:is(*)` stands in for the state as always true and stays valid
						// anywhere: `.chip:is(*)`, `:is(:is(*), :focus-visible)`.
						const strip = (x) => x.replaceAll(`:${state}`, ':is(*)').trim();
						rules[state].push({ head: strip(one.slice(0, end)), whole: strip(one) });
					}
				}
			}
		};
		for (const sheet of document.styleSheets) {
			try {
				walk(sheet.cssRules);
			} catch {
				// A cross-origin sheet cannot be read; none of Forge's own styles are.
			}
		}
		const safe = (el, sel) => {
			try {
				return el.matches(sel);
			} catch {
				return false;
			}
		};
		const covers = (el, rule) => {
			if (!safe(el, rule.head)) return false;
			if (safe(el, rule.whole)) return true;
			try {
				return [...el.querySelectorAll(rule.whole)].length > 0;
			} catch {
				return false;
			}
		};
		const sel = ['button:not([disabled])', 'a[href]', 'summary', '[role="button"]', '[role="tab"]', 'input[type="checkbox"]', 'select']
			.map((c) => `:is(#composer, #stage) ${c}`)
			.join(', ');
		const gaps = [];
		for (const el of document.querySelectorAll(sel)) {
			const r = el.getBoundingClientRect();
			const cs = getComputedStyle(el);
			if (!(r.width > 0 && r.height > 0) || cs.visibility === 'hidden' || el.closest('[hidden], .is-hidden')) continue;
			const missing = STATES.filter((state) => !rules[state].some((rule) => covers(el, rule)));
			if (!missing.length) continue;
			const label = (el.getAttribute('aria-label') || el.textContent || el.id || '').trim().replace(/\s+/g, ' ').slice(0, 40);
			const name = el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (el.classList.length ? `.${[...el.classList].slice(0, 2).join('.')}` : '');
			gaps.push({ control: name, label, missing });
		}
		return gaps;
	});
}

// ── Runner ──────────────────────────────────────────────────────────────────

// The QA session's three.ws cookies, re-scoped to the dev server's host. A
// cookie header set through route.continue never reaches the server (Playwright
// drops it), so the session goes into the context's cookie jar instead. Chromium
// treats localhost as a secure origin, so the Secure `__Host-sid` cookie is sent
// over plain http there.
function sessionCookies() {
	if (!existsSync(AUTH_STATE)) return [];
	const state = JSON.parse(readFileSync(AUTH_STATE, 'utf8'));
	const host = new URL(BASE).hostname;
	return (state.cookies || [])
		.filter((c) => c.domain.includes('three.ws'))
		.map((c) => ({ name: c.name, value: c.value, domain: host, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }));
}

async function runState(browser, state, width, sessionJar) {
	const height = width < 600 ? 844 : 900;
	const ctx = await browser.newContext({
		viewport: { width, height },
		deviceScaleFactor: 1,
		isMobile: width < 600,
		hasTouch: width < 600,
		...(state.auth && BASE.startsWith('https://three.ws') && existsSync(AUTH_STATE) ? { storageState: AUTH_STATE } : {}),
	});
	if (state.auth && sessionJar.length && !BASE.startsWith('https://three.ws')) await ctx.addCookies(sessionJar);
	await ctx.addInitScript(CLS_INIT);
	await ctx.addInitScript(CONSOLE_SOURCE_INIT);
	// The cookie banner is its own designed state (src/shared/cookie-consent.js)
	// and would cover the bottom of every screen here, so it is answered (no
	// analytics) before the page loads. The first-visit state keeps it.
	if (state.id !== 'first-visit-signed-out') {
		await ctx.addInitScript(() => {
			try {
				localStorage.setItem('threews:cookie-consent', JSON.stringify({ analytics: 'denied', ts: new Date().toISOString(), v: 1 }));
			} catch {}
		});
	}
	const page = await ctx.newPage();
	// Playwright still serves a route.fulfill answer while the context is offline,
	// so the stubbed answers below check this and fail the way a dropped
	// connection does; going offline flips both.
	const net = {
		offline: false,
		async setOffline(on) {
			net.offline = on;
			await ctx.setOffline(on);
		},
	};
	const record = { state: state.id, label: state.label, width, console: [], pageErrors: [], failed: [], expectedHttp: [] };

	page.on('console', (msg) => {
		const type = msg.type();
		if (type !== 'error' && type !== 'warning') return;
		const kind = classifyConsole(msg);
		if (kind === 'ignore' || kind === 'network') return;
		record.console.push({ type, kind, text: msg.text().slice(0, 400), at: msg.location()?.url || '' });
	});
	page.on('pageerror', (err) => record.pageErrors.push(String(err?.stack || err).slice(0, 600)));
	page.on('requestfailed', (req) => {
		const why = req.failure()?.errorText || '';
		// Aborted by this script's own guard, or a request the browser dropped
		// because the page navigated or the state went offline on purpose.
		if (req.__galleryAborted) return;
		if (state.expectOfflineNoise && /INTERNET_DISCONNECTED/.test(why)) return;
		if (/ERR_ABORTED/.test(why)) return;
		record.failed.push({ url: req.url().slice(0, 200), why });
	});
	page.on('response', (res) => {
		const status = res.status();
		if (status < 400) return;
		const url = res.url();
		const expected = (state.expected || []).includes(status);
		// x402 endpoints answer 402 to a browser that does not pay (page-audit rule).
		const paymentGated = status === 402 && url.includes('/api/');
		(expected || paymentGated ? record.expectedHttp : record.failed).push({ url: url.slice(0, 200), status });
	});

	// Earliest-registered route runs last: the session and the safety guard sit
	// underneath every state's own answers.
	await page.route('**/api/**', async (route) => {
		const req = route.request();
		const path = new URL(req.url()).pathname;
		if (req.method() === 'POST' && GUARDED_POST.some((p) => path === p || path.startsWith(`${p}/`))) {
			req.__galleryAborted = true;
			record.console.push({ type: 'guard', kind: 'gallery', text: `blocked an unforced POST ${path}` });
			return route.abort('blockedbyclient');
		}
		if (!state.auth && !BASE.startsWith('https://three.ws')) {
			const headers = { ...req.headers() };
			delete headers.cookie;
			return route.continue({ headers });
		}
		return route.continue();
	});

	if (state.forge) {
		await page.route(/\/api\/forge(\?.*)?$/, async (route) => {
			const req = route.request();
			const u = new URL(req.url());
			if (u.pathname !== '/api/forge') return route.fallback();
			if (net.offline) return route.abort('internetdisconnected');
			// The rig action shares /api/forge with generation: its own submit and its
			// own job id keep the two apart.
			if (req.method() === 'POST' && u.searchParams.get('action') === 'rig' && state.forge.rig) {
				return route.fulfill(state.forge.rig(req));
			}
			if (req.method() === 'GET' && u.searchParams.get('job') === 'gallery-tool-0001' && state.forge.rigPoll) {
				return route.fulfill(state.forge.rigPoll(req));
			}
			if (req.method() === 'POST' && state.forge.post) {
				if (state.forge.post === 'hang') return; // the request stays open: the submitting state
				return route.fulfill(state.forge.post(req));
			}
			if (req.method() === 'GET' && u.searchParams.has('job') && state.forge.poll) {
				return route.fulfill(state.forge.poll(req));
			}
			// The waiting-line check-in (GET /api/forge?line=1); a Cancel (DELETE) is
			// answered the way the server does, with an empty place.
			if (u.searchParams.get('line') === '1' && state.forge.line) {
				if (req.method() === 'DELETE') return route.fulfill(json(200, { in_line: false, your_turn: false, depth: 0, active: false }));
				return route.fulfill(state.forge.line(req));
			}
			// A tool state needs its tool offered. The catalog's `tools` map says
			// which editing workers this deployment can run, and a dev server has
			// none configured, so the page rightly hides them. Take the server's
			// real catalog and mark only the tool under test available, the way
			// production answers when its worker is deployed.
			const offered = toolIdsFor(state);
			if (req.method() === 'GET' && u.searchParams.has('catalog') && offered.length) {
				const res = await route.fetch();
				const body = await res.json().catch(() => null);
				if (!body || typeof body !== 'object') return route.fulfill({ response: res });
				body.tools = { ...(body.tools || {}) };
				for (const id of offered) body.tools[id] = { ...(body.tools[id] || { label: id }), available: true };
				return route.fulfill({ response: res, json: body });
			}
			return route.fallback();
		});
	}

	for (const [path, answers] of Object.entries(state.tools || {})) {
		await page.route(`**${path}*`, async (route) => {
			const req = route.request();
			const u = new URL(req.url());
			if (u.pathname !== path) return route.fallback();
			if (net.offline) return route.abort('internetdisconnected');
			if (req.method() === 'POST' && answers.post) return route.fulfill(answers.post(req));
			if (req.method() === 'GET' && u.searchParams.has('job') && answers.poll) return route.fulfill(answers.poll(req));
			return route.fallback();
		});
	}

	let reached = true;
	let readyError = null;
	try {
		await page.goto(`${BASE}/forge`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
		// The composer is live once the catalog has built the engine buttons and the
		// account probe has answered.
		await page.waitForFunction(
			() => document.querySelector('#engine button') && document.documentElement.dataset.forgeAccount,
			null,
			{ timeout: 45_000 },
		);
		if (state.drive) await state.drive(page, net);
		if (typeof state.ready === 'function') await state.ready(page);
		else if (state.ready) await page.waitForSelector(state.ready, { timeout: 30_000 });
		// Let the frame that follows the signal paint (fonts, the stage swap).
		await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
	} catch (err) {
		reached = false;
		readyError = String(err?.message || err).split('\n')[0];
	}

	try {
		const target = page.locator(state.shot || '#stage').first();
		await target.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => {});
		record.screenshot = join(OUT, `${state.id}@${width}.png`);
		await page.screenshot({ path: record.screenshot });
	} catch (err) {
		record.screenshot = null;
		record.screenshotError = String(err?.message || err).split('\n')[0];
	}

	const visibleText = await page
		.evaluate(() => {
			const pick = (id) => {
				const el = document.getElementById(id);
				return el && !el.classList.contains('is-hidden') && !el.closest('.is-hidden') ? el.innerText.trim().replace(/\s+/g, ' ').slice(0, 500) : null;
			};
			return {
				error: pick('state-error'),
				note: pick('gen-note'),
				coach: document.getElementById('prompt-coach')?.textContent?.trim() || null,
				promptInvalid: document.getElementById('prompt')?.getAttribute('aria-invalid') || null,
				count: document.getElementById('prompt-count')?.textContent?.trim() || null,
				generating: pick('state-generating'),
			};
		})
		.catch(() => ({}));
	record.text = visibleText;
	await reattributeViteConsole(page, record);
	const g = await page.evaluate(() => window.__gallery).catch(() => null);
	record.cls = g ? Math.round(g.cls * 1000) / 1000 : null;
	record.shifts = g?.shifts || [];
	// Hover and focus styles do not depend on the viewport, so audit once per state.
	if (state.audit && reached && width === WIDTHS[0]) {
		record.interactiveGaps = await auditInteractiveStates(page).catch((err) => [{ control: 'audit', label: String(err.message), missing: [] }]);
	}
	record.reached = reached;
	if (readyError) record.readyError = readyError;
	await ctx.setOffline(false).catch(() => {});
	await ctx.close();
	return record;
}

async function main() {
	if (flag('list')) {
		for (const s of STATES) console.log(`${s.id.padEnd(26)} ${s.label}`);
		return;
	}
	mkdirSync(OUT, { recursive: true });
	const sessionJar = sessionCookies();
	if (!sessionJar.length) console.warn('No QA session at .auth/audit-state.json: signed-in states will show signed out. Run `npm run audit:web:login`.');

	const feed = await fetch('https://three.ws/api/forged?limit=12').then((r) => r.json());
	FEED_MODEL = (feed.props || []).find((p) => p.status === 'done' && p.glb_url)?.glb_url;
	if (!FEED_MODEL) throw new Error('The public feed returned no finished model to show in the viewer.');

	const browser = await chromium.launch({
		headless: !HEADED,
		args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
	});
	const states = ONLY.length ? STATES.filter((s) => ONLY.includes(s.id)) : STATES;
	const records = [];
	for (const state of states) {
		for (const width of WIDTHS) {
			const r = await runState(browser, state, width, sessionJar);
			records.push(r);
			const pageNoise = r.console.filter((c) => c.kind === 'page' || c.kind === 'gallery').length + r.pageErrors.length;
			const gaps = r.interactiveGaps?.length ? ` gaps=${r.interactiveGaps.length}` : '';
			console.log(
				`${r.reached ? 'ok  ' : 'MISS'} ${state.id.padEnd(26)} @${String(width).padEnd(4)} console=${pageNoise} failed=${r.failed.length} cls=${r.cls}${gaps}${r.readyError ? `  (${r.readyError})` : ''}`,
			);
		}
	}
	await browser.close();
	writeFileSync(join(OUT, 'report.json'), JSON.stringify({ base: BASE, at: new Date().toISOString(), model: FEED_MODEL, records }, null, 2));

	const dirty = records.filter((r) => r.console.some((c) => c.kind === 'page' || c.kind === 'gallery') || r.pageErrors.length);
	const missed = records.filter((r) => !r.reached);
	console.log(`\n${records.length} screens in ${OUT}`);
	if (dirty.length) {
		console.log(`\nConsole errors or warnings from page code in ${dirty.length} screen(s):`);
		for (const r of dirty) {
			for (const c of r.console.filter((x) => x.kind === 'page' || x.kind === 'gallery')) console.log(`  ${r.state}@${r.width} ${c.type}: ${c.text}`);
			for (const e of r.pageErrors) console.log(`  ${r.state}@${r.width} pageerror: ${e.split('\n')[0]}`);
		}
	}
	if (missed.length) console.log(`\nScreens that never appeared: ${missed.map((r) => `${r.state}@${r.width}`).join(', ')}`);
	process.exitCode = dirty.length || missed.length ? 1 : 0;
}

main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
