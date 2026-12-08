#!/usr/bin/env node
// Drive the OpenUSD export row's simulation check panel in a real browser
// (docs/openusd-export.md#simulation-check, workers/sim-validate):
//   1. unavailable: the API with no GCP_SIM_VALIDATE_URL (today's production)
//   2. unavailable: the sim service configured but not answering
//   3. pending, then the poll turning it into the finished verdict
//   4. error: the check could not run on the file
//   5. every finished verdict given with --section (passed and/or failed)
// Each state is checked for its tone, title, chips and links, for keyboard
// focus on the chips, and for zero console errors, at 1280px and 400px.
//
// Every job and simulation payload is built by the repo's own server code:
// toJob() from api/_lib/usd-export.js over a real export's status.json in the
// bucket, and toSimulation() / checkSimulation() from api/_lib/sim-validate.js
// over a real section printed by workers/sim-validate/simulate.py (from any
// export; the panel shows the verdict, not the asset). The
// browser's /api/forge/export-usd calls are answered with those payloads; the
// page, the creation and its GLB come from the dev server and its production
// API proxy as usual.
//
// Usage:
//   python workers/sim-validate/simulate.py asset.usd --out run > simulation.json
//   node scripts/verify-forge-openusd-sim-browser.mjs --export <status.json url> \
//     --section simulation.json [--section other.json] \
//     [--base http://localhost:4875] [--shots dir] [--error-detail "<worker error text>"]

import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { toJob } from '../api/_lib/usd-export.js';
import { toSimulation, checkSimulation } from '../api/_lib/sim-validate.js';

const { values: args } = parseArgs({
	options: {
		export: { type: 'string' },
		section: { type: 'string', multiple: true, default: [] },
		base: { type: 'string', default: 'http://localhost:4875' },
		shots: { type: 'string', default: join(process.env.TMPDIR || '/tmp', 'forge-openusd-sim-shots') },
		'error-detail': { type: 'string' },
	},
});
if (!args.export) {
	console.error('Pass --export <status.json url or path> of a finished OpenUSD export.');
	process.exit(2);
}
const BASE = args.base.replace(/\/$/, '');
mkdirSync(args.shots, { recursive: true });
const ENDPOINT = '/api/forge/export-usd';
const STAGES = ['fetching', 'physics', 'sensors', 'uploading'];
let failures = 0;

function check(label, ok, detail = '') {
	if (ok) console.log(`  ok    ${label}${detail ? ` (${detail})` : ''}`);
	else {
		failures++;
		console.error(`  FAIL  ${label}${detail ? ` :: ${detail}` : ''}`);
	}
}

async function readJson(src) {
	if (/^https?:/.test(src)) {
		const r = await fetch(src, { signal: AbortSignal.timeout(30000) });
		if (!r.ok) throw new Error(`${src}: HTTP ${r.status}`);
		return r.json();
	}
	return JSON.parse(readFileSync(src, 'utf8'));
}

async function serverUp() {
	for (let i = 0; i < 60; i++) {
		try {
			if ((await fetch(BASE, { signal: AbortSignal.timeout(5000) })).ok) return;
		} catch {
			// starting or restarting
		}
		await new Promise((r) => setTimeout(r, 3000));
	}
	throw new Error(`${BASE} did not answer`);
}

// ---- payloads, from the server's own code -----------------------------------
const exportRecord = await readJson(args.export);
if (exportRecord.status !== 'done' || !exportRecord.files?.usd) throw new Error('--export must be a finished export');
const job = toJob(exportRecord);
const creationId = exportRecord.request?.creation_id;
if (!creationId) throw new Error('the export record names no creation_id to open in Forge');
const checkId = `verify-${exportRecord.task_id.slice(0, 12)}`;
const reportUrl = (section) => `https://storage.googleapis.com/three-ws-avatar-reconstructions/sim/${checkId}-${section.status}/simulation.json`;

