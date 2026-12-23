// Tool-schema portability: every tool on every MCP server we publish must be
// readable by the model providers its clients forward it to.
//
// On 2026-11-21 pano_capture_start shipped a root `anyOf` and xAI refused
// every request carrying the three.ws connector (HTTP 400
// invalid_client_tool_schema) for six days: one unreadable tool takes every
// tool offline for that provider. api/_lib/tool-schema-portability.js holds
// the documented rules, each with its source URL; this file pins each rule
// with a real violating shape, then sweeps the published catalog of every
// hosted endpoint and stdio package against the clients it serves.

import { describe, it, expect, beforeAll } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
	CLIENTS,
	PORTABILITY_RULES,
	checkTool,
	checkToolCatalog,
	checkToolSchema,
	xaiPatternProblem,
} from '../api/_lib/tool-schema-portability.js';
import { clientAcceptsRootSchema } from '../api/_lib/mcp-probe.js';
import { allServers } from '../scripts/lib/mcp-enumerate.mjs';

const rules = (schema, client) => checkToolSchema(schema, client).map((v) => v.rule);
const OK = { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] };

// pano_capture_start's published schema before a99f32c10, verbatim in shape
// (`git show a99f32c10^:api/_mcp-studio/pano-tools.js`): the source_url or
// source_urls rule sat in a root anyOf whose branches carry no type.
const PANO_CAPTURE_START_BEFORE = {
	type: 'object',
	additionalProperties: false,
	required: ['source_kind'],
	anyOf: [{ required: ['source_url'] }, { required: ['source_urls'] }],
	properties: {
		source_url: { type: 'string', format: 'uri', pattern: '^https://' },
		source_urls: { type: 'array', minItems: 1, maxItems: 64, items: { type: 'string', format: 'uri', pattern: '^https://' } },
		source_kind: { type: 'string', enum: ['insv_dual', 'equirect_video', 'equirect_frames'] },
		title: { type: 'string', maxLength: 120 },
		quality: { type: 'string', enum: ['preview', 'standard', 'high'] },
	},
};

describe('rule table', () => {
	it('cites a documentation URL for every rule and only names known clients', () => {
		for (const [id, rule] of Object.entries(PORTABILITY_RULES)) {
			expect(rule.url, id).toMatch(/^https:\/\/[^\s]+$/);
			expect(rule.summary.length, id).toBeGreaterThan(10);
			for (const c of rule.clients) expect(CLIENTS, id).toContain(c);
		}
	});

	it('returns the rule, a JSON Pointer path, a message and the source URL', () => {
		const [v] = checkToolSchema({ type: 'string' }, 'anthropic');
		expect(v).toEqual({
			rule: 'anthropic-root-object',
			path: '/type',
			message: expect.stringContaining('"string"'),
			url: PORTABILITY_RULES['anthropic-root-object'].url,
		});
	});

	it('refuses a client it has no rules for', () => {
		expect(() => checkToolSchema(OK, 'llama')).toThrow(/unknown client/);
	});

	it('passes a plain object schema for every client', () => {
		for (const c of CLIENTS) expect(checkToolSchema(OK, c), c).toEqual([]);
	});
});

describe('MCP root rule (every client)', () => {
	it('rejects a missing, null or array inputSchema', () => {
		for (const c of CLIENTS) {
			expect(rules(undefined, c), c).toEqual(['mcp-root-object']);
			expect(rules(null, c), c).toEqual(['mcp-root-object']);
			expect(rules([OK], c), c).toEqual(['mcp-root-object']);
		}
	});

	it('rejects a union-only root even where the provider would read it', () => {
		const objectUnion = { oneOf: [{ type: 'object', properties: { a: { type: 'string' } } }, { type: 'object', properties: { b: { type: 'string' } } }] };
		expect(rules(objectUnion, 'xai')).toEqual(['mcp-root-object']);
	});
});

