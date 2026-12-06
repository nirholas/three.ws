#!/usr/bin/env node
// splat-avatar-e2e: drive /splat-avatar in headless Chromium from upload to a
// saved, animated, agent-attached avatar, then delete it, against the local API.
//
// What runs for real:
//   - the page, the scan rig (Spark, MediaPipe Pose, triangulation, fit, binding)
//     on the MIT sample scan from the gitignored .cache (scripts/fetch-splat-scans.mjs)
//   - server/index.mjs, the same process production runs, in this process, on a
//     throwaway in-process Postgres with the production schema
//     (scripts/lib/isolated-db.mjs), so the account, avatar and agents it makes
//     never touch the production database
//   - the production object storage credential, so the avatar is stored where
//     production stores it (while R2 refuses that credential, the API signs for
//     the GCS fallback bucket, as production does), the content screen, the
//     thumbnail, agent attach and delete
//   - Vite on the dev port (default 4898), proxying /api to that local server
//
// The scan is a scan of a real person, so the run deletes the avatar it saved and
// proves the stored objects are gone before it exits. Screenshots and the JSON
// report go to the gitignored .cache/splat-avatar-e2e/ for the same reason.
//
// The bucket's CORS rule lists the production origins and two fixed dev ports,
// not 4898, so the browser's PUT to the signed URL is carried by Playwright's
// request layer (route.fetch) to the same signed URL. The bytes, the signature
// and the bucket are the real ones; only the browser's CORS check is skipped.
//
// Usage (storage vars from the Cloud Run service, written to a private file):
//   for v in S3_ENDPOINT S3_BUCKET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY S3_PUBLIC_DOMAIN STORAGE_FALLBACK_BUCKET; do
//     printf '%s=%q\n' "$v" "$(node scripts/read-service-env.mjs "^$v\$" --raw)"; done > <private-file>
//   set -a; . <private-file>; set +a
//   CLOUDSDK_CORE_ACCOUNT=<operator account> node --env-file=.env.local scripts/splat-avatar-e2e.mjs [--port 4898] [--skip-rejections]
// The operator account signs the fallback-bucket calls (see startLocalApi); leave
// CLOUDSDK_CORE_ACCOUNT unset when gcloud's active account can already read the bucket.
//
// Rendering in software GL takes about five minutes per scan; the full run with
// the three rejection scans takes about half an hour.

import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, truncateSync, writeFileSync, mkdirSync, closeSync, openSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { chromium } from 'playwright';
import { CHROME_ARGS, INERT_VITE_CLIENT } from './capture-splat-scan-fixture.mjs';
import { describeScanError, MAX_SCAN_BYTES } from '../src/splat-avatar/scan/scan-errors.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const DEV_PORT = Number(flag('--port', 4898));
const ORIGIN = `http://localhost:${DEV_PORT}`;
const OUT = resolve(flag('--out', join(ROOT, '.cache', 'splat-avatar-e2e')));
const SKIP_REJECTIONS = args.includes('--skip-rejections');
const SCANS = join(ROOT, '.cache', 'splat-scans');
const RIG_TIMEOUT = 20 * 60_000;

const REJECTIONS = [
	{ file: 'sample4-sitting.ply', code: 'pose_sitting' },
	{ file: 'sample4-bystander.ply', code: 'partial_body' },
	{ file: 'sample4-empty.ply', code: 'not_a_person' },
];

const log = (line) => console.log(`[e2e] ${line}`);

function fail(message) {
	throw new Error(message);
}

function freePort() {
	return new Promise((ok, bad) => {
		const s = createServer();
		s.once('error', bad);
		s.listen(0, '127.0.0.1', () => {
			const { port } = s.address();
			s.close(() => ok(port));
		});
	});
}

async function waitFor(check, { timeout, every = 500, what }) {
	const until = Date.now() + timeout;
	for (;;) {
		try {
			if (await check()) return;
		} catch {
			// Not up yet: the next poll asks again.
		}
		if (Date.now() > until) fail(`timed out waiting for ${what}`);
		await new Promise((r) => setTimeout(r, every));
	}
}

