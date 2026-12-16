// The 3D library server behind the Claude connectors listing. These tests hold
// what that directory reviews: nothing about crypto is published, every tool is
// annotated, and the views name the origin Claude gives this exact address.

import Ajv from 'ajv';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const src = vi.hoisted(() => ({ events: [] }));
vi.mock('../api/_lib/usage.js', async (orig) => ({ ...(await orig()), recordEvent: vi.fn((e) => src.events.push(e)) }));
vi.mock('../api/_lib/asset-catalog.js', async (orig) => ({
	...(await orig()),
	searchCatalog: vi.fn(async () => ({ matched: 1, degraded: false, items: [src.chair] })),
	getCatalogItem: vi.fn(async (id) => (id === src.chair.id ? src.chair : null)),
}));
src.chair = { id: 'object:chair', kind: 'object', title: 'Chair', categories: ['furniture'], bytes: 1048576, license: 'CC0', url: 'https://x.test/a.glb' };

const { INSTRUCTIONS, SERVER_INFO, dispatch, toolCatalog } = await import('../api/_mcp-3d-library/dispatch.js');
const { WIDGETS, viewDomain, widgetMeta } = await import('../api/_mcp-3d-library/widgets.js');

const rpc = async (method, params) => (await dispatch({ jsonrpc: '2.0', id: 1, method, params })).result;
const call = (name, args = {}) => rpc('tools/call', { name, arguments: args });
const CRYPTO = /crypto|wallet|token|coin\b|blockchain|solana|ethereum|bitcoin|\bdefi\b|\$THREE|x402|stablecoin|financial/i;

beforeEach(() => {
	src.events.length = 0;
});

describe('what is published', () => {
	it('is the eight 3D and sign-language tools and no others', () => {
		expect(toolCatalog().map((t) => t.name).sort()).toEqual(
			['check_3d_print', 'get_3d_model_code', 'inspect_3d_model', 'list_signs', 'search_3d_models', 'show_sign_language', 'speak_as_guide', 'view_3d_model'],
		);
	});

	it('says nothing about crypto in its tools, wording or views', () => {
		expect(JSON.stringify(toolCatalog())).not.toMatch(CRYPTO);
		expect(`${INSTRUCTIONS} ${JSON.stringify(SERVER_INFO)}`).not.toMatch(CRYPTO);
		for (const w of Object.values(WIDGETS)) expect(w.html).not.toMatch(CRYPTO);
	});

	it('annotates every tool and sends no other host its metadata', () => {
		for (const t of toolCatalog()) {
			expect(t.name.length).toBeLessThanOrEqual(64);
			expect(t.title).toBeTruthy();
			expect(t.annotations).toMatchObject({ title: t.title, readOnlyHint: true, destructiveHint: false });
			expect(JSON.stringify(t)).not.toMatch(/openai|securitySchemes/);
		}
	});

	it('gives the views the origin Claude computes for an address', () => {
		// The worked example in Claude's MCP Apps documentation.
		expect(viewDomain('https://example.com/mcp')).toBe('c3d80a4ed901ee05b21755a88273b4a4.claudemcpcontent.com');
		expect(widgetMeta(WIDGETS.model).ui.domain).toMatch(/^[0-9a-f]{32}\.claudemcpcontent\.com$/);
	});

	it('serves both views with scripts that parse and no embedded page', async () => {
		const { resources } = await rpc('resources/list');
		expect(resources).toHaveLength(2);
		const linked = toolCatalog().flatMap((t) => t._meta?.ui?.resourceUri || []);
		expect(linked.sort()).toEqual(resources.map((r) => r.uri).sort());
		for (const r of resources) {
			const [c] = (await rpc('resources/read', { uri: r.uri })).contents;
			expect(c.mimeType).toBe('text/html;profile=mcp-app');
			expect(c._meta.ui.csp.resourceDomains.every((d) => d.startsWith('https://'))).toBe(true);
			expect(c.text).not.toMatch(/<iframe/i);
			for (const [, js] of c.text.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(js)).not.toThrow();
		}
	});
});

describe('answers', () => {
	it.each([
		['search_3d_models', { query: 'chair' }],
		['view_3d_model', { id: 'object:chair' }],
		['get_3d_model_code', { id: 'object:chair' }],
		['speak_as_guide', { text: 'Hello there', mood: 'happy' }],
		['show_sign_language', { text: 'hello' }],
		['list_signs', { starts_with: 'h' }],
	])('%s matches its published schema', async (name, args) => {
		const r = await call(name, args);
		expect(r.isError).toBeUndefined();
		const ajv = new Ajv({ strict: false });
		const valid = ajv.compile(toolCatalog().find((t) => t.name === name).outputSchema);
		expect(valid(r.structuredContent) || ajv.errorsText(valid.errors)).toBe(true);
	});

	it('explains a mistake in a sentence', async () => {
		expect(await call('view_3d_model', { id: 'object:nothing' })).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/no model with the id/) }] });
		expect((await call('search_3d_models')).content[0].text).toBe('"query" is needed.');
	});

	it('does not answer for the plugin tools it leaves out', async () => {
		expect((await dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'view_wallet', arguments: {} } })).error.code).toBe(-32602);
	});

	it('records its own name and nothing that was asked', async () => {
		await call('search_3d_models', { query: 'secret project chair' });
		expect(src.events).toEqual([{ kind: 'tool_call', tool: 'search_3d_models', status: 'ok', latencyMs: expect.any(Number), meta: { server: 'mcp-3d-library' } }]);
	});
});
