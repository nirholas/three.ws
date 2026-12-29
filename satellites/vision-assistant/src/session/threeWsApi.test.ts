import { describe, expect, it } from 'vitest';
import {
  RelayError,
  ThreeWsApi,
  describeActions,
  serverSentEvents,
  speakable,
  type FetchLike,
} from './threeWsApi';

function streamOf(...parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const events = [];
  for await (const event of serverSentEvents(stream)) events.push(event);
  return events;
}

const signal = new AbortController().signal;

function api(response: () => Response, seen: { url?: string; init?: RequestInit } = {}) {
  const fetchFn: FetchLike = (url, init) => {
    seen.url = url;
    seen.init = init;
    return Promise.resolve(response());
  };
  return new ThreeWsApi('session-token', fetchFn);
}

describe('serverSentEvents', () => {
  it('parses events split across reads, CRLF breaks and a last event without a break', async () => {
    const events = await collect(
      streamOf(
        'data: {"type":"chu',
        'nk","text":"a"}\r\n\r\n: comment\n\ndata: not json\n\n',
        'data: {"type":"done"}',
      ),
    );
    expect(events).toEqual([{ type: 'chunk', text: 'a' }, { type: 'done' }]);
  });

  it('joins multi-line data and skips non-object payloads', async () => {
    expect(await collect(streamOf('data: {"a":\ndata: 1}\n\ndata: 5\n\n'))).toEqual([{ a: 1 }]);
  });
});

describe('ThreeWsApi', () => {
  it('posts WAV with the session token and returns the trimmed words', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const text = await api(() => Response.json({ text: '  hello there ' }), seen).transcribe(
      new Uint8Array([1]),
      signal,
    );
    expect(text).toBe('hello there');
    expect(seen.url).toBe('/api/asr');
    const headers = new Headers(seen.init?.headers);
    expect(headers.get('authorization')).toBe('Bearer session-token');
    expect(headers.get('content-type')).toBe('audio/wav');
  });

  it('turns a failed call into a RelayError with the server message', async () => {
    const failing = api(() => Response.json({ error: 'The session ended.' }, { status: 401 }));
    const error = await failing
      .describe('data:image/jpeg;base64,AA', 'what?', signal)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RelayError);
    expect(error).toMatchObject({ status: 401, message: 'The session ended.', expired: true });

    const opaque = await api(() => new Response('<html>', { status: 503 }))
      .speak('hi', signal)
      .catch((caught: unknown) => caught);
    expect(opaque).toMatchObject({
      status: 503,
      message: 'The app server answered 503.',
      expired: false,
    });
  });

  it('streams a reply, follows a guard replacement and settles on the final reply', async () => {
    const progress: [string, boolean][] = [];
    const reply = await api(
      () =>
        new Response(
          streamOf(
            'data: {"type":"chunk","text":"Hel"}\n\n',
            'data: {"type":"chunk","text":"lo"}\n\n',
            'data: {"type":"guard","text":"Hi."}\n\n',
            'data: {"type":"done","reply":"Hi there."}\n\n',
          ),
        ),
    ).ask('hey', [], 'agent', (step) => progress.push([step.text, step.done]), signal);
    expect(reply).toEqual({ text: 'Hi there.', voiced: true });
    expect(progress).toEqual([
      ['Hel', false],
      ['Hello', false],
      ['Hi.', false],
      ['Hi there.', true],
    ]);
  });

  it('keeps what came of a reply cut short, and fails one that never started', async () => {
    const cut = api(
      () =>
        new Response(
          streamOf('data: {"type":"chunk","text":"Partial"}\n\ndata: {"type":"error"}\n\n'),
        ),
    );
    await expect(cut.ask('q', [], 'a', () => undefined, signal)).resolves.toEqual({
      text: 'Partial',
      voiced: true,
    });

    const empty = api(() => new Response(streamOf('data: {"type":"error","message":"boom"}\n\n')));
    await expect(empty.ask('q', [], 'a', () => undefined, signal)).rejects.toMatchObject({
      status: 502,
    });
  });

  it('turns a reply given only as actions into a note that is not voiced', async () => {
    const reply = await api(
      () =>
        new Response(
          streamOf(
            'data: {"type":"done","reply":"","actions":[{"type":"setBgColor","color":"#000"}]}\n\n',
          ),
        ),
    ).ask('q', [], 'a', () => undefined, signal);
    expect(reply).toEqual({
      text: 'It answered with “set bg color” instead of words, which this app cannot show. Ask again in words.',
      voiced: false,
    });
  });

  it('returns the spoken audio as bytes', async () => {
    const audio = await api(() => new Response(new Uint8Array([7, 8, 9]))).speak('hi', signal);
    expect(Array.from(new Uint8Array(audio))).toEqual([7, 8, 9]);
  });
});

describe('speakable', () => {
  it('reads markdown as plain words', () => {
    expect(
      speakable(
        '# Title\n- **Bold** and _soft_ `code` [a link](https://x.y) ![pic](i.png)\n```js\nx()\n```\nsee https://three.ws/a',
      ),
    ).toBe('Title Bold and soft code a link pic see');
  });

  it('keeps within the voice limit', () => {
    expect(speakable('a '.repeat(5000)).length).toBeLessThanOrEqual(4096);
  });
});

describe('describeActions', () => {
  it('names each kind of action once, in order, and flags a wallet action', () => {
    expect(
      describeActions([
        { type: 'playAnimation', name: 'dance' },
        { type: 'playAnimation', name: 'dance' },
        { type: 'setEnvironment', preset: 'sunset' },
        { type: 'sendSol', usd: 1 },
      ]),
    ).toBe(
      'It answered with its “dance” animation, “set environment” and a SOL transfer instead of words, which this app cannot show. Ask again in words. This app never runs wallet actions.',
    );
  });

  it('falls back to plain words for actions it cannot read', () => {
    expect(describeActions([null, 'x', { type: '' }, { type: 'playAnimation' }])).toBe(
      'It answered with an animation instead of words, which this app cannot show. Ask again in words.',
    );
    expect(describeActions([7])).toBe(
      'It answered with an action instead of words, which this app cannot show. Ask again in words.',
    );
  });
});
