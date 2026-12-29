// The live session (the tool surface blender-kiln drives) against the real
// Blender on this machine, through a real MCP stdio connection. One scene file
// persists between calls: these tests build on each other in order, the way an
// agent's turns do. Skips when no Blender is installed. Nothing reaches the
// network: the asset libraries and Forge are covered by test/assets.test.mjs
// and the forge-*.test.mjs files.
//
// Run: node --test packages/blender-mcp/test/live-session.test.mjs

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { resolveBlender } from '../src/lib/blender.js';

const PACKAGE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const SKIP = (await resolveBlender().then(
	() => false,
	() => true,
))
	? 'no Blender executable on this machine'
	: false;

let workdir;
let sessionFile;
let client;

// The SDK client gives up on a request after 60 s by default. A Cycles render
// on a busy CPU can take longer, so allow what the server allows a Blender job
// (BLENDER_MCP_TIMEOUT_MS, 300 s).
const CALL_OPTIONS = { timeout: 300000 };
const callRaw = (params) => client.callTool(params, undefined, CALL_OPTIONS);

async function call(name, args = {}) {
	const result = await callRaw({ name, arguments: args });
	return { isError: result.isError === true, payload: JSON.parse(result.content[0].text), content: result.content };
}

before(async () => {
	if (SKIP) return;
	workdir = await mkdtemp(path.join(os.tmpdir(), 'blender-mcp-live-'));
	sessionFile = path.join(workdir, 'live', 'scene.blend');
	client = new Client({ name: 'blender-mcp-live-tests', version: '1.0.0' }, { capabilities: {} });
	await client.connect(
		new StdioClientTransport({
			command: process.execPath,
			args: [path.join(PACKAGE_ROOT, 'src', 'index.js')],
			cwd: PACKAGE_ROOT,
			env: { ...process.env, BLENDER_MCP_WORKDIR: workdir, BLENDER_MCP_SESSION: sessionFile },
		}),
	);
});

after(async () => {
	if (client) await client.close();
	if (workdir) await rm(workdir, { recursive: true, force: true });
});

test('get_addon_status reports the session before it exists', { skip: SKIP }, async () => {
	const { isError, payload } = await call('get_addon_status');
	assert.equal(isError, false);
	assert.equal(payload.reachable, true);
	assert.equal(payload.session_file, sessionFile);
	assert.equal(payload.session_exists, false);
	assert.equal(payload.libraries.polyhaven, 'on');
	assert.equal(payload.libraries.sketchfab, 'off');
});

test('execute_blender_code builds a scene that the next call still has', { skip: SKIP }, async () => {
	const first = await call('execute_blender_code', {
		code: [
			'bpy.ops.wm.read_factory_settings(use_empty=True)',
			'bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 1))',
			"bpy.context.object.name = 'Crate'",
			"print('built', bpy.context.object.name)",
		].join('\n'),
	});
	assert.equal(first.isError, false, JSON.stringify(first.payload));
	assert.match(first.payload.stdout, /built Crate/);
	assert.ok((await stat(sessionFile)).size > 0, 'the scene was saved to the session file');

	const second = await call('execute_blender_code', {
		code: "bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, location=(3, 0, 2))\nbpy.context.object.name = 'Float'\nresult = sorted(o.name for o in bpy.data.objects)",
	});
	assert.equal(second.isError, false, JSON.stringify(second.payload));
	assert.deepEqual(second.payload.result, ['Crate', 'Float']);
});

test('a script that raises leaves the scene exactly as it was', { skip: SKIP }, async () => {
	const failed = await call('execute_blender_code', {
		code: "bpy.data.objects['Crate'].location.z = 40\nbpy.data.objects.remove(bpy.data.objects['Float'])\nraise RuntimeError('halfway')",
	});
	assert.equal(failed.isError, true);
	assert.equal(failed.payload.error, 'script_error');
	assert.match(failed.payload.message, /halfway/);
	assert.match(failed.payload.message, /unchanged/);

	const { payload } = await call('get_scene_info', { query: 'crate' });
	assert.deepEqual(payload.objects.map((o) => o.name), ['Crate']);
	assert.deepEqual(payload.objects[0].location, [0, 0, 1]);
	assert.equal(payload.counts.objects, 2, 'Float survived the failed script');
});

test('get_scene_info measures size, ground and topology', { skip: SKIP }, async () => {
	const { isError, payload } = await call('get_scene_info', { fields: ['size', 'ground', 'topology'] });
	assert.equal(isError, false);
	const crate = payload.objects.find((o) => o.name === 'Crate');
	const float = payload.objects.find((o) => o.name === 'Float');
	assert.deepEqual(crate.size, [2, 2, 2]);
	assert.equal(crate.ground.state, 'on');
	assert.equal(float.ground.state, 'above');
	assert.equal(crate.topology.quads, 6);
	assert.equal(crate.topology.manifold, true);
});

test('look returns one image of the scene and does not save into it', { skip: SKIP }, async () => {
	const before = (await stat(sessionFile)).mtimeMs;
	const { isError, payload, content } = await call('look', { views: ['front', 'three_quarter'], shading: 'solid', max_size: 512 });
	assert.equal(isError, false, JSON.stringify(payload));
	assert.deepEqual(payload.resolution, [512, 256], 'two views lay out as one row');
	assert.deepEqual(payload.target.sort(), ['Crate', 'Float']);
	const image = content.find((block) => block.type === 'image');
	assert.ok(image, 'the picture comes back inline');
	assert.equal(image.mimeType, 'image/png');
	assert.equal((await stat(sessionFile)).mtimeMs, before, 'the camera and lights look adds are never saved');
});

test('a script can export the live scene', { skip: SKIP }, async () => {
	const out = path.join(workdir, 'export.glb');
	const { isError, payload } = await call('execute_blender_code', {
		code: `bpy.ops.export_scene.gltf(filepath=${JSON.stringify(out)}, export_format='GLB')`,
	});
	assert.equal(isError, false, JSON.stringify(payload));
	assert.ok((await stat(out)).size > 0);
});
