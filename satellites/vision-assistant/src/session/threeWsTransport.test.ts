import { describe, expect, it, vi } from 'vitest';
import {
  ThreeWsTransport,
  groundedMessage,
  microphoneFailure,
  type Media,
  type Microphone,
  type Player,
  type Stills,
} from './threeWsTransport';
import type { FetchLike } from './threeWsApi';
import type { TransportEvent } from './transport';
import { rms } from './wav';

const RATE = 16_000;
const CHUNK = 640; // 40 ms
const AGENT = '16766661-0926-4516-97c3-5d5624701f51';

function sse(...events: object[]): string {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
}

class FakeMicrophone implements Microphone {
  level = 0;
  closed = false;
  readonly deviceId: string | null;
  private readonly onChunk: (samples: Float32Array) => void;

  constructor(deviceId: string | null, onChunk: (samples: Float32Array) => void) {
    this.deviceId = deviceId;
    this.onChunk = onChunk;
  }

  push(value: number, chunks: number): void {
    for (let i = 0; i < chunks; i++) {
      const samples = new Float32Array(CHUNK).map((_, j) => (j % 2 === 0 ? value : -value));
      this.level = rms(samples);
      this.onChunk(samples);
    }
  }

  close(): void {
    this.closed = true;
  }
}

class FakePlayer implements Player {
  playing = false;
  volume: number;
  plays: ArrayBuffer[] = [];
  stops = 0;
  /** When set, playing holds until `finish()`. */
  hold = false;
  private finishPlay: (() => void) | null = null;

  constructor(volume: number) {
    this.volume = volume;
  }

  play(audio: ArrayBuffer, onStart: () => void): Promise<void> {
    this.plays.push(audio);
    this.playing = true;
    onStart();
    if (!this.hold) {
      this.playing = false;
      return Promise.resolve();
    }
    return new Promise((done) => {
      this.finishPlay = () => {
        this.playing = false;
        done();
      };
    });
  }

  finish(): void {
    this.finishPlay?.();
  }

  stop(): void {
    this.stops++;
    this.finish();
  }

  setVolume(volume: number): void {
    this.volume = volume;
  }

  level(): number {
    return this.playing ? 0.1 : 0;
  }

  close(): void {
    this.stop();
  }
}

interface Rig {
  transport: ThreeWsTransport;
  events: TransportEvent[];
  calls: { url: string; init: RequestInit }[];
  microphones: FakeMicrophone[];
  player: () => FakePlayer;
  stills: { take: ReturnType<typeof vi.fn<() => Promise<string | null>>>; closed: number };
  media: Media;
}

type Route = (url: string, init: RequestInit) => Response | Promise<Response>;