async function meanPixelDiff(a, b) {
	const [ra, rb] = await Promise.all([a, b].map((png) => sharp(png).removeAlpha().raw().toBuffer()));
	if (ra.length !== rb.length) return Infinity;
	let sum = 0;
	for (let i = 0; i < ra.length; i++) sum += Math.abs(ra[i] - rb[i]);
	return sum / ra.length;
}

// Share of the preview's pixels brighter than the dark stage, the grid and the
// thin crop-box lines. Measured on this sample: 0.45% for the box alone, 2.03%
// with the cropped person standing in it.
async function brightShare(png) {
	const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
	let bright = 0;
	for (let i = 0; i < data.length; i += 3) if (Math.max(data[i], data[i + 1], data[i + 2]) > 90) bright++;
	return bright / (info.width * info.height);
}

// Logs the page's own rig progress line (step, views done, time so far) every
// 20 seconds while `work` runs, so a slow software-GL rig can be told apart
// from a stuck one.
async function withRigProgress(page, work) {
	let last = '';
	const timer = setInterval(async () => {
		const text = await page.evaluate(() => {
			const busy = document.getElementById('sa-busy');
			if (!busy || busy.hidden) return '';
			return `${document.getElementById('sa-busy-title').textContent}: ${document.getElementById('sa-busy-detail').textContent}`;
		}).catch(() => '');
		if (text && text !== last) {
			last = text;
			log(`rig progress: ${text}`);
		}
	}, 20_000);
	try {
		return await work;
	} finally {
		clearInterval(timer);
	}
}

const SCAN_VISIBLE_SHARE = 0.01;
const SCAN_VISIBLE_TIMEOUT = 90_000;

// The orient and crop previews must show the scan once it has been drawn,
// without the visitor having to drag first. Polls until the splats are on
// screen or the deadline passes.
async function expectScanVisible(page, step) {
	const canvas = page.locator('#sa-canvas');
	const deadline = Date.now() + SCAN_VISIBLE_TIMEOUT;
	let share = 0;
	while (Date.now() < deadline) {
		// A clipped page screenshot, because an element screenshot first waits
		// for two identical animation frames, which a starved software-GL page
		// may not produce for minutes.
		const clip = await canvas.boundingBox();
		share = await brightShare(await page.screenshot({ clip, timeout: SHOT_TIMEOUT, animations: 'disabled' }));
		if (share > SCAN_VISIBLE_SHARE) {
			log(`${step} preview shows the scan: ${(share * 100).toFixed(2)}% of its pixels lit`);
			return;
		}
		await page.waitForTimeout(1000);
	}
	fail(`the ${step} preview never showed the scan (${(share * 100).toFixed(2)}% of its pixels lit after ${SCAN_VISIBLE_TIMEOUT / 1000}s)`);
}

// The avatar page and the agent page show a saved splat avatar as the person's
// scan: an <agent-3d> stage whose viewer mounted the Spark body (model-viewer
// would draw only the grey proxy mesh), its clip bar shown, and the scan lit.
async function expectProfilePlaysScan(page, step) {
	if (await page.locator('#av-viewer').count()) fail(`the ${step} renders the splat avatar in <model-viewer>, which shows only its proxy mesh`);
	await page.locator('#av-splat').waitFor({ state: 'attached', timeout: 120_000 });
	const deadline = Date.now() + SCAN_VISIBLE_TIMEOUT * 2;
	let state = null;
	while (Date.now() < deadline) {
		state = await page.evaluate(() => ({
			mounted: !!document.getElementById('av-splat')?._viewer?._splatAvatar,
			bar: document.getElementById('av-anim-bar')?.getAttribute('data-visible') === '1',
			note: document.getElementById('av-stage-loading')?.textContent || '',
			clips: [...document.querySelectorAll('#av-anim-clips [data-clip]')].map((b) => b.dataset.clip),
		}));
		if (state.note.startsWith("Couldn't")) fail(`the ${step} says: ${state.note}`);
		if (state.mounted && state.bar) break;
		await page.waitForTimeout(1000);
	}
	if (!state?.mounted || !state.bar) fail(`the ${step} never mounted the scan: ${JSON.stringify(state)}`);
	if (state.clips.join() !== 'idle,walk,wave,dance') fail(`the ${step} offers clips ${state.clips.join()}`);
	// The body mounts before Spark has sorted and drawn its splats, so poll the
	// stage the way expectScanVisible polls the creator's previews.
	const clip = await page.locator('#av-stage').boundingBox();
	const litBy = Date.now() + SCAN_VISIBLE_TIMEOUT;
	let share = 0;
	while (Date.now() < litBy) {
		share = await brightShare(await page.screenshot({ clip, timeout: SHOT_TIMEOUT, animations: 'disabled' }));
		if (share > SCAN_VISIBLE_SHARE) break;
		await page.waitForTimeout(1000);
	}
	if (!(share > SCAN_VISIBLE_SHARE)) fail(`the ${step} stage stays dark (${(share * 100).toFixed(2)}% of its pixels lit after ${SCAN_VISIBLE_TIMEOUT / 1000}s)`);
	log(`${step} plays the scan in <agent-3d>: Spark body mounted, clips ${state.clips.join(', ')}, ${(share * 100).toFixed(2)}% of the stage lit`);
}

