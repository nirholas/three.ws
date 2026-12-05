#!/usr/bin/env node
// fetch-splat-scans: download raw full-body Gaussian-splat scans (.ply) into the
// gitignored cache at .cache/splat-scans/, for the /splat-avatar scan-to-avatar
// tests (tests/splat-scan-*.test.js), the landmark fixture capture and the
// Playwright check of the creator page.
//
// Source: the raw scans in the Google Drive folder linked from the "Sample
// Avatars" section of https://github.com/naruya/gaussian-vrm (README, checked
// 2026-12-05), which states these avatars "are released under the MIT License,
// as long as they are not used in ways that violate public order or morality".
// They are scans of real people, so they are never committed to this repo or
// uploaded to our CDN: they live only in the gitignored cache. Only the raw .ply
// scans are fetched; nothing from that repo's assets/ directory is.
//
// Each run writes .cache/splat-scans/SOURCES.json recording, per file, the Drive
// id, the URL, the byte size, the sha256 and the licence statement.
//
// Usage:
//   node scripts/fetch-splat-scans.mjs              (sample4, the default test scan)
//   node scripts/fetch-splat-scans.mjs sample4 sample7
//   node scripts/fetch-splat-scans.mjs --all
//
// Files already in the cache with a matching recorded sha256 are skipped.

import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SCAN_CACHE_DIR = join(ROOT, '.cache', 'splat-scans');
const SOURCES_FILE = join(SCAN_CACHE_DIR, 'SOURCES.json');

const FOLDER_URL = 'https://drive.google.com/drive/folders/1R9QXjUiDZf0vo7E4GnmnvyB_KB9-N2F8';
const LICENCE = 'MIT, per the gaussian-vrm README "Sample Avatars" section: "These avatars are released under the MIT License, as long as they are not used in ways that violate public order or morality." Not redistributed by three.ws: scans of real people.';

// Drive ids of the raw .ply scans from the shared folder listing (2026-12-05).
export const SCANS = Object.freeze({
	sample4: '1VtRrTg0kX9EsSsWrRoT_Q0pynh0jYflH',
	sample5: '19eB2FPyB4QjE4p50ypweBeaYGbdB746P',
	sample6: '1lhlzAgJcXXdTVnD-fiLab-aRUbVaHhlB',
	sample7: '1hWycnSnTWfYPrIgqIIfPjGNzW4dV_CRs',
	sample8: '1oGDN2riaqMWyQck7e_iHeY7uvvruEzDd',
	sample9: '1c-NnS-YWxxbJ8wOwfFdgNO91em2IPbrc',
});

export const DEFAULT_SCAN = 'sample4';

/** Absolute path of a cached scan. */
export const scanPath = (name) => join(SCAN_CACHE_DIR, `${name}.ply`);

function driveUrl(id) {
	// The usercontent host with confirm=t skips the virus-scan interstitial Drive
	// serves for files over 25 MB.
	return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
}

async function readSources() {
	try {
		return JSON.parse(await readFile(SOURCES_FILE, 'utf8'));
	} catch {
		return { folder: FOLDER_URL, licence: LICENCE, files: {} };
	}
}

async function sha256File(path) {
	return createHash('sha256').update(await readFile(path)).digest('hex');
}

async function download(id, dest) {
	const url = driveUrl(id);
	let lastErr;
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10 * 60_000) });
			if (!res.ok) throw new Error(`HTTP ${res.status} from Google Drive`);
			// An HTML body is a quota or permission page, never the scan.
			if ((res.headers.get('content-type') || '').includes('text/html')) {
				throw new Error('Google Drive returned an HTML page (quota exceeded or the file is no longer shared)');
			}
			const bytes = new Uint8Array(await res.arrayBuffer());
			if (new TextDecoder().decode(bytes.subarray(0, 3)) !== 'ply') throw new Error('the download is not a PLY file');
			await writeFile(`${dest}.part`, bytes);
			await rename(`${dest}.part`, dest);
			return { url, bytes: bytes.byteLength };
		} catch (err) {
			lastErr = err;
			if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 2000));
		}
	}
	throw new Error(`could not download ${id}: ${lastErr?.message || lastErr}`);
}

export async function fetchScans(names) {
	await mkdir(SCAN_CACHE_DIR, { recursive: true });
	const sources = await readSources();
	sources.folder = FOLDER_URL;
	sources.licence = LICENCE;
	for (const name of names) {
		const id = SCANS[name];
		if (!id) throw new Error(`unknown scan "${name}". Known: ${Object.keys(SCANS).join(', ')}`);
		const file = `${name}.ply`;
		const dest = join(SCAN_CACHE_DIR, file);
		const known = sources.files[file];
		const present = await stat(dest).then((s) => s.size > 0).catch(() => false);
		if (present && known?.sha256 && known.sha256 === (await sha256File(dest))) {
			console.log(`[splat-scans] ${file} cached (${(known.bytes / 1e6).toFixed(1)} MB)`);
			continue;
		}
		process.stdout.write(`[splat-scans] downloading ${file} ... `);
		const { url, bytes } = await download(id, dest);
		sources.files[file] = { driveId: id, url, bytes, sha256: await sha256File(dest), fetchedAt: new Date().toISOString(), licence: 'MIT (gaussian-vrm sample scans, see top-level licence)' };
		console.log(`${(bytes / 1e6).toFixed(1)} MB`);
		await writeFile(SOURCES_FILE, `${JSON.stringify(sources, null, '\t')}\n`);
	}
	return sources;
}

async function main(argv) {
	const named = argv.filter((a) => !a.startsWith('--'));
	const names = argv.includes('--all') ? Object.keys(SCANS) : named.length ? named : [DEFAULT_SCAN];
	await fetchScans(names);
	console.log(`[splat-scans] cache: ${SCAN_CACHE_DIR}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main(process.argv.slice(2)).catch((err) => {
		console.error(`[splat-scans] ${err.message}`);
		process.exit(1);
	});
}
