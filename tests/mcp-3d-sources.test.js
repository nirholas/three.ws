/**
 * The hosted 3D tool sets mounted beside the legacy endpoints
 * (api/_mcpall/sources-3d.js): the proxy client for motion.three.ws and
 * 3d-toolkit.three.ws (api/_mcpall/remote-mcp.js), the names each set
 * publishes, and the account rules the motion proxy adds. Offline: every
 * upstream here is a fake fetch.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';

vi.mock('../api/_lib/usage.js', async (importOriginal) => ({
	...(await importOriginal()),
	recordEvent: vi.fn(),
	logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
}));

const { createRemoteMcp, parseRpcBody } = await import('../api/_mcpall/remote-mcp.js');
const { THREE_D_SOURCES, REMOTE_MCP, remoteCatalog, prefixed, makeNameRewriter, zodShapeToJsonSchema, hostedText, remoteClient, resetRemoteClients } = await import(
	'../api/_mcpall/sources-3d.js'
);

const json = (body, { status = 200, headers = {} } = {}) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const sse = (body, { headers = {} } = {}) =>
	new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\n\nevent: message\ndata: ${JSON.stringify(body)}\n\n`, {
		status: 200,
		headers: { 'content-type': 'text/event-stream', ...headers },
	});

/** A fake Streamable HTTP MCP server. `onCall(name, args, sessionId)` answers tools/call. */
function fakeUpstream({ stateless = false, onCall = () => ({ content: [{ type: 'text', text: 'ok' }] }), transport = json } = {}) {
	const calls = [];
	let sessions = 0;
	const live = new Set();
	const fetch = vi.fn(async (_url, init) => {
		const msg = JSON.parse(init.body);
		const sid = init.headers['mcp-session-id'] || null;
		calls.push({ method: msg.method, sid, headers: init.headers });
		if (msg.method === 'initialize') {
			const id = `s${++sessions}`;
			if (!stateless) live.add(id);
			return transport(
				{ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'fake', title: 'Fake', version: '1' } } },
				{ headers: stateless ? {} : { 'mcp-session-id': id } },
			);
		}
		if (msg.method === 'notifications/initialized') return new Response(null, { status: 202 });
		if (!stateless && !live.has(sid)) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Session not found' } }, { status: 404 });
		if (msg.method === 'tools/list') return transport({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'x', inputSchema: { type: 'object' } }] } });
		const out = await onCall(msg.params.name, msg.params.arguments, sid);
		if (out instanceof Response) return out;
		return transport({ jsonrpc: '2.0', id: msg.id, result: out });
	});
	return { fetch, calls, forget: () => live.clear(), sessions: () => sessions };
}

const client = (up, extra = {}) => createRemoteMcp({ label: 'The test service', url: () => 'https://up.example/mcp', fetch: up.fetch, ...extra });

