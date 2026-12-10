/**
 * @three-ws/agenc (packages/agenc) types and documents the task `state` labels
 * the /api/agenc bridge returns. The bridge decodes AgenC's on-chain TaskState
 * enum with `taskStateLabel`; the SDK's published `TaskState` union and README
 * table once described an older, shifted enum ('Claimed', 'Expired'), so a
 * TypeScript caller comparing `task.state === 'Claimed'` compiled cleanly and
 * never matched a real task. The paid MCP tools in mcp-server (agenc_list_tasks,
 * agenc_get_task) carried their own copy of that shifted map, which labelled a
 * Completed task "Cancelled" and a Cancelled one "Disputed". These tests hold
 * all three to the bridge's decoder.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../api/_lib/db.js', () => ({
	sql: () => Promise.resolve([]),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));

const { taskStateLabel } = await import('../api/agenc/[action].js');
const mcp = await import('../mcp-server/src/tools/agenc-client.js');

const decoded = [0, 1, 2, 3, 4, 5].map((n) => taskStateLabel(n));
const dts = readFileSync(new URL('../packages/agenc/src/index.d.ts', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../packages/agenc/README.md', import.meta.url), 'utf8');

describe('@three-ws/agenc task states', () => {
	it('types TaskState as exactly the labels the bridge decodes', () => {
		const union = dts.match(/export type TaskState =([^;]+);/)?.[1] ?? '';
		const labels = [...union.matchAll(/'([^']+)'/g)].map((m) => m[1]);
		expect(labels).toEqual(decoded);
	});

	it('documents each state with the ordinal the bridge decodes it from', () => {
		for (const [ordinal, label] of decoded.entries()) {
			expect(readme).toContain(`| \`${label}\` | ${ordinal} |`);
		}
		expect(readme).not.toMatch(/'Claimed'|`Claimed`|'Expired'|`Expired`/);
	});

	it('labels states in the MCP tools exactly as the bridge does', () => {
		expect([0, 1, 2, 3, 4, 5].map((n) => mcp.taskStateLabel(n))).toEqual(decoded);
		expect(mcp.taskStateLabel({ inProgress: {} })).toBe(taskStateLabel({ inProgress: {} }));
	});
});
