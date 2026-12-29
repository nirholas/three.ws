import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { createCompanionClient, readSse, CompanionError } from '../src/client.js';

function recorder(answer) {
	const calls = [];
	const fetch = async (url, init) => {
		calls.push([String(url), init]);
		return answer(String(url), init);
	};
	return { calls, fetch };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const sse = (...frames) => new Response(new Blob(frames).stream(), { status: 200 });
const delivery = (id, second) => `event: delivery\ndata: {"id":"${id}","created_at":"2025-03-10T12:00:0${second}.000Z"}\n\n`;

async function until(check) {
	for (let i = 0; i < 400; i += 1) {
		if (check()) return;
		await sleep(5);
	}
	assert.fail('timed out waiting');
}

describe('createCompanionClient', () => {
	it('sends a message with the bridge token as a bearer', async () => {
		const { calls, fetch } = recorder(() => json({ accepted: true, event: { importance: 88 } }));
		const client = createCompanionClient({ token: 'cmp_test', fetch, apiBase: 'https://example.test/' });
		const result = await client.send({ title: 'Build finished' });

		assert.equal(result.event.importance, 88);
		const [url, init] = calls[0];
		assert.equal(url, 'https://example.test/api/companion/ingest');
		assert.equal(init.headers.authorization, 'Bearer cmp_test');
		assert.equal(init.credentials, 'omit');
		assert.deepEqual(JSON.parse(init.body), { title: 'Build finished' });
	});

	it('refuses a token that cannot be a header without repeating it', async () => {
		for (const token of ['cmp_SECRET\nX=1', 'cmp_SECRET\u0007', 'cmp_SECRET\u2026', 'cmp_SECRET two', ' ']) {
			assert.throws(() => createCompanionClient({ token }), (err) => {
				assert.equal(err.name, 'CompanionError');
				assert.equal(err.code, 'bad_token');
				assert.equal(err.cause, undefined);
				assert.doesNotMatch(err.message, /SECRET/);
				return true;
			});
		}
		const { calls, fetch } = recorder(() => json({}));
		await createCompanionClient({ token: ' cmp_a\n', fetch }).contacts();
		assert.equal(calls[0][1].headers.authorization, 'Bearer cmp_a');
	});

	it('uses the session cookie when there is no token', async () => {
		const { calls, fetch } = recorder(() => json({}));
		await createCompanionClient({ fetch }).contacts();
		assert.equal(calls[0][1].credentials, 'include');
		assert.equal(calls[0][1].headers.authorization, undefined);
	});

	it('rejects, and does not throw, on input it can refuse itself', async () => {
		const { calls, fetch } = recorder(() => json({}));
		const client = createCompanionClient({ token: 't', fetch });
		for (const start of [() => client.send({ body: 'no title' }), () => client.reply('e1', '  ')]) {
			let promise;
			assert.doesNotThrow(() => { promise = start(); });
			await assert.rejects(promise, CompanionError);
		}
		assert.equal(calls.length, 0);
	});

	it('reports the sentence, the status and the code of an API error', async () => {
		const { fetch } = recorder(() => json({ error: 'unauthorized', error_description: 'unknown bridge token' }, 401));
		await assert.rejects(createCompanionClient({ token: 'bad', fetch }).send({ title: 'hi' }), {
			name: 'CompanionError', status: 401, code: 'unauthorized', message: 'unknown bridge token',
		});
	});

	it('builds each request', async () => {
		const { calls, fetch } = recorder(() => json({}));
		const client = createCompanionClient({ token: 't', fetch, apiBase: 'https://example.test' });
		await client.list({ limit: 5, minImportance: 70, before: 'x:y' });
		await client.reply('a/b', 'on my way');
		await client.markDelivered('e1');
		await client.dismiss('e1');
		await client.contacts();
		await client.checkNow();
		assert.deepEqual(calls.map(([url, init]) => [init.method, url.replace('https://example.test/api/companion', ''), init.body]), [
			['GET', '/events?limit=5&before=x%3Ay&min_importance=70', undefined],
			['POST', '/events/a%2Fb/reply', '{"text":"on my way"}'],
			['PATCH', '/events/e1', '{"delivered":true}'],
			['PATCH', '/events/e1', '{"dismissed":true}'],
			['GET', '/contacts', undefined],
			['POST', '/poll', undefined],
		]);
	});

	it('turns connection failures, silence and non-JSON answers into CompanionError', async (t) => {
		const server = createServer((req, res) => {
			if (req.url.includes('events')) res.end('<html>');
			// Any other request is never answered.
		});
		await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
		t.after(() => { server.closeAllConnections(); server.close(); });
		const apiBase = `http://127.0.0.1:${server.address().port}`;
		const hurried = createCompanionClient({ token: 't', apiBase, timeoutMs: 100 });
		await assert.rejects(hurried.contacts(), { name: 'CompanionError', code: 'timeout' });
		const patient = createCompanionClient({ token: 't', apiBase });
		await assert.rejects(patient.list(), { name: 'CompanionError', code: 'bad_response' });

		const { fetch } = recorder(() => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); });
		await assert.rejects(createCompanionClient({ token: 't', fetch }).list(), {
			name: 'CompanionError', code: 'network_error', message: /ECONNREFUSED/,
		});
	});
});

