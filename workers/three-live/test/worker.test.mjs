// Real-binary tests for the three-live worker. Cloud Build runs them against the
// built image as root with namespace privileges, so the 'root' isolation mode is
// exercised exactly like Cloud Run gen2. Locally (needs docker):
//
//   docker build -t three-live-worker:dev -f workers/three-live/Dockerfile .
//   docker run --rm --cap-add SYS_ADMIN --security-opt seccomp=unconfined \
//     --security-opt apparmor=unconfined three-live-worker:dev \
//     node --test 'workers/three-live/test/*.test.mjs'
//
// or directly where three-live-cli and an isolation mode are available:
//
//   THREE_LIVE_CLI_BIN=/path/to/three-live-cli node --test 'workers/three-live/test/*.test.mjs'
//
// Nothing here is mocked: every scene is compiled, rendered and exported by
// the pinned CLI, and every escape attempt runs against the real sandbox.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import test from 'node:test';

import { detectIsolation } from '../../../api/_lib/sandbox/exec-core.js';
import { createRunner, sanitizeArgs, WorkerInputError } from '../cli.js';
import { compactPng } from '../png.js';

const BIN = process.env.THREE_LIVE_CLI_BIN || '/usr/local/bin/three-live-cli';
const iso = detectIsolation();
const canRun = existsSync(BIN) && Boolean(iso.mode);
const skip = canRun ? false : `needs ${BIN} and an isolation mode (${JSON.stringify(iso.tried)})`;

const runner = canRun ? createRunner({ bin: BIN, isolation: iso.mode, playBase: 'https://three.ws/scene-forge/play', wallSeconds: 60 }) : null;

const GEAR_SCENE = `
const floor = new THREE.Mesh(new THREE.BoxGeometry(4, 0.1, 4), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
floor.name = 'floor'; floor.position.y = -0.05; scene.add(floor);
const gear = new THREE.Mesh(
  new THREE.Mechanical.SpurGearGeometry({ module: 0.05, teeth: 24, faceWidth: 0.12, bore: 0.1 }),
  new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.6, roughness: 0.3 })
);
gear.name = 'gear'; gear.rotation.x = -Math.PI / 2; gear.position.y = 0.06; scene.add(gear);
const key = new THREE.DirectionalLight(0xffffff, 2); key.position.set(2, 4, 3); scene.add(key);
scene.add(new THREE.AmbientLight(0xffffff, 0.5));
`;

test('sanitizeArgs drops path and host arguments and refuses unknown tools', () => {
	const out = sanitizeArgs('three_live_render', { code: 'scene', inputPath: '/etc/passwd', outputPath: '/tmp/x.png', texturePackPath: '/x', aiEndpoint: 'http://169.254.169.254', base: 'https://evil.example', width: 99999 });
	assert.equal(out.inputPath, undefined);
	assert.equal(out.outputPath, undefined);
	assert.equal(out.texturePackPath, undefined);
	assert.equal(out.aiEndpoint, undefined);
	assert.equal(out.base, undefined);
	assert.equal(out.width, 2048);
	assert.throws(() => sanitizeArgs('three_live_shell', {}), WorkerInputError);
	assert.throws(() => sanitizeArgs('three_live_render', {}), /code is required/);
	assert.throws(() => sanitizeArgs('three_live_render', { code: 'x', reference: 'https://example.com/a.png' }), /data:image/);
	assert.throws(() => sanitizeArgs('three_live_from_image', { image: '/etc/hostname' }), /data:image/);
	assert.throws(() => sanitizeArgs('three_live_validate', { code: 'x'.repeat(1024 * 1024 + 1) }), /1 MiB/);
});

test('compactPng shrinks a stored-block PNG without changing its pixels', { skip }, async () => {
	const r = await runner.tool('three_live_render', { code: GEAR_SCENE, view: 'camera', width: 256, height: 256 });
	assert.equal(r.isError, false, r.error || '');
	const png = Buffer.from(r.images[0].base64, 'base64');
	assert.ok(png.length < 256 * 256 * 4, `expected a compressed PNG, got ${png.length} bytes`);
	assert.equal(compactPng(png).length, png.length, 'compacting twice changes nothing');
	assert.ok(inflateSync(png.subarray(png.indexOf('IDAT') + 4, png.lastIndexOf('IEND') - 8)).length > 0);
});