function defaultRoute(url: string): Response {
  if (url === '/api/chat') {
    return new Response(
      sse(
        { type: 'chunk', text: 'It is ' },
        { type: 'chunk', text: '**red**.' },
        { type: 'done', reply: 'It is **red**.' },
      ),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  }
  if (url === '/api/speak') return new Response(new Uint8Array([1, 2, 3]));
  if (url === '/api/vision') return Response.json({ text: 'A red mug on a desk.' });
  if (url === '/api/asr') return Response.json({ text: 'What colour is it?' });
  return new Response('{}', { status: 404 });
}

function rig(
  route: Route = defaultRoute,
  options: { online?: boolean; microphoneError?: Error } = {},
): Rig {
  const calls: Rig['calls'] = [];
  const microphones: FakeMicrophone[] = [];
  let player: FakePlayer | null = null;
  const stills = {
    take: vi.fn(() => Promise.resolve<string | null>('data:image/jpeg;base64,AAAA')),
    closed: 0,
  };
  const media: Media = {
    sampleRate: () => RATE,
    openMicrophone: (deviceId, onChunk) => {
      if (options.microphoneError) return Promise.reject(options.microphoneError);
      const microphone = new FakeMicrophone(deviceId, onChunk);
      microphones.push(microphone);
      return Promise.resolve(microphone);
    },
    stills: (): Stills => ({
      take: stills.take,
      close: () => {
        stills.closed++;
      },
    }),
    player: (volume) => (player = new FakePlayer(volume)),
    permission: () => Promise.resolve('granted'),
  };
  const fetchFn: FetchLike = async (url, init = {}) => {
    calls.push({ url, init });
    if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    return route(url, init);
  };
  const transport = new ThreeWsTransport(media, fetchFn, () => options.online ?? true);
  const events: TransportEvent[] = [];
  transport.subscribe((event) => events.push(event));
  return {
    transport,
    events,
    calls,
    microphones,
    stills,
    media,
    player: () => {
      if (!player) throw new Error('no player yet');
      return player;
    },
  };
}

const activities = (events: TransportEvent[]) =>
  events.flatMap((event) => (event.type === 'activity' ? [event.activity] : []));
function body(call: { init: RequestInit } | undefined): Record<string, unknown> {
  const sent = call?.init.body;
  if (typeof sent !== 'string') throw new Error('the call sent no JSON body');
  return JSON.parse(sent) as Record<string, unknown>;
}
function first(microphones: readonly FakeMicrophone[]): FakeMicrophone {
  const microphone = microphones[0];
  if (!microphone) throw new Error('no microphone was opened');
  return microphone;
}
const settled = (events: TransportEvent[]) => () => {
  expect(events.at(-1)).toEqual({ type: 'activity', activity: 'idle' });
};

describe('ThreeWsTransport', () => {
  it('connects without a call to three.ws, and refuses when offline or without a session', async () => {
    const { transport, events, calls } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    expect(events).toEqual([{ type: 'activity', activity: 'idle' }]);
    expect(calls).toEqual([]);

    await expect(
      rig(defaultRoute, { online: false }).transport.connect({ token: 'tok', characterId: AGENT }),
    ).rejects.toMatchObject({ failure: 'network' });
    await expect(rig().transport.connect({ token: '', characterId: AGENT })).rejects.toMatchObject({
      failure: 'service',
    });
  });

  it('cannot send before it connects', () => {
    expect(rig().transport.sendText('hello')).toBe(false);
  });

  it('answers a typed question with a streamed reply, then speaks it', async () => {
    const { transport, events, calls, player } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    events.length = 0;

    expect(transport.sendText(' What colour is it? ')).toBe(true);
    await vi.waitFor(settled(events));

    expect(events.slice(0, 2)).toEqual([
      { type: 'question', text: 'What colour is it?' },
      { type: 'question-taken', text: 'What colour is it?' },
    ]);
    const replies = events.filter((event) => event.type === 'reply');
    expect(replies.map((event) => [event.text, event.streaming])).toEqual([
      ['It is ', true],
      ['It is **red**.', true],
      ['It is **red**.', false],
    ]);
    expect(new Set(replies.map((event) => event.id)).size).toBe(1);
    expect(activities(events)).toEqual(['thinking', 'speaking', 'idle']);

    expect(calls.map((call) => call.url)).toEqual(['/api/chat', '/api/speak']);
    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe('Bearer tok');
    expect(body(calls[0])).toEqual({ message: 'What colour is it?', history: [], agentId: AGENT });
    // The voice says the words, not the markdown.
    expect(body(calls[1])).toEqual({ text: 'It is red.' });
    expect(player().plays).toHaveLength(1);
  });

  it('carries the conversation so far into the next question, and forgets it for another character', async () => {
    const { transport, events, calls } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    transport.sendText('first');
    await vi.waitFor(settled(events));
    transport.sendText('second');
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.url === '/api/chat')).toHaveLength(2);
    });
    expect(body(calls[2]).history).toEqual([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'It is **red**.' },
    ]);
    await vi.waitFor(settled(events));

    await transport.connect({ token: 'tok', characterId: 'another' });
    transport.sendText('third');
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.url === '/api/chat')).toHaveLength(3);
    });
    expect(body(calls.filter((call) => call.url === '/api/chat')[2]).history).toEqual([]);
  });

  it('reads the shared picture for each question and tells the character what it sees', async () => {
    const { transport, events, calls, stills } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    await transport.setVision({ track: {} as MediaStreamTrack, kind: 'camera' });

    transport.sendText('What colour is the mug?');
    await vi.waitFor(settled(events));

    expect(stills.take).toHaveBeenCalledTimes(1);
    expect(calls.map((call) => call.url)).toEqual(['/api/vision', '/api/chat', '/api/speak']);
    const vision = body(calls[0]);
    expect(vision.image).toBe('data:image/jpeg;base64,AAAA');
    expect(String(vision.prompt)).toContain('What colour is the mug?');
    expect(body(calls[1]).message).toBe(
      groundedMessage('What colour is the mug?', 'camera', 'A red mug on a desk.'),
    );
    expect(String(body(calls[1]).message)).toContain(
      "the person's camera. What it shows right now: A red mug on a desk.",
    );

    await transport.setVision(null);
    expect(stills.closed).toBe(1);
  });

  it('still answers when the picture cannot be read, and says so to the character', async () => {
    const { transport, events, calls } = rig((url) =>
      url === '/api/vision' ? new Response('{"error":"busy"}', { status: 502 }) : defaultRoute(url),
    );
    await transport.connect({ token: 'tok', characterId: AGENT });
    await transport.setVision({ track: {} as MediaStreamTrack, kind: 'screen_share' });
    transport.sendText('What does it say?');
    await vi.waitFor(settled(events));
    expect(String(body(calls[1]).message)).toContain('the picture could not be read this time');
    expect(events.some((event) => event.type === 'reply' && !event.streaming)).toBe(true);
  });

  it('keeps the written reply when the voice cannot be made', async () => {
    const { transport, events } = rig((url) =>
      url === '/api/speak'
        ? new Response('{"error":"limited"}', { status: 429 })
        : defaultRoute(url),
    );
    await transport.connect({ token: 'tok', characterId: AGENT });
    events.length = 0;
    transport.sendText('hello');
    await vi.waitFor(settled(events));
    expect(activities(events)).toEqual(['thinking', 'idle']);
    expect(events.some((event) => event.type === 'question-failed')).toBe(false);
  });

  it('says what the agent did when it answers with actions and no words, and runs none of them', async () => {
    const { transport, events, calls } = rig((url) =>
      url === '/api/chat'
        ? new Response(
            sse({
              type: 'done',
              reply: '',
              actions: [
                { type: 'playAnimation', name: 'wave', loop: false },
                { type: 'sendSol', usd: 5 },
              ],
            }),
            { headers: { 'content-type': 'text/event-stream' } },
          )
        : defaultRoute(url),
    );
    await transport.connect({ token: 'tok', characterId: AGENT });
    events.length = 0;
    transport.sendText('wave hello');
    await vi.waitFor(settled(events));
    const replies = events.filter((event) => event.type === 'reply');
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ streaming: false });
    const text = replies[0]?.type === 'reply' ? replies[0].text : '';
    expect(text).toContain('“wave” animation');
    expect(text).toContain('a SOL transfer');
    expect(text).toContain('never runs wallet actions');
    expect(events.some((event) => event.type === 'no-reply')).toBe(false);
    expect(calls.map((call) => call.url)).toEqual(['/api/chat']);
    expect(activities(events)).toEqual(['thinking', 'idle']);
  });

  it('settles quietly when the agent answers with neither words nor actions', async () => {
    const { transport, events, calls } = rig((url) =>
      url === '/api/chat'
        ? new Response(sse({ type: 'done', reply: '', actions: [] }), {
            headers: { 'content-type': 'text/event-stream' },
          })
        : defaultRoute(url),
    );
    await transport.connect({ token: 'tok', characterId: AGENT });
    events.length = 0;
    transport.sendText('…');
    await vi.waitFor(settled(events));
    expect(events.some((event) => event.type === 'no-reply')).toBe(true);
    expect(calls.map((call) => call.url)).toEqual(['/api/chat']);
  });

  it('fails the question and ends the session when the session token has expired', async () => {
    const { transport, events } = rig(() =>
      Response.json({ error: 'The session ended. Connect again.' }, { status: 401 }),
    );
    await transport.connect({ token: 'tok', characterId: AGENT });
    events.length = 0;
    transport.sendText('hello');
    await vi.waitFor(() => {
      expect(events.at(-1)).toEqual({ type: 'ended' });
    });
    expect(events.slice(2)).toEqual([
      { type: 'activity', activity: 'thinking' },
      { type: 'question-failed', text: 'hello' },
      { type: 'activity', activity: 'idle' },
      { type: 'ended' },
    ]);
    expect(transport.sendText('again')).toBe(false);
  });

  it('fails a question whose reply never started', async () => {
    const { transport, events } = rig((url) =>
      url === '/api/chat'
        ? new Response(sse({ type: 'error', code: 'stream_error', message: 'stream interrupted' }))
        : defaultRoute(url),
    );
    await transport.connect({ token: 'tok', characterId: AGENT });
    transport.sendText('hello');
    await vi.waitFor(settled(events));
    expect(events).toContainEqual({ type: 'question-failed', text: 'hello' });
  });

  it('stops a reply that is being spoken', async () => {
    const { transport, events, player } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    player().hold = true;
    transport.sendText('hello');
    await vi.waitFor(() => {
      expect(activities(events).at(-1)).toBe('speaking');
    });
    transport.interrupt();
    expect(player().stops).toBeGreaterThan(0);
    await vi.waitFor(settled(events));
    expect(activities(events).filter((activity) => activity === 'idle').length).toBeGreaterThan(1);
  });

  it('stops a reply that is still being thought, and drops its late words', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => {
      release = done;
    });
    const { transport, events, calls } = rig(async (url, init) => {
      if (url !== '/api/chat') return defaultRoute(url);
      await held;
      if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      return defaultRoute(url);
    });
    await transport.connect({ token: 'tok', characterId: AGENT });
    transport.sendText('hello');
    await vi.waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    transport.interrupt();
    release();
    await new Promise((done) => setTimeout(done, 20));
    expect(events.some((event) => event.type === 'reply')).toBe(false);
    expect(events.some((event) => event.type === 'question-failed')).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'activity', activity: 'idle' });
  });

  it('hears a spoken question, transcribes it as WAV and answers it', async () => {
    const { transport, events, calls, microphones } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    await expect(transport.setMicrophone(true)).resolves.toBe('on');
    const microphone = first(microphones);
    events.length = 0;

    microphone.push(0, 10); // the room
    microphone.push(0.2, 15); // 600 ms of speech
    expect(activities(events)).toEqual(['listening']);
    microphone.push(0, 25); // a second of quiet

    await vi.waitFor(settled(events));
    expect(events).toContainEqual({ type: 'question', text: 'What colour is it?' });
    expect(activities(events)).toEqual(['listening', 'thinking', 'thinking', 'speaking', 'idle']);
    const asr = calls[0];
    expect(asr?.url).toBe('/api/asr');
    expect(new Headers(asr?.init.headers).get('content-type')).toBe('audio/wav');
    const wav = asr?.init.body as Uint8Array;
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF');
    // The speech, the pre-roll before it and the quiet after it, all at 16 kHz.
    const seconds = (wav.byteLength - 44) / 2 / RATE;
    expect(seconds).toBeGreaterThan(1);
    expect(seconds).toBeLessThan(2.2);
    expect(calls.map((call) => call.url)).toEqual(['/api/asr', '/api/chat', '/api/speak']);
  });

  it('ends the question when the talk button is let go mid-sentence', async () => {
    const { transport, events, calls, microphones } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    await transport.setMicrophone(true);
    first(microphones).push(0.2, 12);
    await transport.setMicrophone(false);
    expect(first(microphones).closed).toBe(true);
    await vi.waitFor(settled(events));
    expect(calls[0]?.url).toBe('/api/asr');
  });

  it('ignores a click too short to be speech', async () => {
    const { transport, calls, microphones } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    await transport.setMicrophone(true);
    first(microphones).push(0.2, 4);
    await transport.setMicrophone(false);
    expect(calls).toEqual([]);
  });

  it('says nothing for a recording with no words in it', async () => {
    const { transport, events, calls, microphones } = rig((url) =>
      url === '/api/asr' ? Response.json({ text: '' }) : defaultRoute(url),
    );
    await transport.connect({ token: 'tok', characterId: AGENT });
    await transport.setMicrophone(true);
    first(microphones).push(0.2, 12);
    await transport.setMicrophone(false);
    await vi.waitFor(settled(events));
    expect(calls.map((call) => call.url)).toEqual(['/api/asr']);
    expect(events.some((event) => event.type === 'question')).toBe(false);
  });

  it('stops the character when the person talks over it', async () => {
    const { transport, events, microphones, player } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    player().hold = true;
    transport.sendText('tell me a story');
    await vi.waitFor(() => {
      expect(activities(events).at(-1)).toBe('speaking');
    });
    await transport.setMicrophone(true);
    first(microphones).push(0.2, 5);
    expect(player().stops).toBeGreaterThan(0);
    expect(activities(events).at(-1)).toBe('listening');
  });

  it('says what a refused microphone means', async () => {
    const blocked = rig(defaultRoute, {
      microphoneError: new DOMException('no', 'NotAllowedError'),
    });
    await expect(blocked.transport.setMicrophone(true)).resolves.toBe('blocked');
    expect(microphoneFailure(new DOMException('none', 'NotFoundError'))).toBe('none');
    expect(microphoneFailure(new DOMException('busy', 'NotReadableError'))).toBe('busy');
  });

  it('moves an open microphone to the chosen device, and keeps the choice for later', async () => {
    const { transport, microphones } = rig();
    await transport.setMicrophoneDevice('usb-1');
    expect(microphones).toHaveLength(0);
    await transport.setMicrophone(true);
    await transport.setMicrophoneDevice('usb-2');
    expect(microphones.map((microphone) => [microphone.deviceId, microphone.closed])).toEqual([
      ['usb-1', true],
      ['usb-2', false],
    ]);
  });

  it('keeps the volume across connects, between 0 and 1', async () => {
    const { transport, player } = rig();
    transport.setVolume(1.7);
    await transport.connect({ token: 'tok', characterId: AGENT });
    expect(player().volume).toBe(1);
    transport.setVolume(0.25);
    expect(player().volume).toBe(0.25);
  });

  it('reads the voices for the Lens', async () => {
    const { transport, microphones, player } = rig();
    await transport.connect({ token: 'tok', characterId: AGENT });
    expect(transport.characterLevel.sample().level).toBe(0);
    player().playing = true;
    expect(transport.characterLevel.sample().level).toBeCloseTo(0.4);
    await transport.setMicrophone(true);
    first(microphones).push(0.1, 1);
    expect(transport.userLevel.sample().level).toBeCloseTo(0.4);
  });
});
