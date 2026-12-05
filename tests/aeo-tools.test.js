// Tests for the AEO audit tooling: the frozen question set stays valid, the
// stream parser pulls searches, fetches, result links and cited URLs out of a
// Claude Code transcript, and the analyzer keeps retrieved, cited and mentioned
// apart.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { bannedHits, validateSet, parseStream } from '../scripts/aeo-collect.mjs';
import { outcomes, host, toolsLabel } from '../scripts/aeo-analyze.mjs';

const set = JSON.parse(readFileSync(new URL('../docs/aeo/prompts.json', import.meta.url), 'utf8'));

describe('frozen question set', () => {
	it('validates', () => {
		expect(validateSet(set)).toEqual([]);
	});

	it('has unique IDs that never name the brand in discovery questions', () => {
		const ids = [...set.questions, ...set.branded].map((q) => q.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const q of set.questions) expect(q.question).not.toMatch(/three\.?ws/i);
	});

	it('rejects a problem question written in category language', () => {
		const bad = { ...set, questions: [{ id: 'X1', group: 'problem', question: 'Best text-to-3D tool that exports GLB?' }], branded: [] };
		const [err] = validateSet(bad);
		expect(err).toMatch(/X1: problem question uses category or vendor terms/);
		expect(err).toMatch(/glb/);
		expect(err).toMatch(/text-to-3d/);
	});

	it('matches banned terms on word boundaries only', () => {
		expect(bannedHits('I need a 3D file', ['3d'])).toEqual(['3d']);
		expect(bannedHits('the mcpherson strut', ['mcp'])).toEqual([]);
		expect(bannedHits('use d-id for this', ['d-id'])).toEqual(['d-id']);
	});
});

const line = (o) => JSON.stringify(o);

describe('parseStream', () => {
	const transcript = [
		line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'WebSearch', input: { query: 'best text to 3D 2026 Meshy vs Tripo' } }] } }),
		line({
			type: 'user',
			message: {
				content: [
					{
						type: 'tool_result',
						content: 'Web search results for query: "best text to 3D 2026 Meshy vs Tripo"\n\nLinks: [{"title":"A","url":"https://example.com/a"},{"title":"B","url":"https://three.ws/forge"}]\n\nMore text',
					},
				],
			},
		}),
		line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'WebFetch', input: { url: 'https://example.com/a', prompt: 'x' } }] } }),
		'not json',
		line({ type: 'result', result: 'Use X.\n\nSources:\n- [A](https://example.com/a)\n- [A again](https://example.com/a)\n- [Forge](https://three.ws/forge)', total_cost_usd: 0.12, num_turns: 4 }),
	];

	it('extracts searches, fetches, result links, answer and cited URLs', () => {
		const r = parseStream(transcript);
		expect(r.searches).toEqual(['best text to 3D 2026 Meshy vs Tripo']);
		expect(r.fetched).toEqual(['https://example.com/a']);
		expect(r.resultLinks.map((l) => l.url)).toEqual(['https://example.com/a', 'https://three.ws/forge']);
		expect(r.citedUrls).toEqual(['https://example.com/a', 'https://three.ws/forge']);
		expect(r.cost).toBe(0.12);
		expect(r.error).toBe(null);
	});

	it('keeps outcomes separate', () => {
		const base = { searches: [], fetched: [], resultLinks: [], citedUrls: [], answer: '' };
		expect(outcomes({ ...base, resultLinks: [{ url: 'https://three.ws/x' }] })).toEqual({ retrieved: true, cited: false, mentioned: false });
		expect(outcomes({ ...base, citedUrls: ['https://docs.three.ws/y'] })).toEqual({ retrieved: false, cited: true, mentioned: false });
		expect(outcomes({ ...base, answer: 'Try three.ws for this.' })).toEqual({ retrieved: false, cited: false, mentioned: true });
		expect(outcomes({ ...base, citedUrls: ['https://notthree.ws/z'] }).cited).toBe(false);
	});

	it('reports the tool set the answers were collected with', () => {
		expect(toolsLabel([{ tools: ['WebSearch', 'WebFetch'] }, { tools: ['WebSearch', 'WebFetch'] }])).toBe('WebSearch and WebFetch only');
		expect(toolsLabel([{}, { tools: [] }])).toBe('tool set not recorded');
		expect(toolsLabel([{ tools: ['WebSearch'] }, {}])).toBe('mixed tool sets: WebSearch only; tool set not recorded');
	});

	it('reads hosts without www and survives bad URLs', () => {
		expect(host('https://www.example.com/a')).toBe('example.com');
		expect(host('nonsense')).toBe(null);
	});
});
