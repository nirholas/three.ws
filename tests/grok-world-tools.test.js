/**
 * World tools (src/voice/world-tools.js): the browser half of Grok Voice's
 * world builder. Every studio answer here is a real response recorded from
 * https://three.ws/api/mcp-studio on 2026-12-18 (tests/fixtures/grok-world):
 * catalog searches, a catalog item, forge_free signed out, a draft forge_free
 * that went pending, and check_job pending then failed (production Forge could
 * not start either recorded job). The one finished-job answer is assembled by
 * the studio's own exported builders (assetLinks, jobFields), because no job
 * finished on the day of recording.
 *
 * The stage is the element contract (addProp, getProps, moveProp, removeProp,
 * clearProps, setLighting) held in memory; PropStage itself is covered by
 * tests/grok-world-props.test.js.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { assetLinks } from '../api/_mcp-studio/asset-links.js';
import { jobFields } from '../api/_mcp-studio/jobs.js';
import {
	StudioMcpClient,
	WORLD_INSTRUCTIONS,
	WORLD_LIMITS,
	WORLD_MOVES,
	WORLD_MOVE_NAMES,
	WORLD_SERVER_TOOLS,
	WORLD_TOOL_NAMES,
	WORLD_TOOL_SCHEMAS,
	createWorldTools,
	parseMcpBody,
	runWorldTool,
} from '../src/voice/world-tools.js';

const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/grok-world/${name}`, import.meta.url), 'utf8')).body;
const SEARCH = {
	'wooden table': fx('mcp-search-wooden-table.json'),
	'crystal dragon': fx('mcp-search-crystal-dragon.json'),
	dragon: fx('mcp-search-dragon.json'),
};
const ITEM = fx('mcp-get-catalog-item.json');
const FORGE_SIGNED_OUT = fx('mcp-forge-free-signed-out.json');
const FORGE_PENDING = fx('mcp-forge-free-draft-pending.json');
const JOB_PENDING = fx('mcp-check-job-pending.json');
const JOB_FAILED = fx('mcp-check-job-failed.json');
const DONE_GLB = 'https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/forge/grok-world-dragon.glb';
const JOB_DONE = {
	jsonrpc: '2.0',
	id: 1,
	result: {
		content: [{ type: 'text', text: 'Your model is ready.' }],
		structuredContent: {
			...assetLinks({ base: 'https://three.ws', glbUrl: DONE_GLB, kind: 'model', title: 'a glowing crystal dragon' }),
			...jobFields({ status: 'done' }),
			job_id: JOB_PENDING.result.structuredContent.job_id,
		},
	},
};

function memoryStage({ failUrls = [] } = {}) {
	const props = [];
	let seq = 0;
	return {
		props,
		lighting: [],
		addProp: vi.fn(async (url, opts) => {
			if (failUrls.includes(url)) {
				const e = new Error(`The model could not be downloaded from ${new URL(url).host}: the host refused the request or does not allow cross-origin loading.`);
				e.code = 'load_failed';
				throw e;
			}
			const id = `p${++seq}`;
			props.push({ id, title: opts.title, url, slot: opts.slot || 'right', onTopOf: opts.onTopOf || null, license: opts.license, source: opts.source, meta: opts.meta });
			return id;
		}),
		getProps() {
			return props.map((p) => ({ ...p }));
		},
		moveProp: vi.fn((id, where) => {
			const p = props.find((x) => x.id === id);
			Object.assign(p, where.onTopOf ? { onTopOf: where.onTopOf, slot: null } : { slot: where.slot, onTopOf: null });
			return { ...p };
		}),
		removeProp: vi.fn((id) => {
			const i = props.findIndex((p) => p.id === id);
			if (i < 0) return [];
			props.splice(i, 1);
			return [id];
		}),
		clearProps: vi.fn(() => props.splice(0).length),
		setLighting: vi.fn(async function (mood) {
			this.lighting.push(mood);
		}),
		moves: [],
		// The element answers false when the rig cannot take the clip.
		performClip: vi.fn(async function (clip, opts) {
			if (clip === 'av-back-flip') return false;
			this.moves.push([clip, opts]);
			return true;
		}),
		// The element's walkTo(): the next answer queued by a test, else arrived.
		walks: [],
		walkAnswers: [],
		walkTo: vi.fn(async function (target) {
			this.walks.push(target);
			return this.walkAnswers.shift() || { status: 'arrived', distance_m: 2.4, ms: 1900 };
		}),
	};
}

/** A fetch that answers each studio tool from the recorded responses. */
function studioFetch(answers) {
	const calls = [];
	const impl = vi.fn(async (url, init) => {
		const body = JSON.parse(init.body);
		calls.push({ url, init, name: body.params.name, args: body.params.arguments });
		const a = answers[body.params.name];
		const next = typeof a === 'function' ? a(body.params.arguments, calls) : a;
		if (next instanceof Error) throw next;
		const text = typeof next === 'string' ? next : JSON.stringify({ ...next, id: body.id });
		return new Response(text, { status: 200, headers: { 'content-type': 'application/json' } });
	});
	impl.calls = calls;
	return impl;
}