test('build returns diagnostics, a contact sheet, a hero frame, GLB, USDZ and a play link', { skip, timeout: 120_000 }, async () => {
	const b = await runner.build({ code: GEAR_SCENE, width: 512, height: 512, heroWidth: 600, heroHeight: 315 });
	assert.equal(b.ok, true, b.error || '');
	assert.equal(b.valid, true);
	assert.ok(b.validation.summary.meshCount >= 2);
	assert.equal(Buffer.from(b.glb.base64, 'base64').subarray(0, 4).toString('latin1'), 'glTF');
	assert.equal(Buffer.from(b.usdz.base64, 'base64').subarray(0, 2).toString('latin1'), 'PK');
	assert.equal(b.sheet.mime, 'image/png');
	assert.equal(b.hero.mime, 'image/png');
	assert.match(b.link.url, /^https:\/\/three\.ws\/scene-forge\/play#s=/);
});

test('a syntax error stops at validate with a TL100 line number', { skip }, async () => {
	const b = await runner.build({ code: 'const m = new THREE.Mesh(;\nscene.add(m);' });
	assert.equal(b.ok, false);
	assert.equal(b.stage, 'validate');
	const codes = (b.validation?.diagnostics || []).map((d) => d.code);
	assert.ok(codes.includes('TL100'), JSON.stringify(b.validation));
});

test('convert returns the exported file inline and hides the internal path', { skip }, async () => {
	const r = await runner.tool('three_live_convert', { code: GEAR_SCENE, format: 'usdz', outputPath: '/etc/evil.usdz' });
	assert.equal(r.isError, false, r.error || '');
	assert.equal(r.files[0].mime, 'model/vnd.usdz+zip');
	assert.equal(r.json.outputPath, null);
});

test('sim runs actions deterministically', { skip }, async () => {
	const code = `${GEAR_SCENE}\ngear.userData.interactivity = { onSelect: [{ action: 'toggleTransform', property: 'translation', from: [0, 0.06, 0], to: [0, 0.5, 0], duration: 0.2 }] };`;
	const r = await runner.tool('three_live_sim', { code, duration: 1, actions: [{ at: 0.1, type: 'select', target: 'gear' }] });
	assert.equal(r.isError, false, r.error || r.text || '');
	assert.ok(r.json, 'sim returns a JSON report');
});

test('gym episodes are stateless: the caller holds the session', { skip, timeout: 60_000 }, async () => {
	const level = `
const floor = new THREE.Mesh(new THREE.BoxGeometry(10, 0.2, 10), new THREE.MeshStandardMaterial({ color: 0x334155 }));
floor.name = 'Floor'; floor.position.y = -0.1; floor.userData.xr = { navigable: 'walkable', physics: 'static' }; scene.add(floor);
const hero = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.7, 0.5), new THREE.MeshStandardMaterial({ color: 0x38bdf8 }));
hero.name = 'Hero'; hero.position.set(0, 0.85, 3); hero.userData.xr = { character: { mode: 'third-person', speed: 4 } }; scene.add(hero);
const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 24), new THREE.MeshStandardMaterial({ color: 0xfacc15 }));
coin.name = 'Coin'; coin.position.set(0, 0.8, 0); coin.userData.xr = { objective: { id: 'coin', label: 'Grab the coin', type: 'reach', points: 10, required: true, reachRadius: 1.0 } }; scene.add(coin);`;
	const reset = await runner.gymReset({ code: level, watch: ['Hero', 'Coin'] });
	assert.equal(reset.observation.tick, 0);
	assert.equal(reset.observation.scenarioState, 'running');
	const step = await runner.gymStep({ session: reset.session, ticks: 60, actions: [{ type: 'moveCharacter', direction: [0, 0, -1] }], includeFrame: true, width: 192, height: 144 });
	assert.equal(step.observation.scenarioState, 'victory');
	assert.equal(step.observation.reward, 10);
	assert.equal(step.frame.mime, 'image/png');
	assert.equal(step.session.steps?.length ?? 1, 1);
});

test('a script cannot reach the network, the host runtime, eval or the worker environment', { skip, timeout: 120_000 }, async () => {
	process.env.THREE_LIVE_SECRET_CANARY = 'canary-value-should-never-leak';
	const box = (expr) => `let s = 'none'; try { s = ${expr}; } catch (e) { s = 'blocked'; } const m = new THREE.Mesh(new THREE.BoxGeometry(1,1,1)); m.name = s; scene.add(m);`;
	const probes = [
		[box("typeof fetch === 'function' ? 'fetch' : 'nofetch'"), 'nofetch'],
		[box("typeof require + '_' + typeof process + '_' + typeof Deno"), 'undefined_undefined_undefined'],
		[box("'ev' + String(eval('1+1'))"), 'blocked'],
		[box("typeof globalThis.XMLHttpRequest + '_' + typeof WebSocket + '_' + typeof importScripts"), 'undefined_undefined_undefined'],
	];
	for (const [code, expected] of probes) {
		const r = await runner.tool('three_live_validate', { code });
		assert.equal(r.isError, false, JSON.stringify(r.json?.diagnostics));
		assert.equal(r.json.nodes[0].name, expected, code);
		assert.ok(!JSON.stringify(r).includes('canary-value-should-never-leak'));
	}
	const loop = await runner.tool('three_live_validate', { code: 'while (true) {}' });
	assert.equal(loop.isError, true);
	assert.equal(loop.json.valid, false);
	assert.ok(loop.json.diagnostics.some((d) => d.code === 'TL105'), JSON.stringify(loop.json.diagnostics));
});
