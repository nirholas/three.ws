/**
 * The 3D suite view of the unified MCP server (api/_mcpall/views.js, served at
 * /mcp/3d by api/mcp/3d.js): which tools it carries, the names it publishes,
 * that nothing in it reads as a spend surface (the promise the Cursor plugin
 * makes), and that an unsigned caller is sent to sign in, never to pay.
 */
import { describe, it, expect, vi } from 'vitest';
import { Readable } from 'node:stream';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.X402_PAY_TO_BASE ||= '0x0000000000000000000000000000000000000001';
process.env.X402_ASSET_ADDRESS_BASE ||= '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

vi.mock('../api/_lib/auth.js', async (importOriginal) => ({
	...(await importOriginal()),
	extractBearer: () => null,
	authenticateBearer: vi.fn(async () => null),
	hasScope: () => true,
}));
vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => ({
	...(await importOriginal()),
	limits: {
		mcpIp: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		mcpUser: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
	},
	clientIp: vi.fn(() => '203.0.113.12'),
}));
vi.mock('../api/_lib/usage.js', async (importOriginal) => ({
	...(await importOriginal()),
	recordEvent: vi.fn(),
	logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
}));

const { default: handler } = await import('../api/mcp/3d.js');
const { dispatch, unified, viewOf } = await import('../api/_mcpall/server.js');
const { THREE_D_VIEW, THREE_D_PHRASE_EDITS, THREE_D_SOURCES_AUDIT } = await import('../api/_mcpall/views.js');
const { hostedMcpPath, mcpResourceFor } = await import('../api/_lib/mcp-resources.js');
const { scopesForResource } = await import('../api/_lib/oauth-scopes.js');
const { spendSurfaceHits, readmeToolTable, calledTools } = await import('../scripts/lib/plugin-mcp.mjs');
const { readFileSync, readdirSync } = await import('node:fs');

const VIEW = THREE_D_VIEW;
const call = (name, args = {}, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
const anon = { userId: null, rateKey: null, scope: '', source: 'free' };
const signedIn = { userId: 'u1', rateKey: null, scope: 'avatars:read avatars:write profile', source: 'oauth' };
const bare = (extra = {}) => ({ headers: {}, url: '/mcp/3d', ...extra });

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(name, value) {
			this.headers[String(name).toLowerCase()] = value;
		},
		getHeader(name) {
			return this.headers[String(name).toLowerCase()];
		},
		end(body) {
			this.body = body ?? null;
		},
	};
}

function makeReq({ headers = {}, body = null, url = '/mcp/3d', method = 'POST' } = {}) {
	const payload = body == null ? '' : JSON.stringify(body);
	const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
	req.method = method;
	req.url = url;
	req.headers = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.12', ...headers };
	return req;
}