describe('xAI rules', () => {
	it('rejects the original pano_capture_start root anyOf, naming each non-object branch', () => {
		const v = checkToolSchema(PANO_CAPTURE_START_BEFORE, 'xai');
		expect(v.map((x) => [x.rule, x.path])).toEqual([
			['xai-root-object', '/anyOf/0'],
			['xai-root-object', '/anyOf/1'],
		]);
		expect(clientAcceptsRootSchema(PANO_CAPTURE_START_BEFORE)).toBe(false);
	});

	it('accepts a root anyOf or oneOf whose every branch is an object, as xAI documents', () => {
		const s = { type: 'object', oneOf: [{ type: 'object', required: ['a'] }, { type: 'object', required: ['b'] }] };
		expect(checkToolSchema(s, 'xai')).toEqual([]);
		expect(clientAcceptsRootSchema(s)).toBe(true);
	});

	it('rejects a nullable root and a scalar or array root', () => {
		expect(rules({ type: ['object', 'null'], properties: {} }, 'xai')).toContain('xai-root-object');
		expect(rules({ type: 'string' }, 'xai')).toEqual(['xai-root-object']);
		expect(rules({ type: 'array', items: { type: 'string' } }, 'xai')).toEqual(['xai-root-object']);
	});

	it('rejects an empty enum, anyOf, oneOf or allOf at any depth', () => {
		for (const k of ['enum', 'anyOf', 'oneOf', 'allOf']) {
			const s = { type: 'object', properties: { list: { type: 'array', items: { [k]: [] } } } };
			const v = checkToolSchema(s, 'xai');
			expect(v.map((x) => [x.rule, x.path]), k).toEqual([['xai-empty-combinator', `/properties/list/items/${k}`]]);
		}
	});

	it('rejects a property whose schema is false', () => {
		const s = { type: 'object', properties: { legacy: false, keep: { type: 'string' } } };
		expect(checkToolSchema(s, 'xai').map((x) => [x.rule, x.path])).toEqual([['xai-false-property', '/properties/legacy']]);
	});

	it('rejects a draft-07 tuple (items as an array), the shape zod emits for z.tuple', () => {
		const s = { type: 'object', properties: { location: { type: 'array', minItems: 3, maxItems: 3, items: [{ type: 'number' }, { type: 'number' }, { type: 'number' }] } } };
		expect(checkToolSchema(s, 'xai').map((x) => [x.rule, x.path])).toEqual([['xai-items-array', '/properties/location/items']]);
		const fixed = { type: 'object', properties: { location: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } } } };
		expect(checkToolSchema(fixed, 'xai')).toEqual([]);
	});

	it('rejects patterns xAI cannot compile and accepts the ones it can', () => {
		expect(xaiPatternProblem('^(a)\\1$')).toMatch(/backreference/);
		expect(xaiPatternProblem('^(?<w>a)\\k<w>$')).toMatch(/backreference/);
		expect(xaiPatternProblem('^\\p{L}+$')).toMatch(/Unicode property/);
		expect(xaiPatternProblem('\\bword\\b')).toMatch(/word boundary/);
		expect(xaiPatternProblem('^(unclosed')).toMatch(/not a valid regular expression/);
		expect(xaiPatternProblem('^https://')).toBeNull();
		expect(xaiPatternProblem('^[\\b\\d]+$')).toBeNull();
		expect(xaiPatternProblem('^C:\\\\1$')).toBeNull();
		expect(xaiPatternProblem('^[1-9A-HJ-NP-Za-km-z]{32,44}$')).toBeNull();
		const s = { type: 'object', properties: { tag: { type: 'string', pattern: '^\\p{Lu}' } } };
		expect(checkToolSchema(s, 'xai').map((x) => [x.rule, x.path])).toEqual([['xai-pattern', '/properties/tag/pattern']]);
	});

	it('walks $defs, items, nested unions and additionalProperties', () => {
		const s = {
			type: 'object',
			properties: { steps: { type: 'array', items: { $ref: '#/$defs/step' } } },
			additionalProperties: { anyOf: [] },
			$defs: { step: { type: 'object', properties: { id: { type: 'string', pattern: '(x)\\1' } } } },
		};
		expect(checkToolSchema(s, 'xai').map((x) => x.path).sort()).toEqual(['/$defs/step/properties/id/pattern', '/additionalProperties/anyOf']);
	});

	it('rejects a catalog of more than 1,000 tools in one request', () => {
		const tools = Array.from({ length: 1001 }, (_, i) => ({ name: `t${i}`, inputSchema: OK }));
		expect(checkToolCatalog(tools, 'xai').map((v) => v.rule)).toEqual(['xai-tool-count']);
		expect(checkToolCatalog(tools.slice(0, 1000), 'xai')).toEqual([]);
	});
});

