// POST /api/forge-enhance (the Forge "Enhance" button) when the language
// models cannot help, driven through the REAL chain in api/_lib/llm.js with
// only the network stubbed.
//
// Measured on production 2026-12-08: "a red dragon" took 10.3 s and came back
// as "a red dragon", enhanced:false, reason:"empty". groq#120b (a reasoning
// model) spent its whole token budget thinking and answered nothing, every
// other rung refused, and the chain handed that empty answer back as its
// result. With the chain fully down the endpoint answered 503 with the user's
// words unchanged. Either way the button did nothing for the user.
//
// These pin the fix: a rule-based rewrite that needs no provider, a rewrite
// that breaks a quality rule fails over to the next rung instead of ending the
// chain, the whole thing answers inside a few seconds, and a rung that said it
// is out of credits is not asked again on the next click.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../../api/_lib/gcp-auth.js', () => ({ getGcpAccessToken: vi.fn(async () => 'gcp-token') }));
vi.mock('../../api/_lib/usage.js', () => ({ recordEvent: vi.fn() }));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { forgeEnhance: vi.fn(async () => ({ success: true })) },
	clientIp: vi.fn(() => '203.0.113.9'),
}));

const mod = await import('../../api/forge-enhance.js');
const handler = mod.default;
const { resetLlmCooldowns } = await import('../../api/_lib/llm.js');
const rules = await import('../../api/_lib/forge-prompt-builtin.js');

const PROD_ENV = {
	GOOGLE_CLOUD_PROJECT: 'three-ws-test',
	VERTEX_CLAUDE_ENABLED: '1',
	VERTEX_CLAUDE_PRIMARY: '1',
	OPENROUTER_API_KEY: 'or-key',
	GROQ_API_KEY: 'groq-key',
	OPENAI_API_KEY: 'oa-key',
	HF_TOKEN: 'hf-key',
	NVIDIA_API_KEY: 'nvapi-key',
};
const CLEARED = [
	'WATSONX_API_KEY',
	'OPENROUTER_FALLBACK_KEYS',
	'NVIDIA_FALLBACK_KEYS',
	'HF_FALLBACK_TOKENS',
	'CEREBRAS_API_KEY',
	'SAMBANOVA_API_KEY',
	'MISTRAL_API_KEY',
	'ZAI_API_KEY',
	'CLOUDFLARE_ACCOUNT_ID',
	'CLOUDFLARE_AI_API_TOKEN',
	'GEMINI_API_KEY',
	'SILICONFLOW_API_KEY',
	'ANTHROPIC_API_KEY',
	'GROK_API_KEY',
	'KILO_API_KEY',
	'LLM7_API_KEY',
	'PHI_URL',
	'PHI_LANE_URL',
	'FORGE_ENHANCE_VERTEX',
	'FORGE_ENHANCE_BUDGET_MS',
	'LLM_ROUTE_FORGE_ENHANCE',
];
const saved = {};
const ORIGINAL_FETCH = globalThis.fetch;

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
function refusalFor(host) {
	if (host.includes('openrouter.ai')) return json(402, { error: { message: 'Insufficient credits', code: 402 } });
	if (host.includes('api.openai.com')) return json(429, { error: { message: 'Rate limit reached' } }, { 'retry-after': '20' });
	if (host.includes('googleapis.com')) return json(403, { error: { code: 403, message: 'Billing account is disabled' } });
	if (host.includes('huggingface') || host.includes('nvidia.com')) return json(402, { error: 'out of credit' });
	return json(429, { error: { message: 'Rate limit reached' } });
}
const reply = (text) =>
	json(200, { choices: [{ message: { content: text } }], usage: { prompt_tokens: 5, completion_tokens: 20 } }, {
		'content-type': 'application/json',
	});

function routeFetch(handlerFn) {
	const calls = [];
	globalThis.fetch = vi.fn(async (url, opts = {}) => {
		const u = new URL(String(url));
		let model = null;
		try {
			model = JSON.parse(opts.body || '{}').model || null;
		} catch {
			model = null;
		}
		calls.push({ host: u.host, model });
		return handlerFn(u.host, opts, model);
	});
	return calls;
}

function mkReq(body) {
	const stream = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
	stream.method = 'POST';
	stream.url = '/api/forge-enhance';
	stream.headers = { 'content-type': 'application/json' };
	return stream;
}
function mkRes() {
	return {
		statusCode: 200,
		headers: {},
		body: '',
		setHeader(k, v) {
			this.headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[String(k).toLowerCase()];
		},
		end(chunk) {
			if (chunk !== undefined) this.body += String(chunk);
			this.writableEnded = true;
		},
	};
}
async function enhance(prompt, extra = {}) {
	const res = mkRes();
	const t0 = Date.now();
	await handler(mkReq({ prompt, ...extra }), res);
	return { status: res.statusCode, body: JSON.parse(res.body || '{}'), ms: Date.now() - t0 };
}

