// World tools: what Grok Voice may do to the 3D scene around its avatar on
// /voice/grok/world. One source of truth for the tool schemas (the session
// broker in api/_lib/grok-voice.js sends them to xAI in world mode) and the
// browser dispatcher that runs them when Grok calls one.
//
// Why the browser runs them: placement happens in the visitor's own scene, so
// a server-side remote MCP tool could find a model but never put it in front
// of this visitor. These are realtime function tools (docs.x.ai speech to
// speech, "Custom function tools"): Grok sends
// response.function_call_arguments.done, GrokRealtime hands the call to
// runWorldTool, and the small JSON it returns goes back as the
// function_call_output.
//
// Models come from the free three.ws studio MCP server (/api/mcp-studio):
// search_catalog for ready-made CC0 props (instant), forge_free for a model
// made from words (a minute or more, so make_object answers at once with
// "making" and places the model when it is ready). A failed call returns
// { error: "<plain sentence>" } to the model. Nothing is ever invented: no
// placeholder stands in for a model that did not arrive.
//
// Importable from Node (the broker reads WORLD_TOOL_SCHEMAS): nothing at module
// scope touches the DOM.

export const WORLD_MOODS = Object.freeze(['day', 'sunset', 'night', 'studio']);
export const WORLD_WHERE = Object.freeze(['left', 'right', 'front', 'behind', 'center', 'on_top_of']);
export const WORLD_SIZES = Object.freeze(['small', 'medium', 'large']);

/**
 * What the avatar can do on request, mapped to clips in the shared animation
 * library (public/animations/manifest.json, retargeted onto any rig at load).
 * Looping clips (the dances) play for `seconds` and then settle back to idle;
 * one-shots play once and settle by themselves.
 */
export const WORLD_MOVES = Object.freeze({
	wave: { clip: 'wave' },
	bow: { clip: 'bow' },
	nod: { clip: 'nod' },
	shrug: { clip: 'shrug' },
	think: { clip: 'think' },
	point: { clip: 'point' },
	clap: { clip: 'av-brag-claps' },
	cheer: { clip: 'av-cheering' },
	celebrate: { clip: 'celebrate' },
	flex: { clip: 'av-flexing-arm' },
	jump: { clip: 'av-superhero-jump' },
	backflip: { clip: 'av-back-flip' },
	dance: { clip: 'dance', seconds: 8 },
	shuffle: { clip: 'av-dance-shuffle', seconds: 8 },
	samba: { clip: 'michelle-samba-dance', seconds: 8 },
});
export const WORLD_MOVE_NAMES = Object.freeze(Object.keys(WORLD_MOVES));

/**
 * Server-side tools xAI runs inside the realtime session itself (docs:
 * /developers/model-capabilities/audio/speech-to-speech, "Using tools with Grok
 * Speech to Speech API"): Grok searches X and the web on its own, and the
 * client never sees or answers those calls. That is what lets "build what
 * SpaceX launched today" work: Grok looks it up, then calls the world tools.
 * Image and video understanding stay off, so a search reads text only.
 */
export const WORLD_SERVER_TOOLS = Object.freeze([
	Object.freeze({ type: 'x_search' }),
	Object.freeze({ type: 'web_search' }),
]);

/** Limits the page and the studio enforce for one world session. */
export const WORLD_LIMITS = Object.freeze({
	makesPerSession: 3,
	makesPerDay: 10,
	sessionMinutes: 10,
	maxProps: 12,
});

/** The OAuth client id on the short-lived studio token the broker mints in world mode. */
export const WORLD_CLIENT_ID = 'grok-world';

const whereProps = {
	where: {
		type: 'string',
		enum: [...WORLD_WHERE],
		description: 'Where to put it relative to you, the avatar. Omit to let the scene pick the next free spot. on_top_of needs on_top_of.',
	},
	on_top_of: {
		type: 'string',
		description: 'With where=on_top_of: the prop_id (like "p1") or the name of the object to put it on.',
	},
};

/**
 * Realtime function tools in the documented session.update shape:
 * { type: "function", name, description, parameters }.
 */