describe('OpenAI rules', () => {
	it('rejects a root anyOf even when every branch is an object', () => {
		const s = { type: 'object', anyOf: [{ type: 'object', required: ['a'] }, { type: 'object', required: ['b'] }] };
		expect(rules(s, 'openai')).toEqual(['openai-root-object']);
		expect(rules(PANO_CAPTURE_START_BEFORE, 'openai')).toEqual(['openai-root-object']);
	});

	it('rejects a non-object root', () => {
		expect(rules({ type: 'array' }, 'openai')).toEqual(['openai-root-object']);
	});

	it('does not demand strict-mode shape from a non-strict tool', () => {
		expect(checkToolSchema({ type: 'object', properties: { a: { type: 'string' } } }, 'openai')).toEqual([]);
	});
});

describe('Gemini rules', () => {
	it('rejects a non-object root', () => {
		expect(rules({ type: 'string' }, 'gemini')).toEqual(['gemini-root-object']);
	});

	it('checks the function name charset and length', () => {
		expect(checkTool({ name: 'pano.capture:start-1', inputSchema: OK }, 'gemini')).toEqual([]);
		expect(checkTool({ name: 'pano capture', inputSchema: OK }, 'gemini').map((v) => v.rule)).toEqual(['gemini-name']);
		expect(checkTool({ name: 'x'.repeat(129), inputSchema: OK }, 'gemini').map((v) => v.rule)).toEqual(['gemini-name']);
	});
});

describe('Anthropic rules', () => {
	it('rejects a non-object root', () => {
		expect(rules({ anyOf: [{ type: 'object' }] }, 'anthropic')).toEqual(['anthropic-root-object']);
	});

	it('checks the tool name pattern, which allows no dot or colon', () => {
		expect(checkTool({ name: 'pano_capture-start', inputSchema: OK }, 'anthropic')).toEqual([]);
		expect(checkTool({ name: 'admin.tools.list', inputSchema: OK }, 'anthropic').map((v) => v.rule)).toEqual(['anthropic-name']);
		expect(checkTool({ name: '', inputSchema: OK }, 'anthropic').map((v) => v.rule)).toEqual(['anthropic-name']);
	});

	it('prefixes schema paths with /inputSchema in a tool-level check', () => {
		expect(checkTool({ name: 'ok', inputSchema: { type: 'string' } }, 'anthropic')[0].path).toBe('/inputSchema/type');
	});
});

// Who each published server is for. The studio surfaces are documented for
// Grok, ChatGPT and Claude; the ChatGPT surface for ChatGPT alone; every other
// hosted endpoint and every stdio package is a general MCP server any client
// (and so any provider behind it) may load.
const AUDIENCE = {
	'mcp-studio': ['xai', 'openai', 'anthropic'],
	'mcp-grok': ['xai', 'openai', 'anthropic'],
	'mcp-chatgpt': ['openai'],
};

describe('published catalogs', () => {
	let servers = [];

	beforeAll(async () => {
		servers = await allServers();
	}, 180_000);

	it('loads every hosted endpoint in public/.well-known/mcp.json', async () => {
		const { default: wellKnown } = await import('../public/.well-known/mcp.json', { with: { type: 'json' } });
		const paths = new Set(servers.filter((s) => s.endpoint?.startsWith('/')).map((s) => s.endpoint));
		for (const s of wellKnown.servers) {
			const path = new URL(s.endpoint || s.url).pathname;
			// /mcp (the unified registry) and /mcp/3d (its 3D suite view,
			// api/_mcpall/views.js) serve the source servers' own tool
			// definitions, which this sweep loads from those servers.
			const swept = path === '/mcp' || path === '/mcp/3d' ? '/api/mcp' : path;
			expect(paths.has(swept), `${s.name} ${path} not swept`).toBe(true);
		}
		for (const id of ['mcp-chatgpt', 'mcp-grok', 'mcp-studio', 'blender-mcp', 'threews-avatar-mcp']) {
			expect(servers.some((s) => s.id === id), id).toBe(true);
		}
	});

	it('every tool on every server is readable by every client that server serves', () => {
		const failures = [];
		for (const s of servers) {
			for (const client of AUDIENCE[s.id] || CLIENTS) {
				for (const v of checkToolCatalog(s.tools, client)) failures.push(`${s.id} [${client}] ${v.tool}${v.path}: ${v.message} (${v.url})`);
			}
		}
		expect(failures, `portability violations:\n${failures.join('\n')}`).toEqual([]);
	});
});

