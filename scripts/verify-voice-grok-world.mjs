#!/usr/bin/env node
// Drive /voice/grok/world in headless Chromium and prove the world builder end
// to end: typed lines go into a Grok session, Grok's tool calls run in the
// page, real catalog models land in the scene and in the activity feed, the
// light changes, the avatar dances, and a shared link rebuilds the same world.
//
//   node scripts/verify-voice-grok-world.mjs [--base http://127.0.0.1:3201] [--out <dir>]
//   node scripts/verify-voice-grok-world.mjs --base https://three.ws --live --profile <signed-in user-data-dir>
//   VOICE_SESSION_COOKIE=<__Host-sid value> node scripts/verify-voice-grok-world.mjs --base http://localhost:<port> --live
//     (an internal run against a local keyed server: signed in with that session, no profile needed)
//
// Replay mode (default, no xAI key needed). The network boundary is answered
// and nothing inside the page is touched:
//   - /api/voice/grok/session: GET says configured, POST returns the session
//     the real broker would build (buildSessionConfig in world mode), with a
//     replay secret and no studio token, so make_object must refuse honestly.
//   - /api/auth/me: a signed-in visitor (the broker would refuse otherwise).
//   - wss://api.x.ai/v1/realtime: a scripted Grok that answers with the event
//     shapes in xAI's docs (tests/fixtures/grok-world/xai-realtime-function-
//     events.json): one documented function call per typed line, then a short
//     spoken reply (silent PCM16 audio plus its transcript) after the output.
//   - Everything else is real: /api/mcp-studio and the CC0 catalog (through the
//     dev server's /api proxy), the avatars, the GLB downloads, WebGL.
// Live mode drives the same typed lines against a server with Grok Voice
// enabled, in a browser profile signed in to three.ws, with no routing at all.
//
// Writes screenshots and report.json (placement times, feed, console errors).

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
	const i = process.argv.indexOf(`--${name}`);
	return i > 0 ? process.argv[i + 1] : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://127.0.0.1:3201');
const LIVE = flag('live');
const PROFILE = arg('profile', '');
const OUT = resolve(arg('out', resolve(ROOT, 'prompts/grok-world/_generated')));
const EXECUTABLE = arg('chromium', process.env.CHROMIUM_PATH || '');
const VIEWPORT = { width: 1360, height: 1000 };

// Each typed line, the one tool call a model would make for it, and what the
// scene must show afterwards. Five finds give the median find-to-placed time.
const SCRIPT = [
	{ say: 'Put a wooden table here', call: ['find_object', { query: 'wooden table' }], expect: { props: 1 } },
	{ say: 'Put a lamp on it', call: ['find_object', { query: 'lamp', where: 'on_top_of', on_top_of: 'table' }], expect: { props: 2 } },
	{ say: 'Add an armchair on the left', call: ['find_object', { query: 'arm chair', where: 'left' }], expect: { props: 3 } },
	{ say: 'A potted plant on the right', call: ['find_object', { query: 'potted plant', where: 'right' }], expect: { props: 4 } },
	{ say: 'And a sofa behind me', call: ['find_object', { query: 'sofa', where: 'behind' }], expect: { props: 5 } },
	{ say: 'Make a glowing crystal dragon', call: ['make_object', { description: 'a glowing crystal dragon' }], expect: { props: 5, failed: true } },
	{ say: 'Make it night', call: ['set_lighting', { mood: 'night' }], expect: { props: 5, mood: 'night' } },
	{ say: 'Do a little dance', call: ['perform', { move: 'dance' }], expect: { props: 5 } },
];

mkdirSync(OUT, { recursive: true });
process.on('uncaughtException', (err) => {
	report.fatal = String(err?.message || err).split('\n')[0];
	// Playwright's call log (what the step waited on: hidden, disabled, covered) is on the later lines.
	report.fatalDetail = String(err?.message || err).split('\n').slice(1, 25).join('\n').trim() || undefined;
	try {
		writeFileSync(resolve(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
	} catch {}
	console.error('FAIL', report.fatal);
	process.exit(1);
});
const report = { base: BASE, mode: LIVE ? 'live' : 'replay', startedAt: new Date().toISOString(), steps: [], placements: [], consoleErrors: [], failedRequests: [], shots: [], share: null };

const launchArgs = [
	'--use-gl=angle',
	'--use-angle=swiftshader',
	'--enable-unsafe-swiftshader',
	'--ignore-gpu-blocklist',
	'--use-fake-ui-for-media-stream',
	'--use-fake-device-for-media-stream',
	'--autoplay-policy=no-user-gesture-required',
];
const launch = { headless: true, args: launchArgs, ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}) };
const context = PROFILE
	? await chromium.launchPersistentContext(PROFILE, { ...launch, viewport: VIEWPORT, permissions: ['microphone', 'clipboard-read', 'clipboard-write'] })
	: await (await chromium.launch(launch)).newContext({ viewport: VIEWPORT, permissions: ['microphone', 'clipboard-read', 'clipboard-write'] });

