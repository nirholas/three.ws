// @vitest-environment jsdom
//
// "Connect to Grok" on /dashboard/api. Every snippet must point at the Grok
// server (/api/mcp-grok, docs/grok.md): the OAuth forms carry ?auth=oauth,
// which is what makes a Grok client start sign-in, and the key forms use the
// plain URL with the key as the credential.

import { describe, it, expect } from 'vitest';

const { grokConnectSnippets } = await import('../src/dashboard-next/pages/api.js');

const s = grokConnectSnippets('https://three.ws', 'sk_live_abcd…');

describe('grokConnectSnippets', () => {
	it('uses the Grok server for both auth modes', () => {
		expect(s.url).toBe('https://three.ws/api/mcp-grok');
		expect(s.oauthUrl).toBe('https://three.ws/api/mcp-grok?auth=oauth');
	});

	it('gives Grok Bot the documented custom-server sentences', () => {
		expect(s.botOauth).toBe('Add a custom MCP server called three-ws-grok at https://three.ws/api/mcp-grok?auth=oauth with OAuth authentication');
		expect(s.botKey).toBe('Add a custom MCP server called three-ws-grok at https://three.ws/api/mcp-grok with API key authentication');
	});

	it('gives Grok Build a runnable command and a valid .mcp.json', () => {
		expect(s.build).toBe('grok mcp add --transport http three-ws-grok "https://three.ws/api/mcp-grok?auth=oauth"');
		expect(JSON.parse(s.buildJson)).toEqual({
			mcpServers: { 'three-ws-grok': { type: 'http', url: 'https://three.ws/api/mcp-grok?auth=oauth' } },
		});
	});

	it('puts the three.ws key, not an OAuth URL, in the xAI API tool', () => {
		expect(JSON.parse(s.xaiTool).tools[0]).toEqual({
			type: 'mcp',
			server_url: 'https://three.ws/api/mcp-grok',
			server_label: 'three-ws-grok',
			authorization: 'sk_live_abcd…',
		});
	});

	it('follows the page origin', () => {
		expect(grokConnectSnippets('http://localhost:3000', 'x').url).toBe('http://localhost:3000/api/mcp-grok');
	});
});