function setup({ answers, token = null, failUrls, makesPerSession } = {}) {
	const stage = memoryStage({ failUrls });
	const fetchImpl = studioFetch(answers || {});
	const mcp = new StudioMcpClient({ url: '/api/mcp-studio', token, fetchImpl, origin: 'https://three.ws' });
	const activity = [];
	const done = [];
	const tools = createWorldTools({ stage, mcp, onActivity: (a) => activity.push(a), onMakeDone: (e) => done.push(e), sleep: async () => {}, ...(makesPerSession ? { makesPerSession } : {}) });
	return { stage, fetchImpl, mcp, activity, done, tools };
}

const waitFor = async (cond, tries = 200) => {
	for (let i = 0; i < tries && !cond(); i++) await new Promise((r) => setTimeout(r, 0));
	expect(cond()).toBe(true);
};

describe('schemas', () => {
	it('declares the eight world tools as documented realtime function tools', () => {
		expect(WORLD_TOOL_NAMES).toEqual(['find_object', 'make_object', 'place_object', 'remove_object', 'clear_world', 'perform', 'walk_to', 'set_lighting']);
		for (const t of WORLD_TOOL_SCHEMAS) {
			expect(Object.keys(t).sort()).toEqual(['description', 'name', 'parameters', 'type']);
			expect(t.type).toBe('function');
			expect(t.parameters.type).toBe('object');
		}
		expect(WORLD_TOOL_SCHEMAS.find((t) => t.name === 'set_lighting').parameters.properties.mood.enum).toEqual(['day', 'sunset', 'night', 'studio']);
		expect(WORLD_TOOL_SCHEMAS.find((t) => t.name === 'walk_to').parameters).toMatchObject({ required: ['target'], properties: { target: { type: 'string' } } });
	});

	it('tells the voice to say it arrived only once walk_to says so', () => {
		expect(WORLD_INSTRUCTIONS).toMatch(/call walk_to and only say you are there once it returns arrived/);
		expect(WORLD_INSTRUCTIONS).toMatch(/new objects still go around the spot where you started/);
	});

	it('tells the voice to search before making, to keep talking while it makes, and never to claim a model early', () => {
		expect(WORLD_INSTRUCTIONS).toMatch(/always call find_object first/i);
		expect(WORLD_INSTRUCTIONS).toMatch(/keep the conversation going/i);
		expect(WORLD_INSTRUCTIONS).toMatch(/never say an object is in the scene until its tool result says placed/i);
		expect(WORLD_INSTRUCTIONS).toMatch(/one or two short spoken sentences/i);
	});

	it('asks xAI for its own X and web search, text only, and tells Grok to look things up before building them', () => {
		expect(WORLD_SERVER_TOOLS).toEqual([{ type: 'x_search' }, { type: 'web_search' }]);
		expect(WORLD_INSTRUCTIONS).toMatch(/x_search or web_search first/);
	});

	it('maps every move to a clip that exists in the shared animation library', () => {
		const manifest = JSON.parse(readFileSync(new URL('../public/animations/manifest.json', import.meta.url), 'utf8'));
		const clips = new Map(manifest.map((d) => [d.name, d]));
		for (const [move, spec] of Object.entries(WORLD_MOVES)) {
			expect(clips.has(spec.clip), `${move} -> ${spec.clip}`).toBe(true);
			// A timed move is a looping clip; a one-shot settles by itself.
			expect(Boolean(spec.seconds), move).toBe(clips.get(spec.clip).loop !== false);
		}
		expect(WORLD_TOOL_SCHEMAS.find((t) => t.name === 'perform').parameters.properties.move.enum).toEqual(WORLD_MOVE_NAMES);
	});
});

