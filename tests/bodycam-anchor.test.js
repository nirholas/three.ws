// Validation for bodycam receipts (api/_lib/bodycam-anchor.js, used by api/bodycam/anchor.js). The endpoint is
// anonymous, so the body is the only gate between a script and the table.
import { describe, it, expect } from 'vitest';
import { parseAnchor } from '../api/_lib/bodycam-anchor.js';

const NOW = Date.parse('2026-12-11T21:00:00Z');
const good = {
	recordingId: 'bc_mj2k3l4m0123456789ab',
	head: 'ab'.repeat(32),
	chunks: 42,
	bytes: 21_811_200,
	unit: 'TWS-ALICE-0412',
	source: 'world',
	startedAt: '2026-12-11T20:41:07.000Z',
	final: false,
};

describe('parseAnchor', () => {
	it('accepts a well-formed receipt request', () => {
		const r = parseAnchor(good, NOW);
		expect(r.error).toBeUndefined();
		expect(r.value).toEqual({ ...good, final: false });
	});

	it('only a literal true marks the final receipt', () => {
		expect(parseAnchor({ ...good, final: 'true' }, NOW).value.final).toBe(false);
		expect(parseAnchor({ ...good, final: true }, NOW).value.final).toBe(true);
	});

	it('strips the unit to safe characters and requires one', () => {
		expect(parseAnchor({ ...good, unit: 'TWS-<b>X</b>-1' }, NOW).value.unit).toBe('TWS-bXb-1');
		expect(parseAnchor({ ...good, unit: '<>' }, NOW).error).toMatch(/unit/);
	});

	it.each([
		[{ recordingId: 'nope' }, /recordingId/],
		[{ head: 'AB'.repeat(32) }, /head/],
		[{ head: 'ab'.repeat(31) }, /head/],
		[{ chunks: -1 }, /chunks/],
		[{ chunks: 1.5 }, /chunks/],
		[{ chunks: 1e9 }, /chunks/],
		[{ bytes: -1 }, /bytes/],
		[{ source: 'tv' }, /source/],
		[{ startedAt: 'yesterday' }, /startedAt/],
		[{ startedAt: '2026-12-01T00:00:00Z' }, /recent/],
		[{ startedAt: '2026-12-11T22:00:00Z' }, /recent/],
	])('rejects %o', (patch, re) => {
		expect(parseAnchor({ ...good, ...patch }, NOW).error).toMatch(re);
	});

	it('rejects a non-object body', () => {
		expect(parseAnchor(null, NOW).error).toMatch(/JSON object/);
		expect(parseAnchor('x', NOW).error).toMatch(/JSON object/);
	});
});