// ---------------------------------------------------------------------------
// Local API

async function startLocalApi() {
	for (const v of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
		if (!process.env[v]) fail(`missing ${v}: load the storage vars first (see the usage at the top of this file)`);
	}
	// The API signs fallback-bucket calls with the metadata identity first. On a GCE
	// developer VM that identity's scopes exclude storage, so every fallback write,
	// delete and the deletion check would 403. Sign them as the operator (gcloud) instead.
	if (process.env.STORAGE_FALLBACK_BUCKET && !process.env.K_SERVICE) {
		const r = spawnSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' });
		if (r.status !== 0) fail(`gcloud auth print-access-token failed (${(r.stderr || '').trim().split('\n').pop()}): run gcloud auth login, or set CLOUDSDK_CORE_ACCOUNT to an account that can read the fallback bucket`);
		const { useOperatorAccessToken } = await import('../api/_lib/gcp-auth.js');
		useOperatorAccessToken(r.stdout);
	}
	// The API writes absolute links to its own pages and proxies (a private avatar's
	// GLB is <PUBLIC_BASE_URL>/api/avatars/:id/glb); point them at this run's origin,
	// as production points them at https://three.ws.
	process.env.PUBLIC_BASE_URL = ORIGIN;
	process.env.DATABASE_URL = 'postgres://isolated.invalid/isolated';
	process.env.JWT_SECRET = randomBytes(32).toString('hex');
	for (const v of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'REDIS_URL', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'RESEND_API_KEY']) {
		delete process.env[v];
	}
	const apiPort = await freePort();
	process.env.PORT = String(apiPort);

	const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
	const { sql } = await useIsolatedDb();
	const [user] = await sql`insert into users (email, display_name, email_verified) values ('splat-avatar-e2e@example.invalid', 'Splat avatar E2E', true) returning id`;
	const { createSession } = await import('../api/_lib/auth.js');
	const session = await createSession({ userId: user.id, userAgent: 'splat-avatar-e2e', ip: '127.0.0.1', recordActivity: false });
	await import('../server/index.mjs');
	await waitFor(async () => (await fetch(`http://127.0.0.1:${apiPort}/api/auth/me`, { headers: { cookie: `__Host-sid=${session}` } })).ok, { timeout: 60_000, what: 'the local API' });
	log(`local API on :${apiPort}, user ${user.id}`);
	return { sql, apiPort, userId: user.id, session };
}

async function startVite(apiPort) {
	const inUse = await fetch(ORIGIN).then(() => true, () => false);
	if (inUse) fail(`port ${DEV_PORT} is already serving; stop that server so this run's Vite can proxy /api to the local API`);
	const child = spawn('npx', ['vite', '--port', String(DEV_PORT), '--strictPort'], {
		cwd: ROOT,
		env: { ...process.env, DEV_API_PROXY: `http://127.0.0.1:${apiPort}` },
		stdio: ['ignore', 'pipe', 'pipe'],
		detached: true,
	});
	let tail = '';
	const keep = (d) => {
		tail = (tail + d).slice(-4000);
	};
	child.stdout.on('data', keep);
	child.stderr.on('data', keep);
	await waitFor(async () => (await fetch(`${ORIGIN}/splat-avatar`)).ok, { timeout: 180_000, every: 1000, what: `Vite on ${DEV_PORT}\n${tail}` });
	log(`Vite on ${DEV_PORT}, /api -> :${apiPort}`);
	return () => {
		try {
			process.kill(-child.pid, 'SIGTERM');
		} catch {
			// Already gone.
		}
	};
}

