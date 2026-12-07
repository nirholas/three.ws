#!/usr/bin/env node
// Inspect a Forge game-ready export, or build one locally from any GLB.
//
// Reads a GLB, an FBX or a game-ready zip (path or https URL) and reports what
// the file actually contains: axes, units, size, pivot, triangles per level of
// detail, materials, texture sizes and formats, node names, rig and
// animations. FBX axes and units come from the file's own GlobalSettings
// block. A zip is unpacked and every model inside it is inspected, after its
// README.
//
// With --package it shapes the GLB through the same module the API uses
// (api/_lib/gameready-package.js) and writes the zip, so a package can be
// built and checked without a deploy. --blender points at a Python that has
// the `bpy` module; the FBX presets are then converted with the remesh
// worker's own workers/remesh/blender_fbx.py, exactly as production does.
//
// Usage:
//   node scripts/forge/inspect-gameready.mjs <file-or-url> [--json]
//   node scripts/forge/inspect-gameready.mjs <glb> --package unity|unreal|godot|gltf
//        [--label "Go kart"] [--height 1.2] [--out dir] [--blender /path/to/python]

import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';

import { readFbxGlobalSettings } from '../../api/_lib/fbx-header.js';
import {
	ENGINE_IDS,
	ENGINE_PRESETS,
	assemblePackage,
	inspectGlb,
	shapeGameReady,
	verifyFbx,
} from '../../api/_lib/gameready-package.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BLENDER_SCRIPT = join(ROOT, 'workers', 'remesh', 'blender_fbx.py');

function parseArgs(argv) {
	const out = { inputs: [], json: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const value = () => {
			const next = argv[++i];
			if (next === undefined) throw new Error(`${arg} needs a value`);
			return next;
		};
		if (arg === '--json') out.json = true;
		else if (arg === '--package') out.engine = value();
		else if (arg === '--label') out.label = value();
		else if (arg === '--height') out.height = Number(value());
		else if (arg === '--out') out.out = value();
		else if (arg === '--blender') out.blender = value();
		else if (arg === '--help' || arg === '-h') out.help = true;
		else out.inputs.push(arg);
	}
	return out;
}

async function load(input) {
	if (/^https:\/\//i.test(input)) {
		const res = await fetch(input);
		if (!res.ok) throw new Error(`GET ${input} answered ${res.status}`);
		return Buffer.from(await res.arrayBuffer());
	}
	return readFile(input);
}

