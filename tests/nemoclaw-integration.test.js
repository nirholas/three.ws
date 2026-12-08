// integrations/nvidia/nemoclaw is the NemoClaw + OpenShell example: a sandboxed
// agent that makes 3D models through the three.ws studio MCP server and can
// reach nothing else. The policy is the product here, so this suite pins the
// properties the README promises: the config validates against NemoClaw's own
// v1alpha1 schema (vendored from the v0.1.0 release), the sandbox can reach only
// three.ws, writes land only in /sandbox and /tmp, the images are pinned by
// digest everywhere they are named, the MCP version the policy admits is the one
// the studio server speaks, every studio tool is either allowed or explicitly
// denied, and no file in the directory holds a credential.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIR = join(ROOT, 'integrations/nvidia/nemoclaw');
const read = (p) => readFileSync(join(DIR, p), 'utf8');

const ALLOWED_TOOLS = ['forge_free', 'get_job', 'check_job'];
const OPENCLAW = 'ghcr.io/nvidia/nemoclaw/v1/openclaw@sha256:7f075e75b59e49120cc3fbb4cefbb8c6b4d70bf2d71f8693bbce4006119b4b6a';
const HERMES = 'ghcr.io/nvidia/nemoclaw/v1/hermes@sha256:afc4eef5866e2d717fd9a2e7d2d28368b8adde107770af030f9863140a1a2359';
const BUNDLE_SHA256 = '1b41881eb5faba613d21df8558a047c3855b1081b9110a422fe5842ea6691890';
const SCHEMA_SHA256 = 'adaf78ddfaf05c234199eb23d04a585e64c59676ca7cdcad5b0078703080844e';

function files(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) files(p, out);
		else out.push(p);
	}
	return out;
}

function configs() {
	return ['nemoclaw.yaml', 'hermes/nemoclaw-hermes.yaml'].map((p) => [p, parse(read(p))]);
}

