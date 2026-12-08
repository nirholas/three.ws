// Operator-only docs (ops runbooks, security reviews, partner and fundraising
// material, unsent drafts) were reachable on the live site three ways: the
// search index indexed every doc under docs/, including the ops/security/internal
// subtrees the copy step withheld, and the copy step plus docs/ALL.md published
// everything outside those three folders. One rule (scripts/lib/private-docs.mjs)
// now feeds all three outputs.

import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { isPrivateDoc } from '../scripts/lib/private-docs.mjs';
import { buildIndex } from '../scripts/build-docs-search-index.mjs';

describe('isPrivateDoc', () => {
	it.each([
		'ops/gcp-production.md',
		'security/SECURITY_AUDIT.md',
		'internal/README.md',
		'partners/prospects.md',
		'fundraising/three-ws-inception-deck.pdf',
		'event-readiness/LIVE-OPS.md',
		'agora/tasks/00-INDEX.md',
		'money-map.md',
		'openusd-export/bench-results.json',
		'ops\\windows-style.md',
		'./ops/leading-dot.md',
	])('withholds %s', (rel) => {
		expect(isPrivateDoc(rel)).toBe(true);
	});

	it.each(['', 'README.md', 'tutorials/add-a-3d-assistant.md', 'compliance/backup-and-recovery-policy.md', 'agora/README.md', 'opsec-for-users.md', 'openusd-export/previews/a.png'])(
		'publishes %s',
		(rel) => {
			expect(isPrivateDoc(rel)).toBe(false);
		},
	);
});

// docs/forge-photo-prep.md is a public article whose five screenshots and
// network log live in docs/forge-photo-prep/screens. The whole folder was
// withheld, so on the live site every figure answered 404 and the page logged
// five console errors (2026-12-08 console sweep). The bench inputs (third-party
// photos) and the bench output stay off the site.
describe('forge-photo-prep figures', () => {
	it.each(['forge-photo-prep/screens/1-preparing.webp', 'forge-photo-prep/screens/network-log.json', 'forge-photo-prep.md'])('publishes %s', (rel) => {
		expect(isPrivateDoc(rel)).toBe(false);
	});

	it.each(['forge-photo-prep/photos/mug.jpg', 'forge-photo-prep/photos/SOURCES.md', 'forge-photo-prep/bench/results.json', 'forge-photo-prep/bench/mug/cutout.webp'])('withholds %s', (rel) => {
		expect(isPrivateDoc(rel)).toBe(true);
	});

	// Any image a public article embeds from docs/ must itself be published.
	it('every image a public doc embeds from docs/ is published', async () => {
		const { readdirSync, readFileSync, existsSync } = await import('node:fs');
		const { join, relative, posix } = await import('node:path');
		const docs = join(import.meta.dirname, '..', 'docs');
		const withheld = [];
		const walk = (dir) => {
			for (const e of readdirSync(dir, { withFileTypes: true })) {
				const full = join(dir, e.name);
				const rel = relative(docs, full).split('\\').join('/');
				if (isPrivateDoc(rel)) continue;
				if (e.isDirectory()) walk(full);
				else if (e.name.endsWith('.md')) {
					for (const m of readFileSync(full, 'utf8').matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)/g)) {
						const ref = m[1];
						if (/^([a-z]+:|\/|#|data:)/i.test(ref)) continue;
						const target = posix.normalize(posix.join(posix.dirname(rel), ref.split(/[?#]/)[0]));
						if (target.startsWith('..') || !existsSync(join(docs, target))) continue;
						if (isPrivateDoc(target)) withheld.push(`${rel} -> ${target}`);
					}
				}
			}
		};
		walk(docs);
		expect(withheld).toEqual([]);
	});
});

describe('docs search index', () => {
	it('never indexes a private doc', () => {
		const dir = mkdtempSync(join(tmpdir(), 'private-docs-'));
		try {
			mkdirSync(join(dir, 'ops'));
			mkdirSync(join(dir, 'partners'));
			mkdirSync(join(dir, 'tutorials'));
			const body = (t) => `# ${t}\n\n${'Enough prose to count as a real section of documentation. '.repeat(3)}\n`;
			writeFileSync(join(dir, 'ops', 'runbook.md'), body('Operator runbook'));
			writeFileSync(join(dir, 'partners', 'prospects.md'), body('Prospect list'));
			writeFileSync(join(dir, 'money-map.md'), body('Money map'));
			writeFileSync(join(dir, 'tutorials', 'hello.md'), body('Hello tutorial'));
			const index = buildIndex(dir);
			const slugs = index.docs.map((d) => d[0]);
			expect(slugs).toEqual(['tutorials/hello']);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('data/pages.json', () => {
	// A declared page goes into the sitemap and the smoke:prod sweep. Declaring a
	// doc the build withholds advertises a 404 and fails every post-deploy smoke.
	it('declares no private doc', async () => {
		const { readFileSync } = await import('node:fs');
		const pages = JSON.parse(readFileSync(new URL('../data/pages.json', import.meta.url), 'utf8'));
		const paths = [];
		const walk = (node) => {
			if (Array.isArray(node)) return node.forEach(walk);
			if (node && typeof node === 'object') {
				if (typeof node.path === 'string') paths.push(node.path);
				Object.values(node).forEach(walk);
			}
		};
		walk(pages);
		const leaked = paths
			.filter((p) => p.startsWith('/docs/'))
			.filter((p) => {
				// The docs SPA renders /docs/<slug> from /docs/<slug>.md.
				const rel = p.slice('/docs/'.length).replace(/\/+$/, '');
				return isPrivateDoc(`${rel}.md`);
			});
		expect(leaked).toEqual([]);
	});
});