function kindOf(bytes) {
	if (bytes.subarray(0, 4).toString('latin1') === 'glTF') return 'glb';
	if (bytes.subarray(0, 18).toString('latin1') === 'Kaydara FBX Binary') return 'fbx';
	if (bytes.subarray(0, 5).toString('latin1') === '; FBX') return 'fbx-ascii';
	if (bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip';
	return 'unknown';
}

const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

async function reportGlb(name, bytes) {
	const info = await inspectGlb(bytes);
	return {
		file: name,
		kind: 'glb',
		bytes: bytes.length,
		upAxis: info.upAxis,
		units: info.units,
		sizeMetres: info.size.map((v) => round(v)),
		pivot: {
			atBottomCentre: info.pivot.atBottomCentre,
			minY: round(info.pivot.minY, 4),
			centreX: round(info.pivot.centreX, 4),
			centreZ: round(info.pivot.centreZ, 4),
		},
		sceneRoots: info.sceneRoots,
		meshes: info.meshes,
		materials: info.materials,
		textures: info.textures.map(({ name: n, uri, mimeType, width, height, bytes: b }) => ({ name: n, uri, mimeType, width, height, bytes: b })),
		skins: info.skins,
		jointCount: info.jointCount,
		animations: info.animations,
		extensionsUsed: info.extensionsUsed,
	};
}

function reportFbx(name, bytes, engine) {
	const settings = readFbxGlobalSettings(bytes);
	const out = { file: name, kind: 'fbx', bytes: bytes.length, settings: settings && { ...settings, raw: undefined } };
	if (engine && ENGINE_PRESETS[engine]?.mainFormat === 'fbx') out.check = verifyFbx(bytes, engine);
	return out;
}

async function reportZip(name, bytes) {
	const entries = unzipSync(new Uint8Array(bytes));
	const paths = Object.keys(entries).sort();
	const readmePath = paths.find((p) => p.endsWith('README.txt'));
	const readme = readmePath ? strFromU8(entries[readmePath]) : null;
	const engine = paths[0]?.match(/_gameready_(\w+)\//)?.[1] ?? null;
	const models = [];
	for (const p of paths) {
		const b = Buffer.from(entries[p]);
		const k = kindOf(b);
		if (k === 'glb') models.push(await reportGlb(p, b));
		else if (k === 'fbx') models.push(reportFbx(p, b, engine));
	}
	return {
		file: name,
		kind: 'zip',
		bytes: bytes.length,
		entries: paths.map((p) => ({ path: p, bytes: entries[p].length })),
		readme,
		models,
	};
}

async function inspect(name, bytes) {
	const kind = kindOf(bytes);
	if (kind === 'glb') return reportGlb(name, bytes);
	if (kind === 'fbx') return reportFbx(name, bytes, null);
	if (kind === 'zip') return reportZip(name, bytes);
	if (kind === 'fbx-ascii') return { file: name, kind, problem: 'ASCII FBX: engines and this inspector read binary FBX only.' };
	return { file: name, kind, problem: 'Not a GLB, a binary FBX or a zip.' };
}

function printGlb(r, indent = '') {
	const p = (s) => console.log(indent + s);
	p(`${r.file}  (GLB, ${r.bytes} bytes)`);
	p(`  axes ${r.upAxis} up, units ${r.units}, size ${r.sizeMetres.join(' x ')} m (x, y, z)`);
	p(`  pivot ${r.pivot.atBottomCentre ? 'at bottom centre' : 'NOT at bottom centre'} (min y ${r.pivot.minY}, centre x ${r.pivot.centreX}, centre z ${r.pivot.centreZ})`);
	p(`  scene roots: ${r.sceneRoots.join(', ') || 'none'}`);
	for (const m of r.meshes) {
		p(`  mesh node ${m.node}: ${m.triangles} triangles, ${m.vertices} vertices${m.skinned ? ', skinned' : ''}${m.identityTransform ? '' : ', carries a transform'}`);
	}
	for (const m of r.materials) p(`  material ${m.name}: metallic ${round(m.metallic, 2)}, roughness ${round(m.roughness, 2)}, maps ${m.maps.join(', ') || 'none'}`);
	for (const t of r.textures) p(`  texture ${t.name || '(unnamed)'}: ${t.width}x${t.height} ${t.mimeType}, ${t.bytes} bytes${t.uri ? `, uri ${t.uri}` : ''}`);
	p(`  rig: ${r.jointCount ? `${r.skins.length} skin(s), ${r.jointCount} joints` : 'none'}; animations: ${r.animations.length ? r.animations.map((a) => a.name).join(', ') : 'none'}`);
	p(`  extensions: ${r.extensionsUsed.join(', ') || 'none'}`);
}

function printFbx(r, indent = '') {
	const p = (s) => console.log(indent + s);
	p(`${r.file}  (FBX, ${r.bytes} bytes)`);
	if (!r.settings) { p('  GlobalSettings could not be read'); return; }
	const s = r.settings;
	p(`  FBX ${s.version}, up ${s.upAxis}, front ${s.frontAxis}, coord ${s.coordAxis}, UnitScaleFactor ${s.unitScaleFactor} (${s.metresPerUnit} m per unit)`);
	if (r.check) p(`  preset check: ${r.check.ok ? 'matches' : r.check.problems.join(' ')}`);
}

function print(r) {
	if (r.problem) { console.log(`${r.file}: ${r.problem}`); return; }
	if (r.kind === 'glb') printGlb(r);
	else if (r.kind === 'fbx') printFbx(r);
	else if (r.kind === 'zip') {
		console.log(`${r.file}  (zip, ${r.bytes} bytes)`);
		for (const e of r.entries) console.log(`  ${e.path}  ${e.bytes} bytes`);
		if (r.readme) {
			console.log('\n--- README.txt ---');
			console.log(r.readme.trimEnd());
			console.log('--- end README ---\n');
		}
		for (const m of r.models) (m.kind === 'glb' ? printGlb : printFbx)(m, '  ');
	}
}

function convertWithBlender(python, glbBytes, engine, workDir) {
	return (async () => {
		const src = join(workDir, 'engine.glb');
		const out = join(workDir, 'engine.fbx');
		await writeFile(src, glbBytes);
		const run = spawnSync(python, [BLENDER_SCRIPT, src, out, `--engine=${engine}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
		if (run.status !== 0) {
			throw new Error(`blender_fbx.py exited ${run.status}: ${(run.stderr || run.stdout || '').trim().split('\n').slice(-5).join(' | ')}`);
		}
		return readFile(out);
	})();
}

async function buildPackage(opts, bytes, sourceName) {
	if (!ENGINE_IDS.includes(opts.engine)) throw new Error(`--package takes one of ${ENGINE_IDS.join(', ')}`);
	const preset = ENGINE_PRESETS[opts.engine];
	const label = opts.label || basename(sourceName).replace(/\.[^.]+$/, '');
	const shaped = await shapeGameReady(bytes, {
		engine: opts.engine,
		label,
		heightM: Number.isFinite(opts.height) && opts.height > 0 ? opts.height : null,
	});
	let fbxBytes = null;
	let fbxCheck = null;
	if (preset.mainFormat === 'fbx') {
		if (!opts.blender) {
			console.log(`note: no --blender given, so the ${preset.label} package is written without its FBX.`);
		} else {
			const work = await mkdtemp(join(tmpdir(), 'gameready-'));
			try {
				fbxBytes = await convertWithBlender(opts.blender, shaped.engineGlb, preset.fbxEngine, work);
				fbxCheck = verifyFbx(fbxBytes, opts.engine);
			} finally {
				await rm(work, { recursive: true, force: true });
			}
		}
	}
	const pkg = await assemblePackage(shaped, { fbxBytes, fbxCheck });
	const outDir = resolve(opts.out || '.');
	await mkdir(outDir, { recursive: true });
	const zipPath = join(outDir, pkg.zipName);
	await writeFile(zipPath, pkg.zip);
	if (shaped.engineGlb) await writeFile(join(outDir, `${shaped.names.folder}.engine.glb`), shaped.engineGlb);
	await writeFile(join(outDir, `${shaped.names.folder}.display.glb`), shaped.display);
	if (shaped.warnings.length) console.log(`warnings: ${shaped.warnings.join(' ')}`);
	console.log(`wrote ${zipPath}\n`);
	return { zipPath, zip: pkg.zip };
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (opts.help || !opts.inputs.length) {
		console.log('Usage: node scripts/forge/inspect-gameready.mjs <file-or-url> [--json]\n'
			+ '       node scripts/forge/inspect-gameready.mjs <glb> --package unity|unreal|godot|gltf [--label name] [--height m] [--out dir] [--blender python]');
		process.exitCode = opts.help ? 0 : 2;
		return;
	}
	const reports = [];
	for (const input of opts.inputs) {
		const bytes = await load(input);
		if (opts.engine) {
			if (kindOf(bytes) !== 'glb') throw new Error(`${input} is not a GLB; --package needs a GLB source`);
			const built = await buildPackage(opts, bytes, input);
			reports.push(await inspect(built.zipPath, Buffer.from(built.zip)));
		} else {
			reports.push(await inspect(input, bytes));
		}
	}
	if (opts.json) console.log(JSON.stringify(reports, null, 2));
	else reports.forEach(print);
}

main().catch((err) => {
	console.error(err.message || err);
	process.exitCode = 1;
});
