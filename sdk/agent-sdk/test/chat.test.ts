// Agent.chat(): every event of the reply stream reaches the caller once,
// however the network splits the stream into chunks. `fetch` is a fake.

import { afterEach, expect, test, vi } from 'vitest';
import { createAgent } from '../src/index';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function collect(chunks: string[], limit = 20): Promise<unknown[]> {
	const encoder = new TextEncoder();
	const body = new ReadableStream({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
			controller.close();
		},
	});
	vi.stubGlobal('fetch', async () => new Response(body));

	const events: unknown[] = [];
	for await (const event of await createAgent('key', 'agt_1').chat('hi')) {
		events.push(event);
		if (events.length >= limit) break;
	}
	return events;
}

test('several events in one chunk are all delivered, in order', async () => {
	const events = await collect(['data: {"t":"a"}\n\ndata: {"t":"b"}\n\ndata: {"t":"c"}\n\n']);
	expect(events).toEqual([{ t: 'a' }, { t: 'b' }, { t: 'c' }]);
});

test('an event split across chunks is joined', async () => {
	const events = await collect(['data: {"t":"a"}\n\ndata: {"t"', ':"b"}\n\ndata: {"t":"c"}\n\n']);
	expect(events).toEqual([{ t: 'a' }, { t: 'b' }, { t: 'c' }]);
});

test('a last event without a trailing newline is delivered', async () => {
	const events = await collect(['data: {"t":"a"}\n\ndata: {"t":"b"}']);
	expect(events).toEqual([{ t: 'a' }, { t: 'b' }]);
});

test('a plain JSON body is delivered once', async () => {
	expect(await collect(['{"reply":"hello"}'])).toEqual([{ reply: 'hello' }]);
});

test('a malformed event is skipped with a warning', async () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const events = await collect(['data: {oops\n\ndata: {"t":"b"}\n\n']);
	expect(events).toEqual([{ t: 'b' }]);
	expect(warn).toHaveBeenCalledTimes(1);
});
