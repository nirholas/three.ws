/**
 * The Workbench batch drawer checks every line before it sends anything
 * (src/workbench/batch.js). Those checks must agree with the server's own
 * up-front checks in api/forge-batch.js, or the drawer would either block a
 * batch the server accepts or let through one the server refuses.
 */

import { describe, it, expect } from 'vitest';
import { BATCH_MAX_ITEMS, lineIssues, readLines } from '../src/workbench/batch.js';
import { localIssues, MAX_ITEMS } from '../api/forge-batch.js';

const codes = (rows) => rows.map((issues) => issues.map((i) => i.code));

describe('readLines', () => {
	it('drops blank lines at the edges and keeps interior ones with their line numbers', () => {
		expect(readLines('\n\n a red armchair \n\na clay pot\n\n')).toEqual([
			{ line: 3, prompt: 'a red armchair' },
			{ line: 4, prompt: '' },
			{ line: 5, prompt: 'a clay pot' },
		]);
	});

	it('reads nothing from an empty or blank box', () => {
		expect(readLines('')).toEqual([]);
		expect(readLines('  \n \n')).toEqual([]);
	});
});

describe('lineIssues', () => {
	it('flags empty, short, long and duplicate lines', () => {
		const lines = readLines(['a red armchair', '', 'ab', 'x'.repeat(1001), 'A  Red Armchair', 'a clay pot'].join('\n'));
		expect(codes(lineIssues(lines))).toEqual([[], ['empty'], ['too_short'], ['too_long'], ['duplicate'], []]);
		expect(lineIssues(lines)[4][0].message).toBe('Same as line 1. Remove one of them.');
	});

	it('flags every line past the batch size instead of silently dropping it', () => {
		const lines = readLines(Array.from({ length: 10 }, (_, i) => `prop number ${i}`).join('\n'));
		const rows = codes(lineIssues(lines));
		expect(rows.slice(0, 8).every((r) => r.length === 0)).toBe(true);
		expect(rows.slice(8)).toEqual([['over_limit'], ['over_limit']]);
	});

	it('uses the same batch size as the server', () => {
		expect(BATCH_MAX_ITEMS).toBe(MAX_ITEMS);
	});

	it('agrees with the server on every prompt the server checks', () => {
		const prompts = ['a red armchair', '', 'ab', 'abc', 'x'.repeat(1000), 'x'.repeat(1001), 'A  RED armchair', 'a clay pot'];
		const client = codes(lineIssues(prompts.map((prompt, i) => ({ line: i + 1, prompt }))));
		const server = localIssues(prompts.map((prompt) => ({ prompt }))).map((row) => row.issues.map((i) => i.code));
		expect(client).toEqual(server);
	});
});
