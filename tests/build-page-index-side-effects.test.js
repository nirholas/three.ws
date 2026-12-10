/**
 * scripts/build-page-index.mjs, import safety and sitemap annotation.
 *
 * Two bugs kept dirtying the tree and stripping translations from /sitemap:
 *
 *   1. Importing the module (tests/i18n-localized-pages.test.js imports
 *      localizedPageFile from it) ran the whole build and rewrote every output,
 *      so each `npm test` restamped features.json and the changelog feeds.
 *   2. The generator emitted /sitemap with only part of its data-i18n
 *      annotations. The rest were added by a separate i18n-annotate pass, so any
 *      run of the generator on its own (an import, `npm run seo:meta`, a bare
 *      `node scripts/build-page-index.mjs`) left the page untranslated.
 */

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { planAnnotations } from '../scripts/i18n-annotate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const OUTPUTS = [
	'public/locales/localized-pages.json',
	'public/llms.txt',
	'public/llms-full.txt',
	'public/install.md',
	'public/sitemap/index.html',
	'public/features.json',
	'CHANGELOG.md',
	'public/changelog.json',
	'public/changelog-recent.json',
	'public/changelog.xml',
	'public/experiments.json',
];

describe('build-page-index import', () => {
	it('writes no output file when the module is imported rather than run', () => {
		const before = new Map(
			OUTPUTS.map((rel) => [rel, existsSync(resolve(root, rel)) ? readFileSync(resolve(root, rel), 'utf8') : null]),
		);
		try {
			execFileSync(
				process.execPath,
				['--input-type=module', '-e', "await import('./scripts/build-page-index.mjs');"],
				{ cwd: root, stdio: 'pipe' },
			);
			const changed = OUTPUTS.filter((rel) => {
				const now = existsSync(resolve(root, rel)) ? readFileSync(resolve(root, rel), 'utf8') : null;
				return now !== before.get(rel);
			});
			expect(changed).toEqual([]);
		} finally {
			// Put back anything a regression rewrote, so a failing run never
			// leaves the shared worktree dirty.
			for (const [rel, content] of before) {
				if (content === null) continue;
				const file = resolve(root, rel);
				if (readFileSync(file, 'utf8') !== content) writeFileSync(file, content);
			}
		}
	}, 120_000);
});

describe('build-page-index sitemap', () => {
	it('emits /sitemap already carrying every annotation i18n-annotate would add', async () => {
		const { buildSitemapHtml } = await import('../scripts/build-page-index.mjs');
		const html = buildSitemapHtml();
		const { keys } = planAnnotations(html, resolve(root, 'public/sitemap/index.html'));
		expect([...keys.keys()]).toEqual([]);
		expect(html).toContain('data-i18n="sitemap_index.meta_title"');
		expect(html).toContain('data-i18n="sitemap_index.sitemap"');
	}, 120_000);
});
