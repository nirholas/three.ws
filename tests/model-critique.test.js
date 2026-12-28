// Model critique core (api/_lib/model-critique.js): the one critique schema,
// the fix-tool allowlist, which critic answers, the Grok Responses API path
// against xAI's documented body, the platform vision fallback and the honest
// "unavailable" answer. Frames are real 128 px renders of
// https://three.ws/avatars/default.glb (tests/fixtures/model-critique/*.png).
// Only the network is stubbed: fetch, at the xAI and vision-lane boundary.

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ledger = [];
vi.mock('../api/_lib/xai-usage.js', () => ({
	recordXaiUsage: (row) => ledger.push(row),
	isHostXaiKey: (key) => Boolean(key) && key === process.env.GROK_API_KEY,
}));

import {
	critiqueModel,
	critiqueSchema,
	validateCritique,
	sanitizeFix,
	selectCritic,
	buildGrokRequest,
	parseGrokResponse,
	grokPrompt,
	platformPrompt,
	critiqueWeight,
	ALL_VIEWS,
	FIX_TOOL_NAMES,
	SAFE_FIX_TOOLS,
	CRITIQUE_RUBRIC,
	XAI_RESPONSES_URL,
} from '../api/_lib/model-critique.js';
import { GROK_DEFAULT_MODEL } from '../api/_lib/chat-models.js';
import { critiqueResponse, RESPONSES_DOC_EXAMPLE, LIVE_DUMMY_BEARER } from './fixtures/xai/responses-critique.js';
import { KILO_FREE_VISION_MODEL } from '../api/_lib/vision.js';
import { critiqueGrokKey } from '../api/_lib/critique-grok-key.js';

const FRAMES = ALL_VIEWS.map((view) => ({ view, png: readFileSync(new URL(`./fixtures/model-critique/${view}.png`, import.meta.url)) }));
const KILO_URL = 'https://api.kilo.ai/api/gateway/chat/completions';

const ANSWER = {
	verdict: 'fixable',
	summary: 'The back of the jacket is flat grey and the left hand fingers are fused.',
	issues: [
		{
			id: 'back-untextured',
			view: 'back',
			region: 'upper back',
			problem: 'Upper back of the jacket is untextured, flat grey.',
			severity: 2,
			evidence: 'A uniform grey patch between the shoulder blades, unlike the patterned front.',
			fix: { tool: 'retexture_region', args: { view: 'back', box: [0.32, 0.15, 0.68, 0.42], prompt: 'dark navy jacket fabric matching the front' }, why: 'Only that patch needs paint.' },
		},
		{
			id: 'fused-fingers',
			view: 'side',
			region: 'left hand',
			problem: 'Fingers of the left hand are fused into a paddle.',
			severity: 3,
			evidence: 'No gaps between fingers in the side view.',
			fix: { tool: 'refine_model', args: { instruction: 'separate the fingers of the left hand' }, why: 'Shape fault, needs a re-generation anchored to this model.' },
		},
	],
};

const json = (status, body) =>
	new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const chatReply = (content) => json(200, { choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 900, completion_tokens: 200 } });

const LANE_KEYS = ['NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_API_TOKEN', 'GROK_API_KEY', 'XAI_API_KEY'];
const saved = {};
let fetchMock;

beforeEach(() => {
	ledger.length = 0;
	for (const k of LANE_KEYS) {
		saved[k] = process.env[k];
		delete process.env[k];
	}
	fetchMock = vi.fn();
	globalThis.fetch = fetchMock;
});

