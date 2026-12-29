/**
 * The calls the transport makes to three.ws, through the app server's relay. Each carries the
 * session token from `/api/token`; the API key never reaches the browser.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** A relayed call that failed. `expired` means the session token stopped working. */
export class RelayError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RelayError';
    this.status = status;
  }

  get expired(): boolean {
    return this.status === 401;
  }
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** A finished reply: `voiced` is false for a note this app wrote about actions it cannot show. */
export interface Reply {
  text: string;
  voiced: boolean;
}

/** What the reply stream says as it goes: the reply so far, then the reply as it stands. */
export interface ReplyProgress {
  /** The whole reply so far. */
  text: string;
  done: boolean;
}

async function failureOf(response: Response): Promise<RelayError> {
  const body: unknown = await response.json().catch(() => undefined);
  const message =
    typeof body === 'object' &&
    body !== null &&
    typeof (body as { error?: unknown }).error === 'string'
      ? (body as { error: string }).error
      : `The app server answered ${String(response.status)}.`;
  return new RelayError(response.status, message);
}

export class ThreeWsApi {
  private readonly token: string;
  private readonly fetchFn: FetchLike;

  constructor(token: string, fetchFn: FetchLike) {
    this.token = token;
    this.fetchFn = fetchFn;
  }

  private async post(path: string, body: BodyInit, type: string, signal: AbortSignal) {
    const response = await this.fetchFn(path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': type },
      body,
      signal,
    });
    if (!response.ok) throw await failureOf(response);
    return response;
  }

  /** The words in a WAV recording; empty when nothing was said. */
  async transcribe(wav: Uint8Array, signal: AbortSignal): Promise<string> {
    const response = await this.post('/api/asr', wav as BodyInit, 'audio/wav', signal);
    const body = (await response.json()) as { text?: unknown };
    return typeof body.text === 'string' ? body.text.trim() : '';
  }

  /** What a picture shows, read with `prompt` in mind. */
  async describe(image: string, prompt: string, signal: AbortSignal): Promise<string> {
    const response = await this.post(
      '/api/vision',
      JSON.stringify({ image, prompt, maxTokens: 300 }),
      'application/json',
      signal,
    );
    const body = (await response.json()) as { text?: unknown };
    return typeof body.text === 'string' ? body.text.trim() : '';
  }

  /** Streams the character's reply; `onProgress` hears the reply so far as it grows. */
  async ask(
    message: string,
    history: readonly ChatTurn[],
    agentId: string,
    onProgress: (progress: ReplyProgress) => void,
    signal: AbortSignal,
  ): Promise<Reply> {
    const response = await this.post(
      '/api/chat',
      JSON.stringify({ message, history, agentId }),
      'application/json',
      signal,
    );
    if (!response.body) throw new RelayError(502, 'three.ws answered without a reply.');
    let text = '';
    let final: string | null = null;
    let actions: unknown[] = [];
    for await (const event of serverSentEvents(response.body)) {
      if (event.type === 'chunk' && typeof event.text === 'string') {
        text += event.text;
        onProgress({ text, done: false });
      } else if (event.type === 'guard' && typeof event.text === 'string') {
        text = event.text;
        onProgress({ text, done: false });
      } else if (event.type === 'done') {
        final = typeof event.reply === 'string' ? event.reply : text;
        if (Array.isArray(event.actions)) actions = event.actions;
      } else if (event.type === 'error') {
        // A reply cut short keeps what came; a reply that never started is a failure.
        if (text.trim() === '') {
          throw new RelayError(502, 'three.ws could not finish the reply.');
        }
        final = text;
      }
    }
    const words = (final ?? text).trim();
    const reply: Reply =
      words === '' && actions.length > 0
        ? { text: describeActions(actions), voiced: false }
        : { text: words, voiced: true };
    onProgress({ text: reply.text, done: true });
    return reply;
  }

  /** The character saying `text`, as encoded audio. */
  async speak(text: string, signal: AbortSignal): Promise<ArrayBuffer> {
    const response = await this.post(
      '/api/speak',
      JSON.stringify({ text }),
      'application/json',
      signal,
    );
    return response.arrayBuffer();
  }
}

/** The `data:` payloads of a server-sent event stream, parsed as JSON objects. */
export async function* serverSentEvents(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<Record<string, unknown>> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const parse = (block: string): Record<string, unknown> | null => {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data === '') return null;
    try {
      const value: unknown = JSON.parse(data);
      return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let split = /\r?\n\r?\n/.exec(buffer);
      while (split) {
        const event = parse(buffer.slice(0, split.index));
        buffer = buffer.slice(split.index + split[0].length);
        if (event) yield event;
        split = /\r?\n\r?\n/.exec(buffer);
      }
      if (done) break;
    }
    const last = parse(buffer);
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Words for a reply three.ws gave as actions only. An agent's brain drives its 3D body (wave,
 * dance, scene changes) and its wallet through actions its own page runs; this app has no body
 * and runs none of them, so it says what the agent did rather than leaving the question blank.
 */
export function describeActions(actions: readonly unknown[]): string {
  const named = actions.flatMap((action) => {
    if (typeof action !== 'object' || action === null) return [];
    const { type, name } = action as { type?: unknown; name?: unknown };
    if (typeof type !== 'string' || type === '') return [];
    if (type === 'playAnimation') {
      return [typeof name === 'string' && name !== '' ? `its “${name}” animation` : 'an animation'];
    }
    if (type === 'sendSol') return ['a SOL transfer'];
    return [`“${type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}”`];
  });
  const unique = [...new Set(named)];
  const list =
    unique.length <= 1
      ? (unique[0] ?? 'an action')
      : `${unique.slice(0, -1).join(', ')} and ${unique.at(-1) ?? ''}`;
  const wallet = actions.some(
    (action) =>
      typeof action === 'object' &&
      action !== null &&
      (action as { type?: unknown }).type === 'sendSol',
  );
  return (
    `It answered with ${list} instead of words, which this app cannot show. Ask again in words.` +
    (wallet ? ' This app never runs wallet actions.' : '')
  );
}

/** The reply as it should be heard: no markdown marks, links read by their words. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]+?)\1/g, '$2')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4096);
}