// The fixed tools moved a constraint out of the published schema. Each one
// must still refuse the input the old schema refused.

describe('threews-avatar-mcp keeps requiring an avatar selector', () => {
	let tools;
	beforeAll(async () => {
		const { buildTools } = await import('../packages/threews-avatar-mcp/src/tools.js');
		tools = Object.fromEntries(buildTools().map((t) => [t.definition.name, t]));
	});

	for (const name of ['render_avatar', 'avatar_embed_code']) {
		it(`${name} refuses a call with no id, handle or model before any network call`, async () => {
			await expect(tools[name].handler({ background: 'dark' })).rejects.toThrow(/Provide one of: id, handle, or model/);
		});
	}

	it('get_avatar refuses a call with neither id nor handle, including a bare model url', async () => {
		await expect(tools.get_avatar.handler({})).rejects.toThrow(/Provide one of: id or handle/);
		await expect(tools.get_avatar.handler({ model: 'https://three.ws/cdn/a.glb' })).rejects.toThrow(/Provide one of: id or handle/);
	});

	it('names the selectors in every published schema description', () => {
		for (const t of Object.values(tools)) {
			expect(t.definition.inputSchema.anyOf, t.definition.name).toBeUndefined();
			expect(t.definition.inputSchema.description, t.definition.name).toMatch(/one of/i);
		}
	});
});

describe('blender-mcp keeps refusing a vector that is not three numbers', () => {
	let client;
	beforeAll(async () => {
		const { buildServer } = await import('../packages/blender-mcp/src/index.js');
		const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
		client = new Client({ name: 'portability-test', version: '1.0.0' });
		await buildServer().connect(serverSide);
		await client.connect(clientSide);
	}, 60_000);

	// The SDK validates arguments against the zod shape before the handler
	// runs, so none of these reach Blender.
	const refused = async (name, args) => {
		const r = await client.callTool({ name, arguments: args }).catch((err) => ({ isError: true, content: [{ text: String(err?.message) }], code: err?.code }));
		expect(r.isError, `${name} accepted ${JSON.stringify(args)}`).toBe(true);
		expect(r.content[0].text).toMatch(/invalid|validation|expected/i);
	};

	it('import_asset refuses a two-number location', () => refused('import_asset', { source: 'polyhaven', id: 'rock_01', location: [1, 2] }));
	it('import_asset refuses a location with a string in it', () => refused('import_asset', { source: 'polyhaven', id: 'rock_01', location: [1, 'up', 3] }));
	it('generate_3d refuses a four-number location', () => refused('generate_3d', { prompt: 'a brass diving helmet', location: [0, 0, 0, 1] }));
	it('look refuses a two-number view direction', () => refused('look', { views: [[1, 0]] }));
	it('look refuses a view name it does not know', () => refused('look', { views: ['sideways'] }));

	it('still accepts three numbers and named views in the schema the server validates with', async () => {
		const { def: importDef } = await import('../packages/blender-mcp/src/tools/session/import-asset.js');
		const { def: lookDef } = await import('../packages/blender-mcp/src/tools/session/look.js');
		expect(importDef.inputSchema.location.safeParse([0, 0, 1.5]).success).toBe(true);
		expect(lookDef.inputSchema.views.safeParse(['front', [1, 1, 0.5]]).success).toBe(true);
	});
});