describe('NemoClaw config files', () => {
	let validate;
	beforeAll(() => {
		const ajv = new Ajv2020({ strict: false, allErrors: true });
		addFormats(ajv);
		// Integer and float widths the Rust SDK prints into its schema; the type
		// and the minimum/maximum beside each one carry the real constraint.
		for (const f of ['uint8', 'uint16', 'uint32', 'uint64', 'int32', 'int64', 'double']) ajv.addFormat(f, true);
		validate = ajv.compile(JSON.parse(read('schema/nemoclaw-v1alpha1.schema.json')));
	});

	it.each(['nemoclaw.yaml', 'hermes/nemoclaw-hermes.yaml'])('%s validates against the NemoClaw v1alpha1 schema', (p) => {
		const ok = validate(parse(read(p)));
		expect(validate.errors || [], p).toEqual([]);
		expect(ok).toBe(true);
	});

	it('ships the schema exactly as NemoClaw v0.1.0 generated it', () => {
		const s = JSON.parse(read('schema/nemoclaw-v1alpha1.schema.json'));
		expect(s.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
		expect(s.title).toBe('NemoClaw configuration (v1alpha1)');
		expect(s.$comment).toContain('SPDX-License-Identifier: Apache-2.0');
		// The sha256 of dist/linux_amd64/schemas/nemoclaw-v1alpha1.schema.json in
		// the v0.1.0 bundle; verify.sh checks the installed bundle against it.
		const sha = createHash('sha256').update(readFileSync(join(DIR, 'schema/nemoclaw-v1alpha1.schema.json'))).digest('hex');
		expect(sha).toBe(SCHEMA_SHA256);
		expect(read('verify.sh')).toContain(`SCHEMA_SHA256=${SCHEMA_SHA256}`);
	});

	it.each(configs())('%s keeps the example uid, so nobody applies two stacks under one uid', (_p, c) => {
		expect(c.apiVersion).toBe('nemoclaw.nvidia.com/v1alpha1');
		expect(c.metadata.uid).toBe('00000000-0000-4000-8000-000000000000');
	});
});

describe('the least-privilege policy', () => {
	it.each(configs())('%s lets the sandbox reach only three.ws, from node or python3.14', (_p, c) => {
		const policy = c.spec.policies['three-ws-least-privilege'];
		const net = policy.network_policies;
		expect(Object.keys(net).sort()).toEqual(['three-ws-cdn', 'three-ws-mcp']);
		for (const p of Object.values(net)) {
			for (const e of p.endpoints) {
				expect(e.host).toBe('three.ws');
				expect(e.port).toBe(443);
				expect(e.enforcement).toBe('enforce');
			}
		}
		expect(net['three-ws-mcp'].binaries.map((b) => b.path).sort()).toEqual(['/usr/local/bin/node', '/usr/local/bin/python3.14']);
		expect(net['three-ws-cdn'].binaries.map((b) => b.path)).toEqual(['/usr/local/bin/node']);
		expect(net['three-ws-cdn'].endpoints[0].rules).toEqual([{ allow: { method: 'GET', path: '/cdn/**' } }]);
	});

	it.each(configs())('%s writes only in /sandbox and /tmp, with Landlock required', (_p, c) => {
		const policy = c.spec.policies['three-ws-least-privilege'];
		expect(policy.filesystem_policy.include_workdir).toBe(false);
		expect(policy.filesystem_policy.read_write).toEqual(['/sandbox', '/tmp', '/dev/null', '/dev/urandom']);
		expect(policy.landlock.compatibility).toBe('hard_requirement');
		expect(policy.process.run_as_user).not.toBe('0');
	});

	it.each(configs())('%s admits the MCP revision the studio server speaks', async (_p, c) => {
		const { PROTOCOL_VERSION } = await import('../api/_mcp-studio/dispatch.js');
		const [endpoint] = c.spec.policies['three-ws-least-privilege'].network_policies['three-ws-mcp'].endpoints;
		expect(endpoint.protocol).toBe('mcp');
		expect(endpoint.mcp.versions).toEqual([PROTOCOL_VERSION]);
		// The bracket keeps the literal path /api/mcp-studio while ranking above the
		// /api/mcp-studio/** rule NemoClaw generates for the integration, so this
		// endpoint, with its MCP inspection, decides every request to the server.
		expect(endpoint.path).toBe('/api/mcp-studi[o]');
	});

	it.each(configs())('%s allows three tools and names every other studio tool as denied', async (_p, c) => {
		const { toolCatalogFor } = await import('../api/_mcp-studio/dispatch.js');
		const studio = toolCatalogFor('full').map((t) => t.name);
		const [endpoint] = c.spec.policies['three-ws-least-privilege'].network_policies['three-ws-mcp'].endpoints;
		const allowed = endpoint.rules.filter((r) => r.allow.method === 'tools/call').map((r) => r.allow.tool);
		expect(allowed).toEqual(ALLOWED_TOOLS);
		expect(endpoint.rules.map((r) => r.allow.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'tools/call', 'tools/call']);
		const denied = endpoint.deny_rules.flatMap((r) => r.tool.any);
		expect(denied.filter((t) => allowed.includes(t))).toEqual([]);
		for (const tool of studio) expect([...allowed, ...denied], `${tool} is neither allowed nor denied`).toContain(tool);
		for (const tool of denied) expect(studio, `${tool} is not a studio tool any more`).toContain(tool);
	});

	it('pins the same images in every file that names one', () => {
		expect(parse(read('nemoclaw.yaml')).spec.sandboxes.openclaw.image.ref).toBe(OPENCLAW);
		const hermes = parse(read('hermes/nemoclaw-hermes.yaml')).spec.sandboxes.hermes;
		expect(hermes.image.ref).toBe(HERMES);
		for (const p of ['scripts/prepare-host.sh', 'verify.sh']) {
			expect(read(p), p).toContain(OPENCLAW);
			expect(read(p), p).toContain(HERMES);
		}
		expect(read('scripts/prepare-host.sh')).toContain(BUNDLE_SHA256);
		expect(read('verify.sh')).toContain(BUNDLE_SHA256);
	});

	it.each(configs())('%s hands the agent a placeholder, never the key', (_p, c) => {
		expect(c.spec.integrations['three-ws']).toMatchObject({
			kind: 'api',
			endpoints: ['https://three.ws/api/mcp-studio'],
			credential: { env: 'THREE_WS_API_KEY' },
			sandboxEnv: 'THREE_WS_API_KEY',
		});
		expect(c.spec.inferenceProviders['nvidia-endpoints'].credential).toEqual({ env: 'NVIDIA_API_KEY' });
		const sandbox = Object.values(c.spec.sandboxes)[0];
		expect(sandbox.agent.mcp.servers['three-ws']).toMatchObject({
			transport: 'streamable-http',
			url: 'https://three.ws/api/mcp-studio',
			custom_headers: { Authorization: 'Bearer ${THREE_WS_API_KEY}' },
		});
	});

	it('ships the community entry as a copy of the tested files, not a fork of them', () => {
		// The community catalog has no use for the vendored schema, so its config
		// drops only the editor modeline that points at it; every script is the
		// tested file byte for byte.
		const modeline = /^# yaml-language-server: .*\n/m;
		expect(read('community-entry/nemoclaw.yaml')).toBe(read('nemoclaw.yaml').replace(modeline, ''));
		for (const p of ['verify.sh', 'example/prompt.txt', 'example/run.sh', 'scripts/prepare-host.sh', 'scripts/glbcheck.py', 'scripts/transcript.py']) {
			expect(read(`community-entry/${p}`), p).toBe(read(p));
		}
		const readme = read('community-entry/README.md');
		// The catalog block the nemoclaw-community build reads, right after the H1.
		expect(readme).toMatch(/^<!-- SPDX-FileCopyrightText: Copyright \(c\) 2026 three\.ws -->\n<!-- SPDX-License-Identifier: Apache-2\.0 -->\n\n# .+\n\n\| Catalog field \| Value \|\n/);
		const field = (name) => readme.match(new RegExp(`^\\| ${name} \\| (.+) \\|$`, 'm'))?.[1];
		expect(field('Description').length).toBeLessThanOrEqual(300);
		expect(field('Requirements').length).toBeLessThanOrEqual(240);
		expect(field('NemoClaw')).toBe('v0.1.0');
		expect(field('OpenShell')).toBe('0.1.10');
	});

	it('keeps credentials out of every file, transcripts and logs included', () => {
		for (const p of files(DIR)) {
			const text = readFileSync(p, 'utf8');
			expect(text, p).not.toMatch(/sk_live_[A-Za-z0-9]/);
			expect(text, p).not.toMatch(/nvapi-[A-Za-z0-9]/);
			expect(text, p).not.toMatch(/Bearer [A-Za-z0-9_-]{16,}/);
		}
	});
});
