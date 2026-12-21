import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Making a 3D model needs a free three.ws account: /api/forge and /api/3d/studio
// answer an anonymous call with 401 sign_in_required (api/_lib/creator-account.js).
// These public pages are read by partners and catalog reviewers (NVIDIA's App
// Publishing team was told on 2026-11-27 that generating needs a free account),
// so none of them may promise anonymous generation. Lines about the x402
// pay-per-call lane are exempt: a wallet-signed x402 call genuinely needs no
// account.
const PAGES = [
	'pages/press/index.html',
	'pages/openai/index.html',
	'pages/workbench.html',
	'public/watch.html',
	'public/ar-forge.html',
	'public/legal/privacy.html',
	// Linked from the NVIDIA Inception product record and the catalog thread.
	'blog/image-to-3d-on-nvidia-l4-and-blackwell.html',
	'pages/nvidia/index.html',
	'pages/nvidia/benchmarks.html',
	'public/demos/audio2face.html',
];
const DOCS = ['docs/press-kit.md'];

const BANNED = [
	/no account(?! (identifiers|data))/i,
	/no sign-?up/i,
	/no login/i,
	/without (an account|signing in)/i,
	/\bkeyless\b/i,
	/no (api )?key, no account/i,
];

const read = (p) => readFileSync(p, 'utf8');
const scan = (label, text) => {
	const bad = [];
	text.split('\n').forEach((line, i) => {
		if (/x402/i.test(line)) return;
		// The plugin and the 3D library really are open: they read public data and generate nothing.
		if (/needs no account and only reads public data/i.test(line)) return;
		for (const re of BANNED) if (re.test(line)) bad.push(`${label}:${i + 1} ${re}`);
	});
	return bad;
};

const en = JSON.parse(read('public/locales/en.json'));
const lookup = (key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), en);
const keysIn = (html) => {
	const keys = new Set();
	for (const m of html.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)) keys.add(m[1]);
	for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) {
		for (const pair of m[1].split(/[;,]/)) {
			const k = pair.split(':')[1];
			if (k) keys.add(k.trim());
		}
	}
	return keys;
};

describe('public pages do not promise anonymous 3D generation', () => {
	for (const page of PAGES) {
		it(`${page} (inline copy)`, () => {
			expect(scan(page, read(page))).toEqual([]);
		});
		it(`${page} (English catalog the page renders)`, () => {
			const bad = [];
			for (const key of keysIn(read(page))) {
				const value = lookup(key);
				if (typeof value === 'string') bad.push(...scan(`en.json ${key}`, value));
			}
			expect(bad).toEqual([]);
		});
	}

	for (const doc of DOCS) {
		it(doc, () => {
			expect(scan(doc, read(doc))).toEqual([]);
		});
	}

	it('the free NVIDIA tutorial description in data/pages.json', () => {
		const { sections } = JSON.parse(read('data/pages.json'));
		const entry = sections.flatMap((s) => s.pages).find((p) => p.path === '/tutorials/nvidia-3d-free');
		expect(entry, 'tutorials/nvidia-3d-free entry exists').toBeTruthy();
		expect(scan('pages.json nvidia-3d-free', JSON.stringify(entry))).toEqual([]);
	});

	it('the free NVIDIA tutorial card in the tutorials manifest', () => {
		const src = read('public/tutorials-manifest.js');
		const start = src.indexOf("slug: 'nvidia-3d-free'");
		expect(start, 'nvidia-3d-free card exists').toBeGreaterThan(-1);
		const card = src.slice(start, src.indexOf('},', start));
		expect(scan('tutorials-manifest nvidia-3d-free', card)).toEqual([]);
		expect(card).not.toMatch(/no key, no cost/i);
	});
});
