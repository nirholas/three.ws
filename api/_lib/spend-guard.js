// The spending limit on the platform's prepaid Replicate and OpenRouter
// accounts.
//
// Both accounts are small, prepaid and topped up by hand, and more than forty
// call sites can reach them. Request-count limits cannot protect a balance: 600
// paid generations an hour is a legal rate and empties $50 in under three hours.
// So the limit is in dollars, and it sits where no call site can miss it.
// server/index.mjs, and every worker that can reach a model, installs this
// around the process-wide fetch before anything else loads, and every call that
// would bill a platform key is checked against these budgets first (UTC days):
//
//   whole platform, per provider   $2 a day Replicate, $1 a day OpenRouter
//   one hour                       a third of the day, so a burst cannot
//                                  leave nothing for the other time zones
//   signed-out and brand-new       40% of the day between all of them, so a
//                                  crowd of throwaway callers cannot use up
//                                  what signed-in people need
//   one person                     $0.40 a day signed in, $0.12 signed out
//   one internet connection        $0.80 a day between every account on it, so
//                                  extra accounts do not buy a bigger share.
//                                  Not counted for assistants (MCP) and our own
//                                  self-calls, where many people share one address
//   the same request again         three times an hour per person: a page being
//                                  refreshed or a script in a loop pays no more
//   our own background jobs        $0: seeds, crons, smoke runs and workers use
//                                  the free engines
//
// A refused call never leaves the process. The caller gets a synthetic response
// its existing fallback already understands, so people move to a free engine
// instead of hitting an error: 429 for Replicate and 503 for OpenRouter. Both
// were picked because they do NOT trip the shared breakers (a 402 would park the
// lane for everyone because one person ran out).
//
// Never limited: a person's own key (BYOK), status polls, and OpenRouter `:free`
// models called without any paid add-on.
//
// Counts live in Redis and are mirrored in memory. When Redis is unreachable the
// in-memory count decides, so an outage never lifts the limit.

import { createHash } from 'node:crypto';

import { getRedis } from './redis.js';
import { requestContext } from './request-context.js';
import { modelPrice } from './llm-pricing.js';
import { readReportedCost } from './openrouter-usage.js';

const MICRO = 1_000_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const PREFIX = 'spend:';
// A first try and two retries of exactly the same request.
const SAME_REQUEST_PER_HOUR = 3;

/** Present on every synthetic refusal; its value names the limit that was hit. */
export const SPEND_REFUSED_HEADER = 'x-spend-refused';

/** True when this response was made by the guard, so retrying it is pointless. */
export function isSpendRefusal(response) {
	return Boolean(response?.headers?.get?.(SPEND_REFUSED_HEADER));
}

/** The error code a refusal by this guard carries, apart from a provider's own throttle. */
export const SPEND_LIMITED = 'spend_limited';

/**
 * A refusal as an error the generation routes can route around and answer
 * honestly: which limit was hit (`bucket`), and when it really resets. The
 * message is safe to show a person and names no provider and no money.
 */
export function spendLimitedError(response, provider, now = Date.now()) {
	const retryAfter = Math.max(1, Math.ceil(Number(response?.headers?.get?.('retry-after'))) || 1);
	return Object.assign(new Error('Generation is at capacity for now.'), {
		code: SPEND_LIMITED,
		status: 429,
		providerStatus: 429,
		provider,
		bucket: response?.headers?.get?.(SPEND_REFUSED_HEADER) || null,
		retryAfter,
		resetAt: new Date(now + retryAfter * 1000).toISOString(),
	});
}

// ── Limits ────────────────────────────────────────────────────────────────────

