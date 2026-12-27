/**
 * Avatar and asset search across every MCP endpoint that lists it: the
 * unified /mcp, the /mcp/3d view, the core /api/mcp, the keyless studio
 * /api/mcp-studio, and /api/mcp-grok with an account.
 *
 *  - /mcp and /mcp/3d both serve search_public_avatars next to get_avatar,
 *    list_my_avatars and search_catalog, and search_catalog takes `scope`.
 *  - The descriptions of search_catalog, search_public_avatars, list_my_avatars
 *    and get_avatar only name tools the same endpoint lists to the same caller,
 *    so an agent is never sent to a tool it cannot call there.
 */
import { describe, it, expect, vi } from 'vitest';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.X402_PAY_TO_BASE ||= '0x0000000000000000000000000000000000000001';
process.env.X402_ASSET_ADDRESS_BASE ||= '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

vi.mock('../api/_lib/auth.js', async (importOriginal) => ({
	...(await importOriginal()),
	extractBearer: () => null,
	authenticateBearer: vi.fn(async () => null),
	hasScope: () => true,
}));
vi.mock('../api/_lib/usage.js', async (importOriginal) => ({
	...(await importOriginal()),
	recordEvent: vi.fn(),
	logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
}));

const { dispatch, unified } = await import('../api/_mcpall/server.js');
const { THREE_D_VIEW } = await import('../api/_mcpall/views.js');
const { TOOL_CATALOG: CORE_CATALOG } = await import('../api/_mcp/catalog.js');
const { toolCatalogFor } = await import('../api/_mcp-studio/dispatch.js');
const { GROK_ACCOUNT_TOOLS, grokDescriptor, isAccountTool } =
	await import('../api/_mcp-studio/account-tools.js');

const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
const anon = { userId: null, rateKey: null, scope: '', source: 'free' };
const signedIn = {
	userId: 'u1',
	rateKey: null,
	scope: 'avatars:read avatars:write profile',
	source: 'oauth',
};
const bare = (url) => ({ headers: {}, url });

const SEARCH_TOOLS = ['search_catalog', 'search_public_avatars', 'list_my_avatars', 'get_avatar'];

async function listed(view, auth) {
	const r = await dispatch(list, auth, bare(view ? view.path : '/mcp'), view);
	return r.result.tools;
}

// Every tool name any three.ws server publishes, legacy and unified, so a
// description's mention of one can be recognized.
const { registry } = unified();
const KNOWN = new Set([
	...registry.tools.flatMap((t) => [t.name, t.legacyName].filter(Boolean)),
	...CORE_CATALOG.map((t) => t.name),
	...toolCatalogFor('full').map((t) => t.name),
	...toolCatalogFor('grok').map((t) => t.name),
]);
const mentionedTools = (text) => [
	...new Set(
		(
			String(text || '').match(
				/(?<![A-Za-z0-9_])[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?![A-Za-z0-9_])/g,
			) || []
		).filter((w) => KNOWN.has(w)),
	),
];

// The legacy name a listed tool stands for (the unified server prefixes it).
const legacyOf = (published) => registry.byName.get(published)?.legacyName || published;

async function endpoints() {
	const grokAccount = CORE_CATALOG.filter(
		(t) => GROK_ACCOUNT_TOOLS.includes(t.name) && isAccountTool(t.name),
	).map(grokDescriptor);
	return {
		'/mcp (signed in)': await listed(null, signedIn),
		'/mcp (anonymous)': await listed(null, anon),
		'/mcp/3d (signed in)': await listed(THREE_D_VIEW, signedIn),
		'/mcp/3d (anonymous)': await listed(THREE_D_VIEW, anon),
		'/api/mcp': CORE_CATALOG,
		'/api/mcp-studio': toolCatalogFor('full'),
		'/api/mcp-grok (signed in)': [...toolCatalogFor('grok'), ...grokAccount],
	};
}
const all = await endpoints();

describe('search_public_avatars is mounted wherever /mcp and /mcp/3d list get_avatar', () => {
	it('/mcp lists the four search tools under their unified names', () => {
		const names = all['/mcp (signed in)'].map((t) => t.name);
		for (const n of SEARCH_TOOLS) expect(names).toContain(`assets_${n}`);
	});

	it('/mcp/3d lists the four search tools under their own names', () => {
		const names = all['/mcp/3d (signed in)'].map((t) => t.name);
		for (const n of SEARCH_TOOLS) expect(names).toContain(n);
	});

	it('/mcp and /mcp/3d list the same search tools to the same caller', () => {
		for (const who of ['signed in', 'anonymous']) {
			const unifiedSet = all[`/mcp (${who})`]
				.map((t) => legacyOf(t.name))
				.filter((n) => SEARCH_TOOLS.includes(n))
				.sort();
			const viewSet = all[`/mcp/3d (${who})`]
				.map((t) => t.name)
				.filter((n) => SEARCH_TOOLS.includes(n))
				.sort();
			expect(viewSet).toEqual(unifiedSet);
		}
	});

	it('every endpoint that lists get_avatar also lists a public search (search_public_avatars or search_catalog)', () => {
		for (const [where, tools] of Object.entries(all)) {
			const names = new Set(tools.map((t) => legacyOf(t.name)));
			if (!names.has('get_avatar')) continue;
			expect(
				names.has('search_catalog'),
				`${where} lists get_avatar without search_catalog`,
			).toBe(true);
			if (!where.startsWith('/api/mcp-grok'))
				expect(
					names.has('search_public_avatars'),
					`${where} lists get_avatar without search_public_avatars`,
				).toBe(true);
		}
	});

	it('search_catalog takes the scope parameter, defaulting to all, on /mcp and /mcp/3d', () => {
		const onUnified = all['/mcp (anonymous)'].find((t) => t.name === 'assets_search_catalog');
		const onView = all['/mcp/3d (anonymous)'].find((t) => t.name === 'search_catalog');
		for (const def of [onUnified, onView]) {
			expect(def, 'search_catalog is listed to an anonymous caller').toBeTruthy();
			expect(def.inputSchema.properties.scope).toMatchObject({
				enum: ['all', 'catalog', 'public_avatars'],
				default: 'all',
			});
			expect(def.inputSchema.required || []).not.toContain('scope');
		}
	});
});

describe('search tool descriptions only name tools the endpoint lists', () => {
	for (const [where, tools] of Object.entries(all)) {
		it(where, () => {
			const names = new Set(tools.map((t) => t.name));
			const missing = [];
			for (const t of tools) {
				if (!SEARCH_TOOLS.includes(legacyOf(t.name))) continue;
				for (const ref of mentionedTools(t.description)) {
					if (!names.has(ref)) missing.push(`${t.name} names ${ref}`);
				}
			}
			expect(missing).toEqual([]);
		});
	}

	it('tell an agent which tool searches public uploads and which lists private ones', () => {
		const core = Object.fromEntries(CORE_CATALOG.map((t) => [t.name, t.description]));
		expect(core.search_catalog).toMatch(/public models and avatars/);
		expect(core.search_catalog).toMatch(/scope/);
		expect(core.search_public_avatars).toMatch(/never private or unlisted/);
		expect(core.list_my_avatars).toMatch(/own uploaded avatars and models at every visibility/);
		expect(core.get_avatar).toMatch(/does not search/);
	});
});