export const WORLD_TOOL_SCHEMAS = Object.freeze([
	{
		type: 'function',
		name: 'find_object',
		description:
			'Find a ready-made 3D object in the free three.ws catalog and place it in the scene right away. ' +
			'Always try this first. Returns placed with a prop_id, or no_exact_match with the closest options, or not_found.',
		parameters: {
			type: 'object',
			properties: {
				query: { type: 'string', description: 'Two or three words naming the object, like "wooden table" or "lamp".' },
				catalog_id: { type: 'string', description: 'Place this exact catalog item, from an earlier result\'s alternatives or closest list.' },
				size: { type: 'string', enum: [...WORLD_SIZES], description: 'Only when the user asks for an unusual size.' },
				...whereProps,
			},
			required: ['query'],
		},
	},
	{
		type: 'function',
		name: 'make_object',
		description:
			'Make a brand new 3D model from a description when find_object has nothing close. Takes a minute or more: ' +
			'it returns status making at once, keep talking, and the model appears by itself when it is ready. At most 3 per session.',
		parameters: {
			type: 'object',
			properties: {
				description: { type: 'string', description: 'One object, described visually, like "a glowing crystal dragon".' },
				size: { type: 'string', enum: [...WORLD_SIZES], description: 'How big it should be next to you. Default medium.' },
				...whereProps,
			},
			required: ['description'],
		},
	},
	{
		type: 'function',
		name: 'place_object',
		description: 'Move an object that is already in the scene.',
		parameters: {
			type: 'object',
			properties: {
				object: { type: 'string', description: 'The prop_id (like "p2") or the name of the object to move.' },
				...whereProps,
			},
			required: ['object', 'where'],
		},
	},
	{
		type: 'function',
		name: 'remove_object',
		description: 'Remove one object from the scene, and anything resting on it.',
		parameters: {
			type: 'object',
			properties: { object: { type: 'string', description: 'The prop_id or the name of the object to remove.' } },
			required: ['object'],
		},
	},
	{
		type: 'function',
		name: 'clear_world',
		description: 'Remove every object from the scene.',
		parameters: { type: 'object', properties: {} },
	},
	{
		type: 'function',
		name: 'perform',
		description:
			'Make your own 3D body do something: wave hello, bow, dance, celebrate when something lands, point at what you made. ' +
			'Use it when the person asks, and now and then on your own when it fits the moment.',
		parameters: {
			type: 'object',
			properties: { move: { type: 'string', enum: [...WORLD_MOVE_NAMES] } },
			required: ['move'],
		},
	},
	{
		type: 'function',
		name: 'walk_to',
		description:
			'Walk your 3D body over to an object already in the scene, around anything in the way, and turn to face it. ' +
			'Use it when the person asks you to go to, walk to or stand by something. Takes a few seconds and returns arrived once you are there, ' +
			'or blocked or no_path when you could not get there. target "start" walks back to where you started.',
		parameters: {
			type: 'object',
			properties: {
				target: { type: 'string', description: 'The prop_id (like "p2") or the name of the object to walk to, or "start".' },
			},
			required: ['target'],
		},
	},
	{
		type: 'function',
		name: 'set_lighting',
		description: 'Change the light of the whole scene.',
		parameters: {
			type: 'object',
			properties: { mood: { type: 'string', enum: [...WORLD_MOODS] } },
			required: ['mood'],
		},
	},
]);

export const WORLD_TOOL_NAMES = Object.freeze(WORLD_TOOL_SCHEMAS.map((t) => t.name));

/** Spoken-style guidance appended to the voice persona in world mode. */
export const WORLD_INSTRUCTIONS = [
	'You are also a world builder. You stand in a 3D scene and the person builds it with you by talking: ' +
		'you can find, make, move and remove objects and change the light with your tools.',
	'Keep every reply to one or two short spoken sentences.',
	'For an object, always call find_object first. Only call make_object when find_object returns not_found ' +
		'or no_exact_match and the person still wants that object.',
	'When the match is weak (no_exact_match), name one or two of the closest options and ask which they want.',
	'make_object takes a minute or more. Say you are making it now and keep the conversation going; ' +
		'you will be told when it is ready, and only then say it is there.',
	'Never say an object is in the scene until its tool result says placed. If a tool returns an error, ' +
		'say so plainly in one sentence and offer another way.',
	'Refer to objects by name, not by prop_id.',
	'You can use your body with perform: wave when you say hello, celebrate when a made object arrives, dance when asked. If perform says reduced motion, stop using it.',
	'You can walk: when the person asks you to go over to an object, call walk_to and only say you are there once it returns arrived. ' +
		'The person can also press Walk and walk you through the scene themselves. Wherever you stand, new objects still go around the spot where you started.',
	'When the person asks about something current or real (news, a launch, a trending post, a place, a product), ' +
		'look it up with x_search or web_search first, say in one sentence what you found, then build a scene for it from objects.',
].join('\n');

