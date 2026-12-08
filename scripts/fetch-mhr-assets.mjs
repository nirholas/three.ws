#!/usr/bin/env node
// fetch-mhr-assets: download Meta's MHR (Momentum Human Rig, Apache-2.0) assets
// and build the CPU Python environment scripts/build-mhr-template-data.py runs
// in, into the gitignored cache .cache/mhr/ (override with MHR_CACHE).
//
// Source: the v1.2.2 release of https://github.com/facebookresearch/MHR
// (assets.zip, "Licensed under the Apache License 2.0", LICENSE.txt ships in
// the zip). The archive is 199 MB and unpacks to 4.7 GB, so only the members the
// template build reads are extracted: LOD1 mesh, the parameter model, the
// identity and corrective data and the licence. The archive is verified against
// the pinned size and sha256 before anything is unpacked.
//
// Nothing from the SMPL family is touched, and the MHR to SMPL converter is
// neither fetched nor run.
//
// Usage:
//   node scripts/fetch-mhr-assets.mjs            fetch assets and create the venv
//   node scripts/fetch-mhr-assets.mjs --no-venv  assets only
//
// Re-running is cheap: a cache that already verifies is left alone.

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MHR_CACHE = resolve(process.env.MHR_CACHE || join(ROOT, '.cache', 'mhr'));

export const MHR_VERSION = 'v1.2.2';
export const ASSETS_URL = `https://github.com/facebookresearch/MHR/releases/download/${MHR_VERSION}/assets.zip`;
export const ASSETS_BYTES = 198_943_157;
export const ASSETS_SHA256 = 'e4f4f205cd87c0fa106577ba1de4fc763e4eb197c924461d2ef7e6944e9d6b94';
// What the build reads (LOD1 only: the web LOD, see docs/realism/mhr-template.md).
export const MEMBERS = [
	'assets/lod1.fbx',
	'assets/compact_v6_1.model',
	'assets/mhr_model.pt',
	'assets/corrective_activation.npz',
	'assets/corrective_blendshapes_lod1.npz',
	'assets/LICENSE.txt',
];
// The environment the template data was built and validated with. The MHR
// package needs pymomentum for the FBX and parameter transform; every
// dependency is CPU only.
const PIP = [
	['torch==2.15.0', '--index-url', 'https://download.pytorch.org/whl/cpu'],
	['numpy==2.5.5', 'scipy==1.18.1', 'trimesh==4.12.2', 'pygltflib==1.16.2', 'pytest==9.2.0'],
	['--no-deps', 'pymomentum-core==0.1.115.post0', 'pymomentum-cpu==0.1.115.post0'],
	['--no-deps', 'mhr==1.0.1'],
];

const archivePath = join(MHR_CACHE, 'assets.zip');
const srcDir = join(MHR_CACHE, 'src');
const venvDir = join(MHR_CACHE, 'venv');
export const MHR_PYTHON = join(venvDir, 'bin', 'python');
export const MHR_ASSETS_DIR = join(srcDir, 'assets');

async function sha256File(path) {
	const hash = createHash('sha256');
	await pipeline(createReadStream(path), hash);
	return hash.digest('hex');
}

async function verified(path) {
	if (!existsSync(path)) return false;
	if ((await stat(path)).size !== ASSETS_BYTES) return false;
	return (await sha256File(path)) === ASSETS_SHA256;
}

async function download() {
	await mkdir(MHR_CACHE, { recursive: true });
	const part = `${archivePath}.part`;
	console.log(`downloading ${ASSETS_URL}`);
	const res = await fetch(ASSETS_URL, { redirect: 'follow', signal: AbortSignal.timeout(20 * 60_000) });
	if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} from ${ASSETS_URL}`);
	await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
	await rename(part, archivePath);
}

function run(cmd, args, opts = {}) {
	const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
	if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 3).join(' ')} exited ${r.status}`);
}

