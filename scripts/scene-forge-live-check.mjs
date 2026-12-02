#!/usr/bin/env node
// Live check of Scene Forge end to end through the real code: the twelve MCP
// tools (scene_forge_* and Google's three_live_*), the service they share with
// /api/scene-forge, and the AI proxy the <three-live> element and the worker
// call. Nothing here is a stand-in: scripts compile on a real three-live worker,
// scenes are written by the real model ladder, files go to real S3-compatible
// storage, and rows land in a Postgres with the production schema.
//
//   GCP_THREE_LIVE_URL=http://localhost:8787 THREE_LIVE_WORKER_TOKEN=<token> \
//   S3_ENDPOINT=... S3_BUCKET=... S3_PUBLIC_DOMAIN=... S3_ACCESS_KEY_ID=... S3_SECRET_ACCESS_KEY=... \
//   node scripts/scene-forge-live-check.mjs
//
// Worker: the workers/three-live image, run locally (see its README) or the
// deployed Cloud Run service. Storage: production R2, or any S3-compatible
// server. Database: always an in-process Postgres (scripts/lib/isolated-db.mjs),
// so a run never writes scene or gym rows to production.
//
// Flags:
//   --skip-generate   do not call the model ladder (scene_forge_generate)
//   --with-ai-tools   also run three_live_from_image and three_live_bake_textures,
//                     which need THREE_LIVE_AI_ENDPOINT / _IMAGE_ENDPOINT on the worker
//   --report <file>   also write the JSON report to this file

import { writeFileSync } from 'node:fs';
import { useIsolatedDb } from './lib/isolated-db.mjs';

const argv = process.argv.slice(2);
const SKIP_GENERATE = argv.includes('--skip-generate');
const WITH_AI_TOOLS = argv.includes('--with-ai-tools');
const REPORT_FILE = argv.includes('--report') ? argv[argv.indexOf('--report') + 1] : null;

const REQUIRED = ['GCP_THREE_LIVE_URL', 'THREE_LIVE_WORKER_TOKEN', 'S3_ENDPOINT', 'S3_BUCKET', 'S3_PUBLIC_DOMAIN', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];
const missing = REQUIRED.filter((k) => !String(process.env[k] || '').trim());
if (missing.length) {
	console.error(`\n  Missing ${missing.join(', ')}. See the header of scripts/scene-forge-live-check.mjs.\n`);
	process.exit(2);
}

// A hand-written scene with physics, a grabbable, an objective and a light, so
// every tool has something to report on.
const SCENE = `// title: Live check tabletop
// summary: A ball rolls down a ramp into a cup.
const floor = new THREE.Mesh(new THREE.BoxGeometry(4, 0.1, 4), new THREE.MeshStandardMaterial({ color: 0x8a8f98 }));
floor.name = 'floor';
floor.position.y = -0.05;
floor.userData.xr = { physics: { type: 'static' } };
scene.add(floor);

const ramp = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.5), new THREE.MeshStandardMaterial({ color: 0xc28f5a }));
ramp.name = 'ramp';
ramp.position.set(-0.6, 0.45, 0);
ramp.rotation.z = -0.45;
ramp.userData.xr = { physics: { type: 'static' } };
scene.add(ramp);

const ball = new THREE.Mesh(new THREE.SphereGeometry(0.12, 32, 16), new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.3 }));
ball.name = 'ball';
ball.position.set(-1.25, 0.95, 0);
ball.userData.xr = { grab: true, physics: { type: 'dynamic', mass: 0.4 } };
scene.add(ball);

const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.name = 'sun';
sun.position.set(2, 4, 3);
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 0.6));

camera.position.set(2.6, 1.8, 2.6);
camera.lookAt(0, 0.3, 0);
`;

const report = { startedAt: new Date().toISOString(), steps: [] };
let failures = 0;

async function step(name, fn) {
	const t = Date.now();
	try {
		const detail = await fn();
		report.steps.push({ name, ok: true, ms: Date.now() - t, detail });
		console.log(`  ok   ${name} (${Date.now() - t} ms)${detail?.note ? `  ${detail.note}` : ''}`);
		return detail;
	} catch (err) {
		failures++;
		report.steps.push({ name, ok: false, ms: Date.now() - t, error: err.message });
		console.log(`  FAIL ${name} (${Date.now() - t} ms)  ${err.message}`);
		return null;
	}
}

function expect(cond, message) {
	if (!cond) throw new Error(message);
}

function ok(result, tool) {
	expect(result && !result.isError, `${tool} returned an error: ${result?.content?.[0]?.text?.slice(0, 400)}`);
	return result;
}