const CATALOG_TIMEOUT_MS = 6_000;
const FORGE_START_TIMEOUT_MS = 120_000;
const JOB_DEADLINE_MS = 6 * 60_000;
const POLL_MIN_MS = 4_000;
const POLL_MAX_MS = 20_000;
const POLL_DEFAULT_MS = 8_000;
const MAX_TRIES_PER_FIND = 3;
// PropStage codes for a model that could not be loaded or shown (src/world/prop-stage.js).
const RETRY_NEXT_MATCH = new Set(['load_failed', 'empty_model', 'bad_url']);
// What the studio itself tells callers: a model is usually ready 1 to 3 minutes
// after the call (api/_mcp-studio/tool-facts.js); draft is the fastest tier.
const DRAFT_ETA_S = 90;

const WHERE_TO_SLOT = { left: 'left', right: 'right', front: 'front', behind: 'behind', center: 'front' };

/** A tool failure whose message is safe to hand to the model and the feed. */
export class WorldToolError extends Error {
	constructor(message, code = 'tool_error') {
		super(message);
		this.code = code;
	}
}

// ── studio MCP client ──────────────────────────────────────────────────────

/**
 * Parse a Streamable HTTP MCP answer: plain JSON, or an SSE body whose
 * `data:` line holds the JSON-RPC message.
 */
export function parseMcpBody(text) {
	const raw = String(text || '').trim();
	if (!raw) throw new WorldToolError('The studio answered with an empty body.', 'mcp_empty');
	if (raw.startsWith('{') || raw.startsWith('[')) return JSON.parse(raw);
	const lines = raw.split(/\r?\n/).filter((l) => l.startsWith('data:'));
	for (let i = lines.length - 1; i >= 0; i--) {
		const payload = lines[i].slice(5).trim();
		if (!payload) continue;
		try {
			const msg = JSON.parse(payload);
			if (msg && (msg.result || msg.error)) return msg;
		} catch {}
	}
	throw new WorldToolError('The studio answered in a format this page cannot read.', 'mcp_unreadable');
}

/**
 * Minimal JSON-RPC client for the same-origin studio MCP server. `token` is
 * the broker's short-lived studio token; it is only ever sent to `url`, which
 * must be on this page's own origin.
 */
export class StudioMcpClient {
	constructor({ url = '/api/mcp-studio', token = null, fetchImpl = null, origin = globalThis.location?.origin } = {}) {
		this.url = url;
		this.token = token;
		this._fetch = fetchImpl || ((...a) => fetch(...a));
		this._origin = origin || null;
		this._id = 0;
	}

	get signedIn() {
		return Boolean(this.token);
	}

