// The free generators on the IBM pages POST /api/forge, which answers
// 401 sign_in_required to a signed-out visitor. The widgets used to treat that
// like an outage: retry down the lane ladder, then show "briefly unreachable".
// They must instead stop at the first 401 and offer a sign-in link.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const count = (text, re) => (text.match(re) || []).length;

// [file, number of free generator widgets, return path after sign-in]
const PAGES = [
	['pages/ibm/hello.live.html', 2, '/ibm/hello'],
	['pages/ibm/hello.html', 2, '/ibm/hello'],
	['pages/ibm/x402-demo.html', 1, '/ibm/x402-demo'],
];

describe('IBM page free generators handle a signed-out visitor', () => {
	for (const [rel, widgets, returnPath] of PAGES) {
		const html = read(rel);

		it(`${rel}: a 401 ends the lane ladder instead of burning retries`, () => {
			expect(count(html, /if \(e && \(e\.code === 429 \|\| e\.code === 401\)\) throw e;/g)).toBe(widgets);
		});

		it(`${rel}: a 401 renders the sign-in state, not the outage copy`, () => {
			expect(count(html, /if \(e && e\.code === 401\) setSignIn\(\);/g)).toBe(widgets);
			expect(count(html, /function setSignIn\(\)/g)).toBe(widgets);
		});

		it(`${rel}: the sign-in link returns the visitor to this page on three.ws`, () => {
			const links = html.match(/https:\/\/three\.ws\/login\?next=[^'"\s]+/g) || [];
			expect(links.length).toBe(widgets);
			for (const link of links) {
				expect(decodeURIComponent(link.split('next=')[1])).toMatch(new RegExp(`^${returnPath}#(forge|demo)$`));
			}
		});
	}
});
