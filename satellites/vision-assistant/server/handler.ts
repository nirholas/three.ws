import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The app server's `/api` routes, as web `Request` in and web `Response` out, so the Vite dev server
 * and `pnpm start` share one implementation. The three.ws API key stays here: the browser gets a
 * short-lived session token from `/api/token` and sends it with every call the server relays.
 */

/** Where three.ws answers when `THREE_WS_URL` is not set. */
export const DEFAULT_THREE_WS_URL = 'https://three.ws';

/** How long a session token works. A session that outlives it reconnects with a fresh one. */
export const SESSION_TTL_MS = 60 * 60 * 1000;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ServerEnv {
  THREE_WS_API_KEY?: string;
  /** The three.ws origin to call; the production site unless set (a staging or local server). */
  THREE_WS_URL?: string;
  /** `account` (the default) offers the key owner's agents; `public` offers published ones. */
  THREE_WS_CHARACTERS?: string;
}

/** A character the app offers; `name` is null and `languages` empty when three.ws could not say. */
export interface CharacterInfo {
  id: string;
  name: string | null;
  /** BCP 47 codes the character speaks. three.ws agents speak whatever they are spoken to in. */
  languages: string[];
  /** The character's picture, an https address anyone may load; null when it has none. */
  portrait: string | null;
  portraitFull?: string;
  background?: string;
}

/** An answer for the browser; `message` is shown to the user. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** Where whoever runs the server sets the key, in the two messages that ask them to fix it. */
export interface KeySetup {
  /** Follows "THREE_WS_API_KEY is not set." */
  add: string;
  /** Follows three.ws's refusal of the key. */
  check: string;
}

export const DEV_KEY_SETUP: KeySetup = {
  add: 'Add it to .env.local and restart pnpm dev.',
  check: 'Check THREE_WS_API_KEY in .env.local.',
};

export const SERVER_KEY_SETUP: KeySetup = {
  add: "Set it in the server's environment and restart the server.",
  check: "Check THREE_WS_API_KEY in the server's environment.",
};

/** The headers every JSON answer carries: never kept by a cache, since a token may be in it. */
export const ANSWER_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
} as const;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...ANSWER_HEADERS, ...headers },
  });
}

function failure(error: ApiError): Response {
  return json(error.status, { error: error.message });
}

/** The answer for a path under `/api` that is no route. */
export function notFound(path: string): Response {
  return json(404, { error: `There is no route ${path}.` });
}

export function baseUrl(env: ServerEnv): string {
  const raw = env.THREE_WS_URL?.trim() ?? '';
  return (raw === '' ? DEFAULT_THREE_WS_URL : raw).replace(/\/+$/, '');
}

// Session tokens -------------------------------------------------------------------------------

function base64url(bytes: Buffer): string {
  return bytes.toString('base64url');
}

/** The token key, derived from the API key so a server needs no second secret. */
function sessionKey(apiKey: string): Buffer {
  return createHmac('sha256', apiKey).update('three.ws vision assistant session v1').digest();
}

function sign(apiKey: string, payload: string): string {
  return base64url(createHmac('sha256', sessionKey(apiKey)).update(payload).digest());
}

/** Mints a session token: when it expires, a nonce, and an HMAC over both. */
export function mintSessionToken(
  apiKey: string,
  now: number = Date.now(),
): { token: string; expiresAt: number } {
  const expiresAt = now + SESSION_TTL_MS;
  const payload = `${String(expiresAt)}.${base64url(randomBytes(12))}`;
  return { token: `${payload}.${sign(apiKey, payload)}`, expiresAt };
}