describe('parseMcpBody', () => {
	it('reads plain JSON and the data line of an SSE answer', () => {
		expect(parseMcpBody(JSON.stringify(SEARCH.dragon)).result.structuredContent.matched).toBe(0);
		const sse = `event: message\ndata: ${JSON.stringify(SEARCH.dragon)}\n\n`;
		expect(parseMcpBody(sse).result.structuredContent.matched).toBe(0);
	});

	it('refuses a body it cannot read with a plain sentence', () => {
		expect(() => parseMcpBody('<html>502</html>')).toThrow(/cannot read/);
	});
});

describe('find_object', () => {
	it('places the best catalog match at once and returns a small result with alternatives', async () => {
		const { tools, stage, activity, fetchImpl } = setup({ answers: { search_catalog: SEARCH['wooden table'] } });
		const out = await tools.run('find_object', { query: 'wooden table' });
		expect(fetchImpl.calls[0]).toMatchObject({ url: '/api/mcp-studio', name: 'search_catalog', args: { q: 'wooden table', kind: 'object', limit: 5 } });
		expect(out).toEqual({
			status: 'placed',
			prop_id: 'p1',
			name: 'Painted Wooden Table',
			where: 'next to you',
			license: 'CC0',
			alternatives: [
				{ catalog_id: 'object:round_wooden_table_01', name: 'Round Wooden Table 01' },
				{ catalog_id: 'object:round_wooden_table_02', name: 'Round Wooden Table 02' },
				{ catalog_id: 'object:small_wooden_table_01', name: 'Small Wooden Table 01' },
			],
			world: [{ prop_id: 'p1', name: 'Painted Wooden Table' }],
		});
		expect(stage.addProp.mock.calls[0][0]).toBe('https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/objects/polyhaven/glb/painted_wooden_table.glb');
		expect(stage.addProp.mock.calls[0][1]).toMatchObject({ title: 'Painted Wooden Table', license: 'CC0', source: 'catalog', meta: { catalog_id: 'object:painted_wooden_table' } });
		expect(activity.map((a) => a.status)).toEqual(['finding', 'placed']);
		expect(activity[1].credit).toBe('Painted Wooden Table · CC0 · by Poly Haven · via the three.ws catalog');
		// Never the whole MCP payload: no embed HTML, viewer links or text.
		expect(JSON.stringify(out)).not.toMatch(/embed|viewer|<script/);
	});

	it('offers the closest items instead of placing a weak (relaxed) match', async () => {
		const { tools, stage } = setup({ answers: { search_catalog: SEARCH['crystal dragon'] } });
		const out = await tools.run('find_object', { query: 'crystal dragon' });
		expect(out).toEqual({
			status: 'no_exact_match',
			query: 'crystal dragon',
			closest: [{ catalog_id: 'object:crystalline_iceplant', name: 'Crystalline Iceplant' }],
			hint: 'Offer these, or make_object for exactly what they asked.',
		});
		expect(stage.addProp).not.toHaveBeenCalled();
	});

	it('says plainly when nothing matches', async () => {
		const { tools } = setup({ answers: { search_catalog: SEARCH.dragon } });
		expect(await tools.run('find_object', { query: 'dragon' })).toMatchObject({ status: 'not_found', query: 'dragon' });
	});

	it('skips a model whose host refuses cross-origin loading and places the next match', async () => {
		const first = SEARCH['wooden table'].result.structuredContent.items[0].glb_url;
		const { tools, stage } = setup({ answers: { search_catalog: SEARCH['wooden table'] }, failUrls: [first] });
		const out = await tools.run('find_object', { query: 'wooden table' });
		expect(out).toMatchObject({ status: 'placed', name: 'Round Wooden Table 01' });
		expect(stage.addProp).toHaveBeenCalledTimes(2);
	});

	it('does not try the next match when placing failed for a reason other than loading', async () => {
		const s = setup({ answers: { search_catalog: SEARCH['wooden table'] } });
		s.stage.addProp.mockImplementationOnce(async () => {
			throw new TypeError('Illegal invocation');
		});
		const r = await s.tools.run('find_object', { query: 'wooden table' });
		expect(r).toEqual({ error: 'Something went wrong running that tool.' });
		expect(s.stage.addProp).toHaveBeenCalledTimes(1);
	});

	it('reports a host failure in the result when no match loads', async () => {
		const urls = SEARCH['wooden table'].result.structuredContent.items.map((i) => i.glb_url);
		const { tools } = setup({ answers: { search_catalog: SEARCH['wooden table'] }, failUrls: urls });
		const out = await tools.run('find_object', { query: 'wooden table' });
		expect(out.error).toMatch(/None of the matching models would load\. .*cross-origin/);
	});

	it('places one exact catalog item by id with get_catalog_item', async () => {
		const { tools, fetchImpl } = setup({ answers: { get_catalog_item: ITEM } });
		const out = await tools.run('find_object', { query: 'table', catalog_id: 'object:round_wooden_table_01', where: 'left' });
		expect(fetchImpl.calls[0]).toMatchObject({ name: 'get_catalog_item', args: { id: 'object:round_wooden_table_01' } });
		expect(out).toMatchObject({ status: 'placed', name: 'Round Wooden Table 01', where: 'left' });
	});

	it('puts a found object on top of another by name', async () => {
		const { tools, stage } = setup({ answers: { search_catalog: SEARCH['wooden table'] } });
		await tools.run('find_object', { query: 'wooden table' });
		const out = await tools.run('find_object', { query: 'wooden table', where: 'on_top_of', on_top_of: 'painted' });
		expect(out.where).toBe('on top of Painted Wooden Table');
		expect(stage.addProp.mock.calls[1][1].onTopOf).toBe('p1');
	});

	it('answers a timed-out catalog with a sentence, never an invented object', async () => {
		vi.useFakeTimers();
		try {
			const fetchImpl = vi.fn((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
			const stage = memoryStage();
			const tools = createWorldTools({ stage, mcp: new StudioMcpClient({ fetchImpl, origin: 'https://three.ws' }) });
			const pending = tools.run('find_object', { query: 'lamp' });
			await vi.advanceTimersByTimeAsync(6_100);
			expect(await pending).toEqual({ error: 'The three.ws studio did not answer within 6 seconds.' });
			expect(stage.addProp).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('make_object', () => {
	it('needs a signed-in session (no studio token) and says so plainly', async () => {
		const { tools, fetchImpl } = setup();
		const out = await tools.run('make_object', { description: 'a glowing crystal dragon' });
		expect(out.error).toMatch(/three\.ws account signed in on this page/);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('relays the studio\'s own sign-in refusal when the token is not accepted', async () => {
		const { tools, done } = setup({ token: 'expired', answers: { forge_free: FORGE_SIGNED_OUT } });
		expect(await tools.run('make_object', { description: 'a glowing crystal dragon' })).toMatchObject({ status: 'making' });
		await waitFor(() => done.length === 1);
		expect(done[0]).toMatchObject({ ok: false, message: 'Sign in to make a 3D model.' });
	});

	it('answers "making" at once, then follows the real job: pending, failed, one retry, then an honest failure', async () => {
		const { tools, done, activity, fetchImpl, stage } = setup({
			token: 'world-token',
			answers: { forge_free: FORGE_PENDING, check_job: (args, calls) => (calls.filter((c) => c.name === 'check_job').length % 2 ? JOB_PENDING : JOB_FAILED) },
		});
		const out = await tools.run('make_object', { description: 'a glowing crystal dragon', where: 'on_top_of', on_top_of: 'nothing' });
		expect(out).toEqual({ error: 'There is nothing called "nothing" in the scene to put it on.' });
		const ok = await tools.run('make_object', { description: 'a glowing crystal dragon' });
		expect(ok).toEqual({ status: 'making', make_id: 'm1', description: 'a glowing crystal dragon', eta_s: 90, where: 'next to you', makes_left: 2 });
		await waitFor(() => done.length === 1);
		expect(done[0]).toMatchObject({ ok: false, makeId: 'm1', title: 'a glowing crystal dragon' });
		expect(done[0].message).toMatch(/^Generation failed: The generator could not start this job\./);
		const forge = fetchImpl.calls.filter((c) => c.name === 'forge_free');
		expect(forge).toHaveLength(2);
		expect(forge[0].args).toMatchObject({ prompt: 'a glowing crystal dragon', tier: 'draft' });
		expect(forge[0].args.idempotency_key).not.toBe(forge[1].args.idempotency_key);
		expect(fetchImpl.calls.filter((c) => c.name === 'check_job').every((c) => c.args.job_id === JOB_PENDING.result.structuredContent.job_id)).toBe(true);
		// The first 'failed' is the bad on_top_of call, refused before any generation started.
		expect(activity.filter((a) => a.tool === 'make_object').map((a) => a.status)).toEqual(['failed', 'making', 'making', 'making', 'retrying', 'making', 'making', 'failed']);
		expect(stage.addProp).not.toHaveBeenCalled();
	});

	// The two check_job answers that are not a failed model, in the shapes
	// api/_mcp-studio/tools.js builds them (jobFailure): the status probe failed
	// but the job keeps running, and a place held in the image waiting line.
	const JOB_ID = JOB_PENDING.result.structuredContent.job_id;
	const CHECK_FAILED = {
		jsonrpc: '2.0',
		id: 1,
		result: {
			isError: true,
			content: [{ type: 'text', text: 'The job status could not be read. The job itself keeps running: call check_job again in about 10s.' }],
			structuredContent: { status: 'unknown', job_id: JOB_ID, reason: 'check_failed', retryable: true, retry_after: 10 },
		},
	};
	const QUEUED = {
		jsonrpc: '2.0',
		id: 1,
		result: {
			isError: true,
			content: [{ type: 'text', text: 'This generation is number 3 in line for the image step, which is saturated; nothing was charged.' }],
			structuredContent: { status: 'failed', job_id: JOB_ID, reason: 'busy', queued: true, position: 3, retry_after: 20 },
		},
	};

	it('keeps following the same job when only the status check failed', async () => {
		const { tools, done, fetchImpl, stage } = setup({
			token: 'world-token',
			answers: { forge_free: FORGE_PENDING, check_job: (args, calls) => (calls.filter((c) => c.name === 'check_job').length === 1 ? CHECK_FAILED : JOB_DONE) },
		});
		await tools.run('make_object', { description: 'a glowing crystal dragon' });
		await waitFor(() => done.length === 1);
		expect(done[0]).toMatchObject({ ok: true });
		expect(fetchImpl.calls.filter((c) => c.name === 'forge_free')).toHaveLength(1);
		expect(stage.addProp).toHaveBeenCalledTimes(1);
	});

	it('keeps its place in line by asking again with the same idempotency key', async () => {
		const { tools, done, fetchImpl } = setup({
			token: 'world-token',
			answers: { forge_free: (args, calls) => (calls.filter((c) => c.name === 'forge_free').length === 1 ? QUEUED : FORGE_PENDING), check_job: JOB_DONE },
		});
		await tools.run('make_object', { description: 'a glowing crystal dragon' });
		await waitFor(() => done.length === 1);
		expect(done[0]).toMatchObject({ ok: true });
		const forge = fetchImpl.calls.filter((c) => c.name === 'forge_free');
		expect(forge).toHaveLength(2);
		expect(forge[1].args.idempotency_key).toBe(forge[0].args.idempotency_key);
	});

	it('places the finished model and reports it ready', async () => {
		const { tools, done, stage, activity } = setup({ token: 'world-token', answers: { forge_free: FORGE_PENDING, check_job: JOB_DONE } });
		await tools.run('make_object', { description: 'a glowing crystal dragon', size: 'small' });
		await waitFor(() => done.length === 1);
		expect(stage.addProp).toHaveBeenCalledWith(DONE_GLB, expect.objectContaining({ title: 'a glowing crystal dragon', source: 'forge', size: 'small' }));
		expect(done[0]).toMatchObject({ ok: true, makeId: 'm1', propId: 'p1', title: 'a glowing crystal dragon' });
		expect(activity.at(-1)).toMatchObject({ status: 'placed', credit: 'Made for you by three.ws Forge' });
	});

	it('sends the studio token only to the same-origin studio, never cookies', async () => {
		const { tools, fetchImpl, done } = setup({ token: 'world-token', answers: { forge_free: FORGE_PENDING, check_job: JOB_DONE } });
		await tools.run('make_object', { description: 'a lamp' });
		await waitFor(() => done.length === 1);
		for (const c of fetchImpl.calls) {
			expect(c.init.headers.authorization).toBe('Bearer world-token');
			expect(c.init.credentials).toBe('omit');
		}
		const foreign = studioFetch({ search_catalog: SEARCH.dragon });
		const mcp = new StudioMcpClient({ url: 'https://elsewhere.example/api/mcp-studio', token: 'world-token', fetchImpl: foreign, origin: 'https://three.ws' });
		await mcp.call('search_catalog', { q: 'dragon' });
		expect(foreign.calls[0].init.headers.authorization).toBeUndefined();
	});

	it('stops at the per-session cap', async () => {
		const { tools } = setup({ token: 't', answers: { forge_free: FORGE_PENDING, check_job: JOB_DONE } });
		for (let i = 0; i < WORLD_LIMITS.makesPerSession; i++) expect(await tools.run('make_object', { description: `a lamp ${i}` })).toMatchObject({ status: 'making' });
		const out = await tools.run('make_object', { description: 'one more lamp' });
		expect(out.error).toMatch(/already made 3 models/);
		tools.dispose();
	});

	it('relays a studio quota denial (JSON-RPC error) as its own sentence', async () => {
		const denial = { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'The world builder can make 10 new models for one account per day, and that is used up. Ready-made objects from the catalog still work.', data: { reason: 'rate_limited', limit: 'grok_world_daily' } } };
		const { tools, done, fetchImpl } = setup({ token: 't', answers: { forge_free: denial } });
		await tools.run('make_object', { description: 'a lamp' });
		await waitFor(() => done.length === 1);
		expect(done[0].message).toMatch(/^The world builder can make 10 new models/);
		// A quota refusal is not retried.
		expect(fetchImpl.calls.filter((c) => c.name === 'forge_free')).toHaveLength(1);
	});

	it('drops a make still running when the session ends', async () => {
		const { tools, done, stage } = setup({ token: 't', answers: { forge_free: FORGE_PENDING, check_job: JOB_PENDING } });
		await tools.run('make_object', { description: 'a lamp' });
		tools.dispose();
		await new Promise((r) => setTimeout(r, 10));
		expect(done).toEqual([]);
		expect(stage.addProp).not.toHaveBeenCalled();
	});

	it('marks a make still running as stopped when the session ends, so its feed row stops ticking', async () => {
		// Regression (review 2026-12-19): the row stayed "making" forever.
		const { tools, activity } = setup({ token: 't', answers: { forge_free: FORGE_PENDING, check_job: JOB_PENDING } });
		await tools.run('make_object', { description: 'a lamp' });
		tools.dispose();
		const last = activity.filter((a) => a.tool === 'make_object').at(-1);
		expect(last).toMatchObject({ id: 'a1', status: 'stopped', title: 'a lamp' });
	});
});

describe('scene tools', () => {
	async function withTable() {
		const s = setup({ answers: { search_catalog: SEARCH['wooden table'] } });
		await s.tools.run('find_object', { query: 'wooden table' });
		return s;
	}

	it('moves an object by name', async () => {
		const { tools, stage } = await withTable();
		expect(await tools.run('place_object', { object: 'wooden table', where: 'left' })).toEqual({ status: 'moved', prop_id: 'p1', name: 'Painted Wooden Table', where: 'left' });
		expect(stage.moveProp).toHaveBeenCalledWith('p1', { slot: 'left' });
		expect(await runWorldTool('place_object', { object: 'p1', where: 'center' }, tools)).toMatchObject({ where: 'center' });
		expect(stage.moveProp).toHaveBeenLastCalledWith('p1', { slot: 'front' });
	});

	it('removes and clears', async () => {
		const { tools } = await withTable();
		expect(await tools.run('remove_object', { object: 'p1' })).toEqual({ status: 'removed', removed: 1, name: 'Painted Wooden Table', world: [] });
		expect(await tools.run('remove_object', { object: 'p1' })).toEqual({ error: 'There is nothing called "p1" in the scene.' });
		expect(await tools.run('clear_world', {})).toEqual({ status: 'cleared', removed: 0 });
	});

	it('sets only the built-in moods', async () => {
		const { tools, stage } = setup();
		expect(await tools.run('set_lighting', { mood: 'night' })).toEqual({ status: 'set', mood: 'night' });
		expect(stage.lighting).toEqual(['night']);
		expect(await tools.run('set_lighting', { mood: 'https://evil.example/hdr.exr' })).toEqual({ error: 'The lighting can be day, sunset, night, studio.' });
		expect(stage.lighting).toEqual(['night']);
	});

	it('keeps the avatar still for a visitor who asked their device for reduced motion', async () => {
		const prev = globalThis.matchMedia;
		globalThis.matchMedia = (q) => ({ matches: /prefers-reduced-motion: reduce/.test(q) });
		try {
			const { tools, stage } = setup();
			const out = await tools.run('perform', { move: 'dance' });
			expect(out.error).toMatch(/reduced motion/);
			expect(stage.performClip).not.toHaveBeenCalled();
		} finally {
			globalThis.matchMedia = prev;
		}
	});

	it('performs a move with its clip and timing, and says so when the rig cannot', async () => {
		const { tools, stage, activity } = setup();
		expect(await tools.run('perform', { move: 'Wave' })).toEqual({ status: 'doing', move: 'wave' });
		expect(await tools.run('perform', { move: 'dance' })).toEqual({ status: 'doing', move: 'dance' });
		expect(stage.moves).toEqual([
			['wave', { seconds: null }],
			['dance', { seconds: 8 }],
		]);
		expect(await tools.run('perform', { move: 'backflip' })).toEqual({ error: "This avatar's body cannot do the backflip move. Try another one." });
		expect(await tools.run('perform', { move: 'moonwalk' })).toEqual({ error: `The moves are ${WORLD_MOVE_NAMES.join(', ')}.` });
		expect(activity.map((a) => [a.title, a.status])).toEqual([
			['wave', 'done'],
			['dance', 'done'],
			['backflip', 'failed'],
		]);
	});

	it('answers an unknown tool with an error', async () => {
		const { tools } = setup();
		expect(await tools.run('launch_rocket', {})).toEqual({ error: 'There is no tool called launch_rocket.' });
	});

	it('walks to an object by name or id, and back to the start', async () => {
		const { tools, stage, activity } = await withTable();
		expect(await tools.run('walk_to', { target: 'table' })).toEqual({ status: 'arrived', name: 'Painted Wooden Table', prop_id: 'p1', distance_m: 2.4 });
		expect(await tools.run('walk_to', { target: 'p1' })).toMatchObject({ status: 'arrived', prop_id: 'p1' });
		expect(await tools.run('walk_to', { target: 'start' })).toEqual({ status: 'arrived', name: 'start', distance_m: 2.4 });
		expect(stage.walks).toEqual(['p1', 'p1', 'start']);
		const walks = activity.filter((a) => a.tool === 'walk_to');
		expect(walks.map((a) => a.status)).toEqual(['walking', 'arrived', 'walking', 'arrived', 'walking', 'arrived']);
		expect(walks[1].title).toBe('Painted Wooden Table');
	});

	it('never says it arrived when the walk was blocked, had no way through, or the visitor took over', async () => {
		const { tools, stage, activity } = await withTable();
		stage.walkAnswers.push({ status: 'blocked', distance_m: 0.6 }, { status: 'no_path' }, { status: 'cancelled', reason: 'took_over', distance_m: 0.3 });
		const blocked = await tools.run('walk_to', { target: 'table' });
		expect(blocked).toMatchObject({ status: 'blocked', name: 'Painted Wooden Table' });
		expect(blocked.message).toMatch(/in the way/);
		const none = await tools.run('walk_to', { target: 'table' });
		expect(none).toMatchObject({ status: 'no_path' });
		expect(none.message).toMatch(/no clear way/);
		const taken = await tools.run('walk_to', { target: 'table' });
		expect(taken).toMatchObject({ status: 'stopped' });
		expect(taken.message).toMatch(/took over.*Do not say you arrived/);
		expect(activity.filter((a) => a.tool === 'walk_to' && a.status !== 'walking').map((a) => a.status)).toEqual(['blocked', 'blocked', 'stopped']);
	});

	it('refuses to walk to something that is not in the scene', async () => {
		const { tools, stage } = setup();
		expect(await tools.run('walk_to', { target: 'lamp' })).toEqual({ error: 'There is nothing called "lamp" in the scene to walk to.' });
		expect(await tools.run('walk_to', {})).toEqual({ error: 'Say which object to walk to.' });
		expect(stage.walkTo).not.toHaveBeenCalled();
	});
});
