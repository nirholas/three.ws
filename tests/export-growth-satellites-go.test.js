// A Go satellite (one with go.mod and no package.json) must export like the Node ones: it keeps its
// own LICENSE and NOTICE (Apache-2.0 requires the original attribution to travel with a derived
// work), needs no package.json, and is verified with `go test` and `go build` when not offline.

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'dist', 'growth-satellites-go-test');
const GO_BIN = join(homedir(), '.local', 'go', 'bin');
const env = { ...process.env, PATH: `${GO_BIN}:${process.env.PATH}` };
const hasGo = spawnSync('go', ['version'], { env }).status === 0;

afterAll(() => rmSync(OUT, { recursive: true, force: true }));

describe('export-growth-satellites for a Go satellite', () => {
	it('exports threews-cli with its own LICENSE and NOTICE and no package.json', () => {
		execFileSync(process.execPath, ['scripts/export-growth-satellites.mjs', '--target', 'threews-cli', '--offline', '--out', OUT], {
			cwd: ROOT,
			stdio: 'pipe',
			env,
		});
		const exported = join(OUT, 'threews-cli');
		const notice = readFileSync(join(exported, 'NOTICE'), 'utf8');
		expect(notice).toBe(readFileSync(join(ROOT, 'satellites/threews-cli/NOTICE'), 'utf8'));
		expect(notice).toContain('Convai Technologies Inc.');
		expect(readFileSync(join(exported, 'LICENSE'), 'utf8')).toBe(readFileSync(join(ROOT, 'satellites/threews-cli/LICENSE'), 'utf8'));
		expect(existsSync(join(exported, 'package.json'))).toBe(false);
		expect(existsSync(join(exported, 'go.mod'))).toBe(true);
	}, 120_000);

	it.skipIf(!hasGo)('verifies the Go tree with go test and go build', () => {
		const result = spawnSync(process.execPath, ['scripts/export-growth-satellites.mjs', '--target', 'threews-cli', '--out', OUT], {
			cwd: ROOT,
			env,
			encoding: 'utf8',
		});
		expect(result.status, result.stderr).toBe(0);
		expect(result.stdout).toContain('ok  \tgithub.com/nirholas/threews-cli');
	}, 600_000);
});