afterEach(() => {
	for (const k of LANE_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

describe('critique schema and validation', () => {
	it('restricts views to the rendered set and tools to the allowlist', () => {
		const s = critiqueSchema(['front', 'back']);
		const item = s.properties.issues.items;
		expect(item.properties.view.enum).toEqual(['front', 'back']);
		expect(item.properties.fix.anyOf[1].properties.tool.enum).toEqual(FIX_TOOL_NAMES);
		expect(item.properties.severity).toMatchObject({ type: 'integer', minimum: 1, maximum: 3 });
		expect(s.properties.verdict.enum).toEqual(['clean', 'fixable', 'regenerate']);
	});

	it('keeps an issue but drops and counts a fix whose tool is not allowlisted', () => {
		const out = validateCritique({
			verdict: 'fixable',
			summary: 's',
			issues: [
				{ id: 'a', view: 'back', region: 'r', problem: 'hole in the back', severity: 2, evidence: 'e', fix: { tool: 'delete_model', args: {}, why: 'w' } },
				{ id: 'b', view: 'front', region: 'r', problem: 'seam', severity: 1, evidence: 'e', fix: { tool: 'mesh_repair', args: {}, why: 'w' } },
			],
		});
		expect(out.issues).toHaveLength(2);
		expect(out.issues.find((i) => i.id === 'a').fix).toBeNull();
		expect(out.issues.find((i) => i.id === 'b').fix).toMatchObject({ tool: 'mesh_repair', safe: true });
		expect(out.dropped_fixes).toBe(1);
	});

	it('drops issues on views that were not rendered or with no problem text', () => {
		const out = validateCritique(
			{ verdict: 'fixable', issues: [{ view: 'left', problem: 'x' }, { view: 'front', problem: '' }, { view: 'FRONT', problem: 'ok' }] },
			{ views: ['front'] },
		);
		expect(out.issues.map((i) => i.view)).toEqual(['front']);
		expect(out.dropped_issues).toBe(2);
	});

	it('clamps severity, sorts worst first and reconciles the verdict', () => {
		const out = validateCritique({ verdict: 'clean', summary: '', issues: [{ view: 'top', problem: 'a', severity: 1 }, { view: 'top', problem: 'b', severity: 9 }] });
		expect(out.issues.map((i) => i.severity)).toEqual([3, 1]);
		expect(out.verdict).toBe('fixable');
		expect(validateCritique({ verdict: 'regenerate', issues: [] }).verdict).toBe('clean');
		expect(critiqueWeight(out)).toBe(4);
	});

	it('throws when the reply is not a critique at all', () => {
		expect(() => validateCritique({ score: 7 })).toThrow(/not a critique/);
	});

	it('checks each tool\'s arguments', () => {
		expect(sanitizeFix({ tool: 'refine_model', args: {} })).toBeNull();
		expect(sanitizeFix({ tool: 'retexture_region', args: { view: 'back', box: [0, 0, 1], prompt: 'cloth' } })).toBeNull();
		expect(sanitizeFix({ tool: 'retexture_region', args: { view: 'back', box: [-1, 0.2, 2, 0.6], prompt: 'cloth' } })).toMatchObject({ args: { box: [0, 0.2, 1, 0.6] } });
		expect(sanitizeFix({ tool: 'retexture_region', args: { view: 'back', box: [0.1, 0.1, 0.5, 0.5], color: 'ff0000' } }).args.color).toBe('#ff0000');
		expect(sanitizeFix({ tool: 'mesh_decimate', args: { target_triangles: 12 } })).toBeNull();
		expect(sanitizeFix({ tool: 'forge_free', args: { prompt: 'a red chair' } })).toMatchObject({ safe: false });
		expect(SAFE_FIX_TOOLS).toEqual(['refine_model', 'retexture_region', 'mesh_repair']);
	});
});

describe('rubric and prompts', () => {
	it('covers every rubric line and never asks for a bare score', () => {
		const text = grokPrompt({ prompt: 'a chair', views: ALL_VIEWS });
		for (const line of CRITIQUE_RUBRIC) expect(text).toContain(line);
		expect(text).toContain('a chair');
		expect(`${text}\n${platformPrompt({ views: ALL_VIEWS })}`).not.toMatch(/score/i);
		expect(grokPrompt({ views: ALL_VIEWS })).not.toMatch(/Prompt match.*generated from this prompt/);
	});
});

describe('critic selection', () => {
	it('uses Grok with a key, the platform chain without one', () => {
		expect(selectCritic({ grokKey: 'xai-key' })).toBe('grok');
		expect(selectCritic({ grokKey: '' })).toBe('platform-vision');
		expect(selectCritic({ critic: 'grok', grokKey: null })).toBe('platform-vision');
		expect(selectCritic({ critic: 'platform-vision', grokKey: 'xai-key' })).toBe('platform-vision');
	});
});

describe('Grok critic (Responses API)', () => {
	it('parses the documented envelope and keeps only the output_text', () => {
		const doc = JSON.parse(RESPONSES_DOC_EXAMPLE);
		expect(() => parseGrokResponse(doc)).toThrow(/not JSON/);
		const out = parseGrokResponse(critiqueResponse(ANSWER));
		expect(out.issues.map((i) => i.id)).toEqual(['fused-fingers', 'back-untextured']);
	});

	it('sends six labelled images with a strict json_schema format', () => {
		const req = buildGrokRequest({ frames: FRAMES, prompt: 'a woman in a navy jacket' });
		expect(req.model).toBe(GROK_DEFAULT_MODEL);
		expect(req.text.format).toMatchObject({ type: 'json_schema', name: 'model_critique', strict: true });
		const parts = req.input[1].content;
		const images = parts.filter((p) => p.type === 'input_image');
		expect(images).toHaveLength(6);
		expect(images[0].image_url.startsWith('data:image/png;base64,')).toBe(true);
		expect(parts.filter((p) => p.type === 'input_text' && p.text.startsWith('View: ')).map((p) => p.text)).toEqual(ALL_VIEWS.map((v) => `View: ${v}`));
	});

	// Owner rule 2026-12-19: the platform xAI key serves internal accounts only;
	// everyone else reviews on their own saved Grok key or the platform vision chain.
	const keyFor = ({ own = null, internal = false } = {}) => ({
		grokKeyFor: (id) => critiqueGrokKey(id, { loadOwn: async () => own, isInternal: async () => internal, platformKey: process.env.GROK_API_KEY }),
	});

	it('answers through Grok on the platform key for an internal account and records the spend', async () => {
		process.env.GROK_API_KEY = 'xai-host-key';
		fetchMock.mockResolvedValueOnce(json(200, critiqueResponse(ANSWER)));
		const out = await critiqueModel({ frames: FRAMES, stats: null, prompt: 'a woman in a navy jacket', accountId: 'staff-1', deps: keyFor({ internal: true }) });
		expect(out.critic).toBe('grok');
		expect(out.grok_key).toBe('platform');
		expect(out.verdict).toBe('fixable');
		expect(out.issues[0]).toMatchObject({ id: 'fused-fingers', view: 'side', severity: 3, fix: { tool: 'refine_model', safe: true } });
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe(XAI_RESPONSES_URL);
		expect(init.headers.authorization).toBe('Bearer xai-host-key');
		expect(ledger).toHaveLength(1);
		expect(ledger[0]).toMatchObject({ lane: 'eval', model: GROK_DEFAULT_MODEL });
	});

	it('never puts a regular account on the platform key', async () => {
		process.env.GROK_API_KEY = 'xai-host-key';
		fetchMock.mockImplementation(async (url) => (url === XAI_RESPONSES_URL ? json(500, '{}') : chatReply(JSON.stringify(ANSWER))));
		const out = await critiqueModel({ frames: FRAMES, stats: null, accountId: 'user-1', deps: keyFor({ internal: false }) });
		expect(out.critic).toBe('platform-vision');
		expect(fetchMock.mock.calls.some(([u]) => u === XAI_RESPONSES_URL)).toBe(false);
		expect(ledger).toHaveLength(0);
	});

	it('never uses the platform key without an account', async () => {
		process.env.GROK_API_KEY = 'xai-host-key';
		fetchMock.mockImplementation(async (url) => (url === XAI_RESPONSES_URL ? json(500, '{}') : chatReply(JSON.stringify(ANSWER))));
		const out = await critiqueModel({ frames: FRAMES, stats: null, deps: keyFor({ internal: true }) });
		expect(out.critic).toBe('platform-vision');
		expect(fetchMock.mock.calls.some(([u]) => u === XAI_RESPONSES_URL)).toBe(false);
	});

	it('reviews on the user\'s own saved Grok key and does not bill the platform', async () => {
		process.env.GROK_API_KEY = 'xai-host-key';
		fetchMock.mockResolvedValueOnce(json(200, critiqueResponse(ANSWER)));
		const out = await critiqueModel({ frames: FRAMES, stats: null, accountId: 'user-2', deps: keyFor({ own: 'xai-users-own-key' }) });
		expect(out.critic).toBe('grok');
		expect(out.grok_key).toBe('own');
		expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer xai-users-own-key');
		expect(ledger).toHaveLength(0);
	});

	// Measured live 2026-12-19 on six 512 px frames: full reasoning answered in
	// 75.6 s ($0.037), effort "low" in 12.9 s ($0.010) with fewer, coarser issues.
	it('reasons fully when the call has room, with a timeout past the measured 76 s', async () => {
		process.env.GROK_API_KEY = 'xai-host-key';
		let body;
		let signal;
		fetchMock.mockImplementationOnce(async (url, init) => ((body = JSON.parse(init.body)), (signal = init.signal), json(200, critiqueResponse(ANSWER))));
		const out = await critiqueModel({ frames: FRAMES, stats: null, accountId: 'staff-1', deadline: Date.now() + 270_000, deps: keyFor({ internal: true }) });
		expect(out.critic).toBe('grok');
		expect(body.reasoning).toBeUndefined();
		expect(out.grok_reasoning).toBe('full');
		expect(signal).toBeTruthy();
	});

	it('asks for low reasoning effort when the deadline is tight, so an MCP call still gets Grok', async () => {
		process.env.GROK_API_KEY = 'xai-host-key';
		let body;
		fetchMock.mockImplementationOnce(async (url, init) => ((body = JSON.parse(init.body)), json(200, critiqueResponse(ANSWER))));
		const out = await critiqueModel({ frames: FRAMES, stats: null, accountId: 'staff-1', deadline: Date.now() + 35_000, deps: keyFor({ internal: true }) });
		expect(out.critic).toBe('grok');
		expect(body.reasoning).toEqual({ effort: 'low' });
		expect(out.grok_reasoning).toBe('low');
	});

	it('skips Grok when not even a low-effort answer fits', async () => {
		process.env.GROK_API_KEY = 'xai-host-key';
		fetchMock.mockImplementation(async (url) => (url === XAI_RESPONSES_URL ? json(500, '{}') : chatReply(JSON.stringify(ANSWER))));
		const out = await critiqueModel({ frames: FRAMES, stats: null, accountId: 'staff-1', deadline: Date.now() + 15_000, deps: keyFor({ internal: true }) });
		expect(fetchMock.mock.calls.some(([u]) => u === XAI_RESPONSES_URL)).toBe(false);
		expect(out.critic).toBe('platform-vision');
	});

	it('falls back to the platform chain when xAI refuses the key', async () => {
		process.env.GROK_API_KEY = 'xai-dummy';
		fetchMock.mockImplementation(async (url) =>
			url === XAI_RESPONSES_URL ? json(LIVE_DUMMY_BEARER.status, LIVE_DUMMY_BEARER.body) : chatReply(JSON.stringify(ANSWER)),
		);
		const out = await critiqueModel({ frames: FRAMES, stats: null, accountId: 'staff-1', deps: keyFor({ internal: true }) });
		expect(out.critic).toBe('platform-vision');
		expect(out.grok_error).toMatch(/HTTP 400/);
		expect(out.issues).toHaveLength(2);
		expect(ledger).toHaveLength(0);
	});
});

describe('platform vision critic', () => {
	it('answers without a key, from one labelled contact sheet', async () => {
		fetchMock.mockResolvedValueOnce(chatReply('```json\n' + JSON.stringify(ANSWER) + '\n```'));
		const out = await critiqueModel({ frames: FRAMES, stats: { triangles: 13317, textures: 13, materials: 9 } });
		expect(out.critic).toBe('platform-vision');
		expect(out.model).toBe(KILO_FREE_VISION_MODEL);
		expect(out.notes[0]).toMatch(/13,317 triangles/);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe(KILO_URL);
		const body = JSON.parse(init.body);
		const images = body.messages.at(-1).content.filter((p) => p.type === 'image_url');
		expect(images).toHaveLength(1);
		expect(images[0].image_url.url.startsWith('data:image/jpeg;base64,')).toBe(true);
		expect(body.messages.at(-1).content[0].text).toContain('1. front, 2. three-quarter, 3. side, 4. back, 5. top, 6. bottom');
	});

	it('moves past a lane whose JSON is not a critique', async () => {
		process.env.OPENROUTER_API_KEY = 'or-test';
		fetchMock
			.mockResolvedValueOnce(chatReply('{"score": 8}'))
			.mockResolvedValue(chatReply(JSON.stringify(ANSWER)));
		const out = await critiqueModel({ frames: FRAMES, stats: null });
		expect(out.critic).toBe('platform-vision');
		expect(out.issues).toHaveLength(2);
		expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
	});

	it('says it is unavailable when no critic answers, and still returns the frames', async () => {
		fetchMock.mockResolvedValue(json(503, '{"error":{"message":"Provider returned error","code":503}}'));
		const out = await critiqueModel({ frames: FRAMES, stats: null });
		expect(out.critic).toBe('unavailable');
		expect(out.verdict).toBeNull();
		expect(out.issues).toEqual([]);
		expect(out.frames).toHaveLength(6);
		expect(out.message).toMatch(/No vision critic could review this model/);
	});

	it('names the innermost provider reason in plain words, not its JSON envelope', async () => {
		const nested = JSON.stringify({ error: { message: 'Provider returned error', code: 503, metadata: { raw: JSON.stringify({ error: { message: 'content safety screening is temporarily unavailable' } }), provider_name: 'Nvidia' } } });
		fetchMock.mockImplementation(async () => json(503, nested));
		const out = await critiqueModel({ frames: FRAMES, stats: null });
		expect(out.critic).toBe('unavailable');
		expect(out.message).toMatch(/content safety screening is temporarily unavailable/);
		expect(out.message).not.toMatch(/[{}"\\]/);
	});

	it('renders the model when no frames are passed', async () => {
		const render = vi.fn(async ({ views }) => ({ frames: FRAMES.filter((f) => views.includes(f.view)), failed: [], size: 512 }));
		fetchMock.mockResolvedValueOnce(chatReply(JSON.stringify({ verdict: 'clean', summary: 'Looks complete.', issues: [] })));
		const out = await critiqueModel({ glbUrl: 'https://three.ws/avatars/default.glb', stats: null, deps: { render } });
		expect(render).toHaveBeenCalledWith(expect.objectContaining({ glbUrl: 'https://three.ws/avatars/default.glb', views: ALL_VIEWS, size: 512 }));
		expect(out.verdict).toBe('clean');
	});
});
