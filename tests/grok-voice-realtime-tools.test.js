/**
 * Grok Voice realtime function tools (src/voice/grok-realtime.js), pinned to
 * the documented protocol: the server events are the examples in
 * tests/fixtures/grok-world/xai-realtime-function-events.json, copied from
 * docs.x.ai (realtime schema and the speech-to-speech guide's "Custom function
 * tools", "Handling function call responses" and "Parallel tool calling").
 *
 * Contract: tools ride session.update only when given (no tool_choice, which
 * the realtime schema does not define); each call_id runs its handler once;
 * bad JSON becomes an error output, never a throw; the output goes back as a
 * function_call_output item and one response.create follows once every call of
 * the turn has answered and no reply is active; a visitor who talks over a
 * running tool still gets its output sent but no extra reply; the typed path,
 * context injection and force_message use the documented item shapes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

const DOC = JSON.parse(readFileSync(new URL('./fixtures/grok-world/xai-realtime-function-events.json', import.meta.url), 'utf8'));
const { GrokRealtime, EVENT_NOTE_PREFIX } = await import('../src/voice/grok-realtime.js');
const { WORLD_TOOL_SCHEMAS } = await import('../src/voice/world-tools.js');

class FakeWS {
	static all = [];
	constructor(url, protocols) {
		this.url = url;
		this.protocols = protocols;
		this.readyState = 0;
		this.sent = [];
		FakeWS.all.push(this);
		queueMicrotask(() => {
			this.readyState = 1;
			this.onopen?.();
		});
	}
	send(s) {
		this.sent.push(JSON.parse(s));
	}
	close() {
		this.readyState = 3;
	}
	server(msg) {
		this.onmessage?.({ data: JSON.stringify(msg) });
	}
	types() {
		return this.sent.map((m) => m.type);
	}
	of(type) {
		return this.sent.filter((m) => m.type === type);
	}
}

class FakeMic {
	static started = 0;
	constructor() {
		this.sampleRate = 48000;
		this.stream = { id: 'mic-stream' };
	}
	async start() {
		FakeMic.started++;
	}
	getLevel() {
		return 0;
	}
	dispose() {}
}

function fakeCtx() {
	const node = (extra = {}) => ({ connect: (to) => to, disconnect() {}, ...extra });
	return {
		currentTime: 0,
		outputLatency: 0.04,
		baseLatency: 0.01,
		state: 'running',
		destination: node(),
		createGain: () => node({ gain: { value: 1 } }),
		createDelay: () => node({ delayTime: { value: 0 } }),
		createAnalyser: () => node({ frequencyBinCount: 128, getByteFrequencyData: (b) => b.fill(0) }),
		createBuffer: (ch, len, rate) => ({ duration: len / rate, copyToChannel() {} }),
		createBufferSource: () => node({ start() {}, stop() {} }),
		resume: async () => {},
		close: async () => {},
	};
}

function brokerSession(extra = {}) {
	return {
		client_secret: 'xai-eph-secret',
		expires_at: Math.floor(Date.now() / 1000) + 300,
		ws_url: 'wss://api.x.ai/v1/realtime?model=grok-voice-latest',
		model: 'grok-voice-latest',
		session: { instructions: 'You are Nova.', voice: 'eve', turn_detection: { type: 'server_vad' } },
		...extra,
	};
}

function makeFetch(body = brokerSession()) {
	const calls = [];
	const impl = vi.fn(async (url, init) => {
		calls.push({ url, body: JSON.parse(init.body) });
		return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
	});
	impl.calls = calls;
	return impl;
}

async function make(opts = {}) {
	const fetchImpl = opts.fetchImpl || makeFetch();
	const voice = new GrokRealtime({
		sessionUrl: '/api/voice/grok/session',
		agentId: 'agent-1',
		ctx: fakeCtx(),
		fetchImpl,
		WebSocketImpl: FakeWS,
		MicImpl: FakeMic,
		mouth: { setMouthShape() {} },
		now: () => 0,
		...opts.ctor,
	});
	const tools = [];
	voice.addEventListener('tool', (e) => tools.push(e.detail));
	const transcripts = [];
	voice.addEventListener('transcript', (e) => transcripts.push(e.detail));
	await voice.connect();
	return { voice, ws: FakeWS.all.at(-1), fetchImpl, tools, transcripts };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const call = (over = {}) => ({ ...DOC.server['response.function_call_arguments.done'], ...over });

beforeEach(() => {
	FakeWS.all = [];
	FakeMic.started = 0;
});

describe('session setup', () => {
	it('sends no tools key at all when none were given (existing callers unchanged)', async () => {
		const { ws, fetchImpl } = await make();
		const update = ws.of('session.update')[0].session;
		expect('tools' in update).toBe(false);
		expect('tool_choice' in update).toBe(false);
		expect(fetchImpl.calls[0].body).toEqual({ agent_id: 'agent-1' });
	});

	it('puts the tools on session.update in the documented flat function shape, without tool_choice', async () => {
		const { ws } = await make({ ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: async () => ({}) } });
		const update = ws.of('session.update')[0].session;
		expect(update.tools.map((t) => t.name)).toEqual(WORLD_TOOL_SCHEMAS.map((t) => t.name));
		const documented = Object.keys(DOC.guide.session_update_tool).sort();
		for (const t of update.tools) expect(Object.keys(t).sort()).toEqual(documented);
		expect('tool_choice' in update).toBe(false);
	});

	it('keeps the broker\'s server-side search tools beside the page\'s function tools', async () => {
		const session = brokerSession({ session: { instructions: 'x', voice: 'eve', tools: [...WORLD_TOOL_SCHEMAS, { type: 'x_search' }, { type: 'web_search' }] } });
		const { ws } = await make({ fetchImpl: makeFetch(session), ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: async () => ({}) } });
		const tools = ws.of('session.update')[0].session.tools;
		expect(tools.filter((t) => t.type === 'function').map((t) => t.name)).toEqual(WORLD_TOOL_SCHEMAS.map((t) => t.name));
		expect(tools.filter((t) => t.type !== 'function')).toEqual([{ type: 'x_search' }, { type: 'web_search' }]);
	});

	it('resends the config without search once when xAI refuses it, and says so', async () => {
		const session = brokerSession({ session: { instructions: 'x', voice: 'eve', tools: [...WORLD_TOOL_SCHEMAS, { type: 'x_search' }, { type: 'web_search' }] } });
		const { voice, ws } = await make({ fetchImpl: makeFetch(session), ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: async () => ({}) } });
		const notices = [];
		const errors = [];
		voice.addEventListener('notice', (e) => notices.push(e.detail));
		voice.addEventListener('error', (e) => errors.push(e.detail));
		ws.server({ type: 'error', error: { type: 'invalid_request_error', message: 'Invalid tool configuration' } });
		const updates = ws.of('session.update');
		expect(updates).toHaveLength(2);
		expect(updates[1].session.tools.every((t) => t.type === 'function')).toBe(true);
		expect(updates[1].session.instructions).toBe('x');
		expect(notices).toEqual([expect.objectContaining({ code: 'server_tools_refused' })]);
		expect(errors).toEqual([]);
		// Only once: a later error is an ordinary one.
		ws.server({ type: 'error', error: { code: 'other', message: 'Something else' } });
		expect(ws.of('session.update')).toHaveLength(2);
		expect(errors).toHaveLength(1);
		// Search stays off on later updates of this session.
		voice.setMode('ptt');
		expect(ws.of('session.update').at(-1).session.tools.every((t) => t.type === 'function')).toBe(true);
	});

	it('treats an early error that is not about tools as an ordinary error, and keeps search', async () => {
		// Regression (review 2026-12-19): any error before session.updated turned
		// search off and was swallowed.
		const session = brokerSession({ session: { instructions: 'x', voice: 'eve', tools: [...WORLD_TOOL_SCHEMAS, { type: 'x_search' }] } });
		const { voice, ws } = await make({ fetchImpl: makeFetch(session), ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: async () => ({}) } });
		const errors = [];
		voice.addEventListener('error', (e) => errors.push(e.detail));
		ws.server({ type: 'error', error: { code: 'invalid_value', message: 'Item content too long' } });
		expect(ws.of('session.update')).toHaveLength(1);
		expect(errors).toEqual([expect.objectContaining({ code: 'invalid_value' })]);
		ws.server({ type: 'error', error: { type: 'invalid_request_error', message: 'Unsupported tool type x_search' } });
		expect(ws.of('session.update')).toHaveLength(2);
	});

	it('treats an error after an accepted config as an ordinary error', async () => {
		const session = brokerSession({ session: { instructions: 'x', voice: 'eve', tools: [...WORLD_TOOL_SCHEMAS, { type: 'x_search' }] } });
		const { voice, ws } = await make({ fetchImpl: makeFetch(session), ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: async () => ({}) } });
		const errors = [];
		voice.addEventListener('error', (e) => errors.push(e.detail));
		ws.server({ type: 'session.updated', session: {} });
		ws.server({ type: 'error', error: { code: 'rate_limit', message: 'Slow down' } });
		expect(ws.of('session.update')).toHaveLength(1);
		expect(errors).toEqual([expect.objectContaining({ code: 'rate_limit', fatal: false })]);
	});

	it('asks the broker for world mode when sessionMode is set', async () => {
		const { fetchImpl } = await make({ ctor: { sessionMode: 'world' } });
		expect(fetchImpl.calls[0].body).toEqual({ agent_id: 'agent-1', mode: 'world' });
	});

	it('opens a typed-only session without touching the microphone', async () => {
		const { voice } = await make({ ctor: { microphone: false } });
		expect(FakeMic.started).toBe(0);
		expect(voice.micStream).toBe(null);
		expect(voice.state).toBe('listening');
	});
});

describe('function calls', () => {
	it('runs the handler with parsed arguments and answers with function_call_output then response.create after the reply ends', async () => {
		const handler = vi.fn(async () => ({ temperature: 22 }));
		const { ws, tools } = await make({ ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: handler } });
		ws.server(DOC.server['response.created']);
		ws.server(call());
		await flush();
		expect(handler).toHaveBeenCalledWith('get_weather', { location: 'San Francisco' }, 'call_001');
		const out = ws.of('conversation.item.create').at(-1);
		expect(out).toEqual({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: 'call_001', output: JSON.stringify({ temperature: 22 }) } });
		// The response that carried the call is still open: no second response yet.
		expect(ws.of('response.create')).toHaveLength(0);
		ws.server(DOC.server['response.done']);
		expect(ws.of('response.create')).toHaveLength(1);
		expect(tools.map((t) => t.status)).toEqual(['running', 'done']);
		expect(tools[1]).toMatchObject({ name: 'get_weather', callId: 'call_001', result: { temperature: 22 } });
	});

	it('continues at once when the response already ended before the tool answered', async () => {
		let resolve;
		const { ws } = await make({ ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: () => new Promise((r) => (resolve = r)) } });
		ws.server(DOC.server['response.created']);
		ws.server(call());
		ws.server(DOC.server['response.done']);
		await flush();
		expect(ws.of('response.create')).toHaveLength(0);
		resolve({ ok: true });
		await flush();
		expect(ws.types().slice(-2)).toEqual(['conversation.item.create', 'response.create']);
	});

	it('runs a duplicated call_id once', async () => {
		const handler = vi.fn(async () => ({ ok: true }));
		const { ws } = await make({ ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: handler } });
		ws.server(call());
		ws.server(call());
		await flush();
		expect(handler).toHaveBeenCalledTimes(1);
		expect(ws.of('conversation.item.create').filter((m) => m.item.type === 'function_call_output')).toHaveLength(1);
		expect(ws.of('response.create')).toHaveLength(1);
	});

	it('turns arguments that are not JSON into an error output instead of throwing', async () => {
		const handler = vi.fn();
		const { ws, tools } = await make({ ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: handler } });
		expect(() => ws.server(call({ call_id: 'call_bad', arguments: '{"location": "San Fran' }))).not.toThrow();
		await flush();
		expect(handler).not.toHaveBeenCalled();
		const out = ws.of('conversation.item.create').at(-1);
		expect(out.item.call_id).toBe('call_bad');
		expect(JSON.parse(out.item.output)).toEqual({ error: 'The tool arguments were not valid JSON.' });
		expect(tools.at(-1).status).toBe('error');
	});

	it('reports a handler that throws as an error output', async () => {
		const { ws, tools } = await make({ ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: async () => Promise.reject(new Error('studio unreachable')) } });
		ws.server(call());
		await flush();
		expect(JSON.parse(ws.of('conversation.item.create').at(-1).item.output)).toEqual({ error: 'studio unreachable' });
		expect(tools.at(-1)).toMatchObject({ status: 'error' });
		expect(ws.of('response.create')).toHaveLength(1);
	});

	it('answers parallel calls together: one response.create after every output', async () => {
		const resolvers = {};
		const { ws } = await make({ ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: (n, a, id) => new Promise((r) => (resolvers[id] = r)) } });
		ws.server(DOC.server['response.created']);
		ws.server(call({ call_id: 'call_a' }));
		ws.server(call({ call_id: 'call_b', name: 'book_appointment', arguments: '{}' }));
		ws.server(DOC.server['response.done']);
		await flush();
		resolvers.call_a({ a: 1 });
		await flush();
		expect(ws.of('response.create')).toHaveLength(0);
		resolvers.call_b({ b: 2 });
		await flush();
		const outputs = ws.of('conversation.item.create').map((m) => m.item.call_id);
		expect(outputs).toEqual(['call_a', 'call_b']);
		expect(ws.of('response.create')).toHaveLength(1);
		expect(ws.types().at(-1)).toBe('response.create');
	});

	it('still sends the output when the visitor barges in during a tool, but asks for no second reply', async () => {
		let resolve;
		const { ws } = await make({ ctor: { tools: WORLD_TOOL_SCHEMAS, onToolCall: () => new Promise((r) => (resolve = r)) } });
		ws.server(DOC.server['response.created']);
		ws.server(call());
		ws.server(DOC.server['response.done']);
		// The visitor talks over it; server VAD starts its own reply to them.
		ws.server({ type: 'input_audio_buffer.speech_started' });
		ws.server({ type: 'input_audio_buffer.speech_stopped' });
		ws.server(DOC.server['response.created']);
		await flush();
		resolve({ status: 'placed' });
		await flush();
		expect(ws.of('conversation.item.create').at(-1).item).toMatchObject({ type: 'function_call_output', call_id: 'call_001' });
		ws.server(DOC.server['response.done']);
		expect(ws.of('response.create')).toHaveLength(0);
	});

	it('answers with an error when no handler is registered', async () => {
		const { ws } = await make({ ctor: { tools: WORLD_TOOL_SCHEMAS } });
		ws.server(call());
		await flush();
		expect(JSON.parse(ws.of('conversation.item.create').at(-1).item.output).error).toMatch(/No handler/);
	});
});

describe('typed turns, context and fixed lines', () => {
	it('sends a typed line as the documented user text item and asks for a reply', async () => {
		const { voice, ws, transcripts } = await make();
		expect(voice.sendText('Put a wooden table here')).toBe(true);
		const [item, create] = ws.sent.slice(-2);
		expect(item).toEqual({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Put a wooden table here' }] } });
		expect(create).toEqual({ type: 'response.create' });
		expect(transcripts.at(-1)).toMatchObject({ role: 'user', text: 'Put a wooden table here', final: true, typed: true });
		expect(voice.state).toBe('thinking');
	});

	it('cancels a reply in progress before sending a typed line, then waits for it to end', async () => {
		const { voice, ws } = await make();
		ws.server(DOC.server['response.created']);
		voice.sendText('Make it night');
		expect(ws.types().slice(-2)).toEqual(['response.cancel', 'conversation.item.create']);
		expect(ws.of('response.create')).toHaveLength(0);
		ws.server({ ...DOC.server['response.done'], response: { ...DOC.server['response.done'].response, status: 'cancelled' } });
		expect(ws.types().at(-1)).toBe('response.create');
	});

	it('refuses a typed line with no open session', async () => {
		const voice = new GrokRealtime({ WebSocketImpl: FakeWS, MicImpl: FakeMic, ctx: fakeCtx() });
		expect(voice.sendText('hello')).toBe(false);
	});

	it('keeps a line typed while the session is still connecting and sends it right after the config', async () => {
		// Regression (live run 2026-12-20): /voice/grok/world enables its type box
		// and starter chips as soon as a session starts connecting, and a line sent
		// before the socket opened was dropped with no reply and no feedback.
		const voice = new GrokRealtime({ sessionUrl: '/api/voice/grok/session', ctx: fakeCtx(), fetchImpl: makeFetch(), WebSocketImpl: FakeWS, MicImpl: FakeMic, mouth: { setMouthShape() {} }, now: () => 0 });
		const transcripts = [];
		voice.addEventListener('transcript', (e) => transcripts.push(e.detail));
		const connecting = voice.connect();
		expect(voice.state).toBe('connecting');
		expect(voice.sendText('Put a wooden table here')).toBe(true);
		expect(transcripts.at(-1)).toMatchObject({ role: 'user', text: 'Put a wooden table here', typed: true });
		await connecting;
		const ws = FakeWS.all.at(-1);
		expect(ws.types()).toEqual(['session.update', 'conversation.item.create', 'response.create']);
		expect(ws.of('conversation.item.create')[0].item.content).toEqual([{ type: 'input_text', text: 'Put a wooden table here' }]);
		voice.close();
	});

	it('keeps a line typed while a dropped socket reconnects and sends it on the new socket', async () => {
		const { voice } = await make();
		FakeWS.all.at(-1).onclose?.({ code: 1006 });
		expect(voice.state).toBe('reconnecting');
		expect(voice.sendText('Make it night')).toBe(true);
		await vi.waitFor(() => expect(FakeWS.all.length).toBe(2), { timeout: 3000 });
		const again = FakeWS.all.at(-1);
		await vi.waitFor(() => expect(again.of('response.create')).toHaveLength(1), { timeout: 3000 });
		expect(again.of('conversation.item.create').map((m) => m.item.content?.[0]?.text)).toContain('Make it night');
		voice.close();
	});

	it('refuses a typed line once the session is closed', async () => {
		const { voice } = await make();
		voice.close();
		expect(voice.sendText('hello')).toBe(false);
	});

	it('injects a system item and speaks about it only once the current reply has ended', async () => {
		const { voice, ws } = await make();
		ws.server(DOC.server['response.created']);
		voice.injectContext('The dragon is ready.');
		expect(ws.of('conversation.item.create').at(-1)).toEqual({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: 'The dragon is ready.' }] } });
		expect(ws.of('response.create')).toHaveLength(0);
		ws.server(DOC.server['response.done']);
		expect(ws.of('response.create')).toHaveLength(1);
	});

	it('reports something that happened as a marked user item, so the model acts on it, and never as a transcript line', async () => {
		// Live run 2026-12-19 against xAI: a "the walk finished" note sent as a
		// system item was ignored (Grok repeated the old ETA); the same note as
		// a marked user item got "We've arrived at the old shade tree".
		const { voice, ws, transcripts } = await make();
		ws.server(DOC.server['response.created']);
		voice.reportEvent('The walk to the old shade tree finished.');
		expect(ws.of('conversation.item.create').at(-1)).toEqual({
			type: 'conversation.item.create',
			item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `${EVENT_NOTE_PREFIX} The walk to the old shade tree finished.` }] },
		});
		expect(ws.of('response.create')).toHaveLength(0);
		ws.server(DOC.server['response.done']);
		expect(ws.of('response.create')).toHaveLength(1);
		expect(transcripts).toEqual([]);
		voice.reportEvent('The walk was stopped as asked.', { respond: false });
		expect(ws.of('response.create')).toHaveLength(1);
	});

	it('asks once more when xAI never starts a reply it was asked for, then stops waiting', async () => {
		// Live run 2026-12-19: one response.create got neither response.created
		// nor an error, and the session stayed busy until the visitor spoke.
		const { voice, ws } = await make({ ctor: { responseStartTimeoutMs: 20 } });
		voice.reportEvent('The walk finished.');
		expect(ws.of('response.create')).toHaveLength(1);
		await vi.waitFor(() => expect(ws.of('response.create')).toHaveLength(2), { timeout: 1000 });
		await new Promise((r) => setTimeout(r, 80));
		expect(ws.of('response.create')).toHaveLength(2);
		// Not stuck: the next note asks for its reply straight away.
		voice.reportEvent('The walk to the benches finished.');
		expect(ws.of('response.create')).toHaveLength(3);
	});

	it('does not ask again when the reply starts in time', async () => {
		const { voice, ws } = await make({ ctor: { responseStartTimeoutMs: 20 } });
		voice.reportEvent('The walk finished.');
		ws.server(DOC.server['response.created']);
		await new Promise((r) => setTimeout(r, 80));
		expect(ws.of('response.create')).toHaveLength(1);
	});

	it('does not start a reply over a visitor who is speaking (open mic); their own turn covers the item', async () => {
		// Regression (review 2026-12-19): a model finishing mid-sentence made Grok
		// start answering while the visitor was still talking.
		const { voice, ws } = await make();
		ws.server({ type: 'input_audio_buffer.speech_started' });
		voice.injectContext('The dragon is ready.');
		expect(ws.of('conversation.item.create').at(-1).item.role).toBe('system');
		expect(ws.of('response.create')).toHaveLength(0);
		ws.server({ type: 'input_audio_buffer.speech_stopped' });
		expect(ws.of('response.create')).toHaveLength(0);
	});

	it('does not start a reply while push to talk is held', async () => {
		const { voice, ws } = await make({ ctor: { mode: 'ptt' } });
		voice.pressTalk();
		voice.injectContext('The dragon is ready.');
		expect(ws.of('response.create')).toHaveLength(0);
		voice.releaseTalk();
		expect(ws.of('response.create')).toHaveLength(1);
	});

	it('asks for the reply it owes once a dropped socket is back', async () => {
		// Regression (review 2026-12-19): a reply asked for while the socket was
		// down was forgotten, so Grok never said the model was ready.
		const { voice, ws } = await make();
		ws.onclose?.({ code: 1006 });
		voice.injectContext('The dragon is ready.');
		await vi.waitFor(() => expect(FakeWS.all.length).toBe(2), { timeout: 3000 });
		const again = FakeWS.all.at(-1);
		await vi.waitFor(() => expect(again.of('response.create')).toHaveLength(1), { timeout: 3000 });
		expect(again.of('conversation.item.create').some((m) => m.item.role === 'system')).toBe(true);
	});

	it('drops the spoken follow-up when the visitor starts talking first; the item stays in context', async () => {
		const { voice, ws } = await make();
		ws.server(DOC.server['response.created']);
		voice.injectContext('The dragon is ready.');
		ws.server({ type: 'input_audio_buffer.speech_started' });
		ws.server(DOC.server['response.done']);
		expect(ws.of('response.create')).toHaveLength(0);
	});

	it('speaks a fixed line as the documented force_message with no response.create', async () => {
		const { voice, ws } = await make();
		voice.sayVerbatim('That is our ten minutes.');
		expect(ws.sent.at(-1)).toEqual({
			type: 'conversation.item.create',
			item: { type: 'force_message', role: 'assistant', interruptible: false, content: [{ type: 'output_text', text: 'That is our ten minutes.' }] },
		});
		expect(Object.keys(ws.sent.at(-1).item).sort()).toEqual(Object.keys(DOC.guide.force_message.item).sort());
		expect(ws.of('response.create')).toHaveLength(0);
	});

	it('exposes the playback context, output node and mic stream for a recorder', async () => {
		const { voice } = await make();
		expect(voice.audioContext).toBeTruthy();
		expect(voice.outputNode).toBe(voice.player.out);
		expect(voice.micStream).toEqual({ id: 'mic-stream' });
	});
});
