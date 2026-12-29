import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readConfig, writeConfig, resolveCredentials } from '../src/config.js';
import { VERSION } from '../src/index.js';

const NAMES = ['COMPANION_CONFIG', 'COMPANION_TOKEN', 'THREEWS_COMPANION_TOKEN', 'COMPANION_API_BASE', 'COMPANION_THRESHOLD'];
const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
let dir;
let file;

beforeEach(() => {
	for (const name of NAMES) delete process.env[name];
	dir = mkdtempSync(join(tmpdir(), 'companion-config-'));
	file = join(dir, 'nested', 'companion.json');
	process.env.COMPANION_CONFIG = file;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
	for (const name of NAMES) {
		if (saved[name] === undefined) delete process.env[name];
		else process.env[name] = saved[name];
	}
});

describe('config file', () => {
	it('keeps earlier settings and is readable only by its owner', { skip: process.platform === 'win32' }, () => {
		writeConfig({ token: 'cmp_a', apiBase: 'https://example.test' });
		chmodSync(file, 0o644);
		writeConfig({ token: 'cmp_b' });
		assert.equal(statSync(file).mode & 0o777, 0o600);
		const stored = readConfig();
		assert.equal(stored.token, 'cmp_b');
		assert.equal(stored.apiBase, 'https://example.test');
	});

	it('treats a damaged file, or one that is not an object, as absent', () => {
		writeConfig({ token: 'cmp_a' });
		for (const text of ['{oops', '"text"', '[1]', 'null']) {
			writeFileSync(file, text);
			assert.deepEqual(readConfig(), {}, text);
		}
	});
});

describe('resolveCredentials', () => {
	it('prefers an argument, then the environment, then the file', () => {
		writeConfig({ token: 'cmp_file' });
		assert.equal(resolveCredentials().token, 'cmp_file');
		process.env.THREEWS_COMPANION_TOKEN = 'cmp_other';
		assert.equal(resolveCredentials().token, 'cmp_other');
		process.env.COMPANION_TOKEN = 'cmp_env';
		assert.equal(resolveCredentials().token, 'cmp_env');
		assert.equal(resolveCredentials({ token: 'cmp_arg' }).token, 'cmp_arg');
	});

	it('keeps a threshold of 0 and ignores one that is not a number', () => {
		assert.ok(!existsSync(file));
		assert.equal(resolveCredentials().threshold, 60);
		writeConfig({ threshold: 0 });
		assert.equal(resolveCredentials().threshold, 0);
		process.env.COMPANION_THRESHOLD = 'loud';
		assert.equal(resolveCredentials().threshold, 0);
		process.env.COMPANION_THRESHOLD = '75';
		assert.equal(resolveCredentials().threshold, 75);
	});
});

it('exports the version in package.json', () => {
	const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	assert.equal(VERSION, manifest.version);
});