async function fetchAssets() {
	const complete = MEMBERS.every((m) => existsSync(join(srcDir, m)));
	if (complete) {
		console.log(`assets already extracted in ${srcDir}`);
		return;
	}
	if (!(await verified(archivePath))) {
		await download();
		if (!(await verified(archivePath))) {
			await rm(archivePath, { force: true });
			throw new Error(`downloaded archive failed the pinned size/sha256 check (${ASSETS_BYTES} bytes, ${ASSETS_SHA256})`);
		}
	}
	console.log('archive verified (size and sha256 match the pin)');
	// Fresh directory: an archive is untrusted until verified, and extraction
	// never lands in a directory that already holds other files.
	await rm(srcDir, { recursive: true, force: true });
	await mkdir(srcDir, { recursive: true });
	run('unzip', ['-q', '-o', archivePath, ...MEMBERS, '-d', srcDir]);
	for (const m of MEMBERS) {
		if (!existsSync(join(srcDir, m))) throw new Error(`archive is missing ${m}`);
	}
	await rm(archivePath, { force: true });
}

/** The first executable named `name` on PATH, or null. */
function onPath(name) {
	const r = spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' });
	return r.status === 0 ? r.stdout.trim() || null : null;
}

/**
 * The commands that create the venv and install the pinned packages, as
 * [cmd, args] pairs. `python3 -m venv` needs ensurepip, which Debian and Ubuntu
 * leave out unless python3-venv is installed, so uv is preferred whenever it is
 * on PATH: it creates the venv without ensurepip and installs the same pins.
 */
export function venvSteps({ venvDir, uv, ensurepip }) {
	const python = join(venvDir, 'bin', 'python');
	if (uv) {
		return [
			[uv, ['venv', '--python', 'python3', venvDir]],
			...PIP.map((args) => [uv, ['pip', 'install', '--python', python, '-q', ...args]]),
		];
	}
	if (ensurepip) {
		const pip = join(venvDir, 'bin', 'pip');
		return [['python3', ['-m', 'venv', venvDir]], ...PIP.map((args) => [pip, ['install', '-q', ...args]])];
	}
	throw new Error('python3 has no ensurepip and uv is not on PATH: install uv (https://docs.astral.sh/uv/) or the python3-venv package');
}

async function setupVenv() {
	if (existsSync(MHR_PYTHON)) {
		const probe = spawnSync(MHR_PYTHON, ['-s', '-c', 'import pymomentum.geometry, mhr.mhr, torch, scipy'], { stdio: 'ignore' });
		if (probe.status === 0) {
			console.log(`venv already usable at ${venvDir}`);
			return;
		}
	}
	const ensurepip = spawnSync('python3', ['-c', 'import ensurepip'], { stdio: 'ignore' }).status === 0;
	const steps = venvSteps({ venvDir, uv: onPath('uv'), ensurepip });
	// A half-built venv from an earlier failed run would make the creation step refuse.
	await rm(venvDir, { recursive: true, force: true });
	for (const [cmd, args] of steps) run(cmd, args);
}

async function main() {
	await fetchAssets();
	const licence = join(MHR_ASSETS_DIR, 'LICENSE.txt');
	await writeFile(
		join(MHR_CACHE, 'SOURCES.json'),
		JSON.stringify(
			{ url: ASSETS_URL, bytes: ASSETS_BYTES, sha256: ASSETS_SHA256, licence: 'Apache-2.0', licenceFile: licence, members: MEMBERS },
			null,
			2,
		),
	);
	if (!process.argv.includes('--no-venv')) await setupVenv();
	// The licence travels with the template (Apache-2.0 section 4 needs a copy).
	const spot = (await readFile(licence, 'utf8')).slice(0, 80).trim();
	console.log(`licence: ${spot}`);
	await mkdir(join(ROOT, 'workers', 'avatar-reconstruction', 'templates'), { recursive: true });
	await copyFile(licence, join(ROOT, 'workers', 'avatar-reconstruction', 'templates', 'mhr.LICENSE.txt'));
	console.log(`ready: ${MHR_CACHE}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((err) => {
		console.error(`fetch-mhr-assets: ${err.message}`);
		process.exit(1);
	});
}
