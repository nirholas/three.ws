// /simready/props reads its asset index straight from the public bucket. The
// first version used a bare fetch() with no deadline, so a stalled storage
// frontend left the page on its loading skeleton forever and audit:upstreams
// flagged it as a new unbounded call. Pin that every outbound call the page
// makes carries a deadline and a second route to the index.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeFiles, gradeOf } from '../scripts/resilience/analyze.mjs';

const ROOT = join(import.meta.dirname, '..');
const FILE = join(ROOT, 'src/simready-props-page.js');

describe('simready props page upstream calls', () => {
	const { callSites, parseErrors } = analyzeFiles([FILE], ROOT);

	it('parses', () => {
		expect(parseErrors).toEqual([]);
	});

	it('bounds every storage call with a deadline and failover', () => {
		const storage = callSites.filter((s) => /storage\.googleapis\.com$/.test(s.host));
		expect(storage.length).toBeGreaterThan(0);
		expect(storage.map((s) => `${s.line}:${gradeOf(s)}`)).toEqual(storage.map((s) => `${s.line}:B`));
	});
});