// ---------------------------------------------------------------------------
// Browser

// Console lines that are not the page's: Chromium's software GL reporting its
// own readback cost (realism-combined-check.mjs ignores the same line), and
// @mediapipe/tasks-vision's built-in usage logger, which every task POSTs to
// odml.pa.googleapis.com with a key taken from its wasm and no option to turn
// off; Google answered it with a 403 on the 2026-12-06 run.
const notThePage = (c) => c.source === 'mediapipe-wasm'
	|| /GPU stall due to ReadPixels/.test(c.text)
	|| (c.source.startsWith('https://odml.pa.googleapis.com/') && / status of 403 /.test(c.text));

function watch(page, report, label) {
	page.on('console', (m) => {
		const type = m.type();
		if (type !== 'error' && type !== 'warning') return;
		const text = m.text();
		const loc = m.location();
		// MediaPipe's WebAssembly graph logs through glog ("W1205 19:42:18 file.cc:81] ...").
		const source = /^[WE]\d{4} \d\d:\d\d:\d\d/.test(text) ? 'mediapipe-wasm' : loc?.url || '';
		report.console.push({ page: label, type, text: text.slice(0, 400), source });
	});
	page.on('pageerror', (e) => report.console.push({ page: label, type: 'pageerror', text: e.message.slice(0, 400), source: '' }));
	page.on('response', (r) => {
		const url = new URL(r.url());
		if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/cdn/')) {
			report.network.push({ page: label, method: r.request().method(), path: url.pathname, status: r.status() });
		}
	});
}