describe('the remote MCP client', () => {
	it('opens one session, sends notifications/initialized, and reuses the session for every call', async () => {
		const up = fakeUpstream();
		const c = client(up);
		expect((await c.callTool('a', {})).isError).toBeUndefined();
		await c.callTool('b', {});
		expect(up.sessions()).toBe(1);
		expect(up.calls.map((x) => x.method)).toEqual(['initialize', 'notifications/initialized', 'tools/call', 'tools/call']);
		expect(up.calls.filter((x) => x.method === 'tools/call').every((x) => x.sid === 's1')).toBe(true);
		expect(up.calls[2].headers['mcp-protocol-version']).toBe('2025-06-18');
	});

	it('calls a stateless upstream without a session header', async () => {
		const up = fakeUpstream({ stateless: true });
		const c = client(up);
		await c.callTool('a', {});
		expect(up.calls.find((x) => x.method === 'tools/call').sid).toBeNull();
	});

	it('reads the answer out of an SSE stream past a progress notification', async () => {
		const up = fakeUpstream({ transport: sse, onCall: () => ({ content: [{ type: 'text', text: 'from sse' }] }) });
		const r = await client(up).callTool('a', {});
		expect(r.content[0].text).toBe('from sse');
	});

	it('reopens a session the upstream forgot and retries the call once', async () => {
		const up = fakeUpstream();
		const c = client(up);
		await c.callTool('a', {});
		up.forget();
		const r = await c.callTool('b', { n: 1 });
		expect(r.isError).toBeUndefined();
		expect(up.sessions()).toBe(2);
	});

	it('sends the server-side key as a Bearer and nothing about the end user', async () => {
		const up = fakeUpstream();
		await client(up, { apiKey: () => 'k_test' }).callTool('a', {});
		for (const c of up.calls) {
			expect(c.headers.authorization).toBe('Bearer k_test');
			expect(c.headers.cookie).toBeUndefined();
		}
	});

	it('cuts off a call that hangs and says the service did not answer in time', async () => {
		const up = fakeUpstream({ onCall: () => new Promise(() => {}) });
		const hang = vi.fn(async (url, init) => {
			const msg = JSON.parse(init.body);
			if (msg.method !== 'tools/call') return up.fetch(url, init);
			return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
		});
		const c = createRemoteMcp({ label: 'The test service', url: () => 'https://up.example/mcp', fetch: hang, timeoutMs: 30 });
		const r = await c.callTool('slow', {});
		expect(r.isError).toBe(true);
		expect(r.structuredContent).toMatchObject({ ok: false, reason: 'upstream_timeout', retryable: true });
		expect(r.content[0].text).toMatch(/did not answer within/);
	});

	it('opens the breaker after three transport failures, fails fast while open, and closes on a good call after the cooldown', async () => {
		let t = 1_000_000;
		let down = true;
		const up = fakeUpstream();
		const flaky = vi.fn(async (url, init) => {
			if (down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
			return up.fetch(url, init);
		});
		const c = createRemoteMcp({ label: 'The test service', url: () => 'https://up.example/mcp', fetch: flaky, now: () => t, cooldownMs: 30_000 });
		for (let i = 0; i < 3; i++) expect((await c.callTool('a', {})).structuredContent.reason).toBe('upstream_unavailable');
		const before = flaky.mock.calls.length;
		const fast = await c.callTool('a', {});
		expect(flaky.mock.calls.length).toBe(before);
		expect(fast.structuredContent).toMatchObject({ reason: 'upstream_unavailable', retry_after: 30 });
		expect(fast.content[0].text).toMatch(/try it again in 30 s/);
		t += 31_000;
		down = false;
		expect((await c.callTool('a', {})).isError).toBeUndefined();
		expect(c.state().open).toBe(false);
		expect(c.state().failures).toBe(0);
	});

	it('reopens the breaker at once when the first call after the cooldown fails', async () => {
		let t = 0;
		const failing = vi.fn(async () => new Response('bad gateway', { status: 502 }));
		const c = createRemoteMcp({ label: 'The test service', url: () => 'https://up.example/mcp', fetch: failing, now: () => t, cooldownMs: 10_000 });
		for (let i = 0; i < 3; i++) await c.callTool('a', {});
		t += 11_000;
		await c.callTool('a', {});
		expect(c.state().open).toBe(true);
	});

	it('does not count a tool error, a refusal or a rate limit against the upstream', async () => {
		let mode = 'tool_error';
		const up = fakeUpstream({
			onCall: () =>
				mode === 'tool_error'
					? { content: [{ type: 'text', text: 'bad video' }], isError: true }
					: mode === 'rate'
						? new Response('slow down', { status: 429, headers: { 'retry-after': '7' } })
						: json({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'invalid params' } }),
		});
		const c = client(up);
		for (const m of ['tool_error', 'rate', 'rpc', 'tool_error', 'rate']) {
			mode = m;
			await c.callTool('a', {});
		}
		expect(c.state().failures).toBe(0);
		mode = 'rate';
		expect((await c.callTool('a', {})).structuredContent).toMatchObject({ reason: 'rate_limited', retry_after: 7 });
	});

	it('parses a JSON-RPC answer from JSON and from SSE', () => {
		expect(parseRpcBody('{"jsonrpc":"2.0","id":3,"result":{}}', 'application/json', 3)).toMatchObject({ id: 3 });
		expect(parseRpcBody('data: {"jsonrpc":"2.0","id":4,"result":{"a":1}}\n\n', 'text/event-stream', 4).result).toEqual({ a: 1 });
		expect(parseRpcBody('data: {"jsonrpc":"2.0","id":9,"result":{}}\n\n', 'text/event-stream', 4)).toBeNull();
	});
});

describe('naming', () => {
	it('prefixes a name unless it already leads with the prefix', () => {
		expect(prefixed('mocap', 'make_loop')).toBe('mocap_make_loop');
		expect(prefixed('toolkit', 'toolkit_x')).toBe('toolkit_x');
	});

	it('rewrites whole tool names in text and in structured content, never inside a longer name or a key', () => {
		const rw = makeNameRewriter(new Map([['get_job', 'teams_get_job']]));
		expect(rw.text('call get_job, not teams_get_job or get_jobs')).toBe('call teams_get_job, not teams_get_job or get_jobs');
		const r = rw.result({ content: [{ type: 'text', text: 'get_job' }], structuredContent: { next: 'Call get_job again', get_job: 1, list: ['get_job'] } });
		expect(r.content[0].text).toBe('teams_get_job');
		expect(r.structuredContent).toEqual({ next: 'Call teams_get_job again', get_job: 1, list: ['teams_get_job'] });
	});

	it('drops the stdio key instruction from a hosted description', () => {
		expect(hostedText('Needs a free three.ws account (THREE_WS_API_KEY).')).toBe('Needs a free three.ws account.');
		expect(hostedText('Free, with a three.ws account (set THREE_WS_API_KEY). Describe')).toBe('Free, with a three.ws account. Describe');
	});

	it('turns a zod raw shape into an object JSON Schema with no $schema key', async () => {
		const { z } = await import('zod');
		const s = zodShapeToJsonSchema({ a: z.string().min(1), b: z.number().optional() });
		expect(s).toMatchObject({ type: 'object', required: ['a'] });
		expect(s.$schema).toBeUndefined();
	});
});