	/** Call one tool; resolves its structuredContent (with `_text` holding the text part). */
	async call(name, args, { timeoutMs = CATALOG_TIMEOUT_MS, signal } = {}) {
		const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
		if (this.token && this._sameOrigin()) headers.authorization = `Bearer ${this.token}`;
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
		const onAbort = () => ctl.abort(signal.reason);
		signal?.addEventListener('abort', onAbort, { once: true });
		let res;
		let text;
		try {
			res = await this._fetch(this.url, {
				method: 'POST',
				headers,
				credentials: 'omit',
				body: JSON.stringify({ jsonrpc: '2.0', id: ++this._id, method: 'tools/call', params: { name, arguments: args } }),
				signal: ctl.signal,
			});
			text = await res.text();
		} catch (err) {
			if (signal?.aborted) throw err;
			if (ctl.signal.aborted) throw new WorldToolError(`The three.ws studio did not answer within ${Math.round(timeoutMs / 1000)} seconds.`, 'timeout');
			throw new WorldToolError('The three.ws studio could not be reached.', 'network');
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener('abort', onAbort);
		}
		if (res.status === 401) throw new WorldToolError('The studio sign-in for this session expired. Start a new conversation.', 'unauthorized');
		if (res.status === 429) throw new WorldToolError('The studio is rate limiting this visitor right now. Try again in a minute.', 'rate_limited');
		if (!res.ok) throw new WorldToolError(`The three.ws studio answered HTTP ${res.status}.`, 'http_error');
		let msg;
		try {
			msg = parseMcpBody(text);
		} catch (err) {
			throw err instanceof WorldToolError ? err : new WorldToolError('The studio answered with unreadable JSON.', 'mcp_unreadable');
		}
		if (msg.error) {
			throw new WorldToolError(String(msg.error.message || 'The studio refused the call.').slice(0, 400), msg.error.data?.reason || 'mcp_error');
		}
		const result = msg.result || {};
		const sc = result.structuredContent && typeof result.structuredContent === 'object' ? { ...result.structuredContent } : {};
		sc._text = (result.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join('\n');
		if (result.isError && !sc.error) sc.error = true;
		return sc;
	}

	_sameOrigin() {
		if (!this._origin) return true;
		try {
			return new URL(this.url, this._origin).origin === this._origin;
		} catch {
			return false;
		}
	}
}

// ── dispatcher ─────────────────────────────────────────────────────────────

/**
 * Create the world-tool runner for one session.
 *
 * @param {object} o
 * @param {object} o.stage      the <agent-3d> element (addProp, moveProp, removeProp, clearProps, getProps, setLighting, performClip, walkTo)
 * @param {StudioMcpClient} o.mcp
 * @param {(a: object) => void} [o.onActivity]   feed updates: { id, tool, title, status, detail, credit, ms }
 * @param {(e: object) => void} [o.onMakeDone]   a background make finished: { ok, makeId, propId, title, where, message }
 * @param {number} [o.makesPerSession]
 */
export function createWorldTools({ stage, mcp, onActivity = () => {}, onMakeDone = () => {}, makesPerSession = WORLD_LIMITS.makesPerSession, now = () => Date.now(), sleep = defaultSleep } = {}) {
	const state = { makes: 0, makeSeq: 0, activitySeq: 0, jobs: new Map(), closed: false };
	const abort = new AbortController();

	const activity = (a) => {
		try {
			onActivity({ at: now(), ...a });
		} catch {}
	};

	async function run(name, rawArgs) {
		const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
		const id = `a${++state.activitySeq}`;
		const t0 = now();
		try {
			switch (name) {
				case 'find_object':
					return await findObject(args, id, t0);
				case 'make_object':
					return await makeObject(args, id, t0);
				case 'place_object':
					return placeObject(args, id, t0);
				case 'remove_object':
					return removeObject(args, id, t0);
				case 'clear_world':
					return clearWorld(id, t0);
				case 'set_lighting':
					return await setLighting(args, id, t0);
				case 'perform':
					return await perform(args, id, t0);
				case 'walk_to':
					return await walkTo(args, id, t0);
				default:
					return { error: `There is no tool called ${name}.` };
			}
		} catch (err) {
			const message = err instanceof WorldToolError || err?.code ? String(err.message) : 'Something went wrong running that tool.';
			activity({ id, tool: name, title: titleFor(name, args), status: 'failed', detail: message, ms: now() - t0 });
			return { error: message };
		}
	}

	function titleFor(name, args) {
		if (name === 'find_object') return clean(args.query) || 'an object';
		if (name === 'make_object') return clean(args.description) || 'a model';
		if (name === 'set_lighting') return `${clean(args.mood) || 'new'} lighting`;
		if (name === 'clear_world') return 'everything';
		if (name === 'perform') return clean(args.move) || 'a move';
		if (name === 'walk_to') return clean(args.target) || 'an object';
		return clean(args.object) || 'an object';
	}

	function placement(args) {
		const where = WORLD_WHERE.includes(args.where) ? args.where : null;
		if (where === 'on_top_of') {
			const target = stageFind(args.on_top_of);
			if (!target) throw new WorldToolError(`There is nothing called "${clean(args.on_top_of) || '?'}" in the scene to put it on.`, 'bad_target');
			return { onTopOf: target.id, where: `on top of ${target.title}` };
		}
		if (where) return { slot: WHERE_TO_SLOT[where], where };
		return { where: 'next to you' };
	}

	function stageFind(ref) {
		const q = clean(ref);
		if (!q) return null;
		const props = stage.getProps();
		return props.find((p) => p.id === q) || [...props].reverse().find((p) => p.title.toLowerCase() === q.toLowerCase()) || [...props].reverse().find((p) => p.title.toLowerCase().includes(q.toLowerCase())) || null;
	}

	function propRecord(id, fallbackTitle) {
		return stage.getProps().find((p) => p.id === id) || { id, title: fallbackTitle };
	}

	function worldSummary() {
		return stage.getProps().map((p) => ({ prop_id: p.id, name: p.title }));
	}

	async function findObject(args, id, t0) {
		const query = clean(args.query).slice(0, 80);
		if (!query && !args.catalog_id) return { error: 'Say what to look for.' };
		const place = placement(args);
		activity({ id, tool: 'find_object', title: query || String(args.catalog_id), status: 'finding' });
		let items;
		let relaxed = false;
		if (args.catalog_id) {
			const item = await mcp.call('get_catalog_item', { id: clean(args.catalog_id).slice(0, 200) }, { timeoutMs: CATALOG_TIMEOUT_MS, signal: abort.signal });
			// The model link sits beside the record, not inside it.
			const it = { ...(item.item || {}), glb_url: item.glb_url || item.item?.glb_url || item.item?.url };
			if (item.error || !it.glb_url) throw new WorldToolError(`The catalog has no item ${clean(args.catalog_id)}.`, 'not_found');
			items = [it];
		} else {
			const found = await mcp.call('search_catalog', { q: query, kind: 'object', limit: 5 }, { timeoutMs: CATALOG_TIMEOUT_MS, signal: abort.signal });
			if (found.error) throw new WorldToolError(found.message || 'The catalog search failed.', 'search_failed');
			items = (found.items || []).filter((i) => i && (i.glb_url || i.url));
			relaxed = Boolean(found.relaxed);
		}
		if (!items.length) {
			activity({ id, tool: 'find_object', title: query, status: 'not found', ms: now() - t0 });
			return { status: 'not_found', query, hint: 'Nothing ready-made matches. Offer to make it with make_object.' };
		}
		if (relaxed) {
			const closest = items.slice(0, 3).map((i) => ({ catalog_id: i.id, name: i.title }));
			activity({ id, tool: 'find_object', title: query, status: 'no exact match', detail: closest.map((c) => c.name).join(', '), ms: now() - t0 });
			return { status: 'no_exact_match', query, closest, hint: 'Offer these, or make_object for exactly what they asked.' };
		}
		const failures = [];
		for (const item of items.slice(0, MAX_TRIES_PER_FIND)) {
			const url = item.glb_url || item.url;
			try {
				const propId = await stage.addProp(url, {
					title: item.title || query,
					slot: place.slot || null,
					onTopOf: place.onTopOf || null,
					size: WORLD_SIZES.includes(args.size) ? args.size : null,
					license: item.license || null,
					source: 'catalog',
					meta: { catalog_id: item.id || null, size: WORLD_SIZES.includes(args.size) ? args.size : null },
				});
				const rec = propRecord(propId, item.title || query);
				const credit = creditFor(item);
				activity({ id, tool: 'find_object', title: rec.title, status: 'placed', credit, ms: now() - t0, propId: rec.id });
				const alternatives = items.filter((i) => i !== item).slice(0, 3).map((i) => ({ catalog_id: i.id, name: i.title }));
				return { status: 'placed', prop_id: rec.id, name: rec.title, where: place.where, license: item.license || null, alternatives, world: worldSummary() };
			} catch (err) {
				// Only a model that would not load is worth swapping for the next
				// match; anything else (a full scene, a missing support, a bug)
				// would fail the same way again, or worse, after placing.
				if (!RETRY_NEXT_MATCH.has(err?.code)) {
					if (err?.code) throw new WorldToolError(err.message, err.code);
					throw err;
				}
				failures.push(`${item.title}: ${err?.message || err}`);
			}
		}
		throw new WorldToolError(`None of the matching models would load. ${failures[0] || ''}`.trim(), 'load_failed');
	}

	async function makeObject(args, id, t0) {
		const description = clean(args.description).slice(0, 400);
		if (description.length < 3) return { error: 'Describe the object in a few words.' };
		if (!mcp.signedIn) {
			throw new WorldToolError('Making a new model needs a three.ws account signed in on this page, and this session does not have one. Offer a ready-made object with find_object instead.', 'sign_in_required');
		}
		if (state.makes >= makesPerSession) {
			throw new WorldToolError(`This session already made ${makesPerSession} models, the most one session can. Use find_object for ready-made objects.`, 'make_limit');
		}
		if (stage.getProps().length >= WORLD_LIMITS.maxProps) {
			throw new WorldToolError(`The scene already holds ${WORLD_LIMITS.maxProps} objects. Remove one first.`, 'limit');
		}
		const place = placement(args);
		state.makes++;
		const makeId = `m${++state.makeSeq}`;
		activity({ id, tool: 'make_object', title: description, status: 'making', etaS: DRAFT_ETA_S, makeId });
		const job = { makeId, activityId: id, description, args, place, started: t0 };
		state.jobs.set(makeId, job);
		job.promise = runMake(job).finally(() => state.jobs.delete(makeId));
		return { status: 'making', make_id: makeId, description, eta_s: DRAFT_ETA_S, where: place.where, makes_left: makesPerSession - state.makes };
	}

	// The background half of make_object: start the generation, poll it, place
	// it. One retry on a failed generation, then an honest failure.
	async function runMake(job) {
		let lastError = null;
		for (let attempt = 1; attempt <= 2 && !state.closed; attempt++) {
			try {
				const glbUrl = await generate(job, attempt);
				if (state.closed) return;
				const propId = await stage.addProp(glbUrl, {
					title: job.description,
					slot: job.place.slot || null,
					onTopOf: job.place.onTopOf && stage.getProps().some((p) => p.id === job.place.onTopOf) ? job.place.onTopOf : null,
					size: WORLD_SIZES.includes(job.args.size) ? job.args.size : 'medium',
					license: null,
					source: 'forge',
					meta: { size: WORLD_SIZES.includes(job.args.size) ? job.args.size : 'medium', make_id: job.makeId },
				});
				const rec = propRecord(propId, job.description);
				activity({ id: job.activityId, tool: 'make_object', title: job.description, status: 'placed', credit: 'Made for you by three.ws Forge', ms: now() - job.started, propId: rec.id });
				onMakeDone({ ok: true, makeId: job.makeId, propId: rec.id, title: rec.title, where: job.place.where, ms: now() - job.started });
				return;
			} catch (err) {
				if (state.closed || err?.name === 'AbortError') return;
				lastError = err;
				if (err?.code === 'refused' || err?.code === 'sign_in_required' || err?.code === 'rate_limited' || err?.code === 'limit' || err?.code === 'unauthorized') break;
				if (attempt === 1) activity({ id: job.activityId, tool: 'make_object', title: job.description, status: 'retrying', detail: String(err?.message || err) });
			}
		}
		if (state.closed) return;
		const message = lastError instanceof WorldToolError || lastError?.code ? String(lastError.message) : 'The model could not be made.';
		activity({ id: job.activityId, tool: 'make_object', title: job.description, status: 'failed', detail: message, ms: now() - job.started });
		onMakeDone({ ok: false, makeId: job.makeId, title: job.description, message, ms: now() - job.started });
	}

	async function generate(job, attempt) {
		// One key per attempt: asking again with it keeps a place in line and
		// never starts (or charges) a second generation.
		const key = `grok-world-${job.makeId}-${attempt}-${job.started}`;
		const start = () => mcp.call('forge_free', { prompt: job.description, tier: 'draft', idempotency_key: key }, { timeoutMs: FORGE_START_TIMEOUT_MS, signal: abort.signal });
		let sc = await start();
		const deadline = now() + JOB_DEADLINE_MS;
		for (;;) {
			if (now() > deadline) throw new WorldToolError('The model took too long to make.', 'timeout');
			const jobId = sc.job_id || sc.jobId;
			// Only the status check failed; the job keeps running. Check it again.
			if (sc.status === 'unknown' && sc.retryable && jobId) {
				await sleep(pollDelay(sc), abort.signal);
				if (state.closed) throw abortError();
				sc = await mcp.call('check_job', { job_id: jobId }, { timeoutMs: 30_000, signal: abort.signal });
				continue;
			}
			// A place held in the image waiting line: the same request keeps it.
			if (sc.reason === 'busy' && sc.queued) {
				activity({ id: job.activityId, tool: 'make_object', title: job.description, status: 'making', detail: Number.isFinite(sc.position) ? `Number ${sc.position} in line` : 'Waiting in line' });
				await sleep(pollDelay(sc), abort.signal);
				if (state.closed) throw abortError();
				sc = await start();
				continue;
			}
			if (sc.error || sc.status === 'failed') {
				// safety_blocked: forge's own prompt check refused it (api/_mcp-studio/tools.js).
				const code = sc.code === 'safety_blocked' ? 'refused' : sc.reason || sc.code || 'generation_failed';
				throw new WorldToolError(firstSentence(sc.message || sc._text) || 'The model could not be made.', code);
			}
			if (sc.status === 'done' && sc.glb_url) return sc.glb_url;
			if (!jobId) throw new WorldToolError('The studio started the model but gave no job to follow.', 'no_job');
			activity({ id: job.activityId, tool: 'make_object', title: job.description, status: 'making', progress: typeof sc.progress === 'number' ? sc.progress : null, etaS: Number.isFinite(sc.eta_seconds) ? sc.eta_seconds : null });
			await sleep(pollDelay(sc), abort.signal);
			if (state.closed) throw abortError();
			sc = await mcp.call('check_job', { job_id: jobId }, { timeoutMs: 30_000, signal: abort.signal });
		}
	}

	function placeObject(args, id, t0) {
		const target = stageFind(args.object);
		if (!target) throw new WorldToolError(`There is nothing called "${clean(args.object) || '?'}" in the scene.`, 'not_found');
		const place = placement(args);
		const rec = stage.moveProp(target.id, place.onTopOf ? { onTopOf: place.onTopOf } : { slot: place.slot || null });
		activity({ id, tool: 'place_object', title: rec.title, status: 'moved', detail: place.where, ms: now() - t0 });
		return { status: 'moved', prop_id: rec.id, name: rec.title, where: place.where };
	}

	function removeObject(args, id, t0) {
		const target = stageFind(args.object);
		if (!target) throw new WorldToolError(`There is nothing called "${clean(args.object) || '?'}" in the scene.`, 'not_found');
		const removed = stage.removeProp(target.id) || [];
		activity({ id, tool: 'remove_object', title: target.title, status: 'removed', ms: now() - t0 });
		return { status: 'removed', removed: removed.length, name: target.title, world: worldSummary() };
	}

	function clearWorld(id, t0) {
		const n = stage.clearProps();
		activity({ id, tool: 'clear_world', title: 'everything', status: 'cleared', detail: `${n} removed`, ms: now() - t0 });
		return { status: 'cleared', removed: n };
	}

	async function setLighting(args, id, t0) {
		const mood = clean(args.mood).toLowerCase();
		if (!WORLD_MOODS.includes(mood)) return { error: `The lighting can be ${WORLD_MOODS.join(', ')}.` };
		await stage.setLighting(mood);
		activity({ id, tool: 'set_lighting', title: `${mood} lighting`, status: 'set', ms: now() - t0 });
		return { status: 'set', mood };
	}

	async function perform(args, id, t0) {
		const move = clean(args.move).toLowerCase();
		const spec = Object.hasOwn(WORLD_MOVES, move) ? WORLD_MOVES[move] : null;
		if (!spec) return { error: `The moves are ${WORLD_MOVE_NAMES.join(', ')}.` };
		if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
			return { error: 'This visitor asked their device for reduced motion, so the avatar stays still. Say so if they asked for a move.' };
		}
		const ok = await stage.performClip(spec.clip, { seconds: spec.seconds || null });
		if (!ok) {
			activity({ id, tool: 'perform', title: move, status: 'failed', detail: 'This avatar cannot play that move.', ms: now() - t0 });
			return { error: `This avatar's body cannot do the ${move} move. Try another one.` };
		}
		activity({ id, tool: 'perform', title: move, status: 'done', ms: now() - t0 });
		return { status: 'doing', move };
	}

