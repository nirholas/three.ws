#!/usr/bin/env node
// fetch-splat-avatar-samples: download the gaussian-vrm sample avatars into the
// gitignored cache at .cache/splat-avatars/, for the splat-avatar loader tests,
// the Playwright check and local demos of src/splat-avatar/.
//
// Source: the Google Drive folder linked from the "Sample Avatars" section of
// https://github.com/naruya/gaussian-vrm (README, checked 2026-12-05). The README
// states these avatars "are released under the MIT License, as long as they are
// not used in ways that violate public order or morality". They are scans of
// real people and each .gvrm embeds the template VRM body from that repo's
// assets/ (a third-party model whose terms forbid standalone redistribution), so
// they are never committed to this repo or uploaded to our CDN. They live only in
// the gitignored cache. Nothing from the gaussian-vrm repo's assets/ directory is
// fetched by this script.
//
// Each run writes .cache/splat-avatars/SOURCES.json recording, per file, the
// Drive id, the download URL, the byte size, the sha256 and the licence
// statement, so a test that reads a sample can say exactly what it read.
//
// Usage:
//   node scripts/fetch-splat-avatar-samples.mjs            # sample7 (the default test avatar)
//   node scripts/fetch-splat-avatar-samples.mjs sample4 sample7
//   node scripts/fetch-splat-avatar-samples.mjs --all
//   node scripts/fetch-splat-avatar-samples.mjs --list
//
// Files already in the cache with a matching recorded sha256 are skipped.

import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CACHE_DIR = join(ROOT, '.cache', 'splat-avatars');
const SOURCES_FILE = join(CACHE_DIR, 'SOURCES.json');

const FOLDER_URL = 'https://drive.google.com/drive/folders/1R9QXjUiDZf0vo7E4GnmnvyB_KB9-N2F8';
const LICENCE = 'MIT, per the gaussian-vrm README "Sample Avatars" section: "These avatars are released under the MIT License, as long as they are not used in ways that violate public order or morality." Not redistributed by three.ws: scans of real people, and the embedded template VRM forbids standalone redistribution.';

// Drive ids from the shared folder listing (2026-12-05). Only the .gvrm and the
// preview .png are fetched: the raw .ply scans are 37 to 103 MB each and the
// loader reads the PLY that every .gvrm already carries.
export const SAMPLES = Object.freeze({
	sample4: { gvrm: '1qdjMcPfkV4eYeLmf46nwLw_IpNiYLV0B', png: '1WPrrYUT9UyOWd32oUqsHxgVzdRnV3M2C' },
	sample5: { gvrm: '1pvFhh2r4Mlu9R_w25OGylWulzbXWmQWB', png: '1hUI1oIi_l5U3HQgRZLsF8SFwMpX2W2xo' },
	sample6: { gvrm: '1dAH8XG6ePz582EpRC_gS_rDey3xkOfvL', png: '1PANPjDNhX9iIJ5-kJA2zPiZ1EmovNycn' },
	sample7: { gvrm: '1JhnqvYSh9h2wfgfM-pLoUJPnzfPZ9vFf', png: '1S_HOjUWNXTJGETE4GwNH__3VKFjEvvNw' },
	sample8: { gvrm: '1mfLXdrsYZsAZrpuEP4ChZSyFwr6dO1vz', png: '1tsJy7Uhj4Jj09kW3k21YRdlTdko3-y-4' },
	sample9: { gvrm: '1X1IEm2T571HMljxRzGDgiigUwJD8xlQA', png: '10mbfWtC1mHkGkJiHhd_CZUDKvJLUs9q2' },
});

const DEFAULT_SAMPLES = ['sample7'];

function driveUrl(id) {
	// The usercontent host with confirm=t skips the "can't scan for viruses"
	// interstitial Drive serves for files over 25 MB.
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
			const type = res.headers.get('content-type') || '';
			// An HTML body means Drive answered with a quota or permission page
			// instead of the file. Saving it would give the loader garbage.
			if (type.includes('text/html')) throw new Error('Google Drive returned an HTML page (quota exceeded or the file is no longer shared)');
			const bytes = new Uint8Array(await res.arrayBuffer());
			const tmp = `${dest}.part`;
			await writeFile(tmp, bytes);
			await rename(tmp, dest);
			return { url, bytes: bytes.byteLength };
		} catch (err) {
			lastErr = err;
			if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 2000));
		}
	}
	throw new Error(`could not download ${id}: ${lastErr?.message || lastErr}`);
}

export async function fetchSamples(names) {
	await mkdir(CACHE_DIR, { recursive: true });
	const sources = await readSources();
	sources.folder = FOLDER_URL;
	sources.licence = LICENCE;
	for (const name of names) {
		const ids = SAMPLES[name];
		if (!ids) throw new Error(`unknown sample "${name}". Known: ${Object.keys(SAMPLES).join(', ')}`);
		for (const [ext, id] of Object.entries(ids)) {
			const file = `${name}.${ext}`;
			const dest = join(CACHE_DIR, file);
			const known = sources.files[file];
			const present = await stat(dest).then((s) => s.size > 0).catch(() => false);
			if (present && known?.sha256 && known.sha256 === await sha256File(dest)) {
				console.log(`[splat-samples] ${file} cached (${(known.bytes / 1e6).toFixed(1)} MB)`);
				continue;
			}
			process.stdout.write(`[splat-samples] downloading ${file} ... `);
			const { url, bytes } = await download(id, dest);
			sources.files[file] = {
				driveId: id,
				url,
				bytes,
				sha256: await sha256File(dest),
				fetchedAt: new Date().toISOString(),
				licence: 'MIT (gaussian-vrm sample avatars, see top-level licence)',
			};
			console.log(`${(bytes / 1e6).toFixed(1)} MB`);
			await writeFile(SOURCES_FILE, `${JSON.stringify(sources, null, '\t')}\n`);
		}
	}
	await writeFile(SOURCES_FILE, `${JSON.stringify(sources, null, '\t')}\n`);
	return sources;
}

async function main(argv) {
	if (argv.includes('--list')) {
		for (const [name, ids] of Object.entries(SAMPLES)) console.log(`${name}\t${ids.gvrm}`);
		return;
	}
	const named = argv.filter((a) => !a.startsWith('--'));
	const names = argv.includes('--all') ? Object.keys(SAMPLES) : (named.length ? named : DEFAULT_SAMPLES);
	await fetchSamples(names);
	console.log(`[splat-samples] cache: ${CACHE_DIR}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main(process.argv.slice(2)).catch((err) => {
		console.error(`[splat-samples] ${err.message}`);
		process.exit(1);
	});
}
