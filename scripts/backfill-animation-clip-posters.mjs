#!/usr/bin/env node
/**
 * Render a gallery poster for every public community animation clip that has
 * none, store it, and point the clip row at it.
 *
 * Community clips (animation_clips rows) only get a poster when their owner
 * uploads one through POST /api/animations/thumbnail, and the generated motion
 * lane never did, so /animations showed hundreds of community cards as a bare
 * clapperboard. This renders each one the way the curated and library posters
 * are rendered (scripts/thumbnail-harness.html on the site's own retarget
 * engine and stage avatar, posed 40% in, 50% for loops), stores it at
 * anim-thumb/<id>.webp next to the owner-uploaded anim-thumb/<id>.png, and sets
 * thumbnail_key only while it is still empty: an owner's own poster always wins,
 * and a re-run skips every clip that already has one.
 *
 * Clips are listed and fetched through the public API (exactly the set and the
 * motion the gallery shows); storage and the row update use the app's own
 * putObject() and sql, so they need the production env:
 *
 *   S3_ENDPOINT S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY S3_BUCKET S3_PUBLIC_DOMAIN DATABASE_URL
 *
 * Usage:
 *   node scripts/backfill-animation-clip-posters.mjs --dry-run      # render only, write nothing
 *   node scripts/backfill-animation-clip-posters.mjs [--limit=20] [--origin=https://three.ws] [--port=3311]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
	process.argv.slice(2).map((a) => {
		const m = a.match(/^--([^=]+)(?:=(.*))?$/);
		return m ? [m[1], m[2] ?? true] : [a, true];
	}),
);
const ORIGIN = String(args.origin || 'https://three.ws').replace(/\/+$/, '');
const PORT = Number(args.port) || 3311;
const LIMIT = Number(args.limit) || Infinity;
const DRY = Boolean(args['dry-run']);
const OUT = join(ROOT, 'animation-sources/.community-thumbs');

async function getJson(url) {
	const res = await fetch(url, { headers: { accept: 'application/json' } });
	if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
	return res.json();
}

/** Every public community clip the gallery lists, in its order. */
async function listPublicClips() {
	const out = [];
	let cursor = null;
	for (;;) {
		const p = new URLSearchParams({ include_public: 'true', visibility: 'public', limit: '50' });
		if (cursor) p.set('cursor', cursor);
		const data = await getJson(`${ORIGIN}/api/animations/clips?${p}`);
		const items = Array.isArray(data.items) ? data.items : [];
		out.push(...items);
		cursor = data.next_cursor || null;
		if (!cursor || !items.length) return out;
	}
}

async function serverListening(port) {
	try {
		return (await fetch(`http://localhost:${port}/scripts/thumbnail-harness.html`)).ok;
	} catch {
		return false;
	}
}

async function ensureDevServer() {
	if (await serverListening(PORT)) return null;
	const proc = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'pipe' });
	for (let i = 0; i < 120; i++) {
		await new Promise((r) => setTimeout(r, 1000));
		if (await serverListening(PORT)) return proc;
	}
	proc.kill();
	throw new Error(`dev server did not come up on :${PORT}`);
}

(async () => {
	const all = await listPublicClips();
	let jobs = all.filter((c) => !c.thumbnail_url && c.id);
	if (jobs.length > LIMIT) jobs = jobs.slice(0, LIMIT);
	console.log(`${all.length} public community clips, ${jobs.length} without a poster.`);
	if (!jobs.length) return;

	let putObject = null;
	let sql = null;
	if (!DRY) {
		({ putObject } = await import('../api/_lib/r2.js'));
		({ sql } = await import('../api/_lib/db.js'));
	}

	mkdirSync(OUT, { recursive: true });
	const server = await ensureDevServer();
	const { chromium } = await import('playwright');
	const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader'] });
	let done = 0;
	let skipped = 0;
	let failed = 0;
	try {
		const page = await browser.newPage({ viewport: { width: 520, height: 700 } });
		// A cold dev server optimises dependencies on the first request, which
		// can outlast Playwright's 30 s default.
		await page.goto(`http://localhost:${PORT}/scripts/thumbnail-harness.html`, {
			waitUntil: 'domcontentloaded',
			timeout: 180_000,
		});
		await page.evaluate(() => window.__thumb.ready);
		for (const clip of jobs) {
			try {
				const data = await getJson(`${ORIGIN}/api/animations/clips/${encodeURIComponent(clip.id)}?play=1`);
				const clipJson = data?.clip?.clip;
				if (!clipJson) throw new Error('no playable motion (paywalled or empty)');
				const { dataUrl } = await page.evaluate(
					({ clipJson, name, at }) => window.__thumb.renderClip(clipJson, name, { at }),
					{ clipJson, name: clip.id, at: clip.loop ? 0.5 : 0.4 },
				);
				const body = Buffer.from(dataUrl.replace(/^data:image\/webp;base64,/, ''), 'base64');
				writeFileSync(join(OUT, `${clip.id}.webp`), body);
				if (!DRY) {
					const key = `anim-thumb/${clip.id}.webp`;
					await putObject({ key, body, contentType: 'image/webp' });
					const rows = await sql`
						UPDATE animation_clips SET thumbnail_key = ${key}, updated_at = now()
						WHERE id = ${clip.id} AND thumbnail_key IS NULL
						RETURNING id`;
					if (!rows.length) skipped++;
				}
				done++;
				if (done % 25 === 0) process.stdout.write(`\r  ${done}/${jobs.length} posters…`);
			} catch (err) {
				failed++;
				console.warn(`\n  ❌ ${clip.id} ${clip.name}: ${String(err.message).split('\n')[0]}`);
			}
		}
	} finally {
		await browser.close();
		if (server) server.kill();
	}
	console.log(
		`\n✅ ${done} rendered${DRY ? ' (dry run, nothing stored)' : `, ${done - skipped} stored and linked, ${skipped} already had a poster`}, ${failed} failed.`,
	);
	process.exit(failed ? 1 : 0);
})();