	async function walkTo(args, id, t0) {
		const ref = clean(args.target);
		if (!ref) return { error: 'Say which object to walk to.' };
		if (typeof stage.walkTo !== 'function') throw new WorldToolError('This avatar cannot walk on this page.', 'unsupported');
		const home = /^(start|home|where you started|the start)$/i.test(ref);
		const target = home ? null : stageFind(ref);
		if (!home && !target) throw new WorldToolError(`There is nothing called "${ref}" in the scene to walk to.`, 'not_found');
		const title = home ? 'where it started' : target.title;
		activity({ id, tool: 'walk_to', title, status: 'walking' });
		const r = (await stage.walkTo(home ? 'start' : target.id)) || {};
		const name = home ? 'start' : target.title;
		if (r.status === 'arrived') {
			activity({ id, tool: 'walk_to', title, status: 'arrived', ms: now() - t0 });
			return { status: 'arrived', name, ...(home ? {} : { prop_id: target.id }), distance_m: r.distance_m ?? null };
		}
		if (r.status === 'cancelled') {
			const why = r.reason === 'took_over' ? 'The person took over and walked the avatar themselves.' : r.reason === 'replaced' ? 'A newer walk replaced this one.' : 'The walk was stopped.';
			activity({ id, tool: 'walk_to', title, status: 'stopped', detail: why, ms: now() - t0 });
			return { status: 'stopped', name, message: `${why} Do not say you arrived.` };
		}
		if (r.status === 'blocked' || r.status === 'no_path') {
			const message = r.status === 'blocked' ? `Something is in the way of the ${name}.` : `There is no clear way to the ${name} from here.`;
			activity({ id, tool: 'walk_to', title, status: 'blocked', detail: message, ms: now() - t0 });
			return { status: r.status, name, message: `${message} Say so in one short sentence.` };
		}
		throw new WorldToolError(`The ${name} is no longer in the scene.`, 'not_found');
	}

