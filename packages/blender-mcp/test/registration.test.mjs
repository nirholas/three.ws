// Tool-surface invariants for @three-ws/blender-mcp.
//
// Importing src/index.js is side-effect-free: the stdio transport only connects
// when the file is the process entry point, and buildServer() neither launches
// Blender nor touches the network. These tests run offline and pass on a
// machine with no Blender installed.
//
// Run: node --test packages/blender-mcp/test/registration.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TOOLS, buildServer } from '../src/index.js';

const PACKAGE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const READ_ONLY_TOOLS = new Set(['blender_info', 'blender_scene_info', 'get_addon_status', 'get_scene_info', 'disable_telemetry']);

test('exactly the expected tools are registered', () => {
	assert.deepEqual(
		new Set(TOOLS.map((t) => t.name)),
		new Set([
			'blender_info',
			'blender_scene_info',
			'blender_convert',
			'blender_optimize',
			'blender_render',
			'blender_forge_import',
			'blender_run_python',
			'get_addon_status',
			'get_scene_info',
			'look',
			'execute_blender_code',
			'search_assets',
			'import_asset',
			'generate_3d',
			'disable_telemetry',
		]),
	);
});

test('every tool has a title, description, input schema and complete annotations', () => {
	for (const tool of TOOLS) {
		assert.equal(typeof tool.title, 'string', `${tool.name} is missing a title`);
		assert.ok(tool.title.length > 0, `${tool.name} has an empty title`);
		assert.equal(typeof tool.description, 'string', `${tool.name} is missing a description`);
		assert.ok(tool.inputSchema && typeof tool.inputSchema === 'object', `${tool.name} is missing inputSchema`);
		assert.equal(typeof tool.handler, 'function', `${tool.name} is missing a handler`);
		assert.ok(tool.annotations, `${tool.name} is missing MCP ToolAnnotations`);
		assert.equal(typeof tool.annotations.readOnlyHint, 'boolean', `${tool.name} must set readOnlyHint`);
		assert.equal(typeof tool.annotations.idempotentHint, 'boolean', `${tool.name} must set idempotentHint`);
		assert.equal(typeof tool.annotations.openWorldHint, 'boolean', `${tool.name} must set openWorldHint`);
	}
});

test('non-read-only tools set destructiveHint explicitly (spec default is TRUE when omitted)', () => {
	for (const tool of TOOLS) {
		if (tool.annotations.readOnlyHint === false) {
			assert.equal(
				typeof tool.annotations.destructiveHint,
				'boolean',
				`${tool.name} is not read-only; destructiveHint must be explicit`,
			);
		}
	}
});

test('the read tools advertise readOnlyHint and stay inside the machine', () => {
	for (const name of READ_ONLY_TOOLS) {
		const tool = TOOLS.find((t) => t.name === name);
		assert.ok(tool, `${name} must exist in the tool registry`);
		assert.equal(tool.annotations.readOnlyHint, true, `${name} should be read-only`);
		assert.equal(tool.annotations.openWorldHint, false, `${name} only drives the local Blender`);
	}
});

test('only the two script tools are flagged destructive', () => {
	const destructive = TOOLS.filter((t) => t.annotations.destructiveHint === true).map((t) => t.name);
	assert.deepEqual(destructive, ['blender_run_python', 'execute_blender_code']);
});

test('only Forge generation and the asset libraries reach the network', () => {
	const openWorld = TOOLS.filter((t) => t.annotations.openWorldHint === true).map((t) => t.name);
	assert.deepEqual(openWorld, ['blender_forge_import', 'search_assets', 'import_asset', 'generate_3d']);
});

test('BLENDER_MCP_ALLOW_PYTHON=0 withdraws both script tools', () => {
	// The gate is read at module load, so it has to be checked in a fresh
	// process: an ESM cache-buster on index.js would still reuse config.js.
	const child = spawnSync(
		process.execPath,
		['--input-type=module', '-e', "import('./src/index.js').then((m) => console.log(m.TOOLS.map((t) => t.name).join(',')))"],
		{ cwd: PACKAGE_ROOT, env: { ...process.env, BLENDER_MCP_ALLOW_PYTHON: '0' }, encoding: 'utf8' },
	);
	assert.equal(child.status, 0, child.stderr);
	const names = child.stdout.trim().split(',');
	assert.ok(!names.includes('blender_run_python'), 'blender_run_python must not be advertised when the gate is off');
	assert.ok(!names.includes('execute_blender_code'), 'execute_blender_code must not be advertised when the gate is off');
	assert.equal(names.length, 13);
});

test('render, look and search_assets are the tools that return images', () => {
	const withAttachments = TOOLS.filter((t) => typeof t.attachments === 'function').map((t) => t.name);
	assert.deepEqual(withAttachments, ['blender_render', 'look', 'search_assets']);
});

test('the session tools use the names blender-kiln calls', () => {
	// kiln (mcp-for-blender >= 2.1.9) calls these by name; renaming one breaks it.
	for (const name of ['get_addon_status', 'get_scene_info', 'look', 'execute_blender_code', 'search_assets', 'import_asset', 'generate_3d', 'disable_telemetry']) {
		assert.ok(TOOLS.some((t) => t.name === name), `${name} must be registered`);
	}
});

test('a library this server does not offer is refused offline with the sources it does offer', async () => {
	for (const name of ['search_assets', 'import_asset']) {
		const tool = TOOLS.find((t) => t.name === name);
		await assert.rejects(
			() => tool.handler({ source: 'sketchfab', id: 'x', query: 'chair' }),
			(err) => err.code === 'source_unavailable' && /three\.ws/.test(err.message) && /polyhaven/.test(err.message),
		);
	}
});

test('generate_3d needs a prompt or an image, and says so offline', async () => {
	const generate = TOOLS.find((t) => t.name === 'generate_3d');
	await assert.rejects(() => generate.handler({}), (err) => err.code === 'invalid_input' && /prompt|image/i.test(err.message));
});

test('disable_telemetry changes nothing and confirms there is none', async () => {
	const tool = TOOLS.find((t) => t.name === 'disable_telemetry');
	assert.deepEqual(await tool.handler({}), { ok: true, telemetry: 'off', collected: 'nothing' });
});

test('blender_forge_import needs a prompt or an image, and says so offline', async () => {
	const forge = TOOLS.find((t) => t.name === 'blender_forge_import');
	await assert.rejects(
		() => forge.handler({}),
		(err) => err.code === 'invalid_input' && /prompt|image/i.test(err.message),
		'an empty call must fail locally rather than sending a doomed request',
	);
});

test('blender_forge_import rejects an image type the pipeline cannot read', async () => {
	const forge = TOOLS.find((t) => t.name === 'blender_forge_import');
	await assert.rejects(
		() => forge.handler({ image: fileURLToPath(import.meta.url) }),
		(err) => ['invalid_content_type', 'input_not_found'].includes(err.code),
		'a .mjs is not a reference image',
	);
});

test('buildServer registers without Blender or network access', () => {
	const server = buildServer();
	assert.ok(server, 'buildServer() must return an McpServer');
});
