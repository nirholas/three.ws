// A turn through the real /api/chat handler when someone says they may hurt
// themselves: the crisis line opens the reply, the message still reaches the
// model as written, and an ordinary turn is untouched. Only the model provider
// (global fetch) and the rate limiter are stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const ok = async () => ({ success: true });
	return { ...actual, limits: new Proxy({}, { get: () => ok }), clientIp: () => '203.0.113.9' };
});
vi.mock('../../api/_lib/usage.js', async (importActual) => ({ ...(await importActual()), recordEvent: () => {} }));

process.env.DATABASE_URL ||= 'postgres://x.test/db';
const savedGroq = process.env.GROQ_API_KEY;
let calls;
let upstream;

const sse = (...texts) =>
	new Response(
		texts.map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join('') + 'data: [DONE]\n\n',
		{ status: 200, headers: { 'content-type': 'text/event-stream' } },
	);

beforeEach(() => {
	process.env.GROQ_API_KEY = 'gsk-test';
	calls = [];
	upstream = () => sse('I am here with you.');
	vi.stubGlobal('fetch', async (url, init) => {
		if (/chat\/completions|\/messages/.test(String(url))) calls.push(JSON.parse(init.body));
		return upstream();
	});
});
afterEach(() => {
	vi.unstubAllGlobals();
	if (savedGroq === undefined) delete process.env.GROQ_API_KEY;
	else process.env.GROQ_API_KEY = savedGroq;
});

const { default: handler } = await import('../../api/chat.js');

function chat(body, headers = {}) {
	return new Promise((done) => {
		let out = '';
		const sent = {};
		const res = {
			statusCode: 200, headersSent: false, writableEnded: false,
			setHeader(k, v) { sent[k.toLowerCase()] = v; },
			getHeader(k) { return sent[k.toLowerCase()]; },
			removeHeader(k) { delete sent[k.toLowerCase()]; },
			writeHead(code) { this.statusCode = code; this.headersSent = true; return this; },
			write(s) { out += s; return true; },
			on() {}, once() {}, off() {}, emit() {},
			end(s) {
				if (s) out += s;
				this.writableEnded = true;
				const events = out.split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
				done({ status: this.statusCode, events, text: events.filter((e) => e.type === 'chunk').map((e) => e.text).join(''), last: events.at(-1) });
			},
		};
		handler({
			method: 'POST', url: '/api/chat',
			headers: { host: 'three.ws', 'content-type': 'application/json', ...headers },
			rawBody: Buffer.from(JSON.stringify(body)),
			socket: { remoteAddress: '203.0.113.9' },
			on() {}, once() {}, off() {},
		}, res);
	});
}

describe('/api/chat when someone may hurt themselves', () => {
	it('opens with the crisis line for their country, then the model answers', async () => {
		const out = await chat({ message: "I don't want to be alive", history: [] }, { 'cf-ipcountry': 'US' });
		expect(out.status).toBe(200);
		expect(out.events[0].type).toBe('chunk');
		expect(out.events[0].text).toMatch(/988/);
		expect(out.text).toMatch(/I'm an AI[\s\S]*I am here with you\./);
		expect(out.events.find((e) => e.type === 'safety')).toMatchObject({ kind: 'crisis', resource: { country: 'US' } });
		// A client that repaints from `done` still shows the line.
		expect(out.last).toMatchObject({ type: 'done', actions: [] });
		expect(out.last.reply).toMatch(/988[\s\S]*I am here with you\./);
	});

	it('sends the message to the model unchanged, with instructions to answer with care', async () => {
		await chat({ message: "I don't want to be alive", history: [] });
		const { messages } = calls[0];
		expect(messages.at(-1)).toEqual({ role: 'user', content: "I don't want to be alive" });
		expect(messages[0].content).toMatch(/at risk of self-harm/);
	});

	it('still answers when every model is down', async () => {
		upstream = () => new Response('{"error":{"message":"overloaded"}}', { status: 503 });
		const out = await chat({ message: 'i want to kill myself', history: [] }, { 'cf-ipcountry': 'GB' });
		expect(out.status).toBe(200);
		expect(out.last.reply).toMatch(/116 123/);
	});

	it('leaves an ordinary turn alone, apart from the rule that an agent says it is an AI', async () => {
		const out = await chat({ message: 'make the background blue', history: [] });
		expect(out.text).toBe('I am here with you.');
		expect(out.last.safety).toBeUndefined();
		expect(calls[0].messages[0].content).toMatch(/You are an AI and you never hide it/);
		expect(calls[0].messages[0].content).not.toMatch(/self-harm/);
	});
});
