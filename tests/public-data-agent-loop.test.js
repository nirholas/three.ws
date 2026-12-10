// The public-data tools as the server-side agent loop sees them.
//
// tests/agent-run-endpoint.test.js proves the loop with a one-tool stand-in
// registry. This file runs the same endpoint over the REAL registry
// (api/_lib/agent-tools.js), so it catches what that one cannot: a tool the
// model is never offered, and a tool the GuardChain preflight refuses to run.
// Only the model (scripted rounds), the upstream fetch and the rate limiter are
// replaced.

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { agentRunIp: async () => ({ success: true, limit: 30, remaining: 29, reset: Date.now() + 1000 }) },
	clientIp: () => '1.2.3.4',
}));
vi.mock('../api/_lib/env.js', () => ({
	env: { APP_ORIGIN: 'http://localhost:3000', ISSUER: 'http://t', MCP_RESOURCE: 'http://t' },
}));

const streamRound = vi.fn();
vi.mock('../api/_lib/llm-tool-chain.js', () => ({
	providerChain: () => [{ name: 'scripted', url: 'http://test', key: 'k', model: 'm' }],
	streamRound: (...a) => streamRound(...a),
}));

const fetchUpstream = vi.fn();
vi.mock('../api/_lib/upstream-fetch.js', async (importOriginal) => ({
	...(await importOriginal()),
	fetchUpstream: (...a) => fetchUpstream(...a),
}));

// The sandbox tools are offered only to a signed-in agent owner; these
// requests are anonymous, so the module's real credit and plan imports stay out.
vi.mock('../api/_lib/sandbox/toolset.js', () => ({
	sandboxToolset: () => ({ schemas: [], handlers: {}, note: '', names: [] }),
}));

const { default: runHandler } = await import('../api/agent/run.js');
const { PUBLIC_DATA_TOOLS, PUBLIC_DATA_TOOL_NAMES } = await import('../api/_lib/public-data/index.js');
const { clearPublicDataCache } = await import('../api/_lib/public-data/http.js');
const { AGENT_SYSTEM_NOTE } = await import('../api/_lib/agent-loop.js');

function mkReq(body) {
	return {
		method: 'POST',
		url: '/api/agent/run',
		headers: { 'content-type': 'application/json' },
		socket: { remoteAddress: '127.0.0.1' },
		on(event, cb) {
			if (event === 'data') {
				queueMicrotask(() => {
					cb(Buffer.from(JSON.stringify(body)));
					this._endCb?.();
				});
			} else if (event === 'end') {
				this._endCb = cb;
			}
		},
		destroy() {},
	};
}

function mkRes() {
	return {
		statusCode: 200,
		headers: {},
		chunks: [],
		writableEnded: false,
		setHeader(k, v) {
			this.headers[k.toLowerCase()] = v;
		},
		write(c) {
			this.chunks.push(String(c));
		},
		end(c) {
			if (c != null) this.chunks.push(String(c));
			this.writableEnded = true;
		},
	};
}

/** One model round that calls `name`, then one that answers. Returns the tool result the model was fed. */
async function callThroughLoop(name, args) {
	streamRound
		.mockImplementationOnce(async () => ({ content: '', toolCalls: [{ id: 'c1', name, args: JSON.stringify(args) }] }))
		.mockImplementationOnce(async () => ({ content: 'done', toolCalls: [] }));
	const res = mkRes();
	await runHandler(mkReq({ messages: [{ role: 'user', content: 'look it up' }], stream: true }), res);
	const fedBack = streamRound.mock.calls[1][1].messages.find((m) => m.role === 'tool' && m.tool_call_id === 'c1');
	return { result: JSON.parse(fedBack.content), stream: res.chunks.join('') };
}

// Arguments that pass each tool's own validation, so the call reaches the upstream.
const VALID_ARGS = {
	github_repo: { repo: 'nodejs/node' },
	github_search: { query: 'mcp server' },
	npm_package: { name: 'express' },
	pypi_package: { name: 'requests' },
	huggingface_models: { query: 'whisper' },
	docker_image: { image: 'nginx' },
	stack_overflow_search: { query: 'async await' },
	hacker_news: {},
	package_vulnerabilities: { name: 'django', ecosystem: 'pypi' },
	cve_lookup: { id: 'CVE-2021-44228' },
	dns_lookup: { name: 'example.com' },
	wikipedia: { query: 'Solana' },
	pubmed_search: { query: 'sleep' },
	drug_label: { name: 'ibuprofen' },
	nasa_images: { query: 'Apollo 11' },
	world_bank_indicator: { indicator: 'gdp', countries: ['US'] },
	us_national_debt: {},
	fx_rates: { base: 'USD' },
	app_store_search: { query: 'signal' },
};

beforeEach(() => {
	streamRound.mockReset();
	fetchUpstream.mockReset();
	clearPublicDataCache();
});

describe('public-data tools in the agent loop', () => {
	it('offers every tool to the model with its schema', async () => {
		streamRound.mockImplementationOnce(async () => ({ content: 'hi', toolCalls: [] }));
		await runHandler(mkReq({ messages: [{ role: 'user', content: 'hi' }] }), mkRes());
		const offered = Object.fromEntries(streamRound.mock.calls[0][1].tools.map((t) => [t.function.name, t.function]));
		for (const tool of PUBLIC_DATA_TOOLS) {
			expect(offered[tool.name], tool.name).toMatchObject({ description: tool.description, parameters: tool.parameters });
		}
	});

	it('tells the model the free lookups exist and that an unavailable source must be reported', () => {
		expect(AGENT_SYSTEM_NOTE).toContain('free lookups against public sources');
		expect(AGENT_SYSTEM_NOTE).toContain('unavailable');
	});

	it('has valid arguments on file for every tool, so the sweep below cannot skip one', () => {
		expect(Object.keys(VALID_ARGS)).toEqual(PUBLIC_DATA_TOOL_NAMES);
	});

	// The upstream is down in this sweep on purpose. A call the guard preflight
	// blocked would come back as a blocked error with no upstream call at all;
	// "unavailable" proves the call was allowed and reached the tool's own code.
	it.each(PUBLIC_DATA_TOOL_NAMES)('%s passes the guard preflight and reaches its source', async (name) => {
		fetchUpstream.mockImplementation(async () => {
			throw Object.assign(new Error('upstream 503'), { name: 'UpstreamError', status: 503 });
		});
		const { result, stream } = await callThroughLoop(name, VALID_ARGS[name]);
		expect(stream).toContain(`: tool ${name}`);
		expect(fetchUpstream).toHaveBeenCalled();
		expect(result).toEqual({ unavailable: expect.stringContaining('did not answer just now (HTTP 503)') });
	});

	it('feeds a real answer back to the model', async () => {
		fetchUpstream.mockImplementation(async () => ({
			ok: true,
			status: 200,
			json: async () => ({ amount: 1, base: 'USD', date: '2026-12-09', rates: { EUR: 0.9191 } }),
		}));
		const { result } = await callThroughLoop('fx_rates', { base: 'USD', symbols: ['EUR'] });
		expect(result).toMatchObject({ base: 'USD', rateDate: '2026-12-09', rates: { EUR: 0.9191 } });
	});

	it('feeds a correctable error back when the model sends bad arguments', async () => {
		const { result } = await callThroughLoop('cve_lookup', { id: 'log4shell' });
		expect(result).toEqual({ error: expect.stringContaining('CVE-2021-44228') });
		expect(fetchUpstream).not.toHaveBeenCalled();
	});
});