const verdicts = [];
for (const path of args.section) {
	const section = await readJson(path);
	verdicts.push({
		name: section.status,
		sim: toSimulation({ check_id: checkId, status: 'done', stage: 'done', stages: STAGES, simulation: section, files: { simulation: reportUrl(section) } }),
		section,
	});
}

const notConfigured = await checkSimulation(job, { config: () => ({ base: '', key: '' }) });
// A real connection refusal: nothing listens on port 9 here.
const workerDown = await checkSimulation(job, { config: () => ({ base: 'http://127.0.0.1:9', key: 'verify' }), timeoutMs: 3000 });
const pending = toSimulation({ check_id: checkId, status: 'running', stage: 'physics', stages: STAGES });
const errored = toSimulation({ check_id: checkId, status: 'error', error: args['error-detail'] });

// Each scenario: the payload the POST answers with, then what each later poll answers.
const scenarios = [
	{ name: 'unavailable-not-configured', first: notConfigured, then: [], expect: { tone: 'muted', title: /not run/i } },
	{ name: 'unavailable-worker-down', first: workerDown, then: [], expect: { tone: 'muted', title: /not run/i } },
	{ name: 'error', first: errored, then: [], expect: { tone: 'error', title: /could not run/i } },
	...verdicts.map((v) => ({
		name: `pending-then-${v.name}`,
		first: pending,
		then: [v.sim],
		expect: { tone: v.name, title: v.name === 'passed' ? /passed/i : /failed/i },
		pendingFirst: true,
		section: v.section,
	})),
];