// What a Streamable HTTP MCP client (Cursor) sends on every request.
const MCP_CLIENT = { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' };

describe('which tools the 3D suite carries', () => {
	const { registry } = unified();
	const v = viewOf(VIEW);
	const inView = new Set(v.tools.map((t) => t.name));

	it('carries every non-financial tool in the assets group except the on-chain and purchase ones, and the two deletes of the account\'s own work', () => {
		const left = ['assets_mint_3d_asset', 'assets_anchor_provenance', 'assets_get_3d_asset_onchain', 'assets_generate_synthetic_dataset', 'assets_print_quote'];
		const deletes = ['assets_delete_avatar', 'assets_delete_model'];
		for (const t of registry.tools.filter((x) => x.group === 'assets')) {
			const want = (t.tier !== 'financial' || deletes.includes(t.name)) && !left.includes(t.name);
			expect(inView.has(t.name), t.name).toBe(want);
		}
		for (const n of left) expect(registry.byName.has(n), `${n} still exists in the registry`).toBe(true);
	});

	it('adds embed code, the docs search, the studio personas and the Spatial MCP validator, and nothing else from outside the assets group', () => {
		const outside = v.tools.filter((t) => t.group !== 'assets').map((t) => t.name);
		expect(outside.sort()).toEqual([
			'agents_create_agent_persona',
			'agents_get_agent_persona',
			'agents_persona_say',
			'integrations_get_embed_code',
			'utility_search_docs',
			'utility_validate_spatial_response',
		]);
	});

	it('carries every hosted 3D set its audit record mounts, and nothing from a set it excludes', () => {
		const sourcesOf = (t) => [t.source, ...t.alsoOn];
		for (const id of Object.keys(THREE_D_SOURCES_AUDIT.mounted)) {
			expect(v.tools.some((t) => sourcesOf(t).includes(id)), `mounted source ${id} has no tool in the view`).toBe(true);
		}
		for (const id of Object.keys(THREE_D_SOURCES_AUDIT.excluded)) {
			expect(v.tools.filter((t) => t.source === id).map((t) => t.name), `excluded source ${id}`).toEqual([]);
		}
		for (const t of v.tools) expect(Object.hasOwn(THREE_D_SOURCES_AUDIT.mounted, t.source), `${t.name} comes from ${t.source}, which the audit record does not name`).toBe(true);
	});

	it('mounts the hosted sets that live outside the legacy endpoints', () => {
		for (const n of [
			'mocap_create_motion_from_video',
			'mocap_get_motion_job',
			'mocap_delete_motion',
			'toolkit_inspect_model',
			'toolkit_render_model',
			'toolkit_optimize_model',
			'compose_scene',
			'build_world',
			'walk_site',
			'site_shape',
			'ar_export_ar',
			'ar_generate_3d_model',
			'teams_create_model',
			'teams_get_job',
			'validate_spatial_response',
			'read_resource',
		]) {
			expect(v.byPublished.has(n), n).toBe(true);
		}
		// Local-only desktop tools never reach a hosted endpoint.
		for (const t of v.tools) expect(['blender-mcp', 'forge-desktop'].includes(t.source), t.name).toBe(false);
	});

	it('reads only the 3D asset resource through its read_resource', async () => {
		const t = v.byPublished.get('read_resource');
		expect(t.source).toBe('3d-suite');
		const r = await t.run({ uri: 'three://me' }, { userId: 'u1', scope: '' }, bare());
		expect(r.isError).toBe(true);
	});

	it('keeps every tool the free studio serves, so the suite is a superset of what the plugin had', async () => {
		const { toolCatalogFor } = await import('../api/_mcp-studio/dispatch.js');
		for (const def of toolCatalogFor('full')) {
			if (def.name === 'getting_started') continue;
			expect(v.byPublished.has(def.name), def.name).toBe(true);
		}
	});

	it('spans the whole suite, not only text-to-3D', () => {
		for (const n of [
			'forge_free',
			'text_to_3d',
			'image_to_3d',
			'cad_generate',
			'retexture_model',
			'remesh_model',
			'segment_model',
			'rig_mesh',
			'text_to_animation',
			'render_model_video',
			'export_ar',
			'export_openusd',
			'print_analyze',
			'validate_model',
			'scene_forge_generate',
			'pano_capture_start',
			'search_catalog',
		]) {
			expect(v.byPublished.has(n), n).toBe(true);
		}
	});
});

describe('tools/list on the 3D suite', () => {
	it('lists every tool in the view to a signed-in account, under its own server name and with no price', async () => {
		const r = await dispatch(list, signedIn, bare(), VIEW);
		const tools = r.result.tools;
		const v = viewOf(VIEW);
		// The two deletes stay off until the account turns the financial tier on.
		expect(tools.length).toBe(v.tools.filter((t) => t.tier !== 'financial').length);
		const all = await dispatch(list, signedIn, bare({ headers: { 'x-three-tools': 'all' } }), VIEW);
		expect(all.result.tools.length).toBe(v.tools.length);
		expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
		for (const t of tools) {
			expect(v.byPublished.has(t.name), t.name).toBe(true);
			expect(t.name.startsWith('assets_'), t.name).toBe(false);
			expect(t.pricing, t.name).toBeUndefined();
			expect(t.inputSchema?.type, t.name).toBe('object');
		}
	});

	it('gives every tool an input schema that compiles', async () => {
		const { default: Ajv } = await import('ajv');
		const { default: addFormats } = await import('ajv-formats');
		const ajv = new Ajv({ allErrors: true, strict: false });
		addFormats(ajv);
		const r = await dispatch(list, signedIn, bare(), VIEW);
		const broken = [];
		for (const t of r.result.tools) {
			try {
				ajv.compile(t.inputSchema);
			} catch (err) {
				broken.push(`${t.name}: ${err.message}`);
			}
		}
		expect(broken).toEqual([]);
	});

	it('names nothing that reads as a wallet, transfer, swap, trade, launch or payment surface', async () => {
		const r = await dispatch(list, signedIn, bare(), VIEW);
		expect(spendSurfaceHits(r.result.tools)).toEqual([]);
	});

	it('quotes no x402 price and states the signed-in cost instead', async () => {
		const r = await dispatch(list, signedIn, bare(), VIEW);
		const byName = new Map(r.result.tools.map((t) => [t.name, t]));
		for (const t of r.result.tools) expect(t.description, t.name).not.toMatch(/over x402|\$\d/);
		expect(byName.get('text_to_3d').description).toContain('Free with a three.ws account, up to 30 calls an hour');
		expect(byName.get('pose_model').description).toContain('Free with a three.ws account.');
	});

	it('still finds every phrase it rewords, so no edit has gone stale', () => {
		const v = viewOf(VIEW);
		const raw = v.tools.map((t) => t.def.description || '').join('\n');
		for (const [from] of THREE_D_PHRASE_EDITS) expect(raw.includes(from), from).toBe(true);
	});

	it('refers to the tools it lists by the names it lists them under', async () => {
		const r = await dispatch(list, signedIn, bare(), VIEW);
		const v = viewOf(VIEW);
		const unifiedNames = v.tools.filter((t) => t.name !== v.publishedName(t)).map((t) => t.name);
		for (const t of r.result.tools) for (const u of unifiedNames) expect(t.description.includes(u), `${t.name} mentions ${u}`).toBe(false);
	});

	it('never points the agent at a tool the suite does not serve', async () => {
		const r = await dispatch(list, signedIn, bare(), VIEW);
		const v = viewOf(VIEW);
		const outside = unified().registry.tools.filter((t) => !v.byUnified.has(t.name)).map((t) => t.name);
		const re = new RegExp(`(?<![A-Za-z0-9_])(${outside.join('|')})(?![A-Za-z0-9_])`, 'g');
		const found = r.result.tools.flatMap((t) => [...t.description.matchAll(re)].map((m) => `${t.name} -> ${m[1]}`));
		expect(found).toEqual([]);
	});

	it('shows an anonymous caller only the tools that answer without an account', async () => {
		const r = await dispatch(list, anon, bare(), VIEW);
		const v = viewOf(VIEW);
		expect(r.result.tools.length).toBeGreaterThan(0);
		expect(r.result.tools.map((t) => t.name)).toContain('search_catalog');
		for (const t of r.result.tools) expect(v.byPublished.get(t.name).isPublic, t.name).toBe(true);
	});
});

describe('tools/call on the 3D suite', () => {
	it('refuses a tool from the rest of the registry, by either name', async () => {
		const outside = unified().registry.tools.find((t) => t.group === 'wallet');
		for (const name of [outside.name, outside.legacyName]) {
			const r = await dispatch(call(name), signedIn, bare(), VIEW);
			expect(r.error?.code, name).toBe(-32602);
		}
	});

	it('refuses the on-chain mint even though it is a 3D tool', async () => {
		const r = await dispatch(call('mint_3d_asset'), signedIn, bare(), VIEW);
		expect(r.error?.code).toBe(-32602);
	});

	it('sends an anonymous caller of an account tool to sign in for this resource, under the published name', async () => {
		const r = await dispatch(call('retexture_model', { glb_url: 'https://three.ws/x.glb', prompt: 'brass' }), anon, bare(), VIEW);
		expect(r.result.isError).toBe(true);
		expect(r.result.structuredContent).toMatchObject({ reason: 'auth_required', tool: 'retexture_model' });
		expect(r.result.content[0].text.startsWith('retexture_model needs a three.ws account')).toBe(true);
		expect(JSON.stringify(r.result._meta)).toContain('oauth-protected-resource/mcp/3d');
	});

	it('accepts the unified name of a tool in the view as well', async () => {
		const r = await dispatch(call('assets_retexture_model', {}), anon, bare(), VIEW);
		expect(r.result.structuredContent.tool).toBe('retexture_model');
	});
});

describe('initialize on the 3D suite', () => {
	it('names the suite and serves tools and its viewer widget', async () => {
		const r = await dispatch({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, signedIn, bare(), VIEW);
		expect(r.result.serverInfo.name).toBe('three.ws-3d');
		expect(Object.keys(r.result.capabilities).sort()).toEqual(['logging', 'resources', 'tools']);
		expect(r.result.instructions).toContain('nothing here costs money');
	});

	it('serves only its widget as a resource, and no prompts', async () => {
		const res = await dispatch({ jsonrpc: '2.0', id: 1, method: 'resources/list' }, signedIn, bare(), VIEW);
		expect(res.result.resources.map((x) => x.uri)).toEqual(VIEW.widgets.map((w) => w.uri));
		const r = await dispatch({ jsonrpc: '2.0', id: 1, method: 'prompts/list' }, signedIn, bare(), VIEW);
		expect(r.error?.code).toBe(-32601);
	});
});

describe('POST /mcp/3d transport', () => {
	it('answers an MCP client with no token 401 and the OAuth challenge for /mcp/3d, even on initialize', async () => {
		const res = makeRes();
		await handler(makeReq({ headers: MCP_CLIENT, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } }), res);
		expect(res.statusCode).toBe(401);
		const challenge = res.headers['www-authenticate'];
		expect(challenge).toContain('resource_metadata="https://three.ws/.well-known/oauth-protected-resource/mcp/3d"');
		expect(challenge).toContain('resource="https://three.ws/mcp/3d"');
		expect(challenge).toContain('scope="avatars:read avatars:write avatars:delete profile offline_access"');
	});

	it('never asks for a payment: an unsigned call to a generation tool gets 401, not 402', async () => {
		const res = makeRes();
		await handler(makeReq({ body: call('text_to_3d', { prompt: 'a brass telescope' }) }), res);
		expect(res.statusCode).toBe(401);
		expect(res.headers['payment-required']).toBeUndefined();
		expect(String(res.body)).not.toMatch(/x402|accepts/i);
	});

	it('ignores a payment header instead of settling it', async () => {
		const res = makeRes();
		await handler(makeReq({ headers: { 'x-payment': 'eyJ4NDAyVmVyc2lvbiI6Mn0=' }, body: call('text_to_3d', { prompt: 'a lamp' }) }), res);
		expect(res.statusCode).toBe(401);
		expect(res.headers['x-payment-response']).toBeUndefined();
	});

	it('serves the free catalog search to a plain caller with no token', async () => {
		const res = makeRes();
		await handler(makeReq({ body: list }), res);
		expect(res.statusCode).toBe(200);
		expect(JSON.parse(res.body).result.tools.map((t) => t.name)).toContain('search_catalog');
	});

	it('answers GET with no token with the sign-in challenge', async () => {
		const res = makeRes();
		await handler(makeReq({ method: 'GET', headers: { accept: 'text/event-stream' } }), res);
		expect(res.statusCode).toBe(401);
		expect(res.headers['www-authenticate']).toContain('/mcp/3d');
	});
});

describe('the /mcp/3d OAuth resource', () => {
	it('is its own resource, reached by its route target too', () => {
		expect(hostedMcpPath('/mcp/3d')).toBe('/mcp/3d');
		expect(hostedMcpPath('/api/mcp/3d')).toBe('/mcp/3d');
		expect(mcpResourceFor('/api/mcp/3d')).toBe('https://three.ws/mcp/3d');
	});

	it('asks for model scopes only, never a wallet scope', () => {
		const { scopes, narrowed } = scopesForResource('/mcp/3d');
		expect(narrowed).toBe(true);
		expect([...scopes].sort()).toEqual(['avatars:delete', 'avatars:read', 'avatars:write', 'offline_access', 'profile']);
	});
});

describe('the Cursor plugin over the 3D suite', () => {
	const dir = new URL('../integrations/cursor/three-ws/', import.meta.url);

	it('connects to the 3D suite', () => {
		const { mcpServers } = JSON.parse(readFileSync(new URL('mcp.json', dir), 'utf8'));
		expect(Object.values(mcpServers).map((s) => s.url)).toEqual([VIEW.endpoint]);
	});

	it('lists exactly the tools the suite serves in its README', async () => {
		// Every tool, the two opt-in deletes included.
		const r = await dispatch(list, signedIn, bare({ headers: { 'x-three-tools': 'all' } }), VIEW);
		const table = readmeToolTable(readFileSync(new URL('README.md', dir), 'utf8'));
		expect(table.sort()).toEqual(r.result.tools.map((t) => t.name).sort());
	});

	it('calls only tools the suite serves from its rules and commands', () => {
		const v = viewOf(VIEW);
		const missing = [];
		for (const sub of ['rules', 'commands']) {
			for (const f of readdirSync(new URL(`${sub}/`, dir))) {
				const text = readFileSync(new URL(`${sub}/${f}`, dir), 'utf8');
				for (const tool of calledTools(text)) if (!v.byPublished.has(tool)) missing.push(`${sub}/${f}: ${tool}`);
			}
		}
		expect(missing).toEqual([]);
	});
});