beforeEach(() => {
	for (const k of [...Object.keys(PROD_ENV), ...CLEARED]) saved[k] = process.env[k];
	for (const k of CLEARED) delete process.env[k];
	Object.assign(process.env, PROD_ENV);
	resetLlmCooldowns();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	globalThis.fetch = ORIGINAL_FETCH;
	vi.restoreAllMocks();
});

describe('every provider failing', () => {
	it('returns a valid built-in rewrite, not the original or a 503, and says so', async () => {
		routeFetch(refusalFor);
		const out = await enhance('a red dragon');
		expect(out.status).toBe(200);
		expect(out.ms).toBeLessThan(1000);
		expect(out.body.enhanced).toBe(true);
		expect(out.body.builtin).toBe(true);
		expect(out.body.provider).toBe('builtin');
		expect(out.body.original).toBe('a red dragon');
		expect(out.body.prompt).not.toBe('a red dragon');
		expect(out.body.prompt.startsWith('a red dragon, ')).toBe(true);
		expect(out.body.prompt).toMatch(/background/);
		expect(out.body.prompt).toMatch(/light/);
		expect(out.body.fallback_reason).toBeTruthy();
		expect(out.body.negative_prompt).toContain('extra legs');
		expect(mod.enhanceRewriteProblem(out.body.prompt, 'a red dragon')).toBeNull();
	});

	it('the next click asks no provider at all and still rewrites', async () => {
		routeFetch(refusalFor);
		await enhance('a rocking chair');
		const second = routeFetch(refusalFor);
		const out = await enhance('a brass lantern');
		expect(second).toEqual([]);
		expect(out.ms).toBeLessThan(250);
		expect(out.status).toBe(200);
		expect(out.body).toMatchObject({ builtin: true, enhanced: true, original: 'a brass lantern' });
		expect(out.body.prompt.startsWith('a brass lantern, ')).toBe(true);
		expect(out.body.retry_after).toBeGreaterThan(0);
	});

	it('a stalled chain falls back inside the time budget', async () => {
		process.env.FORGE_ENHANCE_BUDGET_MS = '2000';
		routeFetch(
			(_host, opts) =>
				new Promise((_, reject) => {
					opts.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
				}),
		);
		const out = await enhance('a rocking chair');
		expect(out.status).toBe(200);
		expect(out.body.builtin).toBe(true);
		expect(out.body.prompt.startsWith('a rocking chair, ')).toBe(true);
		expect(out.ms).toBeLessThan(3000);
	}, 10_000);

	it('the default budget is a few seconds, so the button never waits on a slow provider', () => {
		expect(mod.ENHANCE_BUDGET_MS).toBeLessThanOrEqual(6_000);
		expect(mod.enhanceBudgetMs({})).toBe(mod.ENHANCE_BUDGET_MS);
	});
});

describe('the 2026-12-08 production failure: a reasoning rung answers empty', () => {
	it('every answering rung empty: the built-in rewrite, never the user words with reason "empty"', async () => {
		process.env.FORGE_ENHANCE_VERTEX = 'off';
		routeFetch((host) => (host.includes('groq.com') ? reply('') : refusalFor(host)));
		const out = await enhance('a red dragon');
		expect(out.status).toBe(200);
		expect(out.body.enhanced).toBe(true);
		expect(out.body.builtin).toBe(true);
		expect(out.body.prompt).not.toBe('a red dragon');
	});

	it('an empty or refusing rung fails over to a later rung with a usable rewrite', async () => {
		process.env.FORGE_ENHANCE_VERTEX = 'off';
		routeFetch((host, _opts, model) => {
			if (host.includes('groq.com') && model === 'openai/gpt-oss-120b') {
				return reply('A red dragon with ruby scales and folded leathery wings, centered on a seamless light-grey sweep, soft even light');
			}
			if (host.includes('groq.com')) return reply("I'm sorry, but I can't help with that request.");
			return refusalFor(host);
		});
		const out = await enhance('a red dragon');
		expect(out.status).toBe(200);
		expect(out.body.builtin).toBeUndefined();
		expect(out.body.provider).toBe('groq#120b');
		expect(out.body.prompt).toMatch(/^A red dragon with ruby scales/);
	});

	it('asks for enough tokens that a reasoning model has room to answer', async () => {
		process.env.FORGE_ENHANCE_VERTEX = 'off';
		const bodies = [];
		globalThis.fetch = vi.fn(async (url, opts) => {
			bodies.push(JSON.parse(opts.body));
			return reply('A red dragon with ruby scales, centered on a seamless light-grey sweep, soft even light');
		});
		await enhance('a red dragon');
		const sent = bodies[0].max_tokens ?? bodies[0].max_completion_tokens;
		expect(sent).toBeGreaterThanOrEqual(400);
	});
});

