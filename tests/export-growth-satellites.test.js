// The satellite exporter builds the publishable tree of each satellite. A satellite derived from a
// third party's Apache-2.0 project carries that project's LICENSE and NOTICE, which the license
// requires every redistribution to keep; the exporter must not swap them for the monorepo's.

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'dist', 'growth-satellites-test');

afterAll(() => rmSync(OUT, { recursive: true, force: true }));

describe('export-growth-satellites', () => {
	it("keeps a satellite's own LICENSE and NOTICE", () => {
		execFileSync(
			process.execPath,
			['scripts/export-growth-satellites.mjs', '--target', 'vision-assistant', '--offline', '--out', OUT],
			{ cwd: ROOT, stdio: 'pipe' },
		);
		const exported = join(OUT, 'vision-assistant');
		const notice = readFileSync(join(exported, 'NOTICE'), 'utf8');
		expect(notice).toBe(readFileSync(join(ROOT, 'satellites/vision-assistant/NOTICE'), 'utf8'));
		expect(notice).toContain('Convai Technologies Inc.');
		expect(readFileSync(join(exported, 'LICENSE'), 'utf8')).toBe(
			readFileSync(join(ROOT, 'satellites/vision-assistant/LICENSE'), 'utf8'),
		);
	}, 120_000);

	it('gives a satellite without legal files the monorepo ones', () => {
		execFileSync(
			process.execPath,
			['scripts/export-growth-satellites.mjs', '--target', 'agent-starter', '--offline', '--out', OUT],
			{ cwd: ROOT, stdio: 'pipe' },
		);
		expect(readFileSync(join(OUT, 'agent-starter', 'NOTICE'), 'utf8')).toBe(readFileSync(join(ROOT, 'NOTICE'), 'utf8'));
	}, 120_000);
});