describe('stream with a token', () => {
	it('delivers, then reconnects from the last delivery it saw', async () => {
		let round = 0;
		const { calls, fetch } = recorder(() => {
			round += 1;
			return round === 1
				? sse('event: hello\ndata: {"threshold":60}\n\n', delivery('e1', 1), ':hb\n\n')
				: sse(delivery('e2', 2));
		});
		const seen = [];
		let hello = null;
		const stop = createCompanionClient({ token: 't', fetch, retryMs: 5 }).stream({
			onDelivery: (d) => seen.push(d.id),
			onOpen: (h) => { hello = h; },
		});
		await until(() => seen.length >= 2);
		stop();

		assert.deepEqual(hello, { threshold: 60 });
		assert.deepEqual(seen.slice(0, 2), ['e1', 'e2']);
		assert.equal(calls[0][1].headers.accept, 'text/event-stream');
		assert.ok(!calls[0][0].includes('since'));
		assert.ok(calls[1][0].endsWith(`?since=${encodeURIComponent('2025-03-10T12:00:01.000Z')}`));
	});

	it('ends when the token is refused', async () => {
		for (const status of [401, 403]) {
			const { calls, fetch } = recorder(() => json({}, status));
			const errors = [];
			createCompanionClient({ token: 't', fetch, retryMs: 1 }).stream({ onDelivery() {}, onError: (e) => errors.push(e.status) });
			await sleep(60);
			assert.equal(calls.length, 1);
			assert.deepEqual(errors, [status]);
		}
	});

	it('keeps trying after a server error, and stops when told to', async () => {
		const { calls, fetch } = recorder(() => json({}, 503));
		const stop = createCompanionClient({ token: 't', fetch, retryMs: 1 }).stream({ onDelivery() {} });
		await until(() => calls.length >= 3);
		stop();
		const count = calls.length;
		await sleep(40);
		assert.equal(calls.length, count);
	});
});

describe('an onError handler that throws', () => {
	it('ends neither the stream nor the process', async (t) => {
		const logged = mock.method(console, 'error', () => {});
		t.after(() => logged.mock.restore());
		let round = 0;
		const { calls, fetch } = recorder(() => {
			round += 1;
			return round === 1 ? json({}, 503) : sse('event: warning\ndata: {"message":"careful"}\n\n', delivery('e1', 1));
		});
		const seen = [];
		const messages = [];
		const stop = createCompanionClient({ token: 't', fetch, retryMs: 1 }).stream({
			onDelivery: (d) => seen.push(d.id),
			onError: (err) => {
				messages.push(err.message);
				throw new Error('handler broke');
			},
		});
		await until(() => seen.length);
		stop();
		assert.ok(calls.length >= 2);
		assert.deepEqual(messages.slice(0, 2), ['stream refused (503)', 'careful']);
		assert.equal(logged.mock.calls[0].arguments[0].message, 'handler broke');
	});
});