describe('a model rewrite longer than the box keeps', () => {
	it('ends at the last whole clause, never mid-phrase', async () => {
		// The rewrite a keyless rung returned for "a knight" in the browser check
		// on 2026-12-08, which came back cut to "...coarse woven wool, soft even".
		const long =
			'A single full-length medieval knight in a neutral standing pose, facing forward with arms relaxed at his sides, ' +
			'wearing weathered steel plate armor with visible hammer marks, rivets, and scuffed edges over coarse woven wool, ' +
			'soft even softbox lighting, plain light-grey seamless background';
		process.env.FORGE_ENHANCE_VERTEX = 'off';
		globalThis.fetch = vi.fn(async () => reply(long));
		const out = await enhance('a knight');
		expect(out.body.builtin).toBeUndefined();
		expect(out.body.prompt.length).toBeLessThanOrEqual(240);
		expect(long.startsWith(out.body.prompt)).toBe(true);
		// What follows the kept text in the model's answer starts a new clause.
		expect(long.slice(out.body.prompt.length)).toMatch(/^[,.;]/);
		expect(out.body.prompt).toMatch(/coarse woven wool$/);
	});
});

describe('a rung that reported no credits', () => {
	it('is skipped on the next request while the rungs that only answered empty are asked again', async () => {
		process.env.FORGE_ENHANCE_VERTEX = 'off';
		// Groq answers empty (not a refusal, so it is not remembered as down);
		// OpenRouter says it is out of credits.
		const emptyGroq = (host) => (host.includes('groq.com') ? reply('') : refusalFor(host));
		const first = routeFetch(emptyGroq);
		await enhance('a rocking chair');
		expect(first.some((c) => c.host.includes('openrouter.ai'))).toBe(true);
		// Next click: OpenRouter would now answer, but it said it has no credits,
		// so it must not be asked. Groq is asked again, and the user still gets a rewrite.
		const second = routeFetch((host) =>
			host.includes('openrouter.ai')
				? reply('A worn oak rocking chair with curved runners, centered on a seamless light-grey sweep, soft even light')
				: emptyGroq(host),
		);
		const out = await enhance('a rocking chair');
		expect(second.some((c) => c.host.includes('groq.com'))).toBe(true);
		expect(second.some((c) => c.host.includes('openrouter.ai'))).toBe(false);
		expect(out.status).toBe(200);
		expect(out.body).toMatchObject({ enhanced: true, builtin: true });
	});
});

describe('quality rules on a rewrite from a model', () => {
	const raw = 'a red dragon';
	const p = (s) => mod.enhanceRewriteProblem(s, raw);
	it('accepts a faithful rewrite', () => {
		expect(p('A red dragon with ruby scales and folded wings, centered on a plain light-grey background, soft even light')).toBeNull();
	});
	it('rejects a second subject the user did not ask for', () => {
		expect(p('A knight riding a red dragon, centered on a plain light-grey background')).toBe('second_subject');
		expect(p('A red dragon beside a wolf, plain background')).toBe('second_subject');
		expect(p('Two red dragons coiled together, plain background')).toBe('second_subject');
	});
	it('rejects instructions aimed at the model', () => {
		expect(p('Generate a red dragon, centered, plain background')).toBe('model_instruction');
		expect(p('A red dragon, make sure there are no shadows, plain background')).toBe('model_instruction');
		expect(p('Here is your prompt: a red dragon on a plain background')).toBe('model_instruction');
	});
	it('rejects a rewrite that drops most of what the user said', () => {
		expect(mod.enhanceRewriteProblem('A dragon on a plain background, soft light', 'a red dragon with golden horns')).toBe('dropped_details');
	});
	it('rejects content the user did not ask for', () => {
		expect(p('A red dragon covered in blood and gore, plain background')).toBe('content');
	});
	it('leaves the user own words alone even when they name such things', () => {
		expect(mod.enhanceRewriteProblem('A blood orange with glossy peel, plain background, soft light', 'a blood orange')).toBeNull();
		expect(mod.enhanceRewriteProblem('A knight riding a horse in steel armor, plain background', 'a knight riding a horse')).toBeNull();
	});
	it('rejects a rewrite past the length the image step accepts', () => {
		expect(p(`A red dragon ${'with ruby scales '.repeat(80)}`)).toBe('too_long');
	});
});

