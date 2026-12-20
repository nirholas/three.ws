// Every place that tells a person how to run the three.ws CLI names the command
// that works.
//
// The CLI is published as @three-ws/cli (bin `three-ws`). The unscoped
// `three-ws` package is not on npm, so `npx three-ws setup` answers with an npm
// 404 (newcomer test, 2026-12-20: it was in the /api/mcp-studio/teams?auth=oauth
// 401 body, /docs/cli, the curl installers and the READMEs). This test reads the
// server code, the pages, the installers and the user docs and fails on the
// unscoped command. The unscoped launcher package itself (packages/three-ws)
// documents its own name and is left out.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { SETUP_HINT } from '../api/_mcp/auth.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const UNSCOPED = /npx (?:-y |--yes )?three-ws(?![-\w/@]|\.\w)/;

const TREES = ['api', 'pages', 'src', 'public/cli', 'community-skills', 'packages/three-ws-cli/src', 'packages/three-ws-cli/README.md'];
const FILES = [
	'README.md',
	'STRUCTURE.md',
	'public/install.md',
	'public/skill.md',
	'public/.well-known/mcp.json',
	'data/skill-md.template.md',
	'data/pages.json',
	'docs/cli.md',
	'docs/mcp.md',
	'docs/mcp-studio.md',
	'docs/mcp-agent.md',
	'docs/agent-cli.md',
	'docs/api-reference.md',
	'docs/account-linking.md',
	'docs/nav.json',
];

function walk(p) {
	const full = join(ROOT, p);
	if (!statSync(full, { throwIfNoEntry: false })) return [];
	if (!statSync(full).isDirectory()) return [full];
	return readdirSync(full).flatMap((f) => (f === 'node_modules' ? [] : walk(join(p, f))));
}

describe('the CLI command people are told to run', () => {
	it('the 401 setup hint every hosted MCP server sends is the published package', () => {
		expect(SETUP_HINT.command).toBe('npx @three-ws/cli setup');
		expect(SETUP_HINT.message).toContain('npx @three-ws/cli setup');
		expect(SETUP_HINT.message).not.toMatch(UNSCOPED);
	});

	it('no server message, page, installer or user doc names the unscoped package', () => {
		const hits = [];
		for (const file of [...TREES.flatMap(walk), ...FILES.map((f) => join(ROOT, f))]) {
			if (!/\.(m?js|ts|html|md|json|sh|txt)$/.test(file)) continue;
			readFileSync(file, 'utf8')
				.split('\n')
				.forEach((line, i) => {
					if (UNSCOPED.test(line)) hits.push(`${relative(ROOT, file)}:${i + 1}: ${line.trim().slice(0, 140)}`);
				});
		}
		expect(hits).toEqual([]);
	});

	it('the curl installers install and run the scoped package', () => {
		expect(readFileSync(join(ROOT, 'public/cli/install.sh'), 'utf8')).toMatch(/^PACKAGE="@three-ws\/cli"$/m);
		expect(readFileSync(join(ROOT, 'public/cli/claude.sh'), 'utf8')).toContain('@three-ws/cli@${THREE_WS_VERSION:-latest}');
	});
});