describe('stream in a signed-in page', () => {
	class FakeEventSource {
		static all = [];

		constructor(url, options) {
			this.url = url;
			this.options = options;
			this.readyState = 1;
			this.handlers = {};
			FakeEventSource.all.push(this);
		}

		addEventListener(name, handler) { this.handlers[name] = handler; }

		close() { this.readyState = 2; }

		fail(readyState) {
			this.readyState = readyState;
			this.onerror();
		}
	}

	let real;
	beforeEach(() => {
		real = globalThis.EventSource;
		globalThis.EventSource = FakeEventSource;
		FakeEventSource.all = [];
	});
	afterEach(() => {
		if (real === undefined) delete globalThis.EventSource;
		else globalThis.EventSource = real;
	});

	it('resumes after a dropped connection and ends when the session is refused', async () => {
		const sources = FakeEventSource.all;
		const errors = [];
		const { calls, fetch } = recorder(() => json({ error: 'unauthorized' }, 401));
		createCompanionClient({ apiBase: 'https://example.test', fetch, retryMs: 1 }).stream({
			onDelivery() {}, onError: (e) => errors.push(e.status),
		});
		assert.deepEqual(sources[0].options, { withCredentials: true });
		sources[0].handlers.delivery({ data: '{"id":"e1","created_at":"2025-03-10T12:00:01.000Z"}' });
		sources[0].fail(0);
		await until(() => sources.length === 2);
		assert.equal(sources[0].readyState, 2);
		assert.match(sources[1].url, /since=2025-03-10T12%3A00%3A01/);
		sources[1].fail(2);
		await sleep(30);
		assert.equal(sources.length, 2);
		assert.deepEqual(errors, [0, 401]);
		assert.equal(calls.length, 1);
		assert.equal(calls[0][0], 'https://example.test/api/companion/events?limit=1');
	});

	it('keeps trying, more and more slowly, after a passing server error', async () => {
		const sources = FakeEventSource.all;
		const answers = [json({}, 503), json({ events: [] }), json({}, 503)];
		const { fetch } = recorder(() => answers.shift());
		const codes = [];
		const delays = [];
		const realSetTimeout = globalThis.setTimeout;
		const timer = mock.method(globalThis, 'setTimeout', (fn, ms, ...rest) => {
			if (ms >= 1000) {
				delays.push(ms);
				return realSetTimeout(fn, 1);
			}
			return realSetTimeout(fn, ms, ...rest);
		});
		try {
			const stop = createCompanionClient({ apiBase: 'https://example.test', fetch, retryMs: 40_000 }).stream({
				onDelivery() {}, onError: (e) => codes.push(e.code),
			});
			for (const count of [1, 2]) {
				sources[count - 1].fail(2);
				await until(() => sources.length === count + 1);
			}
			sources[2].handlers.open();
			sources[2].fail(2);
			await until(() => sources.length === 4);
			stop();
		} finally {
			timer.mock.restore();
		}
		assert.deepEqual(codes, ['stream_refused', 'stream_refused', 'stream_refused']);
		assert.deepEqual(delays, [40_000, 60_000, 40_000]);
	});

	it('stays stopped when told to stop while it checks the session', async () => {
		let answer;
		const { calls, fetch } = recorder(() => new Promise((resolve) => { answer = resolve; }));
		const errors = [];
		const stop = createCompanionClient({ apiBase: 'https://example.test', fetch, retryMs: 1 }).stream({
			onDelivery() {}, onError: (e) => errors.push(e),
		});
		FakeEventSource.all[0].fail(2);
		await until(() => calls.length === 1);
		stop();
		answer(json({}, 503));
		await sleep(30);
		assert.equal(FakeEventSource.all.length, 1);
		assert.equal(errors.length, 0);
	});
});

describe('readSse', () => {
	const collect = async (...pieces) => {
		const frames = [];
		const encoder = new TextEncoder();
		async function* source() { for (const piece of pieces) yield encoder.encode(piece); }
		for await (const frame of readSse(source())) frames.push(frame);
		return frames;
	};

	it('reassembles frames split across chunks', async () => {
		assert.deepEqual(await collect('event: deliv', 'ery\ndata: {"id"', ':"e2"}\n\nevent: hello\ndata: {}\n\n'), [
			{ event: 'delivery', data: '{"id":"e2"}' },
			{ event: 'hello', data: '{}' },
		]);
	});

	it('accepts CRLF line endings and strips one leading space', async () => {
		assert.deepEqual(await collect('event: a\r\ndata:  x\r\nda', 'ta: y\r\n\r', '\ndata: z\r\n\r\n'), [
			{ event: 'a', data: ' x\ny' },
			{ event: 'message', data: 'z' },
		]);
	});

	it('finds a frame end split over single characters', async () => {
		for (const end of ['\n\n', '\r\n\r\n', '\r\r']) {
			assert.deepEqual(await collect(...`data: a${end}data: b${end}`), [
				{ event: 'message', data: 'a' },
				{ event: 'message', data: 'b' },
			]);
		}
	});

	it('does not search a long frame again for every chunk', async () => {
		const real = RegExp.prototype.exec;
		let searched = 0;
		const spy = mock.method(RegExp.prototype, 'exec', function exec(text) {
			searched += text.length;
			return real.call(this, text);
		});
		try {
			await collect(...Array(4000).fill('x'.repeat(64)));
		} finally {
			spy.mock.restore();
		}
		assert.ok(searched < 2_000_000, `${searched} characters searched`);
	});

	it('refuses a frame that never ends', async () => {
		await assert.rejects(collect(...Array(20).fill('x'.repeat(100_000))), /too large/);
	});

	it('releases the connection when the reader stops early', async () => {
		let cancelled = false;
		const stream = new ReadableStream({
			pull(controller) { controller.enqueue(new TextEncoder().encode('data: 1\n\n')); },
			cancel() { cancelled = true; },
		});
		for await (const frame of readSse(stream)) {
			assert.equal(frame.data, '1');
			break;
		}
		assert.equal(cancelled, true);
	});
});
