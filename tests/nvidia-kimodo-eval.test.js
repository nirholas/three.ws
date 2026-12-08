import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	COMPARISON_GROUPS,
	SEED_BASE,
	buildPromptSet,
	workerClipName,
	firstTake,
	judgeQuestion,
	parseJudgeReply,
	summarize,
	comparisonTable,
	replaceBetweenMarkers,
} from '../scripts/lib/kimodo-eval.mjs';

const library = JSON.parse(readFileSync(new URL('../data/motion-prompts.json', import.meta.url), 'utf8'));

describe('the 40-prompt comparison set', () => {
	const set = buildPromptSet(library);

	it('is 40 real library prompts in the six shapes the order names', () => {
		expect(set).toHaveLength(40);
		expect(Object.keys(COMPARISON_GROUPS)).toEqual(['walks', 'gestures', 'dances', 'sports', 'idles', 'sit_stand']);
		expect(new Set(set.map((p) => p.id)).size).toBe(40);
		for (const p of set) expect(library.prompts.find((q) => q.id === p.id).prompt).toBe(p.prompt);
	});

	it('gives every prompt its own fixed seed, the same on every run', () => {
		expect(set.map((p) => p.seed)).toEqual(set.map((_, i) => SEED_BASE + i));
		expect(buildPromptSet(library)).toEqual(set);
	});

	it('fits inside the 10-second limit Kimodo enforces', () => {
		for (const p of set) expect(p.duration_seconds).toBeLessThanOrEqual(10);
	});

	it('refuses a prompt id that is not in the library, instead of shrinking the set', () => {
		const broken = { prompts: library.prompts.filter((p) => p.id !== 'shrug') };
		expect(() => buildPromptSet(broken)).toThrow(/"shrug" is not in/);
	});
});

describe('workerClipName', () => {
	it('matches the motion workers\' _safe_name, one dash per character and cut at 40', () => {
		expect(workerClipName('A person walks forward!')).toBe('a-person-walks-forward');
		expect(workerClipName('a person walks up a flight of stairs, lifting each knee high')).toBe(
			'a-person-walks-up-a-flight-of-stairs--li',
		);
		expect(workerClipName('a person raises their right hand and waves hello')).toBe('a-person-raises-their-right-hand-and-wav');
		expect(workerClipName('!!!')).toBe('generated');
	});
});

describe('firstTake', () => {
	it('picks the earliest clip of the prompt and ignores other prompts', () => {
		const name = workerClipName('a person nods their head up and down in clear agreement');
		const objects = [
			{ name, url: 'b', created: '2026-11-02T00:00:00Z' },
			{ name: 'something-else', url: 'x', created: '2026-01-01T00:00:00Z' },
			{ name, url: 'a', created: '2026-11-01T00:00:00Z' },
		];
		expect(firstTake(objects, 'a person nods their head up and down in clear agreement').url).toBe('a');
		expect(firstTake(objects, 'a person shrugs')).toBeNull();
	});
});

describe('the blind judge', () => {
	it('asks about the description and never names an engine', () => {
		const q = judgeQuestion('a person waves hello');
		expect(q).toContain('"a person waves hello"');
		expect(q.toLowerCase()).not.toMatch(/kimodo|mdm|momask|nvidia|engine/);
	});

	it('reads a fenced or prose-wrapped JSON reply', () => {
		expect(parseJudgeReply('```json\n{"match": 4, "natural": 3, "reason": "waves"}\n```')).toEqual({
			match: 4,
			natural: 3,
			reason: 'waves',
		});
	});

	it('rejects a grade outside 1-5 rather than scoring it', () => {
		expect(() => parseJudgeReply('{"match": 7, "natural": 3}')).toThrow(/match grade/);
		expect(() => parseJudgeReply('{"match": 4, "natural": "good"}')).toThrow(/natural grade/);
		expect(() => parseJudgeReply('no idea')).toThrow(/no JSON/);
	});
});

describe('summarize and the comparison table', () => {
	const rec = (group, pass, wallMs, slide, match) => ({
		group,
		wallMs,
		gate: { pass, metrics: { footSlideMetres: slide, slidePerStride: slide / 2, groundPenetrationMetres: 0.01 } },
		judge: { match, natural: 3 },
	});
	const records = [
		rec('walks', true, 10_000, 0.2, 4),
		rec('walks', false, 30_000, 0.6, 2),
		{ group: 'walks', error: 'worker 500', wallMs: 5_000 },
		rec('idles', true, 20_000, 0.1, 5),
	];

	it('counts a failed request as not served, and only judged clips in the score', () => {
		const s = summarize(records);
		expect(s.groups.walks).toMatchObject({ n: 3, produced: 2, gatePass: 1, judged: 2, match: 3 });
		expect(s.groups.walks.successRate).toBeCloseTo(1 / 3);
		expect(s.groups.walks.footSlideMetres).toBeCloseTo(0.4);
		expect(s.all).toMatchObject({ n: 4, produced: 3, gatePass: 2 });
	});

	it('renders one row per group per engine and a total row', () => {
		const t = comparisonTable({ kimodo: summarize(records), current: summarize(records.slice(0, 1)) });
		expect(t.split('\n')).toHaveLength(2 + 3 + 2);
		expect(t).toContain('| walks | kimodo | 2/3 | 1 (33%) |');
		expect(t).toContain('| **all** | current | 1/1 | 1 (100%) |');
	});
});

describe('replaceBetweenMarkers', () => {
	it('rewrites only the marked block', () => {
		const doc = 'a\n<!-- t:start -->\nold\n<!-- t:end -->\nb';
		expect(replaceBetweenMarkers(doc, 't', 'new')).toBe('a\n<!-- t:start -->\nnew\n<!-- t:end -->\nb');
		expect(() => replaceBetweenMarkers(doc, 'u', 'x')).toThrow(/not found/);
	});
});