// Every context asks for reduced motion, a real user setting the site honours:
// the decorative chrome (the footer floor, the nav pulse, the walk trail) then
// stops, which in software GL is the difference between a screenshot taking
// two seconds and two minutes. The happy path switches it off at runtime for
// the clip check, so the avatar's motion is measured with motion allowed.
async function newPage(browser, session, report, label, viewport = { width: 1440, height: 960 }, extra = {}) {
	const context = await browser.newContext({ viewport, reducedMotion: 'reduce', ...extra });
	await context.addCookies([{ name: '__Host-sid', value: session, domain: 'localhost', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
	const page = await context.newPage();
	await page.route('**/@vite/client', (r) => r.fulfill({ body: INERT_VITE_CLIENT, contentType: 'text/javascript' }));
	watch(page, report, label);
	return page;
}

// Software GL composites every frame on the CPU, and the page is mid-render
// (the Spark preview, the rig worker), so one screenshot can take tens of
// seconds on a busy machine; CSS animations are frozen so frames settle.
const SHOT_TIMEOUT = 180_000;

// The site-wide cookie banner and the "have you tried" tip card sit over the
// stage at the bottom of the page. A visitor closes them; so does the run,
// with the same buttons, before every screenshot and whenever one would
// block a click.
const OVERLAY_CLOSERS = ['.tw-consent [data-act="reject"]', 'button[aria-label="Dismiss suggestion"]'];

async function dismissOverlays(page) {
	for (const sel of OVERLAY_CLOSERS) {
		const button = page.locator(sel);
		if (await button.isVisible().catch(() => false)) await button.click().catch(() => {});
	}
}

async function shot(page, report, name, locator) {
	const path = join(OUT, `${name}.png`);
	await dismissOverlays(page);
	await (locator || page).screenshot({ path, timeout: SHOT_TIMEOUT, animations: 'disabled' });
	report.screenshots.push(path);
	log(`screenshot ${name}`);
	return path;
}

async function openCreator(page) {
	await page.goto(`${ORIGIN}/splat-avatar`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
	await page.locator('#sa-empty').waitFor({ state: 'visible', timeout: 60_000 });
	for (const sel of OVERLAY_CLOSERS) {
		await page.addLocatorHandler(page.locator(sel), (button) => button.click(), { noWaitAfter: true });
	}
	// The consent banner opens, and takes focus, the moment its module boots,
	// which on a loaded machine can be long after the page looks ready. Wait
	// for the boot so the banner cannot open mid-journey and catch a keypress.
	await page.waitForFunction(() => 'threewsConsent' in window, null, { timeout: 120_000 });
	await dismissOverlays(page);
}

async function loadScan(page, path) {
	await page.locator('#sa-file').setInputFiles(path);
}

async function toCropAndRig(page) {
	await page.locator('#sa-card-orient').waitFor({ state: 'visible', timeout: RIG_TIMEOUT });
	await page.locator('#sa-to-crop').click();
	await page.locator('#sa-card-crop').waitFor({ state: 'visible', timeout: 30_000 });
	await page.locator('#sa-rig').click();
}

async function expectError(page, code) {
	await page.locator('#sa-error').waitFor({ state: 'visible', timeout: RIG_TIMEOUT });
	const title = (await page.locator('#sa-error-title').textContent()).trim();
	const detail = (await page.locator('#sa-error-detail').textContent()).trim();
	const fix = (await page.locator('#sa-error-fix').textContent()).trim();
	const want = describeScanError({ code }).title;
	if (title !== want) fail(`expected the ${code} error ("${want}"), the page showed "${title}: ${detail}"`);
	if (!fix) fail(`the ${code} error shows no fix`);
	return { code, title, detail, fix };
}

async function apiCall(page, path, { method = 'GET', body, csrf = false } = {}) {
	return page.evaluate(
		async ({ path, method, body, csrf }) => {
			const headers = { 'content-type': 'application/json' };
			if (csrf) {
				const t = await (await fetch('/api/csrf-token', { credentials: 'include' })).json();
				headers['x-csrf-token'] = t.token;
			}
			const r = await fetch(path, { method, credentials: 'include', headers, body: body ? JSON.stringify(body) : undefined });
			const text = await r.text();
			let json = null;
			try {
				json = JSON.parse(text);
			} catch {
				// Not JSON: the text is reported instead.
			}
			return { status: r.status, json, text: text.slice(0, 400) };
		},
		{ path, method, body, csrf },
	);
}

// ---------------------------------------------------------------------------
// The journeys

async function happyPath(browser, api, report) {
	const page = await newPage(browser, api.session, report, 'save');
	await openCreator(page);
	await shot(page, report, '01-empty');

	// Keyboard only from here to the saved avatar: the drop zone opens the picker on Enter.
	const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#sa-empty').press('Enter')]);
	await chooser.setFiles(join(SCANS, 'sample4.ply'));
	await page.locator('#sa-busy').waitFor({ state: 'visible', timeout: 30_000 });
	await shot(page, report, '02-reading');

	await page.locator('#sa-card-orient').waitFor({ state: 'visible', timeout: RIG_TIMEOUT });
	await page.locator('#sa-busy').waitFor({ state: 'hidden', timeout: 60_000 });
	await expectScanVisible(page, 'orient');
	await page.locator('#sa-to-crop').focus();
	await shot(page, report, '03-orient-focus');
	await page.keyboard.press('Enter');

	await page.locator('#sa-card-crop').waitFor({ state: 'visible', timeout: 30_000 });
	await expectScanVisible(page, 'crop');
	await shot(page, report, '04-crop');
	await page.locator('#sa-rig').focus();
	await page.keyboard.press('Space');

	await withRigProgress(page, page.locator('#sa-rig-steps li[data-step="render"].is-done').waitFor({ state: 'attached', timeout: RIG_TIMEOUT }));
	await shot(page, report, '05-rigging');

	await withRigProgress(page, page.locator('#sa-card-save').waitFor({ state: 'visible', timeout: RIG_TIMEOUT }));
	await page.waitForFunction(() => {
		const el = document.getElementById('sa-result');
		return el && !el.hidden && el.getAttribute('src');
	}, null, { timeout: 60_000 });
	await page.waitForTimeout(4000);
	await shot(page, report, '06-rigged-idle');
	const quality = (await page.locator('#sa-quality').innerText()).replace(/\s+/g, ' ').trim();

	// Animated: the wave clip changes the rendered pixels from frame to frame.
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await page.locator('#sa-clips [data-clip="wave"]').focus();
	await page.keyboard.press('Enter');
	await page.waitForTimeout(1500);
	const stage = page.locator('#sa-stage');
	const frameA = await stage.screenshot({ timeout: SHOT_TIMEOUT });
	await page.waitForTimeout(700);
	const frameB = await stage.screenshot({ timeout: SHOT_TIMEOUT });
	const waveDiff = await meanPixelDiff(frameA, frameB);
	writeFileSync(join(OUT, '07-wave-a.png'), frameA);
	writeFileSync(join(OUT, '07-wave-b.png'), frameB);
	report.screenshots.push(join(OUT, '07-wave-a.png'), join(OUT, '07-wave-b.png'));
	if (!(waveDiff > 0.5)) fail(`the wave clip did not move the avatar (mean pixel difference ${waveDiff.toFixed(3)})`);
	log(`wave clip moves the avatar: mean pixel difference ${waveDiff.toFixed(2)} between two frames taken in sequence`);
	await page.emulateMedia({ reducedMotion: 'reduce' });

	// Name, subject and consent by keyboard.
	await page.locator('#sa-name').focus();
	await page.keyboard.press('ControlOrMeta+A');
	await page.keyboard.type('E2E scan avatar');
	await page.locator('input[name="sa-subject"][value="self"]').focus();
	await page.keyboard.press('Space');
	await page.locator('#sa-consent').focus();
	await page.keyboard.press('Space');
	await page.locator('#sa-visibility').selectOption('private');
	if (await page.locator('#sa-save').isDisabled()) fail('Save stays disabled with a name, a subject and consent');
	await shot(page, report, '08-save-form');

	// Carry the browser's PUT to the signed URL (see the header); screenshot the
	// uploading state while that PUT is in flight.
	let uploadShot = null;
	let storagePut = null;
	await page.context().route(/^https:\/\/(storage\.googleapis\.com|[^/]+\.r2\.cloudflarestorage\.com)\//, async (route) => {
		const req = route.request();
		if (req.method() === 'OPTIONS') {
			await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': ORIGIN, 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': '*' } });
			return;
		}
		if (!uploadShot) uploadShot = await shot(page, report, '09-uploading');
		const res = await route.fetch();
		storagePut = { host: new URL(req.url()).host, status: res.status(), bytes: req.postDataBuffer()?.length || 0 };
		report.network.push({ page: 'save', method: req.method(), path: `${storagePut.host} (signed upload)`, status: res.status() });
		await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': ORIGIN } });
	});
	const created = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/avatars' && r.request().method() === 'POST', { timeout: 300_000 });
	await page.locator('#sa-save').focus();
	await page.keyboard.press('Enter');
	const createdRes = await created;
	const createdBody = await createdRes.json().catch(() => null);
	if (createdRes.status() !== 201) fail(`POST /api/avatars answered ${createdRes.status()}: ${JSON.stringify(createdBody)}`);
	await page.locator('#sa-card-done').waitFor({ state: 'visible', timeout: 120_000 });
	await shot(page, report, '10-done');
	const doneNote = (await page.locator('#sa-done-note').textContent()).trim();
	const avatar = createdBody.avatar;
	log(`saved avatar ${avatar.id} (${avatar.visibility}), content screen: ${createdBody.moderation?.verdict}`);

	// My avatars lists it as a splat avatar.
	const mine = await apiCall(page, '/api/avatars/mine');
	const listed = (mine.json?.avatars || mine.json?.items || []).find((a) => a.id === avatar.id);
	if (mine.status !== 200 || !listed) fail(`/api/avatars/mine does not list the avatar: ${mine.status} ${mine.text}`);
	if (listed.kind !== 'splat_avatar') fail(`/api/avatars/mine lists it as ${listed.kind}`);

	const [row] = await api.sql`select storage_key, thumbnail_key, source_meta from avatars where id = ${avatar.id}`;

	// Every new avatar gets an agent; it also attaches to another agent through PUT /api/agents/:id.
	let provisioned = null;
	await waitFor(async () => {
		[provisioned] = await api.sql`select id from agent_identities where user_id = ${api.userId} and avatar_id = ${avatar.id} and deleted_at is null`;
		return !!provisioned;
	}, { timeout: 60_000, what: 'the agent provisioned for the new avatar' });
	const [second] = await api.sql`insert into agent_identities (user_id, name, is_public) values (${api.userId}, 'Splat E2E second agent', false) returning id`;
	const attach = await apiCall(page, `/api/agents/${second.id}`, { method: 'PUT', body: { avatar_id: avatar.id }, csrf: true });
	if (attach.status !== 200) fail(`attaching to an agent answered ${attach.status}: ${attach.text}`);
	const [attached] = await api.sql`select avatar_id from agent_identities where id = ${second.id}`;
	if (attached.avatar_id !== avatar.id) fail('the agent does not point at the avatar after PUT');

	// The avatar page and the agent page both play it.
	await page.goto(`${ORIGIN}/avatars/${encodeURIComponent(avatar.id)}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
	await expectProfilePlaysScan(page, 'avatar page');
	await shot(page, report, '11-avatar-page');
	await page.goto(`${ORIGIN}/agent/${provisioned.id}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
	await expectProfilePlaysScan(page, 'agent page');
	await shot(page, report, '12-agent-page');

	// Delete: the record, the stored scan and its thumbnail go.
	await page.goto(`${ORIGIN}/splat-avatar`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
	const del = await apiCall(page, `/api/avatars/${avatar.id}`, { method: 'DELETE', csrf: true });
	if (del.status !== 200 && del.status !== 204) fail(`DELETE answered ${del.status}: ${del.text}`);
	const after = await apiCall(page, '/api/avatars/mine');
	if ((after.json?.avatars || after.json?.items || []).some((a) => a.id === avatar.id)) fail('the deleted avatar is still listed');
	// deleteAvatar answers once the row is soft-deleted and removes the objects
	// right after (api/_lib/avatars.js), so poll for them to go.
	const keys = [row.storage_key, row.thumbnail_key].filter(Boolean);
	const goneBy = Date.now() + 60_000;
	let gone = await storageGone(keys);
	while (gone.some((g) => !g.gone) && Date.now() < goneBy) {
		await new Promise((r) => setTimeout(r, 2000));
		gone = await storageGone(keys);
	}
	if (gone.some((g) => !g.gone)) fail(`stored objects survive the delete after 60 s: ${JSON.stringify(gone)}`);
	log(`deleted: ${gone.map((g) => g.key).join(', ')} no longer stored`);

	await page.context().close();
	return {
		avatar: { id: avatar.id, visibility: avatar.visibility, kind: listed.kind, storage_key: row.storage_key, thumbnail_key: row.thumbnail_key, splat_avatar: row.source_meta?.splat_avatar, likeness_consent: row.source_meta?.likeness_consent },
		moderation: createdBody.moderation,
		doneNote,
		quality,
		waveDiff,
		storagePut,
		agents: { provisioned: provisioned.id, attached: second.id },
		deleted: gone,
	};
}

async function storageGone(keys) {
	const r2 = await import('../api/_lib/r2.js');
	const fb = await import('../api/_lib/storage-fallback.js');
	const out = [];
	for (const key of keys) {
		const inFallback = fb.fallbackBucket() ? await fb.fallbackHead(key) : null;
		// A missing key reads as 404 from R2, or as the credential refusal while R2 refuses it.
		const inR2 = await r2.r2Unguarded().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key })).then(
			() => 'present',
			(err) => (err?.$metadata?.httpStatusCode === 404 ? 'absent' : `unreadable (${err?.$metadata?.httpStatusCode || err?.name})`),
		);
		out.push({ key, fallback: inFallback ? 'present' : 'absent', r2: inR2, gone: !inFallback && inR2 !== 'present' });
	}
	return out;
}

