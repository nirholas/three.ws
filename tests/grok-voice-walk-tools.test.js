/**
 * Grok Voice realtime with the /walk tools (src/voice/walk-tools.js) driving a
 * GrokRealtime (src/voice/grok-realtime.js), no key needed.
 *
 * Server events are the documented examples in
 * tests/fixtures/grok-world/xai-realtime-function-events.json (copied from
 * docs.x.ai: realtime schema, speech-to-speech guide "Custom function tools",
 * "Handling function call responses"); only the example's `name` and
 * `arguments` are swapped for a walk_to call, every other field is verbatim.
 *
 * Pinned: the walk tools ride session.update in the documented flat shape;
 * a walk_to call answers "walking" at once as a function_call_output, then
 * one response.create; a duplicated call_id walks once; bad JSON becomes an
 * error output; a visitor who talks over a running tool gets the output sent
 * and no second reply; the arrival reaches Grok only as a note from the page after
 * the walk resolved; and a GrokRealtime without tools sends the same
 * session.update as before.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

const DOC = JSON.parse(readFileSync(new URL('./fixtures/grok-world/xai-realtime-function-events.json', import.meta.url), 'utf8'));
const { GrokRealtime } = await import('../src/voice/grok-realtime.js');
const { createWalkTools, walkSettledNote, WALK_TOOL_SCHEMAS } = await import('../src/voice/walk-tools.js');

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
const walkCall = (args, over = {}) => ({
	...DOC.server['response.function_call_arguments.done'],
	name: 'walk_to',
	arguments: typeof args === 'string' ? args : JSON.stringify(args),
	...over,
});

// A page stand-in: startWalk resolves a plan whose `done` the test settles.
function walkPage() {
	const page = { started: [], settle: null, notes: [] };
	page.tools = createWalkTools({
		startWalk: async (args) => {
			page.started.push(args);
			return {
				place: 'the old shade tree',
				target: { x: -4.15, z: 4.167 },
				path_m: 6.2,
				eta_s: 6,
				done: new Promise((res, rej) => (page.settle = { res, rej })),
			};
		},
		stopWalking: () => true,
		listPlaces: () => [{ name: 'the old shade tree', x: -4.15, z: 4.167, kind: 'landmark' }],
		position: () => ({ x: 0, z: 0 }),
		worldName: () => 'park',
		onWalkSettled: (e) => page.notes.push(e),
	});
	return page;
}

beforeEach(() => {
	FakeWS.all = [];
	FakeMic.started = 0;
});

describe('GrokRealtime with the walk tools', () => {
	it('sends the same session.update as before when constructed without tools', async () => {
		const { ws } = await make();
		const update = ws.of('session.update')[0].session;
		expect(update).toEqual({
			instructions: 'You are Nova.',
			voice: 'eve',
			turn_detection: { type: 'server_vad' },
			resumption: { enabled: true },
		});
	});

	it('declares walk_to, list_places and stop_walking in the documented flat shape', async () => {
		const page = walkPage();
		const { ws } = await make({ ctor: { tools: WALK_TOOL_SCHEMAS, onToolCall: (n, a) => page.tools.run(n, a) } });
		const update = ws.of('session.update')[0].session;
		expect(update.tools.map((t) => t.name)).toEqual(['walk_to', 'list_places', 'stop_walking']);
		const documented = Object.keys(DOC.guide.session_update_tool).sort();
		for (const t of update.tools) expect(Object.keys(t).sort()).toEqual(documented);
	});

	it('answers a documented walk_to call with "walking", then one response.create', async () => {
		const page = walkPage();
		const { ws, tools } = await make({ ctor: { tools: WALK_TOOL_SCHEMAS, onToolCall: (n, a) => page.tools.run(n, a) } });
		ws.server(DOC.server['response.created']);
		ws.server(walkCall({ place: 'the old shade tree' }));
		ws.server(DOC.server['response.done']);
		await flush();
		await flush();
		expect(page.started).toEqual([{ place: 'the old shade tree' }]);
		const out = ws.of('conversation.item.create').at(-1).item;
		expect(out).toMatchObject({ type: 'function_call_output', call_id: DOC.server['response.function_call_arguments.done'].call_id });
		expect(JSON.parse(out.output)).toEqual({ status: 'walking', place: 'the old shade tree', target: { x: -4.15, z: 4.17 }, distance_m: 6.2, eta_s: 6 });
		expect(ws.types().slice(-2)).toEqual(['conversation.item.create', 'response.create']);
		expect(tools.at(-1)).toMatchObject({ name: 'walk_to', status: 'done' });
		// Nothing about arriving has been said or sent yet.
		expect(page.notes).toEqual([]);
		page.settle.res({ status: 'arrived', distance_m: 6.4 });
		await flush();
		expect(page.notes).toHaveLength(1);
		expect(walkSettledNote(page.notes[0])).toMatch(/^The walk to the old shade tree finished: the avatar arrived/);
	});

	it('walks once for a duplicated call_id and turns bad JSON into an error output', async () => {
		const page = walkPage();
		const { ws } = await make({ ctor: { tools: WALK_TOOL_SCHEMAS, onToolCall: (n, a) => page.tools.run(n, a) } });
		ws.server(walkCall({ place: 'the old shade tree' }));
		ws.server(walkCall({ place: 'the old shade tree' }));
		await flush();
		await flush();
		expect(page.started).toHaveLength(1);
		expect(ws.of('conversation.item.create')).toHaveLength(1);

		ws.server(walkCall('{"place": "the old', { call_id: 'call_bad' }));
		await flush();
		const out = ws.of('conversation.item.create').at(-1).item;
		expect(out.call_id).toBe('call_bad');
		expect(JSON.parse(out.output)).toEqual({ error: 'The tool arguments were not valid JSON.' });
		expect(page.started).toHaveLength(1);
	});

	it('sends the output but no second reply when the visitor talks over a running walk_to', async () => {
		let release;
		const page = walkPage();
		const { ws } = await make({
			ctor: {
				tools: WALK_TOOL_SCHEMAS,
				onToolCall: async (n, a) => {
					await new Promise((r) => (release = r));
					return page.tools.run(n, a);
				},
			},
		});
		ws.server(DOC.server['response.created']);
		ws.server(walkCall({ place: 'the old shade tree' }));
		ws.server(DOC.server['response.done']);
		ws.server({ type: 'input_audio_buffer.speech_started' });
		ws.server({ type: 'input_audio_buffer.speech_stopped' });
		ws.server(DOC.server['response.created']);
		await flush();
		release();
		await flush();
		await flush();
		expect(ws.of('conversation.item.create').at(-1).item).toMatchObject({ type: 'function_call_output', call_id: 'call_001' });
		ws.server(DOC.server['response.done']);
		expect(ws.of('response.create')).toHaveLength(0);
	});
});