/** True when `token` was minted with this key and has not expired. */
export function verifySessionToken(
  apiKey: string,
  token: string,
  now: number = Date.now(),
): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expires, nonce, signature] = parts as [string, string, string];
  if (!/^\d{1,16}$/.test(expires) || nonce === '') return false;
  const expected = Buffer.from(sign(apiKey, `${expires}.${nonce}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  return Number(expires) > now;
}

function sessionTokenOf(request: Request): string {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1] ?? '';
}

// Characters -----------------------------------------------------------------------------------

/** An https address anyone may load, or null. */
export function imageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** A three.ws agent as a character: from `GET /api/agents` or `GET /api/agents/public`. */
export function readCharacter(raw: unknown): CharacterInfo | null {
  const agent = record(raw);
  if (typeof agent.id !== 'string' || agent.id.trim() === '') return null;
  const name =
    typeof agent.name === 'string' && agent.name.trim() !== '' ? agent.name.trim() : null;
  return {
    id: agent.id,
    name,
    languages: [],
    portrait: imageUrl(agent.avatar_thumbnail_url) ?? imageUrl(agent.avatar_thumbnail),
  };
}

async function agentList(
  url: string,
  apiKey: string,
  fetchFn: FetchLike,
  setup: KeySetup,
): Promise<CharacterInfo[]> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(502, 'Could not reach three.ws to load characters.');
  }
  if (response.status === 401 || response.status === 403) {
    throw new ApiError(502, `three.ws refused the API key. ${setup.check}`);
  }
  if (!response.ok) {
    throw new ApiError(
      502,
      `three.ws refused the character list (HTTP ${String(response.status)}). Try again.`,
    );
  }
  const body = record(await response.json().catch(() => null));
  if (!Array.isArray(body.agents)) throw new ApiError(502, 'three.ws answered without agents.');
  return body.agents.flatMap((agent: unknown) => {
    const character = readCharacter(agent);
    return character ? [character] : [];
  });
}

/**
 * The characters to offer: the key owner's agents, or published agents when the server asks for
 * them with `THREE_WS_CHARACTERS=public` or the account has none yet.
 */
export async function listCharacters(
  env: ServerEnv,
  apiKey: string,
  fetchFn: FetchLike,
  setup: KeySetup,
): Promise<CharacterInfo[]> {
  const base = baseUrl(env);
  const publicList = `${base}/api/agents/public?limit=24&sort=popular&avatar=1`;
  if (env.THREE_WS_CHARACTERS?.trim() === 'public') {
    return agentList(publicList, apiKey, fetchFn, setup);
  }
  const own = await agentList(`${base}/api/agents`, apiKey, fetchFn, setup);
  return own.length > 0 ? own : agentList(publicList, apiKey, fetchFn, setup);
}

// The relay ------------------------------------------------------------------------------------

/** The largest body each relayed route takes, matched to what three.ws itself accepts. */
export const BODY_LIMITS = {
  asr: 8 * 1024 * 1024,
  vision: 8 * 1024 * 1024,
  chat: 256 * 1024,
  speak: 64 * 1024,
} as const;

/** Reads a request body, refusing one over `limit` bytes before it is all read. */
export async function readCapped(
  request: Request,
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > limit) {
    throw new ApiError(413, 'That is more than the app server takes in one request.');
  }
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new ApiError(413, 'That is more than the app server takes in one request.');
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function readJsonBody(request: Request, limit: number): Promise<Record<string, unknown>> {
  const bytes = await readCapped(request, limit);
  try {
    return record(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    throw new ApiError(400, 'The request was not JSON.');
  }
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The chat body three.ws gets: only what this app sends, so the relay offers nothing more. */
export function chatBody(raw: Record<string, unknown>): Record<string, unknown> {
  const message = text(raw.message, 4000);
  if (message === '') throw new ApiError(400, 'A question is needed.');
  const history = Array.isArray(raw.history)
    ? raw.history.flatMap((turn: unknown) => {
        const entry = record(turn);
        const content = text(entry.content, 4000);
        return (entry.role === 'user' || entry.role === 'assistant') && content !== ''
          ? [{ role: entry.role, content }]
          : [];
      })
    : [];
  const agentId = typeof raw.agentId === 'string' && uuid.test(raw.agentId) ? raw.agentId : null;
  return {
    message,
    context: {},
    history: history.slice(-20),
    ...(agentId ? { agentId } : {}),
  };
}

export function visionBody(raw: Record<string, unknown>): Record<string, unknown> {
  const image = typeof raw.image === 'string' ? raw.image : '';
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) {
    throw new ApiError(400, 'A JPEG, PNG or WebP picture is needed.');
  }
  const prompt = text(raw.prompt, 2000);
  const maxTokens = Math.min(Math.max(Math.trunc(Number(raw.maxTokens) || 300), 32), 600);
  return { image, maxTokens, ...(prompt ? { prompt } : {}) };
}

export function speakBody(raw: Record<string, unknown>): Record<string, unknown> {
  const words = text(raw.text, 4096);
  if (words === '') throw new ApiError(400, 'Words to speak are needed.');
  const voice = typeof raw.voice === 'string' && /^[a-z]{2,16}$/.test(raw.voice) ? raw.voice : null;
  return { text: words, format: 'mp3', ...(voice ? { voice } : {}) };
}

/** What three.ws's refusal means for the person, without passing its body on. */
function upstreamFailure(status: number, what: string, setup: KeySetup): ApiError {
  if (status === 401 || status === 403) {
    return new ApiError(502, `three.ws refused the API key. ${setup.check}`);
  }
  if (status === 429) {
    return new ApiError(
      429,
      `three.ws is limiting ${what} for this account. Try again in a minute.`,
    );
  }
  if (status === 413) return new ApiError(413, `That ${what} is too large for three.ws.`);
  if (status === 400) return new ApiError(400, `three.ws could not use that ${what}.`);
  return new ApiError(502, `three.ws could not do the ${what} (HTTP ${String(status)}).`);
}

/** The response headers worth passing back from three.ws. */
const PASSED_HEADERS = ['content-type', 'x-tts-voice', 'x-tts-model', 'x-tts-format'];

async function relay(
  request: Request,
  upstreamPath: string,
  body: BodyInit,
  contentType: string,
  what: string,
  env: ServerEnv,
  apiKey: string,
  fetchFn: FetchLike,
  setup: KeySetup,
): Promise<Response> {
  let upstream: Response;
  try {
    upstream = await fetchFn(`${baseUrl(env)}${upstreamPath}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': contentType },
      body,
      signal: request.signal,
    });
  } catch {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    throw new ApiError(502, `Could not reach three.ws for the ${what}.`);
  }
  if (!upstream.ok) {
    await upstream.body?.cancel();
    throw upstreamFailure(upstream.status, what, setup);
  }
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  for (const name of PASSED_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  // The chat streams its reply as server-sent events; nothing between may hold them back.
  if ((headers.get('content-type') ?? '').startsWith('text/event-stream')) {
    headers.set('X-Accel-Buffering', 'no');
  }
  return new Response(upstream.body, { status: 200, headers });
}