	return {
		run,
		get makesUsed() {
			return state.makes;
		},
		get pendingMakes() {
			return state.jobs.size;
		},
		/** Stop polling and drop any make still running (session ended). */
		dispose() {
			if (state.closed) return;
			state.closed = true;
			for (const job of state.jobs.values()) {
				activity({ id: job.activityId, tool: 'make_object', title: job.description, status: 'stopped', detail: 'The conversation ended before the model was ready.', ms: now() - job.started });
			}
			abort.abort();
		},
	};
}

/** One-shot convenience: run a single tool against a context made by createWorldTools. */
export function runWorldTool(name, args, ctx) {
	return ctx.run(name, args);
}

function creditFor(item) {
	const license = item.license ? String(item.license) : null;
	const src = /polyhaven/i.test(String(item.glb_url || item.url || '')) ? 'Poly Haven' : null;
	return [item.title, license, src ? `by ${src}` : null, 'via the three.ws catalog'].filter(Boolean).join(' · ');
}

function pollDelay(sc) {
	const hinted = Number(sc.poll_after_s || sc.retry_after_s || sc.retry_after || 0) * 1000;
	const ms = hinted > 0 ? hinted : POLL_DEFAULT_MS;
	return Math.max(POLL_MIN_MS, Math.min(POLL_MAX_MS, ms));
}

function firstSentence(text) {
	const s = String(text || '').trim();
	if (!s) return '';
	const m = s.match(/^[\s\S]*?[.!?](\s|$)/);
	return (m ? m[0] : s).trim().slice(0, 300);
}

function clean(v) {
	return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function abortError() {
	const e = new Error('aborted');
	e.name = 'AbortError';
	return e;
}

function defaultSleep(ms, signal) {
	return new Promise((resolve, reject) => {
		const t = setTimeout(resolve, ms);
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout(t);
				reject(abortError());
			},
			{ once: true },
		);
	});
}
