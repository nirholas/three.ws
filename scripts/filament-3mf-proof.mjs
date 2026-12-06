#!/usr/bin/env node
// filament-3mf-proof: prove a three.ws multi-filament 3MF really slices into
// tool changes in OrcaSlicer, the way an AMS / MMU printer would run it.
//
// It takes the file the product serves (or builds it from a GLB with the same
// code the server runs), reads the painted triangles back out of the package,
// then hands the file to the real OrcaSlicer CLI with one filament profile per
// slot and reads the G-code it writes. The proof passes only when every
// painted slot is printed by its own tool and no tool outside the declared
// slots appears.
//
// Sources (pick one):
//   --creation <uuid>       a public creation, fetched from <origin>/api/slicer/<uuid>/.../model.3mf
//   --glb <url|path>        any GLB, split locally by api/_lib/print/filaments.js
//   --3mf <url|path>        an existing 3MF (e.g. one prepare_color_print stored)
//   --sample                a built-in three-color robot GLB, no network needed
// Split options (creation and GLB sources):
//   --filaments <2-8>       auto colors (default 4)
//   --palette <hex,hex,..>  snap onto these spool colors, in slot order
//   --size <mm>             longest side in millimetres
// Other:
//   --origin <url>          default https://three.ws (use http://localhost:3000 for a dev server)
//   --local                 with --creation: run this checkout's slicer route in process and read
//                           only the creation record from <origin> (proves undeployed code)
//   --orca <path>           the OrcaSlicer binary or AppImage AppRun (else $ORCA_SLICER,
//                           ~/tools/slicers/squashfs-root/AppRun, or orca-slicer on PATH)
//   --out <dir>             where the 3MF, profiles, G-code and report.json go (default: a temp dir)
//   --static-only           check the 3MF package without slicing
//
// Exit codes: 0 proven, 1 the file or the slice is wrong, 2 OrcaSlicer is not
// installed (the static checks still ran and are printed).
//
// Install OrcaSlicer once (Linux, no root):
//   mkdir -p ~/tools/slicers && cd ~/tools/slicers && \
//   gh release download v2.5.3 -R SoftFever/OrcaSlicer -p 'OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.5.3.AppImage' && \
//   chmod +x *.AppImage && ./OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.5.3.AppImage --appimage-extract
// Headless hosts also need libopengl0 libegl1 libgl1 libglx0.
//
// Examples:
//   node scripts/filament-3mf-proof.mjs --sample --filaments 3
//   node scripts/filament-3mf-proof.mjs --creation 3c0152ec-0acb-47e5-a0fd-532320b754fd --filaments 4 --size 80
//   node scripts/filament-3mf-proof.mjs --creation 3c0152ec-0acb-47e5-a0fd-532320b754fd --local --palette 1f1b1b,6f6e6f

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { strFromU8, unzipSync } from 'fflate';

const { values: opts } = parseArgs({
	options: {
		creation: { type: 'string' },
		glb: { type: 'string' },
		'3mf': { type: 'string' },
		sample: { type: 'boolean', default: false },
		filaments: { type: 'string' },
		palette: { type: 'string' },
		size: { type: 'string' },
		origin: { type: 'string', default: 'https://three.ws' },
		local: { type: 'boolean', default: false },
		orca: { type: 'string' },
		out: { type: 'string' },
		'static-only': { type: 'boolean', default: false },
		help: { type: 'boolean', short: 'h', default: false },
	},
});

