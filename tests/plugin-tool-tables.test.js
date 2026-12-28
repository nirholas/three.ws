// The Cursor, Grok Build and Claude Code plugins connect https://three.ws/mcp/3d, whose
// tool list is picked by rule from the registry, so a 3D tool added later
// reaches installed plugins without a release. Their READMEs promise a table of
// every tool that server serves. scripts/build-plugin-tool-tables.mjs renders
// that table from the registry and data/plugin-3d-tool-groups.json; this test
// fails when a README drifts from the registry, and pins the two behaviours
// that keep the table right as tools come and go: a new tool gets a row on its
// own, and a removed tool drops out. It runs offline (no network, no key);
// tests/cursor-plugin-tool-surface.test.js compares the same tables against
// production.

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { END, GROUPS_FILE, START, TARGETS, firstSentence, renderToolTable, servedTools, spliceTable } from '../scripts/build-plugin-tool-tables.mjs';
import { readmeToolTable } from '../scripts/lib/plugin-mcp.mjs';

const spec = JSON.parse(readFileSync(GROUPS_FILE, 'utf8'));
const ROOT = fileURLToPath(new URL('..', import.meta.url));

describe('plugin tool table renderer', () => {
	const groups = { groups: [{ label: 'Make', tools: ['make_a', 'make_b', 'retired_tool'], what: 'Makes things.' }] };

	it('lists a served tool no curated row names in a row of its own, from its description', () => {
		const tools = [
			{ name: 'make_a', description: 'A.' },
			{ name: 'make_b', description: 'B.' },
			{ name: 'brand_new_tool', description: 'Does a new thing. Second sentence the table leaves out.' },
		];
		const { table, uncategorized } = renderToolTable(groups, tools);
		expect(uncategorized).toEqual(['brand_new_tool']);
		expect(table).toContain('| `brand_new_tool` | Does a new thing. |');
		expect(readmeToolTable(`## What the agent gets\n\n${table}\n`)).toEqual(['make_a', 'make_b', 'brand_new_tool']);
	});

	it('leaves out a curated tool the server no longer serves, and an emptied row', () => {
		const { table, stale } = renderToolTable(
			{ groups: [...groups.groups, { label: 'Gone', tools: ['gone_a'], what: 'Nothing left.' }] },
			[{ name: 'make_a', description: 'A.' }],
		);
		expect(stale).toEqual(['make_b', 'retired_tool', 'gone_a']);
		expect(table).toContain('| Make: `make_a` | Makes things. |');
		expect(table).not.toContain('Gone');
	});

	it('keeps a description from breaking the table', () => {
		expect(firstSentence('Splits a | b\ninto parts. More.')).toBe('Splits a \\| b into parts.');
		expect(firstSentence('')).toBe('A three.ws 3D tool.');
	});

	it('refuses a README without the generated block', () => {
		expect(() => spliceTable('# No table here', '| x |', 'X.md')).toThrow(/no .* block to fill/);
		expect(spliceTable(`a\n${START}\nold\n${END}\nb`, '| t |')).toBe(`a\n${START}\n\n| t |\n\n${END}\nb`);
	});
});

describe('shipped plugin READMEs', () => {
	it('every curated group row names a tool the 3D suite serves, and every served tool has a row', async () => {
		const tools = await servedTools();
		expect(tools.length).toBeGreaterThan(10);
		const { stale } = renderToolTable(spec, tools);
		expect(stale, 'remove these from data/plugin-3d-tool-groups.json').toEqual([]);
	});

	for (const file of TARGETS) {
		it(`${relative(ROOT, file)} carries the table the registry renders (npm run build:plugin-tools)`, async () => {
			const tools = await servedTools();
			const { table } = renderToolTable(spec, tools);
			const readme = readFileSync(file, 'utf8');
			expect(spliceTable(readme, table, file)).toBe(readme);
			expect(readmeToolTable(readme).sort()).toEqual(tools.map((t) => t.name).sort());
			expect(readme, 'the tool count belongs to the server, not the README').not.toMatch(/\b\d{2,3} tools\b(?! discovered)/);
		});
	}
});