// ---- browser -----------------------------------------------------------------
await serverUp();
const browser = await chromium.launch();
try {
	for (const width of [1280, 400]) {
		console.log(`\n== ${width}px ==`);
		const context = await browser.newContext({ viewport: { width, height: 900 } });
		const page = await context.newPage();
		const errors = [];
		page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
		page.on('pageerror', (e) => errors.push(String(e)));

		let scenario = scenarios[0];
		let polls = 0;
		await page.route(`**${ENDPOINT}**`, async (route) => {
			const req = route.request();
			let simulation;
			if (req.method() === 'POST') {
				polls = 0;
				simulation = scenario.first;
			} else {
				simulation = scenario.then[Math.min(polls, scenario.then.length - 1)] ?? scenario.first;
				polls += 1;
			}
			await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...job, simulation }) });
		});

		// The dev server reloads open pages when any watched file changes, and
		// other work on this tree changes files at any moment. A scenario that a
		// reload interrupted is run again on the fresh page.
		let loads = 0;
		page.on('load', () => loads++);
		async function openCreation() {
			for (let attempt = 1; ; attempt++) {
				try {
					await page.goto(`${BASE}/forge?share=${encodeURIComponent(creationId)}`, { waitUntil: 'load', timeout: 180000 });
					await page.locator('.export-item[data-format="openusd"]').waitFor({ state: 'attached', timeout: 120000 });
					await page.waitForFunction(() => !document.querySelector('.usd-row')?.hidden, null, { timeout: 120000 });
					return;
				} catch (err) {
					if (attempt >= 3) throw err;
					await serverUp();
				}
			}
		}
		await openCreation();
		check('the shared creation loads and the OpenUSD row is offered', true, creationId);

		for (const sc of scenarios) {
			for (let attempt = 1; ; attempt++) {
				const loadsBefore = loads;
				const failuresBefore = failures;
				try {
					await runScenario(sc);
					if (loads === loadsBefore) break;
				} catch (err) {
					if (loads === loadsBefore || attempt >= 3) throw err;
				}
				if (attempt >= 3) break;
				console.log(`  ..    ${sc.name}: the dev server reloaded the page mid-check; running it again`);
				failures = failuresBefore;
				await serverUp();
				await openCreation();
			}
		}

		async function runScenario(sc) {
			scenario = sc;
			const before = errors.length;
			const caret = page.locator('.export-caret');
			if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click();
			await page.locator('.export-item[data-format="openusd"]').click();
			const panel = page.locator('.usd-row .usd-sim');
			await panel.waitFor({ state: 'visible', timeout: 30000 });

			if (sc.pendingFirst) {
				const tone = await panel.getAttribute('data-tone');
				const busy = await panel.getAttribute('aria-busy');
				const pct = await panel.locator('[role="progressbar"]').getAttribute('aria-valuenow').catch(() => null);
				check(`${sc.name}: pending first, busy with a progress bar`, tone === 'pending' && busy === 'true' && pct !== null, `tone=${tone} progress=${pct}%`);
				await page.screenshot({ path: join(args.shots, `${sc.name}-pending-${width}.png`) });
				// The row polls every 5 s; the next answer carries the verdict.
				await page.waitForFunction((t) => document.querySelector('.usd-row .usd-sim')?.dataset.tone === t, sc.expect.tone, { timeout: 30000 });
			}

			const tone = await panel.getAttribute('data-tone');
			const title = (await panel.locator('.usd-sim-title').textContent())?.trim() || '';
			const text = (await panel.locator('.usd-sim-text').first().textContent())?.trim() || '';
			check(`${sc.name}: tone and title`, tone === sc.expect.tone && sc.expect.title.test(title), `${tone} / ${title}`);
			check(`${sc.name}: explains itself in words`, text.length > 20, text.slice(0, 90));
			const docs = await panel.locator('a[href="/docs/openusd-export#simulation-check"]').count();
			check(`${sc.name}: links to what is checked`, docs === 1);
			const files = await page.locator('.usd-row .usd-files a').count();
			check(`${sc.name}: export files stay offered beside the check`, files >= 1, `${files} file links`);

			if (sc.section) {
				const chips = panel.locator('.usd-sim-chips li');
				const n = await chips.count();
				check(`${sc.name}: engine and sensor chips shown`, n >= 1, `${n} chips: ${(await chips.allTextContents()).join(' | ')}`);
				if (n) {
					// Reach the first chip the way a keyboard user does: Tab from the last file link.
					await page.locator('.usd-row .usd-files a').last().focus();
					let onChip = false;
					for (let i = 0; i < 12 && !onChip; i++) {
						await page.keyboard.press('Tab');
						onChip = await page.evaluate(() => document.activeElement?.closest('.usd-sim-chips') != null);
					}
					const ring = onChip && (await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'));
					check(`${sc.name}: chips are reached by Tab and show a focus ring`, ring);
				}
				const dot = await panel.locator('.usd-sim-dot').evaluate((el) => getComputedStyle(el).backgroundColor);
				const border = await panel.evaluate((el) => getComputedStyle(el).borderTopColor);
				check(`${sc.name}: tone colours resolve from the page tokens`, !/rgba\(0, 0, 0, 0\)|^$/.test(dot) && !/rgba\(0, 0, 0, 0\)/.test(border), `dot ${dot}, border ${border}`);
				const report = await panel.locator('a', { hasText: 'simulation.json' }).getAttribute('href').catch(() => null);
				check(`${sc.name}: links the full simulation.json`, report === reportUrl(sc.section));
				if (sc.expect.tone === 'failed') {
					const advice = await panel.locator('.usd-sim-advice li').count();
					check(`${sc.name}: every failure cause comes with advice`, advice >= 1, `${advice} items`);
				}
			} else if (sc.name === 'error' && args['error-detail']) {
				const detail = (await panel.locator('.usd-sim-detail').textContent().catch(() => '')) || '';
				check('error: worker detail shown', detail.includes(args['error-detail'].slice(0, 30)));
			}
			const overflow = await panel.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
			check(`${sc.name}: fits the menu at ${width}px`, !overflow);
			await panel.scrollIntoViewIfNeeded();
			await page.screenshot({ path: join(args.shots, `${sc.name}-${width}.png`) });
			const fresh = errors.slice(before);
			check(`${sc.name}: no console errors`, fresh.length === 0, fresh.join(' | ').slice(0, 200));
		}
		await context.close();
	}
} finally {
	await browser.close();
}

console.log(`\nScreenshots: ${args.shots}`);
if (failures) {
	console.error(`${failures} check(s) failed`);
	process.exit(1);
}
console.log('All simulation panel checks passed.');