// An unset or malformed value keeps the default. Zero is a real setting: it
// switches that spending off.
function usd(env, name, fallback) {
	const raw = env[name];
	const n = raw == null || String(raw).trim() === '' ? NaN : Number(raw);
	return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const micro = (dollars) => Math.round(dollars * MICRO);

export function spendLimits(provider, env = process.env) {
	const daily =
		provider === 'replicate'
			? usd(env, 'SPEND_REPLICATE_DAILY_USD', 2)
			: usd(env, 'SPEND_OPENROUTER_DAILY_USD', 1);
	return {
		day: micro(daily),
		hour: micro(daily * Math.min(1, usd(env, 'SPEND_HOURLY_SHARE', 0.34))),
		guests: micro(daily * Math.min(1, usd(env, 'SPEND_GUEST_SHARE', 0.4))),
		user: micro(usd(env, 'SPEND_USER_DAILY_USD', 0.4)),
		guest: micro(usd(env, 'SPEND_GUEST_DAILY_USD', 0.12)),
		network: micro(usd(env, 'SPEND_NETWORK_DAILY_USD', 0.8)),
		background: micro(usd(env, 'SPEND_BACKGROUND_DAILY_USD', 0)),
	};
}

// ── What a call costs ─────────────────────────────────────────────────────────

// Replicate bills GPU time after the fact, so a submit is charged a set price.
// An unlisted model gets the higher default.
const REPLICATE_USD = [
	[/\/flux-schnell$/i, 0.003],
	[/trellis/i, 0.04],
];
const REPLICATE_DEFAULT_USD = 0.1;

// Community models are submitted by bare version hash after their slug 404s.
// replicate.js records which slug a hash came from, so it keeps its price.
const versionSlugs = new Map();
export function noteReplicateVersion(version, slug) {
	if (!version || !slug) return;
	if (versionSlugs.size > 200) versionSlugs.clear();
	versionSlugs.set(String(version), String(slug));
}

function replicateCostUsd(url, body) {
	const inPath = /\/models\/([^/]+\/[^/]+)\/predictions$/.exec(url.pathname)?.[1];
	const version = String(body?.version || '');
	const slug = inPath || versionSlugs.get(version) || version.split(':')[0];
	for (const [re, price] of REPLICATE_USD) if (re.test(slug)) return price;
	return REPLICATE_DEFAULT_USD;
}

// Priced like the dearest chat models when the table does not know the id.
const UNKNOWN_PRICE = [15, 75];
const DEFAULT_MAX_TOKENS = 8_192;
const IMAGE_TOKENS = 2_500;
const FILE_TOKENS = 50_000;
const ADD_ON_USD = 0.05;

const isFreeId = (id) => typeof id === 'string' && id.endsWith(':free');

/**
 * Whether a request asks OpenRouter for something it bills on top of the model,
 * or lets it answer from a model other than the named one. Any of these on a
 * `:free` model turns a free call into a paid one.
 */
export function hasPaidAddOn(body) {
	if (Array.isArray(body?.plugins) && body.plugins.length) return true;
	if (body?.web_search_options) return true;
	if (Array.isArray(body?.models) && body.models.some((m) => !isFreeId(m))) return true;
	if (Array.isArray(body?.tools) && body.tools.some((t) => t?.type !== 'function')) return true;
	return (Array.isArray(body?.messages) ? body.messages : []).some(
		(m) => Array.isArray(m?.content) && m.content.some((p) => p?.type === 'file'),
	);
}

function inputTokens(body) {
	let chars = 0;
	let media = 0;
	const visit = (value) => {
		if (typeof value === 'string') chars += value.length;
		else if (Array.isArray(value)) value.forEach(visit);
		else if (value && typeof value === 'object') {
			if (value.type === 'image_url') media += IMAGE_TOKENS;
			else if (value.type === 'file' || value.type === 'input_audio') media += FILE_TOKENS;
			else Object.values(value).forEach(visit);
		}
	};
	visit(body?.messages ?? body?.prompt ?? body?.input);
	visit(body?.tools);
	return Math.ceil(chars / 3) + media;
}

// The most this call can cost: all of its input plus every output token it may
// write. The real charge replaces it once OpenRouter reports one.
function openrouterCostUsd(body) {
	const free = isFreeId(body?.model);
	const ids = [body?.model, ...(Array.isArray(body?.models) ? body.models : [])].filter((m) => m && !isFreeId(m));
	const prices = ids.map((id) => modelPrice(String(id).replace(/:[a-z]+$/, '')) || UNKNOWN_PRICE);
	const [inPrice, outPrice] = prices.reduce((a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1])], [0, 0]);
	const out = Number(body?.max_tokens ?? body?.max_completion_tokens) || DEFAULT_MAX_TOKENS;
	const choices = Math.max(1, Math.floor(Number(body?.n)) || 1);
	const tokens = (inputTokens(body) * inPrice + out * choices * outPrice) / MICRO;
	return tokens + (free || hasPaidAddOn(body) ? ADD_ON_USD : 0);
}

// ── Which calls are ours to pay for ───────────────────────────────────────────