// Signed in without a profile, the way scripts/verify-voice-grok.mjs does it:
// VOICE_SESSION_COOKIE holds the __Host-sid value, set as a cookie for
// localhost only (never a context-wide header, so it never reaches xAI). A
// __Host- cookie needs Secure, which Chromium accepts on http://localhost but
// not on http://127.0.0.1, so a signed-in run uses a localhost BASE.
const SESSION_COOKIE = process.env.VOICE_SESSION_COOKIE || '';
if (SESSION_COOKIE) {
	if (new URL(BASE).hostname !== 'localhost') throw new Error('VOICE_SESSION_COOKIE needs --base http://localhost:<port> (Chromium refuses a Secure cookie on http://127.0.0.1)');
	await context.addCookies([{ name: '__Host-sid', value: SESSION_COOKIE, url: 'https://localhost/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
}

function watch(page, label) {
	page.on('console', (m) => {
		if (m.type() === 'error' || m.type() === 'warning') report.consoleErrors.push({ label, type: m.type(), text: m.text().slice(0, 400) });
	});
	page.on('pageerror', (e) => report.consoleErrors.push({ label, type: 'pageerror', text: String(e).slice(0, 400) }));
	page.on('response', (r) => {
		if (r.status() >= 400) report.failedRequests.push({ label, status: r.status(), url: r.url().slice(0, 300) });
	});
}

// The cookie banner sits over the controls on a first visit: answer it the
// way a privacy-minded visitor would (Reject), so clicks reach the page.
async function dismissConsent(page) {
	const reject = page.locator('.tw-consent button[data-act="reject"]');
	if (await reject.isVisible().catch(() => false)) await reject.click();
}

async function shot(page, name) {
	const file = resolve(OUT, `${name}.png`);
	try {
		await page.screenshot({ path: file, timeout: 120_000 });
		report.shots.push(file);
	} catch (err) {
		report.shots.push(`${file} (failed: ${err.message.split('\n')[0]})`);
	}
}

// ── replay boundary ─────────────────────────────────────────────────────────

async function installReplay(page, { configured = true, signedIn = true } = {}) {
	const { buildSessionConfig, buildVoiceInstructions } = await import('../api/_lib/grok-voice.js');
	const { GROK_VOICE_MODEL } = await import('../api/_lib/chat-models.js');
	await page.route('**/api/voice/grok/session**', async (route) => {
		const req = route.request();
		if (req.method() === 'GET') {
			return route.fulfill({ json: { configured, model: GROK_VOICE_MODEL, default_voice: 'eve', input_rate: 16000, output_rate: 24000, ttl_seconds: 300, price_per_minute_usd: 0.08, voices: configured ? [{ id: 'eve', name: 'Eve', language: null }] : [] } });
		}
		if (!configured) return route.fulfill({ status: 503, json: { error: 'grok_voice_not_configured', error_description: 'Grok voice is not enabled on this server yet.' } });
		const body = JSON.parse(req.postData() || '{}');
		const session = buildSessionConfig({ instructions: buildVoiceInstructions(null, { owner: false }), voice: 'eve', mode: body.mode === 'world' ? 'world' : null });
		return route.fulfill({
			json: { client_secret: 'replay-secret', expires_at: Math.floor(Date.now() / 1000) + 300, ws_url: `wss://api.x.ai/v1/realtime?model=${GROK_VOICE_MODEL}`, model: GROK_VOICE_MODEL, session },
		});
	});
	await page.route('**/api/auth/me**', (route) =>
		signedIn ? route.fulfill({ json: { user: { id: '00000000-0000-4000-8000-00000000beef', username: 'world-proof', display_name: 'World proof' } } }) : route.fulfill({ status: 401, json: { error: 'unauthorized' } }),
	);
	await page.routeWebSocket(/wss:\/\/api\.x\.ai\/v1\/realtime.*/, (ws) => scriptedGrok(ws));
}

// A Grok that follows the documented protocol for one call per typed line.
function scriptedGrok(ws) {
	let seq = 0;
	const id = (p) => `${p}_${String(++seq).padStart(4, '0')}`;
	const send = (m) => ws.send(JSON.stringify({ event_id: id('event'), ...m }));
	let pendingCall = null;
	const configs = [];
	ws.onMessage((raw) => {
		const msg = JSON.parse(String(raw));
		if (msg.type === 'session.update') {
			configs.push(msg.session);
			if (configs.length === 1) send({ type: 'conversation.created', conversation: { id: 'conv_replay', object: 'realtime.conversation' } });
			send({ type: 'session.updated', session: msg.session });
			report.sessionTools = (msg.session.tools || []).map((t) => t.name || t.type);
			return;
		}
		if (msg.type === 'conversation.item.create' && msg.item?.type === 'message' && msg.item.role === 'user') {
			const text = msg.item.content?.[0]?.text || '';
			const step = SCRIPT.find((s) => s.say === text);
			pendingCall = step ? { name: step.call[0], args: step.call[1] } : null;
			return;
		}
		if (msg.type === 'conversation.item.create' && msg.item?.type === 'function_call_output') {
			pendingCall = { output: JSON.parse(msg.item.output) };
			return;
		}
		if (msg.type === 'response.create') {
			const resp = id('resp');
			send({ type: 'response.created', response: { id: resp, object: 'realtime.response', status: 'in_progress', output: [] } });
			if (pendingCall?.name) {
				const call = pendingCall;
				pendingCall = null;
				send({ type: 'response.function_call_arguments.done', response_id: resp, item_id: id('msg'), output_index: 0, call_id: id('call'), name: call.name, arguments: JSON.stringify(call.args) });
			} else {
				const out = pendingCall?.output || {};
				pendingCall = null;
				const line = out.error ? out.error : out.status === 'placed' ? `There it is, the ${out.name}.` : out.status === 'set' ? `It is ${out.mood} now.` : out.status === 'doing' ? 'Watch this.' : 'Done.';
				const item = id('msg');
				// 120 ms of silence at 24 kHz PCM16: the player and lip sync path run for real.
				send({ type: 'response.output_audio.delta', response_id: resp, item_id: item, output_index: 0, content_index: 0, delta: Buffer.alloc(5760).toString('base64') });
				send({ type: 'response.output_audio_transcript.delta', response_id: resp, item_id: item, output_index: 0, content_index: 0, delta: line });
				send({ type: 'response.output_audio_transcript.done', response_id: resp, item_id: item, output_index: 0, content_index: 0, transcript: line });
			}
			send({ type: 'response.done', response: { id: resp, object: 'realtime.response', status: 'completed' } });
		}
	});
}

// ── the run ─────────────────────────────────────────────────────────────────

const page = await context.newPage();
watch(page, 'builder');
if (!LIVE) await installReplay(page);
const t0 = Date.now();
await page.goto(`${BASE}/voice/grok/world`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
await page.waitForFunction(() => !document.getElementById('gw-connect').disabled, null, { timeout: 300_000 });
report.avatarReadyMs = Date.now() - t0;
await dismissConsent(page);
await shot(page, '01-ready');

await page.click('#gw-connect');
try {
	await page.waitForFunction(() => !document.getElementById('gw-type-input').disabled, null, { timeout: 60_000 });
} catch (err) {
	report.connectError = err.message.split('\n')[0];
	report.pageState = await page.evaluate(() => ({
		kicker: document.getElementById('gw-kicker').textContent,
		state: document.getElementById('gw-state').textContent,
		banner: document.getElementById('gw-banner').textContent.replace(/\s+/g, ' ').trim(),
	}));
	await shot(page, '00-connect-failed');
	writeFileSync(resolve(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
	console.error('FAIL could not open the Grok session:', JSON.stringify(report.pageState), JSON.stringify(report.consoleErrors.slice(-8)));
	await context.close();
	process.exit(1);
}
report.engine = await page.textContent('#gw-kicker');

for (const step of SCRIPT) {
	const [before, repliesBefore] = await page.evaluate(() => [document.querySelectorAll('#gw-feed .gw-act').length, document.querySelectorAll('.gw-msg[data-role="assistant"][data-final="true"]').length]);
	const started = Date.now();
	await page.fill('#gw-type-input', step.say);
	await page.press('#gw-type-input', 'Enter');
	let outcome;
	try {
		await page.waitForFunction(
			({ before }) => {
				const items = [...document.querySelectorAll('#gw-feed .gw-act')];
				if (items.length <= before) return false;
				const s = items[0].dataset.status;
				return !['finding', 'making', 'retrying'].includes(s);
			},
			{ before },
			{ timeout: 120_000 },
		);
		// The spoken follow-up lands in the transcript after the tool output.
		await page.waitForFunction((n) => document.querySelectorAll('.gw-msg[data-role="assistant"][data-final="true"]').length > n, repliesBefore, { timeout: 30_000 });
		outcome = await page.evaluate(() => {
			const a = document.querySelector('#gw-feed .gw-act');
			return {
				tool: a.dataset.tool,
				status: a.dataset.status,
				title: a.querySelector('.gw-act-title').textContent,
				detail: a.querySelector('.gw-act-detail').hidden ? null : a.querySelector('.gw-act-detail').textContent,
				credit: a.querySelector('.gw-act-credit').hidden ? null : a.querySelector('.gw-act-credit').textContent,
				props: document.querySelector('agent-3d').getProps().map((p) => ({ id: p.id, title: p.title, slot: p.slot, onTopOf: p.onTopOf })),
				mood: document.getElementById('gw-stage').dataset.mood,
				reply: [...document.querySelectorAll('.gw-msg[data-role="assistant"]')].at(-1)?.textContent || null,
			};
		});
	} catch (err) {
		outcome = { error: err.message.split('\n')[0] };
	}
	const ok =
		!outcome.error &&
		outcome.props.length === step.expect.props &&
		(step.expect.failed ? outcome.status === 'failed' : outcome.status !== 'failed') &&
		(!step.expect.mood || outcome.mood === step.expect.mood);
	report.steps.push({ say: step.say, ok, ms: Date.now() - started, ...outcome });
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${step.say} -> ${outcome.error || `${outcome.tool} ${outcome.status} (${outcome.props.length} props)`}`);
}
report.placements = await page.evaluate(() => window.__gwPlacements);
const times = report.placements.map((p) => p.ms).sort((a, b) => a - b);
report.findToPlacedMedianMs = times.length ? times[Math.floor((times.length - 1) / 2)] : null;
await page.waitForTimeout(1500);
await shot(page, '02-built-night');

// Share: the link goes into the address bar (and the clipboard when allowed).
await dismissConsent(page);
try {
	await page.click('#gw-share', { timeout: 30_000 });
	report.shareClick = 'pointer';
} catch (err) {
	// Playwright's click waits for two animation frames in a row ("stable").
	// Headless Chromium draws WebGL on the CPU (SwiftShader), and with five props,
	// night light and a dance on a busy machine it can stop handing out frames, so
	// that wait never ends although the button is ready. Click it directly only
	// when it is enabled and laid out, and say so in the report.
	const ready = await page.evaluate(() => {
		const b = document.getElementById('gw-share');
		const r = b?.getBoundingClientRect();
		return Boolean(b && !b.disabled && !b.hidden && r.width > 0 && r.height > 0);
	});
	if (!ready) throw err;
	await page.evaluate(() => document.getElementById('gw-share').click());
	report.shareClick = 'dom (no animation frames for the pointer click)';
}
await page.waitForFunction(() => location.hash.startsWith('#w='), null, { timeout: 10_000 });
const shareUrl = await page.evaluate(() => location.href);
const builtProps = await page.evaluate(() => document.querySelector('agent-3d').getProps().map((p) => p.title));

// Open the link as a visitor with no Grok session available (replay: the
// broker says not configured), the state production is in without a key.
// A visitor is someone else's browser: close the builder so two software-GL
// stages do not share one CPU (headless Chromium draws about one frame a second).
await page.close();
const visitor = await context.newPage();
watch(visitor, 'visitor');
if (!LIVE) await installReplay(visitor, { configured: false, signedIn: false });
await visitor.goto(shareUrl, { waitUntil: 'domcontentloaded', timeout: 180_000 });
await visitor.waitForTimeout(500);
await dismissConsent(visitor);
let shared;
try {
	await visitor.waitForFunction((n) => document.querySelector('agent-3d')?.getProps?.().length === n, builtProps.length, { timeout: 300_000 });
	await visitor.waitForFunction(() => document.getElementById('gw-stage').dataset.mood === 'night', null, { timeout: 120_000 });
	shared = await visitor.evaluate(() => ({
		props: document.querySelector('agent-3d').getProps().map((p) => p.title),
		mood: document.getElementById('gw-stage').dataset.mood,
		banner: document.getElementById('gw-banner').textContent.replace(/\s+/g, ' ').trim(),
		kicker: document.getElementById('gw-kicker').textContent,
	}));
} catch (err) {
	shared = { error: err.message.split('\n')[0] };
}
report.share = { url: shareUrl, length: shareUrl.length, built: builtProps, ...shared, ok: !shared.error && JSON.stringify(shared.props) === JSON.stringify(builtProps) };
console.log(`${report.share.ok ? 'ok  ' : 'FAIL'} shared link rebuilds ${builtProps.length} props for a visitor without Grok`);
await visitor.waitForTimeout(1500);
await shot(visitor, '03-shared-link-no-grok');

report.finishedAt = new Date().toISOString();
report.ok = report.steps.every((s) => s.ok) && report.share.ok;
writeFileSync(resolve(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(`find to placed, median of ${times.length}: ${report.findToPlacedMedianMs} ms`);
console.log(`report: ${resolve(OUT, 'report.json')}`);
await context.close();
process.exit(report.ok ? 0 : 1);