describe('the mounted sets', () => {
	const byId = new Map(THREE_D_SOURCES.map((s) => [s.id, s]));
	const names = (id) => byId.get(id).tools().map((t) => t.def.name).sort();

	it('mounts every tool of each proxied catalog under its prefix', () => {
		for (const remote of REMOTE_MCP) {
			const want = remoteCatalog(remote.id).tools.map((t) => prefixed(remote.prefix, t.name)).sort();
			expect(names(remote.id), remote.id).toEqual(want);
		}
		expect(names('motion')).toHaveLength(9);
		expect(names('3d-toolkit')).toHaveLength(8);
	});

	it('keeps the scene and portal packages on their own names, and prefixes AR studio and teams', () => {
		expect(names('scene')).toEqual(['build_world', 'compose_scene', 'export_scene', 'get_scene', 'list_scenes']);
		expect(names('portal')).toEqual(['site_shape', 'walk_site']);
		expect(names('ar-studio').every((n) => n.startsWith('ar_'))).toBe(true);
		expect(names('ar-studio')).toHaveLength(6);
		expect(names('teams').every((n) => n.startsWith('teams_'))).toBe(true);
		expect(names('teams')).toHaveLength(12);
		expect([...names('3d-suite')].sort()).toEqual(['delete_model', 'get_model', 'list_my_models', 'read_resource', 'view_model']);
	});

	it('names no upstream tool by its bare name in a prefixed set\'s descriptions', () => {
		for (const [id, prefix] of [['motion', 'mocap'], ['3d-toolkit', 'toolkit'], ['ar-studio', 'ar'], ['teams', 'teams']]) {
			const defs = byId.get(id).tools().map((t) => t.def);
			const bare = defs.map((d) => d.name.slice(prefix.length + 1));
			const re = new RegExp(`(?<![A-Za-z0-9_])(${bare.join('|')})(?![A-Za-z0-9_])`);
			for (const d of defs) expect(re.exec(d.description)?.[1], `${d.name}`).toBeUndefined();
		}
	});

	it('does not offer the AR studio a catalogue URL to fetch from this server', () => {
		const search = byId.get('ar-studio').tools().find((t) => t.def.name === 'ar_search_models');
		expect(Object.keys(search.def.inputSchema.properties)).not.toContain('catalogue');
	});

	it('needs an account for every motion tool that starts or changes a job, and none for its reads', () => {
		const s = byId.get('motion');
		for (const n of ['mocap_get_motion_job', 'mocap_list_rigs', 'mocap_list_sample_motions']) expect(s.isPublic(n), n).toBe(true);
		for (const n of ['mocap_create_motion_from_video', 'mocap_retarget_motion', 'mocap_make_loop', 'mocap_create_upload_url', 'mocap_cancel_motion_job', 'mocap_delete_motion']) {
			expect(s.isPublic(n), n).toBe(false);
			expect(s.requiresPrincipal(n), n).toBe(true);
		}
		const tk = byId.get('3d-toolkit');
		for (const n of names('3d-toolkit')) expect(tk.isPublic(n), n).toBe(false);
	});

	it('makes delete_token required for cancelling or deleting a motion job', () => {
		const s = byId.get('motion');
		for (const n of ['mocap_cancel_motion_job', 'mocap_delete_motion']) {
			const def = s.tools().find((t) => t.def.name === n).def;
			expect(def.inputSchema.required).toContain('delete_token');
			expect(def.description).toContain('mocap_create_motion_from_video');
		}
	});
});

