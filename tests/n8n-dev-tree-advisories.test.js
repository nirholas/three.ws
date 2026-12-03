// integrations/n8n is an n8n community node. n8n's own CLI (@n8n/node-cli, dev only)
// pins qs, stream-json, uuid, minimatch and glob at versions with published
// advisories, and n8n's strict-mode lint rejects an `overrides` field in the node's
// package.json. The dev tree is therefore installed with pnpm, whose overrides live in
// pnpm-workspace.yaml, outside the manifest the lint and the published tarball see.
// These checks read pnpm-lock.yaml so a lock refresh that drops an override fails here
// instead of reopening the Dependabot alerts.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../integrations/n8n');
const lock = parse(readFileSync(join(dir, 'pnpm-lock.yaml'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));

// Lock keys look like `name@version` or `name@version(peer@x)`; scoped names start with @.
function versionsOf(name) {
	return Object.keys(lock.packages)
		.map((key) => key.replace(/\(.*$/, ''))
		.filter((key) => key.slice(0, key.lastIndexOf('@')) === name)
		.map((key) => key.slice(key.lastIndexOf('@') + 1));
}

function cmp(a, b) {
	const x = a.split('.').map(Number);
	const y = b.split('.').map(Number);
	for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
	return 0;
}

const inRange = (v, from, below) => cmp(v, from) >= 0 && cmp(v, below) < 0;

describe('integrations/n8n dev tree', () => {
	it('keeps the node strict-mode clean: no overrides in package.json, pnpm pinned', () => {
		expect(manifest.overrides).toBeUndefined();
		expect(manifest.n8n.strict).toBe(true);
		expect(manifest.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
		expect(manifest.files.filter((f) => !f.startsWith('!'))).toEqual(['dist']);
	});

	it.each([
		['qs', '0.0.0', '6.16.1'],
		['uuid', '0.0.0', '11.1.1'],
		['stream-json', '0.0.0', '3.6.0'],
		['minimatch', '7.0.0', '11.0.8'],
		['glob', '9.0.0', '14.0.6'],
	])('has no %s copy in the advisory range %s up to %s', (name, from, below) => {
		const versions = versionsOf(name);
		expect(versions.length).toBeGreaterThan(0);
		expect(versions.filter((v) => inRange(v, from, below))).toEqual([]);
	});

	it('gives n8n-workflow the zod 3 it is built against, not the CLI zod 4', () => {
		const workflow = Object.entries(lock.snapshots).find(([key]) => key.startsWith('n8n-workflow@'));
		expect(workflow).toBeTruthy();
		expect(workflow[1].dependencies.zod).toMatch(/^3\./);
	});
});
