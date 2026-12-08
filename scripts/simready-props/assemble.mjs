#!/usr/bin/env node
/**
 * Assemble the SimReady prop pack into the layout a dataset host expects.
 *
 *   <out>/README.md                dataset card (Hugging Face front matter)
 *   <out>/LICENSE                  CC0 1.0 Universal legal code
 *   <out>/metadata.jsonl           one row per included asset (lib.datasetRecord)
 *   <out>/assets/<id>/asset.zip    OpenUSD package (usda, usd, textures)
 *   <out>/assets/<id>/asset.usdz
 *   <out>/assets/<id>/model.glb
 *   <out>/assets/<id>/preview.png
 *   <out>/assets/<id>/report.json
 *   <out>/SHA256SUMS
 *
 * Reads the public index the builder publishes beside the assets (only
 * included assets are in it) and downloads every file from the bucket. Files
 * already present with the right size are kept, so a rerun only fetches what
 * changed. Nothing is uploaded anywhere: publishing is the owner's step, and
 * docs/simready-prop-pack.md ends with the one command that does it.
 *
 * Usage:
 *   node scripts/simready-props/assemble.mjs                       # -> .cache/simready-props-dataset
 *   node scripts/simready-props/assemble.mjs --out /path/to/dir
 *   node scripts/simready-props/assemble.mjs --index data/simready-props/index.json
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATASET_FILES, PUBLIC_BASE, datasetCard, datasetRecord } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = argv.indexOf(`--${name}`);
	return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
};
const OUT = resolve(opt('out', join(ROOT, '.cache/simready-props-dataset')));
const INDEX = opt('index', `${PUBLIC_BASE}/index.json`);
const REPO = opt('repo', 'three-ws/simready-props');

async function readIndex(src) {
	if (/^https?:\/\//.test(src)) {
		const r = await fetch(src, { cache: 'no-store', signal: AbortSignal.timeout(60_000) });
		if (!r.ok) throw new Error(`index ${src}: HTTP ${r.status}`);
		return r.json();
	}
	return JSON.parse(readFileSync(resolve(src), 'utf8'));
}

async function fetchTo(url, path) {
	for (let attempt = 1; ; attempt += 1) {
		try {
			const head = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(60_000) });
			const size = Number(head.headers.get('content-length'));
			if (head.ok && existsSync(path) && Number.isFinite(size) && statSync(path).size === size) return 'kept';
			const r = await fetch(url, { signal: AbortSignal.timeout(600_000) });
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			writeFileSync(path, Buffer.from(await r.arrayBuffer()));
			return 'fetched';
		} catch (err) {
			if (attempt >= 3) throw new Error(`${url}: ${err.message}`);
			await new Promise((res) => setTimeout(res, 5000 * attempt));
		}
	}
}

function sha256(path) {
	return new Promise((res, rej) => {
		const h = createHash('sha256');
		createReadStream(path)
			.on('data', (d) => h.update(d))
			.on('end', () => res(h.digest('hex')))
			.on('error', rej);
	});
}

function walk(dir) {
	const out = [];
	for (const name of readdirSync(dir).sort()) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) out.push(...walk(p));
		else out.push(p);
	}
	return out;
}

const index = await readIndex(INDEX);
const assets = index.assets || [];
if (!assets.length) {
	console.error(`The index at ${INDEX} lists no included assets yet. Run node scripts/simready-props/build.mjs first.`);
	process.exit(1);
}

mkdirSync(join(OUT, 'assets'), { recursive: true });
// An asset that left the pack (re-judged and excluded) leaves the folder too.
const keep = new Set(assets.map((a) => a.id));
for (const id of readdirSync(join(OUT, 'assets'))) if (!keep.has(id)) rmSync(join(OUT, 'assets', id), { recursive: true, force: true });

let fetched = 0;
let kept = 0;
const rows = [];
for (const a of assets) {
	const dir = join(OUT, 'assets', a.id);
	mkdirSync(dir, { recursive: true });
	for (const [key, name] of Object.entries(DATASET_FILES)) {
		if (!a.files?.[key]) continue;
		const result = await fetchTo(a.files[key], join(dir, name));
		if (result === 'fetched') fetched += 1;
		else kept += 1;
	}
	rows.push(datasetRecord(a));
	process.stdout.write(`\r${rows.length}/${assets.length} assets`);
}
process.stdout.write('\n');

writeFileSync(join(OUT, 'metadata.jsonl'), `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
writeFileSync(join(OUT, 'README.md'), datasetCard(index, { repo: REPO }));
writeFileSync(join(OUT, 'LICENSE'), readFileSync(join(ROOT, 'data/simready-props/LICENSE-CC0-1.0.txt')));

const sums = [];
for (const path of walk(OUT)) {
	const rel = relative(OUT, path);
	if (rel === 'SHA256SUMS') continue;
	sums.push(`${await sha256(path)}  ${rel}`);
}
writeFileSync(join(OUT, 'SHA256SUMS'), `${sums.join('\n')}\n`);

const bytes = walk(OUT).reduce((n, p) => n + statSync(p).size, 0);
console.log(`assembled ${assets.length} assets in ${OUT} (${(bytes / 1e6).toFixed(1)} MB; ${fetched} files fetched, ${kept} already current)`);
console.log(`license ${index.license}; card ${join(OUT, 'README.md')}`);