const RELAYED = new Set(['/api/asr', '/api/vision', '/api/chat', '/api/speak']);
const ROUTES = new Set(['/api/token', '/api/characters', ...RELAYED]);

/** Answers one request, or returns `undefined` when the path is not an `/api` route. */
export async function handleApiRequest(
  request: Request,
  env: ServerEnv,
  fetchFn: FetchLike,
  setup: KeySetup,
  now: number = Date.now(),
): Promise<Response | undefined> {
  const path = new URL(request.url).pathname;
  if (!ROUTES.has(path)) return undefined;
  const wanted = RELAYED.has(path) ? 'POST' : 'GET';
  if (request.method !== wanted) {
    return json(405, { error: `Use ${wanted} for ${path}.` }, { Allow: wanted });
  }

  const apiKey = env.THREE_WS_API_KEY?.trim() ?? '';
  try {
    if (apiKey === '') throw new ApiError(500, `THREE_WS_API_KEY is not set. ${setup.add}`);
    if (path === '/api/token') return json(200, mintSessionToken(apiKey, now));
    if (path === '/api/characters') {
      return json(200, { characters: await listCharacters(env, apiKey, fetchFn, setup) });
    }

    if (!verifySessionToken(apiKey, sessionTokenOf(request), now)) {
      throw new ApiError(401, 'The session ended. Connect again.');
    }
    const relayed = (upstream: string, body: BodyInit, type: string, what: string) =>
      relay(request, upstream, body, type, what, env, apiKey, fetchFn, setup);

    if (path === '/api/asr') {
      const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
      if (type !== 'audio/wav') throw new ApiError(415, 'Send the recording as audio/wav.');
      const audio = await readCapped(request, BODY_LIMITS.asr);
      if (audio.byteLength < 44) throw new ApiError(400, 'The recording was empty.');
      return await relayed('/api/asr', audio, 'audio/wav', 'transcription');
    }
    if (path === '/api/vision') {
      const body = visionBody(await readJsonBody(request, BODY_LIMITS.vision));
      return await relayed('/api/vision', JSON.stringify(body), 'application/json', 'picture');
    }
    if (path === '/api/chat') {
      const body = chatBody(await readJsonBody(request, BODY_LIMITS.chat));
      return await relayed('/api/chat', JSON.stringify(body), 'application/json', 'reply');
    }
    const body = speakBody(await readJsonBody(request, BODY_LIMITS.speak));
    return await relayed('/api/tts/speak', JSON.stringify(body), 'application/json', 'voice');
  } catch (error) {
    if (error instanceof ApiError) return failure(error);
    return json(500, { error: `The app server failed to answer ${path}.` });
  }
}