if (opts.help) {
	const head = readFileSync(new URL(import.meta.url), 'utf8').split('\n');
	console.log(head.slice(1, head.findIndex((l) => l.startsWith('import'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
	process.exit(0);
}

const sources = ['creation', 'glb', '3mf', 'sample'].filter((k) => opts[k]);
if (sources.length !== 1) fail('Pass exactly one source: --creation, --glb, --3mf or --sample (see --help).');
if (opts.filaments && opts.palette) fail('Pass --filaments or --palette, not both.');

// TriangleSelector leaf codes for filaments 1..16 (api/_lib/print/export-3mf.js).
const { PAINT_COLOR_CODES } = await import('../api/_lib/print/export-3mf.js');
const SLOT_OF_CODE = new Map(PAINT_COLOR_CODES.map((code, i) => [code, i + 1]));

const out = resolve(opts.out || mkdtempSync(join(tmpdir(), 'three-ws-filament-proof-')));
mkdirSync(out, { recursive: true });

function fail(message) {
	console.error(`filament-3mf-proof: ${message}`);
	process.exit(1);
}

async function readBytes(ref) {
	if (/^https?:\/\//i.test(ref)) {
		const res = await fetch(ref, { redirect: 'follow' });
		if (!res.ok) fail(`GET ${ref} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
		return { bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers };
	}
	return { bytes: new Uint8Array(readFileSync(ref)), headers: null };
}

function splitSpec() {
	if (opts.palette) return opts.palette.split(',').map((h) => h.trim()).filter(Boolean);
	return opts.filaments ? Number(opts.filaments) : 4;
}

function sizeMm() {
	if (!opts.size) return null;
	const n = Number(opts.size);
	if (!Number.isInteger(n) || n < 5 || n > 500) fail('--size is a whole number of millimetres from 5 to 500.');
	return n;
}

// ── 1. The 3MF under test ────────────────────────────────────────────────────

// --local: answer the slicer URL with this checkout's route table and handler
// (vercel.json + api/slicer/model.js), in process. Only the creation record is
// read from <origin>'s public creation API, because that lives in the
// production database. Proves undeployed slicer code against a real model.
async function localRoute(url) {
	const path = await import('node:path');
	const { loadRouteTable, substitute } = await import('../server/route-resolve.mjs');
	const { createSlicerModelHandler, MAX_SLICER_TRIANGLES } = await import('../api/slicer/model.js');
	const { loadMeshFromUrl } = await import('../api/_lib/print/mesh-io.js');
	const pathname = new URL(url).pathname;
	const { phase1Routes } = loadRouteTable(path.resolve(new URL('..', import.meta.url).pathname, 'vercel.json'));
	const route = phase1Routes.find((r) => r.src?.startsWith('/api/slicer/') && r.re.test(pathname));
	if (!route) fail(`no /api/slicer route in vercel.json matches ${pathname}`);
	const handler = createSlicerModelHandler({
		loadSource: async (id, loadOpts) => {
			const res = await fetch(`${opts.origin}/api/forge-creation?id=${encodeURIComponent(id)}`);
			if (!res.ok) return null;
			const c = (await res.json()).creation;
			if (!c?.glb_url) return null;
			return { mesh: await loadMeshFromUrl(c.glb_url, { ...loadOpts, maxTriangles: MAX_SLICER_TRIANGLES }), title: c.prompt };
		},
	});
	const answer = await new Promise((resolveAnswer) => {
		const headers = {};
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader(k, v) { headers[k.toLowerCase()] = v; },
			getHeader(k) { return headers[k.toLowerCase()]; },
			removeHeader(k) { delete headers[k.toLowerCase()]; },
			writeHead(code, h) { this.statusCode = code; Object.assign(headers, h || {}); return this; },
			write() { return true; },
			end(body) { this.headersSent = true; resolveAnswer({ status: this.statusCode, headers, body: Buffer.from(body || '') }); },
		};
		const req = {
			method: 'GET',
			url: substitute(route.dest, route.re.exec(pathname)),
			headers: { host: new URL(opts.origin).host },
			socket: { remoteAddress: '127.0.0.1' },
		};
		Promise.resolve(handler(req, res)).catch((err) => fail(`the slicer handler threw: ${err.stack || err}`));
	});
	if (answer.status !== 200) fail(`the local slicer route answered ${answer.status}: ${answer.body.toString('utf8').slice(0, 300)}`);
	return {
		bytes: new Uint8Array(answer.body),
		source: { kind: 'creation (local route)', ref: pathname, filaments_header: answer.headers['x-slicer-filaments'] || null },
	};
}

async function get3mf() {
	if (opts['3mf']) {
		const { bytes } = await readBytes(opts['3mf']);
		return { bytes, source: { kind: '3mf', ref: opts['3mf'] } };
	}
	if (opts.creation) {
		const { slicerModelUrl } = await import('../src/slicer-handoff.js');
		const url = slicerModelUrl(opts.origin, opts.creation.toLowerCase(), { format: '3mf', sizeMm: sizeMm(), filaments: splitSpec() });
		if (opts.local) return localRoute(url);
		const { bytes, headers } = await readBytes(url);
		return { bytes, source: { kind: 'creation', ref: url, filaments_header: headers?.get('x-slicer-filaments') || null } };
	}
	const { loadMesh } = await import('../api/_lib/print/mesh-io.js');
	const { buildFilament3mf, parseFilamentSpec } = await import('../api/_lib/print/filaments.js');
	let glb;
	let ref;
	if (opts.sample) {
		const { robotGlb } = await import('../tests/helpers/color-print-glb.js');
		glb = new Uint8Array(await robotGlb());
		ref = 'built-in three-color robot';
	} else {
		glb = (await readBytes(opts.glb)).bytes;
		ref = opts.glb;
	}
	const mesh = await loadMesh(glb, { color: true, surface: true });
	const built = buildFilament3mf(mesh, { spec: parseFilamentSpec(splitSpec()), sizeMm: sizeMm(), title: 'filament proof' });
	return { bytes: new Uint8Array(built.body), source: { kind: opts.sample ? 'sample' : 'glb', ref } };
}

// ── 2. What the package declares and paints ──────────────────────────────────

function inspect3mf(bytes) {
	let files;
	try {
		files = unzipSync(bytes);
	} catch (err) {
		fail(`the file is not a zip package (${err.message}); first bytes: ${strFromU8(bytes.slice(0, 120))}`);
	}
	const modelPath = Object.keys(files).find((p) => /^3D\/.*\.model$/i.test(p));
	if (!modelPath) fail('the package has no 3D/*.model part.');
	const xml = strFromU8(files[modelPath]);
	const palette = [...xml.matchAll(/<base\b[^>]*displaycolor="#([0-9A-Fa-f]{6})/g)].map((m) => m[1].toUpperCase());
	const painted = new Map();
	let triangles = 0;
	let unpainted = 0;
	for (const m of xml.matchAll(/<triangle\b([^>]*)\/>/g)) {
		triangles += 1;
		const code = /paint_color="([0-9A-F]+)"/.exec(m[1])?.[1];
		if (!code) {
			unpainted += 1;
			continue;
		}
		const slot = SLOT_OF_CODE.get(code);
		if (!slot) fail(`triangle ${triangles} carries paint_color="${code}", which is not a filament 1-16 leaf code.`);
		painted.set(slot, (painted.get(slot) || 0) + 1);
	}
	const slots = palette.map((hex, i) => ({
		slot: i + 1,
		hex: `#${hex}`,
		triangles: painted.get(i + 1) || 0,
		share: triangles ? Number(((painted.get(i + 1) || 0) / triangles).toFixed(4)) : 0,
	}));
	const problems = [];
	if (palette.length < 2) problems.push(`the package declares ${palette.length} filament(s) in <basematerials>; a multi-color print needs 2 or more`);
	if (unpainted) problems.push(`${unpainted} of ${triangles} triangles carry no paint_color, so the slicer would print them in filament 1`);
	for (const slot of painted.keys()) if (slot > palette.length) problems.push(`triangles are painted with filament ${slot}, beyond the ${palette.length} declared`);
	return { modelPath, triangles, slots, problems };
}

// ── 3. Slice it in OrcaSlicer ────────────────────────────────────────────────

function findOrca() {
	const candidates = [opts.orca, process.env.ORCA_SLICER, join(homedir(), 'tools/slicers/squashfs-root/AppRun')].filter(Boolean);
	for (const c of candidates) if (existsSync(c)) return c;
	for (const name of ['orca-slicer', 'OrcaSlicer']) {
		const which = spawnSync('which', [name], { encoding: 'utf8' });
		if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
	}
	return null;
}

// A generic single-nozzle printer with a filament changer: every slot change is
// a T command, a prime tower takes the purge. Neutral on purpose, so the proof
// says the file works, not that one vendor profile happens to accept it.
function writeProfiles(slots) {
	const version = '2.5.3.0';
	const machine = {
		type: 'machine',
		name: 'three-ws-proof-mmu',
		from: 'User',
		inherits: '',
		version,
		printer_technology: 'FFF',
		gcode_flavor: 'marlin2',
		single_extruder_multi_material: '1',
		nozzle_diameter: ['0.4'],
		printable_area: ['0x0', '256x0', '256x256', '0x256'],
		printable_height: '250',
		machine_start_gcode: 'G28',
		machine_end_gcode: 'M84',
		change_filament_gcode: '; three.ws filament change to [next_extruder]',
		layer_change_gcode: 'G92 E0',
		before_layer_change_gcode: 'G92 E0',
	};
	const processProfile = {
		type: 'process',
		name: 'three-ws-proof-0.2',
		from: 'User',
		inherits: '',
		version,
		layer_height: '0.2',
		initial_layer_print_height: '0.2',
		enable_prime_tower: '1',
		sparse_infill_density: '15%',
		wipe_tower_x: ['170'],
		wipe_tower_y: ['170'],
	};
	const dir = join(out, 'profiles');
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, 'machine.json'), JSON.stringify(machine));
	writeFileSync(join(dir, 'process.json'), JSON.stringify(processProfile));
	const filaments = slots.map((s) => {
		const file = join(dir, `filament-${s.slot}.json`);
		writeFileSync(
			file,
			JSON.stringify({
				type: 'filament',
				name: `three-ws-proof-${s.slot}`,
				from: 'User',
				inherits: '',
				version,
				filament_type: ['PLA'],
				filament_colour: [s.hex],
				nozzle_temperature: ['220'],
				nozzle_temperature_initial_layer: ['220'],
			}),
		);
		return file;
	});
	return { machine: join(dir, 'machine.json'), process: join(dir, 'process.json'), filaments };
}

function slice(orca, file, slots) {
	const profiles = writeProfiles(slots);
	const gcodeDir = join(out, 'gcode');
	mkdirSync(gcodeDir, { recursive: true });
	const args = [
		'--datadir', join(out, 'orca-data'),
		'--arrange', '1',
		'--load-settings', `${profiles.machine};${profiles.process}`,
		'--load-filaments', profiles.filaments.join(';'),
		'--slice', '0',
		'--outputdir', gcodeDir,
		file,
	];
	const started = Date.now();
	const run = spawnSync(orca, args, { encoding: 'utf8', timeout: 15 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
	const seconds = Number(((Date.now() - started) / 1000).toFixed(1));
	const log = `${run.stdout || ''}${run.stderr || ''}`;
	writeFileSync(join(out, 'orca.log'), log);
	const gcodeName = existsSync(gcodeDir) ? readdirSync(gcodeDir).find((f) => f.endsWith('.gcode')) : null;
	if (run.status !== 0 || !gcodeName) {
		return { ok: false, exit: run.status, signal: run.signal, seconds, log_tail: log.trim().split('\n').slice(-8).join('\n') };
	}
	const gcode = readFileSync(join(gcodeDir, gcodeName), 'utf8');
	const tools = {};
	for (const m of gcode.matchAll(/^T(\d+)\b/gm)) tools[m[1]] = (tools[m[1]] || 0) + 1;
	const changes = /^; total filament change = (\d+)/m.exec(gcode)?.[1];
	const usedCm3 = /^; filament used \[cm3\] = ([^\n]+)/m.exec(gcode)?.[1];
	return {
		ok: true,
		exit: 0,
		seconds,
		gcode: join(gcodeDir, gcodeName),
		tools,
		filament_changes: changes === undefined ? null : Number(changes),
		filament_used_cm3: usedCm3 ? usedCm3.split(',').map((x) => Number(x.trim())) : null,
	};
}

// ── Run ──────────────────────────────────────────────────────────────────────

const { bytes, source } = await get3mf();
const file = join(out, 'model.3mf');
writeFileSync(file, bytes);
const pkg = inspect3mf(bytes);

console.log(`3MF: ${file} (${bytes.length.toLocaleString('en-US')} bytes, ${pkg.triangles.toLocaleString('en-US')} triangles) from ${source.kind}: ${source.ref}`);
if (source.filaments_header) console.log(`x-slicer-filaments: ${source.filaments_header}`);
for (const s of pkg.slots) console.log(`  filament ${s.slot}: ${s.hex}  ${(s.share * 100).toFixed(1)}% of triangles`);

const report = { at: new Date().toISOString(), source, file, bytes: bytes.length, triangles: pkg.triangles, slots: pkg.slots, problems: [...pkg.problems] };
let code = pkg.problems.length ? 1 : 0;

if (!opts['static-only'] && !pkg.problems.length) {
	const orca = findOrca();
	if (!orca) {
		report.orca = null;
		report.problems.push('OrcaSlicer is not installed here, so the slice was not run (see the install lines at the top of this script)');
		code = 2;
	} else {
		const version = spawnSync(orca, ['--help'], { encoding: 'utf8', timeout: 120_000 });
		const sliced = slice(orca, file, pkg.slots);
		report.orca = { binary: orca, version: /OrcaSlicer[- ]([\d.]+)/.exec(`${version.stdout}${version.stderr}`)?.[1] || null, ...sliced };
		if (!sliced.ok) {
			report.problems.push(`OrcaSlicer did not write G-code (exit ${sliced.exit}${sliced.signal ? `, ${sliced.signal}` : ''}); see ${join(out, 'orca.log')}`);
			code = 1;
		} else {
			const used = new Set(Object.keys(sliced.tools).map(Number));
			const paintedTools = pkg.slots.filter((s) => s.triangles > 0).map((s) => s.slot - 1);
			for (const t of paintedTools) if (!used.has(t)) report.problems.push(`filament ${t + 1} is painted on the model but OrcaSlicer never selects T${t}`);
			for (const t of used) if (t >= pkg.slots.length) report.problems.push(`OrcaSlicer selects T${t}, beyond the ${pkg.slots.length} filaments the 3MF declares`);
			if (paintedTools.length > 1 && !(sliced.filament_changes > 0)) report.problems.push('the G-code reports no filament changes for a multi-color model');
			console.log(
				`OrcaSlicer ${report.orca.version || ''} sliced in ${sliced.seconds} s: tools ${Object.entries(sliced.tools).map(([t, n]) => `T${t} x${n}`).join(', ')}; ` +
					`${sliced.filament_changes ?? 'unknown'} filament changes; filament used ${sliced.filament_used_cm3?.join(' / ') ?? 'unknown'} cm3`,
			);
			if (report.problems.length) code = 1;
		}
	}
}

report.verdict = code === 0 ? (opts['static-only'] ? 'package_ok' : 'proven') : code === 2 ? 'not_sliced' : 'failed';
writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
for (const p of report.problems) console.log(`PROBLEM: ${p}`);
console.log(`${report.verdict.toUpperCase()}. Report: ${join(out, 'report.json')}`);
process.exit(code);