async function fileErrors(browser, api, report) {
	const out = [];
	// A file over the limit is refused before a byte is read. The file is sparse, so it takes no disk.
	const big = join(OUT, 'too-large.ply');
	closeSync(openSync(big, 'w'));
	truncateSync(big, MAX_SCAN_BYTES + 1024 * 1024);
	const page = await newPage(browser, api.session, report, 'file-errors');
	await openCreator(page);
	await loadScan(page, big);
	out.push(await expectError(page, 'file_too_large'));
	await shot(page, report, '20-error-too-large');

	const junk = join(OUT, 'notes.ply');
	writeFileSync(junk, 'These are meeting notes saved with the wrong extension.\n'.repeat(40));
	await loadScan(page, junk);
	await page.locator('#sa-error').waitFor({ state: 'visible', timeout: 60_000 });
	const title = (await page.locator('#sa-error-title').textContent()).trim();
	const code = ['unsupported_format', 'decode_failed'].find((c) => describeScanError({ code: c }).title === title);
	if (!code) fail(`a text file renamed .ply showed "${title}"`);
	out.push({ code, title, detail: (await page.locator('#sa-error-detail').textContent()).trim() });
	await shot(page, report, '21-error-not-a-scan');
	await page.context().close();
	return out;
}

async function phone(browser, api, report) {
	const page = await newPage(browser, api.session, report, 'phone', { width: 390, height: 844 }, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
	await openCreator(page);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	if (overflow > 0) fail(`the page scrolls sideways by ${overflow}px at 390px wide`);
	await shot(page, report, '30-phone-empty');
	await page.locator('#sa-card-guide').scrollIntoViewIfNeeded();
	await shot(page, report, '31-phone-guide');
	const junk = join(OUT, 'notes.ply');
	await loadScan(page, junk);
	await page.locator('#sa-error').waitFor({ state: 'visible', timeout: 60_000 });
	await shot(page, report, '32-phone-error');
	const overflowAfter = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	if (overflowAfter > 0) fail(`the error state scrolls sideways by ${overflowAfter}px at 390px wide`);
	await page.context().close();
	return { width: 390, overflow, overflowAfter };
}

async function rejections(browser, api, report) {
	const out = [];
	for (const { file, code } of REJECTIONS) {
		const path = join(SCANS, file);
		if (!existsSync(path)) fail(`${path} is missing: run node scripts/build-splat-scan-variants.mjs`);
		const page = await newPage(browser, api.session, report, code);
		await openCreator(page);
		await loadScan(page, path);
		await toCropAndRig(page);
		const r = await expectError(page, code);
		await shot(page, report, `4${out.length}-error-${code}`);
		log(`${file}: ${r.title}: ${r.detail}`);
		out.push({ file, ...r });
		await page.context().close();
	}
	return out;
}

async function main() {
	if (!existsSync(join(SCANS, 'sample4.ply'))) fail('the MIT sample scan is missing: run node scripts/fetch-splat-scans.mjs');
	mkdirSync(OUT, { recursive: true });
	const report = { startedAt: new Date().toISOString(), origin: ORIGIN, screenshots: [], network: [], console: [] };
	const api = await startLocalApi();
	const stopVite = await startVite(api.apiPort);
	const browser = await chromium.launch({ args: CHROME_ARGS });
	try {
		report.fileErrors = await fileErrors(browser, api, report);
		report.phone = await phone(browser, api, report);
		report.saved = await happyPath(browser, api, report);
		if (!SKIP_REJECTIONS) report.rejections = await rejections(browser, api, report);
	} finally {
		report.finishedAt = new Date().toISOString();
		writeFileSync(join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
		await browser.close();
		stopVite();
	}

	const ours = report.console.filter((c) => !notThePage(c));
	const failedApi = report.network.filter((n) => n.status >= 400 && !(n.path === '/api/auth/me' && n.status === 401));
	log(`network: ${report.network.length} API and storage calls, ${failedApi.length} failed`);
	for (const n of failedApi) log(`  ${n.status} ${n.method} ${n.path} (${n.page})`);
	log(`console: ${ours.length} errors or warnings from the page, ${report.console.length - ours.length} from MediaPipe's logging and the software GL driver`);
	for (const c of ours) log(`  ${c.type} ${c.text} ${c.source}`);
	log(`report: ${join(OUT, 'report.json')}`);
	if (ours.length || failedApi.length) fail('the run logged console errors or failed API calls');
	log('PASS');
}

main().then(
	() => process.exit(0),
	(err) => {
		console.error(`[e2e] FAIL: ${err.stack || err.message}`);
		process.exit(1);
	},
);