// Mirrors looksMultiSubject in src/forge-prompt-studio.js (a DOM module that
// cannot be imported here): the coach under the prompt box warns on an
// " x and y " join. Before 2026-12-08 the built-in rewrite's own "centered and
// fully in frame" cue tripped it, so the page told the user the helper's
// rewrite had multiple subjects.
function coachSeesMultipleSubjects(prompt) {
	const text = prompt.trim().toLowerCase();
	if (/\b(two|three|four|several|a group of|a pair of|a set of)\b/.test(text)) return true;
	return /\w+\s+and\s+\w+/.test(text) && !/black and white|red and white|salt and pepper/.test(text);
}

// The coach's own material lexicon, read from the page module so it cannot drift.
const COACH_MATERIAL_WORDS = (() => {
	const src = readFileSync(join(process.cwd(), 'src/forge-prompt-studio.js'), 'utf8');
	const block = src.slice(src.indexOf('const MATERIAL_WORDS = ['), src.indexOf('];', src.indexOf('const MATERIAL_WORDS = [')));
	return [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
})();

describe('the built-in rewrite on a dozen terse prompts', () => {
	const PROMPTS = [
		'a red dragon',
		'rocking chair',
		'a knight',
		'make me a 3d model of a teapot',
		'golden retriever',
		'a vintage car',
		'cheeseburger',
		'a wooden sword.',
		'please create an astronaut',
		'robot',
		'a brass compass, weathered',
		'a mushroom house with a red roof',
	];
	const SUBJECT_OF = {
		'make me a 3d model of a teapot': 'a teapot',
		'please create an astronaut': 'an astronaut',
		'a wooden sword.': 'a wooden sword',
	};
	for (const raw of PROMPTS) {
		it(`"${raw}"`, () => {
			const out = rules.builtinRewrite(raw, { subject: mod.classifySubject(raw) });
			const core = SUBJECT_OF[raw] || raw;
			// Keeps the user's subject and every stated detail, word for word, in front.
			expect(out.prompt.startsWith(`${core}, `)).toBe(true);
			// One subject, plain background, centered, lighting, a material cue.
			expect(out.prompt).toMatch(/background/);
			expect(out.prompt).toMatch(/centered/);
			expect(out.prompt).toMatch(/light/);
			expect(out.added.length).toBeGreaterThanOrEqual(3);
			// Within what the image step accepts, and short enough to read.
			expect(out.prompt.length).toBeLessThanOrEqual(rules.FORGE_PROMPT_MAX_CHARS);
			expect(out.prompt.length).toBeLessThanOrEqual(240);
			// Passes every rule a model rewrite must pass.
			expect(mod.enhanceRewriteProblem(out.prompt, raw)).toBeNull();
			expect(out.prompt).not.toMatch(/[\u2013\u2014]/);
			// The page's prompt coach (src/forge-prompt-studio.js looksMultiSubject)
			// must not warn "multiple subjects" about cues the helper itself added.
			if (!coachSeesMultipleSubjects(raw)) expect(coachSeesMultipleSubjects(out.prompt)).toBe(false);
			// ...and grades it as carrying a material, not "add a material or finish".
			expect(COACH_MATERIAL_WORDS.some((w) => out.prompt.toLowerCase().includes(w)), out.prompt).toBe(true);
		});
	}

	it('does not repeat a cue the user already gave', () => {
		const out = rules.builtinRewrite('a brass lantern, soft studio light, plain white background', { subject: 'object' });
		expect(out.prompt.match(/background/g)).toHaveLength(1);
		expect(out.added).not.toContain('lighting');
		expect(out.added).not.toContain('background');
	});

	it('applies the chosen style instead of the photoreal default', () => {
		const out = rules.builtinRewrite('a red dragon', { subject: 'animal', style: 'lowpoly' });
		expect(out.prompt).toMatch(/low-poly/);
		expect(out.prompt).not.toMatch(/photograph/);
		const real = rules.builtinRewrite('a red dragon', { subject: 'animal' });
		expect(real.prompt).toMatch(/photograph/);
	});

	it('keeps a user style word instead of overriding it with photoreal', () => {
		const out = rules.builtinRewrite('a cartoon cat', { subject: 'animal' });
		expect(out.prompt).not.toMatch(/photograph/);
	});

	it('does not claim a single subject when the user named two', () => {
		const out = rules.builtinRewrite('a cat and a dog', { subject: 'animal' });
		expect(out.prompt).not.toMatch(/single/);
		expect(out.prompt.startsWith('a cat and a dog, ')).toBe(true);
	});

	it('never cuts the user words, even for a prompt near the cap', () => {
		const long = `a carved oak chest ${'with brass corners '.repeat(48)}`.trim();
		const out = rules.builtinRewrite(long, { subject: 'object' });
		expect(out.prompt.startsWith(long)).toBe(true);
		expect(out.prompt.length).toBeLessThanOrEqual(rules.FORGE_PROMPT_MAX_CHARS);
	});
});