async function head(url) {
	const res = await fetch(url);
	expect(res.ok, `${url} answered HTTP ${res.status}`);
	return Number(res.headers.get('content-length') || (await res.arrayBuffer()).byteLength);
}

async function main() {
	// The store gates on databaseConfigured(); every query goes to the isolated
	// PGlite through the db.js hook, never to this address.
	process.env.DATABASE_URL = 'postgres://isolated.invalid/scene-forge-live-check';
	await useIsolatedDb();
	const { toolDefs } = await import('../api/_mcp3d/tools/scene-forge.js');
	const { chatCompletion } = await import('../api/_lib/scene-forge/ai-proxy.js');
	const tool = (name) => toolDefs.find((d) => d.name === name);
	const auth = { userId: null, rateKey: 'scene-forge-live-check' };
	const call = (name, args) => tool(name).handler(args, auth);

	console.log(`\nScene Forge live check against ${process.env.GCP_THREE_LIVE_URL}\n`);

	await step('worker health', async () => {
		const res = await fetch(`${process.env.GCP_THREE_LIVE_URL.replace(/\/+$/, '')}/health`);
		const body = await res.json();
		expect(body.ok && body.tools?.length === 10, `unexpected health: ${JSON.stringify(body)}`);
		return { cli: body.cli, isolation: body.isolation, note: `three-live-cli ${body.cli}, isolation ${body.isolation}` };
	});

	await step('three_live_validate', async () => {
		const r = ok(await call('three_live_validate', { code: SCENE }), 'validate');
		const s = r.structuredContent;
		expect(s.valid === true, 'scene not valid');
		return { meshCount: s.summary?.meshCount, diagnostics: (s.diagnostics || []).map((d) => d.code), note: `${s.summary?.meshCount} meshes, ${(s.diagnostics || []).length} diagnostics` };
	});

	await step('three_live_render (quad)', async () => {
		const r = ok(await call('three_live_render', { code: SCENE, width: 768, height: 768 }), 'render');
		const img = r.content.find((c) => c.type === 'image');
		expect(img && img.mimeType === 'image/png' && img.data.length > 1000, 'no PNG in the result');
		return { pngBytes: Math.round((img.data.length * 3) / 4), note: `PNG ${Math.round((img.data.length * 3) / 4)} bytes` };
	});

	await step('three_live_sim', async () => {
		const r = ok(await call('three_live_sim', { code: SCENE, duration: 2 }), 'sim');
		const ball = (r.structuredContent.bodies || []).find((b) => b.name === 'ball');
		expect(ball, 'ball body missing from the sim');
		const moved = Math.hypot(...ball.finalTranslation.map((v, i) => v - ball.initialTranslation[i]));
		expect(moved > 0.1, `the ball did not move under physics (moved ${moved.toFixed(3)} m)`);
		return { ticks: r.structuredContent.ticksSimulated, ballMovedM: Number(moved.toFixed(3)), note: `ball moved ${moved.toFixed(2)} m in ${r.structuredContent.ticksSimulated} ticks` };
	});

	await step('three_live_link (qr)', async () => {
		const r = ok(await call('three_live_link', { code: SCENE, qr: true }), 'link');
		const s = r.structuredContent;
		expect(typeof s.url === 'string' && s.url.includes('/scene-forge/play#s=z:'), `unexpected link ${s.url}`);
		return { length: s.length, qr: Boolean(s.qrSvg), note: `${s.length} chars, QR ${s.qrSvg ? 'yes' : 'no'}` };
	});

	for (const format of ['glb', 'usdz']) {
		await step(`three_live_convert (${format})`, async () => {
			const r = ok(await call('three_live_convert', { code: SCENE, format }), 'convert');
			const url = r.structuredContent.url;
			expect(url && url.endsWith(`.${format}`), 'no file URL');
			const bytes = await head(url.replace(/^https?:\/\/[^/]+\/cdn\//, `${process.env.S3_PUBLIC_DOMAIN.replace(/\/+$/, '')}/`));
			return { url, bytes, note: `${bytes} bytes stored` };
		});
	}

	const compiled = await step('scene_forge_compile (save)', async () => {
		const r = ok(await call('scene_forge_compile', { code: SCENE, prompt: 'live check' }), 'compile');
		const s = r.structuredContent;
		expect(s.id && s.files?.glb && s.files?.usdz && s.files?.js, `incomplete scene: ${JSON.stringify(s.files)}`);
		return { id: s.id, title: s.title, files: s.files, playUrl: s.playUrl, note: `${s.title} ${s.id}` };
	});

	await step('scene_forge_compile (broken script returns diagnostics)', async () => {
		const r = await call('scene_forge_compile', { code: 'const x = new THREE.Mesh(;' });
		expect(r.isError && r.structuredContent.ok === false, 'a broken script was accepted');
		return { stage: r.structuredContent.stage, note: `rejected at ${r.structuredContent.stage}` };
	});

	if (compiled) {
		await step('three_live_gym reset, step x3, close (saved scene)', async () => {
			const reset = ok(await call('three_live_gym_reset', { sceneId: compiled.id, includeFrame: true, watch: ['ball'] }), 'gym_reset');
			const sessionId = reset.structuredContent.sessionId;
			expect(reset.content.some((c) => c.type === 'image'), 'no frame on reset');
			let last;
			for (let i = 0; i < 3; i++) last = ok(await call('three_live_gym_step', { sessionId, ticks: 30 }), 'gym_step');
			expect(last.structuredContent.steps === 3, `steps ${last.structuredContent.steps}`);
			const closed = ok(await call('three_live_gym_close', { sessionId }), 'gym_close');
			expect(closed.structuredContent.closed === true, 'not closed');
			const again = await call('three_live_gym_step', { sessionId });
			expect(again.isError && again.structuredContent.code === 'session_not_found', 'a closed session still stepped');
			return { sessionId, note: `3 steps, closed, closed session refused` };
		});
	}

	if (!SKIP_GENERATE) {
		await step('scene_forge_generate (model ladder + repair loop)', async () => {
			const r = ok(await call('scene_forge_generate', { prompt: 'a small wooden desk with a lamp you can switch on by selecting it, and a mug' }), 'generate');
			const s = r.structuredContent;
			expect(s.id && s.files?.glb, 'no saved scene');
			await head(s.files.glb.replace(/^https?:\/\/[^/]+\/cdn\//, `${process.env.S3_PUBLIC_DOMAIN.replace(/\/+$/, '')}/`));
			return { id: s.id, title: s.title, attempts: s.attempts, meshes: s.stats?.meshCount, note: `${s.title}: ${s.stats?.meshCount} meshes in ${s.attempts} build(s)` };
		});

		await step('AI proxy chat completion (three-live editScene wire format)', async () => {
			const out = await chatCompletion({
				messages: [
					{ role: 'system', content: 'You edit three-live scene scripts. Reply with the full script only.' },
					{ role: 'user', content: `Make the ball red.\n\n${SCENE}` },
				],
				temperature: 0.2,
				stream: false,
			});
			const text = out.choices?.[0]?.message?.content || '';
			expect(out.object === 'chat.completion' && /THREE\./.test(text), 'no script in the completion');
			return { model: out.model, chars: text.length, note: `${out.model}, ${text.length} chars` };
		});
	}

	if (WITH_AI_TOOLS && compiled) {
		await step('three_live_from_image (rendered contact sheet as the photo)', async () => {
			const shot = ok(await call('three_live_render', { code: SCENE, view: 'camera', width: 512, height: 512, grid: false, annotations: false }), 'render');
			const png = shot.content.find((c) => c.type === 'image').data;
			const r = ok(await call('three_live_from_image', { image: `data:image/png;base64,${png}`, maxRepairs: 2 }), 'from_image');
			const code = r.structuredContent.code || r.structuredContent.script;
			expect(typeof code === 'string' && code.includes('THREE.'), `no script in the result: ${Object.keys(r.structuredContent)}`);
			return { field: r.structuredContent.code ? 'code' : 'script', chars: code.length, note: `${code.length} chars` };
		});
		await step('three_live_bake_textures', async () => {
			const textured = SCENE.replace("ball.userData.xr = {", "ball.userData.xr = { material: { preset: 'plastic', prompt: 'blue marbled glass', size: 256 },");
			const r = ok(await call('three_live_bake_textures', { code: textured }), 'bake_textures');
			expect(r.structuredContent.texturePackUrl, 'no texture pack URL');
			return { texturePackUrl: r.structuredContent.texturePackUrl, note: r.structuredContent.texturePackUrl };
		});
	}

	report.finishedAt = new Date().toISOString();
	report.failures = failures;
	if (REPORT_FILE) writeFileSync(REPORT_FILE, `${JSON.stringify(report, null, 2)}\n`);
	console.log(`\n${failures ? `${failures} step(s) failed` : 'All steps passed'}.\n`);
	process.exit(failures ? 1 : 0);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