describe('the motion proxy', () => {
	beforeEach(() => resetRemoteClients());
	const motion = () => THREE_D_SOURCES.find((s) => s.id === 'motion');
	const tool = (name) => motion().tools().find((t) => t.def.name === name);
	const remote = REMOTE_MCP.find((r) => r.id === 'motion');

	function stub(onCall) {
		const up = fakeUpstream({ onCall });
		const c = createRemoteMcp({ label: remote.label, url: () => remote.defaultUrl, fetch: up.fetch });
		vi.spyOn(remoteClient(remote), 'callTool').mockImplementation((n, a) => c.callTool(n, a));
		return up;
	}

	it('calls the upstream by its own name and rewrites upstream names in the result', async () => {
		let seen = null;
		stub((name) => {
			seen = name;
			return { content: [{ type: 'text', text: 'Call get_motion_job with the job_id.' }], structuredContent: { next: 'get_motion_job' } };
		});
		const r = await tool('mocap_create_motion_from_video').run({ video_url: 'https://example.com/a.mp4' }, { userId: 'u1' });
		expect(seen).toBe('create_motion_from_video');
		expect(r.content[0].text).toBe('Call mocap_get_motion_job with the job_id.');
		expect(r.structuredContent.next).toBe('mocap_get_motion_job');
	});

	it('scopes an idempotency key to the account, so two accounts never share a job', async () => {
		const keys = [];
		stub((_n, args) => {
			keys.push(args.idempotency_key);
			return { content: [{ type: 'text', text: 'ok' }] };
		});
		const t = tool('mocap_create_motion_from_video');
		await t.run({ video_url: 'https://example.com/a.mp4', idempotency_key: 'k1' }, { userId: 'alice' });
		await t.run({ video_url: 'https://example.com/a.mp4', idempotency_key: 'k1' }, { userId: 'bob' });
		await t.run({ video_url: 'https://example.com/a.mp4', idempotency_key: 'k1' }, { userId: 'alice' });
		expect(keys[0]).not.toBe('k1');
		expect(keys[0]).not.toBe(keys[1]);
		expect(keys[0]).toBe(keys[2]);
		expect(keys[0].length).toBeLessThanOrEqual(100);
	});

	it('refuses to cancel or delete a job without its delete_token, before calling the upstream', async () => {
		const up = stub(() => ({ content: [{ type: 'text', text: 'deleted' }] }));
		await expect(tool('mocap_delete_motion').run({ job_id: 'job_12345678' }, { userId: 'u1' })).rejects.toMatchObject({ code: -32602 });
		await expect(tool('mocap_cancel_motion_job').run({ job_id: 'job_12345678', delete_token: '  ' }, { userId: 'u1' })).rejects.toMatchObject({ code: -32602 });
		expect(up.calls.filter((c) => c.method === 'tools/call')).toHaveLength(0);
		const ok = await tool('mocap_delete_motion').run({ job_id: 'job_12345678', delete_token: 'tok' }, { userId: 'u1' });
		expect(ok.content[0].text).toBe('deleted');
	});

	it('validates arguments against the published schema before calling the upstream', async () => {
		const up = stub(() => ({ content: [{ type: 'text', text: 'never' }] }));
		await expect(tool('mocap_get_motion_job').run({ job_id: 'x' }, { userId: 'u1' })).rejects.toMatchObject({ code: -32602 });
		expect(up.calls).toHaveLength(0);
	});

	it('answers a call with a readable error when the upstream is down, never a thrown protocol error', async () => {
		vi.spyOn(remoteClient(remote), 'callTool').mockImplementation(
			createRemoteMcp({ label: remote.label, url: () => remote.defaultUrl, fetch: async () => { throw new Error('getaddrinfo ENOTFOUND'); } }).callTool,
		);
		const r = await tool('mocap_list_rigs').run({}, { userId: null });
		expect(r.isError).toBe(true);
		expect(r.content[0].text).toMatch(/^The motion service \(motion\.three\.ws\) could not be reached/);
	});
});

describe('the in-process transports', () => {
	it('answers only the allow-listed three.ws routes, so a package can never fetch an arbitrary address', async () => {
		const { localApiFetch } = await import('../api/_mcpall/local-api.js');
		const f = localApiFetch({ req: { headers: {} }, account: { userId: 'u1' } });
		for (const url of ['https://evil.example/api/portal', 'https://three.ws/api/forge', 'http://169.254.169.254/latest/meta-data', 'https://three.ws/api/portal/../forge']) {
			await expect(f(url), url).rejects.toThrow(/not a route this server answers in-process/);
		}
	});

	it('hands a package MCP call to the 3D suite as the same caller', async () => {
		const { localViewFetch } = await import('../api/_mcpall/local-api.js');
		const { THREE_D_VIEW } = await import('../api/_mcpall/views.js');
		const f = localViewFetch({ view: THREE_D_VIEW, auth: { userId: null, source: 'free', scope: '' }, req: { headers: {}, url: '/mcp/3d' } });
		const res = await f('https://three.ws/mcp/3d', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'forge_free', arguments: { prompt: 'a lamp' } } }) });
		const body = await res.json();
		expect(body.id).toBe(7);
		expect(body.result.isError).toBe(true);
		expect(body.result.structuredContent).toMatchObject({ reason: 'auth_required', tool: 'forge_free' });
	});
});