function platformKeys(provider, env) {
	const keys =
		provider === 'replicate'
			? [env.REPLICATE_API_TOKEN]
			: [env.OPENROUTER_API_KEY, ...String(env.OPENROUTER_FALLBACK_KEYS || '').split(',')];
	return new Set(keys.map((k) => String(k || '').trim()).filter(Boolean));
}

function providerOf(url) {
	if (url.hostname === 'api.replicate.com') {
		return /^\/v1\/(?:.+\/)?(?:predictions|trainings)\/?$/.test(url.pathname) ? 'replicate' : null;
	}
	if (url.hostname === 'openrouter.ai') {
		return /^\/api\/v1\/(?:chat\/completions|completions|responses|messages|embeddings)\/?$/.test(url.pathname)
			? 'openrouter'
			: null;
	}
	return null;
}

// ── Who is asking ─────────────────────────────────────────────────────────────

// One home or phone connection holds a whole IPv6 /64, so counting single
// addresses would hand it billions of allowances.
export function networkOf(ip) {
	const s = String(ip || '').toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
	if (!s.includes(':')) return s || 'unknown';
	const [head, tail] = s.split('::');
	const left = head ? head.split(':') : [];
	const right = tail ? tail.split(':') : [];
	const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
	return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

const callers = new WeakMap(); // request -> Promise<caller>

/**
 * Who the current request belongs to: { kind: 'user'|'guest'|'background', id },
 * plus `network` when the connection behind it is the person's own.
 * An account under a day old counts as a guest, so signing up again and again
 * does not buy a bigger share.
 */
export function identifyCaller() {
	const ctx = requestContext();
	const req = ctx?.req;
	if (!req) return Promise.resolve({ kind: 'background', id: 'no-request' });
	let known = callers.get(req);
	if (!known) {
		known = resolveCaller(ctx, req);
		callers.set(req, known);
	}
	return known;
}

// MCP endpoints: the address belongs to the assistant (Grok, ChatGPT, Claude),
// and everyone using it arrives from the same few.
const ASSISTANT_ROUTE = /^\/api\/(?:v1\/)?(?:[a-z0-9]+-)*mcp(?:[-/]|$)/;

async function resolveCaller(ctx, req) {
	const route = String(ctx.rpcCaller || '');
	if (route.startsWith('/api/cron/') || route === '/api/llm/health') return { kind: 'background', id: route };
	const { clientIp } = await import('./rate-limit.js');
	const network = networkOf(clientIp(req));
	try {
		const { resolveCreator } = await import('./creator-account.js');
		const resolved = await resolveCreator(req);
		const { platform } = resolved;
		const user = resolved.user || (ASSISTANT_ROUTE.test(route) ? await mcpAccount(req, route) : null);
		if (user?.id) {
			const { actingForOf } = await import('./acting-for.js');
			const subject = actingForOf(req);
			const id = subject ? `user:${user.id}|${subject}` : `user:${user.id}`;
			// Our own server calling itself for someone has our address, not theirs.
			const { isSignedSelfCall } = await import('./forge-territory.js');
			const relayed = platform || ASSISTANT_ROUTE.test(route) || isSignedSelfCall(req);
			const kind = (await isNewAccount(user.id)) ? 'guest' : 'user';
			return relayed ? { kind, id } : { kind, id, network };
		}
		if (platform) {
			// A platform job for a person whose account we do not know (a ChatGPT
			// visitor, a one-off buyer) shares one allowance with the others like it.
			return req.headers['x-forge-on-behalf']
				? { kind: 'guest', id: 'on-behalf', shared: true }
				: { kind: 'background', id: route || 'platform-job' };
		}
	} catch (err) {
		console.warn(`[spend-guard] caller lookup failed, counting them as signed out: ${err?.message || err}`);
	}
	return { kind: 'guest', id: `net:${network}`, network };
}

// A connector's OAuth token is issued for the MCP server it connects to
// (https://three.ws/mcp/3d), which the ordinary lookup does not accept. Checked
// against that server's own audience, as the server itself did. Without this,
// everyone using an assistant counted as one signed-out visitor at its address.
async function mcpAccount(req, route) {
	const [{ authenticateBearer, extractBearer }, { acceptedAudiences, mcpResourceFor }] = await Promise.all([
		import('./auth.js'),
		import('./mcp-resources.js'),
	]);
	const token = extractBearer(req);
	if (!token) return null;
	const account = await authenticateBearer(token, { audience: acceptedAudiences(mcpResourceFor(route)) });
	return account?.userId ? { id: account.userId } : null;
}

async function isNewAccount(userId) {
	const { sql } = await import('./db.js');
	const rows = await sql`select created_at from users where id = ${userId} limit 1`;
	const at = rows[0]?.created_at ? new Date(rows[0].created_at).getTime() : NaN;
	return !Number.isFinite(at) || Date.now() - at < DAY_MS;
}

// ── The ledger ────────────────────────────────────────────────────────────────

// Check every bucket, then charge every bucket, in one step, so two requests at
// once cannot both take the last cent. Returns 0, or the 1-based index of the
// bucket that is full.
const RESERVE_LUA = `
local cost = tonumber(ARGV[1])
for i = 1, #KEYS do
	if tonumber(redis.call('GET', KEYS[i]) or '0') + cost > tonumber(ARGV[1 + i]) then return i end
end
for i = 1, #KEYS do
	redis.call('INCRBY', KEYS[i], cost)
	redis.call('EXPIRE', KEYS[i], 93600)
end
return 0`;

// Move already-charged buckets by a signed amount, never below zero.
const ADJUST_LUA = `
for i = 1, #KEYS do
	if redis.call('EXISTS', KEYS[i]) == 1 and redis.call('INCRBY', KEYS[i], ARGV[1]) < 0 then
		redis.call('SET', KEYS[i], '0', 'KEEPTTL')
	end
end
return 0`;

export function createLedger({ redis = getRedis, now = Date.now } = {}) {
	const mem = new Map(); // key -> { used, expires }
	const read = (key) => {
		const e = mem.get(key);
		return e && e.expires > now() ? e.used : 0;
	};
	const add = (key, amount) => {
		if (mem.size > 20_000) for (const [k, e] of mem) if (e.expires <= now()) mem.delete(k);
		mem.set(key, { used: Math.max(0, read(key) + amount), expires: now() + 26 * HOUR_MS });
	};
	return {
		async reserve(buckets, cost) {
			const keys = buckets.map((b) => b.key);
			const client = redis();
			let full = null;
			if (client) {
				try {
					full = Number(await client.eval(RESERVE_LUA, keys, [cost, ...buckets.map((b) => b.limit)].map(String)));
				} catch (err) {
					console.warn(`[spend-guard] redis unavailable, using this server's own count: ${err?.message || err}`);
				}
			}
			if (!Number.isInteger(full)) full = buckets.findIndex((b) => read(b.key) + cost > b.limit) + 1;
			if (full > 0) return buckets[full - 1];
			for (const key of keys) add(key, cost);
			return null;
		},
		async adjust(buckets, delta) {
			if (!delta) return;
			const keys = buckets.map((b) => b.key);
			for (const key of keys) add(key, delta);
			await redis()?.eval(ADJUST_LUA, keys, [String(delta)]).catch(() => {});
		},
		async used(keys) {
			const client = redis();
			if (client) {
				try {
					return (await Promise.all(keys.map((k) => client.get(k)))).map((v) => Number(v) || 0);
				} catch {
					/* fall through to this server's own count */
				}
			}
			return keys.map(read);
		},
	};
}

function keysFor(provider, at) {
	const day = Math.floor(at / DAY_MS);
	return {
		day: `${PREFIX}${provider}:day:${day}`,
		hour: `${PREFIX}${provider}:hour:${Math.floor(at / HOUR_MS)}`,
		guests: `${PREFIX}${provider}:guests:${day}`,
		background: `${PREFIX}${provider}:background:${day}`,
		person: (id) => `${PREFIX}${provider}:person:${day}:${id}`,
		network: (net) => `${PREFIX}${provider}:network:${day}:${net}`,
		same: (id, request) =>
			`${PREFIX}${provider}:same:${Math.floor(at / HOUR_MS)}:${createHash('sha256').update(`${id}\n${request}`).digest('hex').slice(0, 32)}`,
	};
}

function bucketsFor(provider, caller, limits, at, { cost, request }) {
	const keys = keysFor(provider, at);
	const dayEnd = (Math.floor(at / DAY_MS) + 1) * DAY_MS;
	const hourEnd = (Math.floor(at / HOUR_MS) + 1) * HOUR_MS;
	const out = [];
	if (caller.kind === 'background') {
		out.push({ name: 'background', key: keys.background, limit: limits.background, reset: dayEnd });
	} else {
		const limit = caller.kind === 'user' || caller.shared ? limits.user : limits.guest;
		out.push({ name: 'same-request', key: keys.same(caller.id, request), limit: cost * SAME_REQUEST_PER_HOUR, reset: hourEnd });
		out.push({ name: 'person', key: keys.person(caller.id), limit, reset: dayEnd });
		if (caller.network) out.push({ name: 'network', key: keys.network(caller.network), limit: limits.network, reset: dayEnd });
		if (caller.kind === 'guest') out.push({ name: 'guests', key: keys.guests, limit: limits.guests, reset: dayEnd });
	}
	out.push({ name: 'day', key: keys.day, limit: limits.day, reset: dayEnd });
	out.push({ name: 'hour', key: keys.hour, limit: limits.hour, reset: hourEnd });
	return out;
}

// ── The guard ─────────────────────────────────────────────────────────────────

// Worded without "credit", "billing" or "payment": callers read those words as
// "the account is empty" and take the engine away from everyone.
function refusal(provider, bucket, at) {
	const retryAfter = Math.max(1, Math.ceil((bucket.reset - at) / 1000));
	const message = `platform spending limit reached (${bucket.name}); use a free engine`;
	const body = provider === 'replicate' ? { title: 'Spending limit', detail: message } : { error: { code: 503, message } };
	return new Response(JSON.stringify(body), {
		status: provider === 'replicate' ? 429 : 503,
		headers: {
			'content-type': 'application/json',
			'retry-after': String(retryAfter),
			[SPEND_REFUSED_HEADER]: bucket.name,
		},
	});
}

async function defaultAlert(title, detail, signature) {
	const { sendOpsAlert } = await import('./alerts.js');
	await sendOpsAlert(title, detail, { signature, severity: 'warn' });
}

function parseJson(text) {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

/**
 * A fetch that enforces the budgets. Everything is injectable for tests; the
 * server uses the defaults through installSpendGuard().
 */
export function createGuardedFetch({
	baseFetch,
	ledger = createLedger(),
	identify = identifyCaller,
	env = process.env,
	now = Date.now,
	alert = defaultAlert,
} = {}) {
	const alerted = new Set();
	const alertOnce = (signature, title, detail) => {
		if (alerted.has(signature)) return;
		if (alerted.size > 100) alerted.clear();
		alerted.add(signature);
		Promise.resolve(alert(title, detail, signature)).catch(() => {});
	};

	return async function guardedFetch(input, init) {
		const isRequest = typeof Request !== 'undefined' && input instanceof Request;
		const href = isRequest ? input.url : String(input);
		// The cheap test first: this wraps every outbound call the server makes.
		if (!href.includes('api.replicate.com') && !href.includes('openrouter.ai')) return baseFetch(input, init);
		let url;
		try {
			url = new URL(href);
		} catch {
			return baseFetch(input, init);
		}
		const method = String(init?.method || (isRequest ? input.method : 'GET')).toUpperCase();
		const provider = method === 'POST' ? providerOf(url) : null;
		if (!provider) return baseFetch(input, init);

		const headers = new Headers(init?.headers || (isRequest ? input.headers : undefined));
		const key = (headers.get('authorization') || '').replace(/^(?:bearer|token)\s+/i, '').trim();
		if (!platformKeys(provider, env).has(key)) return baseFetch(input, init);

		const text = typeof init?.body === 'string' ? init.body : isRequest && init?.body == null ? await input.clone().text() : null;
		const body = text == null ? null : parseJson(text);

		let costUsd;
		let send = () => baseFetch(input, init);
		if (provider === 'replicate') {
			// The health probe posts an empty input that Replicate rejects unbilled.
			if (body?.input && Object.keys(body.input).length === 0) return send();
			costUsd = replicateCostUsd(url, body);
		} else {
			if (isFreeId(body?.model) && !hasPaidAddOn(body)) return send();
			costUsd = openrouterCostUsd(body);
			if (body && typeof body === 'object') {
				// Ask for the real charge, and bound a reply that named no length.
				const bounded = { ...body, usage: { include: true, ...(body.usage || {}) } };
				if (bounded.messages && bounded.max_tokens == null && bounded.max_completion_tokens == null) {
					bounded.max_tokens = DEFAULT_MAX_TOKENS;
				}
				const next = JSON.stringify(bounded);
				headers.delete('content-length');
				send = () =>
					isRequest
						? baseFetch(new Request(input, { ...init, headers, body: next }))
						: baseFetch(input, { ...init, headers, body: next });
			}
		}

		const at = now();
		const cost = micro(costUsd);
		const limits = spendLimits(provider, env);
		const caller = await identify();
		const buckets = bucketsFor(provider, caller, limits, at, { cost, request: `${url.pathname}\n${text ?? ''}` });
		const day = Math.floor(at / DAY_MS);

		const full = await ledger.reserve(buckets, cost);
		if (full) {
			console.warn(`[spend-guard] ${provider} call refused: ${full.name} limit (${caller.kind}, $${costUsd.toFixed(4)})`);
			if (full.name === 'day') {
				alertOnce(
					`spend-guard:${provider}:full:${day}`,
					`${provider} daily budget is used up`,
					`People are on the free engines until 00:00 UTC. Limit: $${(limits.day / MICRO).toFixed(2)} a day.`,
				);
			}
			return refusal(provider, full, at);
		}
		ledger
			.used([keysFor(provider, at).day])
			.then(([used]) => {
				if (used < limits.day * 0.8) return;
				alertOnce(
					`spend-guard:${provider}:high:${day}`,
					`${provider} has used 80% of today's budget`,
					`$${(used / MICRO).toFixed(2)} of $${(limits.day / MICRO).toFixed(2)}.`,
				);
			})
			.catch(() => {});

		let res;
		try {
			res = await send();
		} catch (err) {
			// A timed-out call may still have run and been billed; any other
			// transport failure never reached the provider.
			if (err?.name !== 'TimeoutError' && err?.name !== 'AbortError') await ledger.adjust(buckets, -cost);
			throw err;
		}
		if (!res.ok) {
			await ledger.adjust(buckets, -cost);
			return res;
		}
		// A repeat is counted per call, so a cheap reply does not buy extra repeats.
		const billed = buckets.filter((b) => b.name !== 'same-request');
		return provider === 'openrouter' ? settleFromBody(res, (usdSpent) => ledger.adjust(billed, micro(usdSpent) - cost)) : res;
	};
}

// Swap the worst-case charge for the reported one when the reply ends. A reply
// that reports none (the reader hung up) keeps the worst case.
function settleFromBody(res, settle) {
	if (!res.body) return res;
	const [theirs, mine] = res.body.tee();
	new Response(mine)
		.text()
		.then(readReportedCost)
		.then((cost) => (cost === null ? null : settle(cost)))
		.catch(() => {});
	return new Response(theirs, { status: res.status, statusText: res.statusText, headers: res.headers });
}

const INSTALLED = Symbol.for('three.ws.spend-guard');

/** Put the guard around the process-wide fetch. Safe to call twice. */
export function installSpendGuard() {
	if (globalThis.fetch?.[INSTALLED]) return;
	const guarded = createGuardedFetch({ baseFetch: globalThis.fetch.bind(globalThis) });
	guarded[INSTALLED] = true;
	globalThis.fetch = guarded;
}

/** Today's spending per provider in dollars, for the admin endpoint. */
export async function spendReport({ ledger = createLedger(), env = process.env, now = Date.now } = {}) {
	const at = now();
	const out = {};
	for (const provider of ['replicate', 'openrouter']) {
		const keys = keysFor(provider, at);
		const limits = spendLimits(provider, env);
		const [day, hour, guests, background] = await ledger.used([keys.day, keys.hour, keys.guests, keys.background]);
		const row = (used, limit) => ({ used_usd: used / MICRO, limit_usd: limit / MICRO });
		out[provider] = {
			today: row(day, limits.day),
			this_hour: row(hour, limits.hour),
			signed_out_and_new_today: row(guests, limits.guests),
			background_today: row(background, limits.background),
			per_person_daily_usd: { signed_in: limits.user / MICRO, signed_out: limits.guest / MICRO },
			per_connection_daily_usd: limits.network / MICRO,
		};
	}
	return { resets_at: new Date((Math.floor(at / DAY_MS) + 1) * DAY_MS).toISOString(), providers: out };
}
