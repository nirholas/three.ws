// Built pages live in pages/ and the flatten-pages-dir plugin in vite.config.js
// copies each one over dist/<name>.html, so a public/<name>.html of the same
// name never ships: it only answers in dev and drifts from the real page.
// public/wallet.html was such a copy (2026-12-09): stale since July, it loaded
// /src/user-wallet.js, a module that no longer exists, and rendered empty.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const html = (dir) => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.html'));

describe('pages/ and public/ html', () => {
	it('never ship two copies of one top-level page', () => {
		const pub = new Set(html('public'));
		expect(html('pages').filter((f) => pub.has(f))).toEqual([]);
	});
});
