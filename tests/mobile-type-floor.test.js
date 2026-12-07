import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';

// public/mobile.css raises the smallest type token (--text-xs, 9.9px in
// tokens.css) to 11px on phones. tokens.css reaches the page twice: through
// style.css, before mobile.css, and through nav.css, which public/nav.js
// appends at runtime, after mobile.css. The second copy re-declares
// --text-xs on :root, so a floor written with the same :root selector loses
// on order and every label on the page stays at 9.9px. Measured on /forge at
// 360px on 2026-12-07: --text-xs resolved to 0.618rem, .fq-label to 9.888px.
// The floor has to out-rank tokens.css on specificity, not on load order.

const read = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');

// [ids, classes and pseudo-classes and attributes, types] for one selector.
function specificity(selector) {
	const s = selector.replace(/::[\w-]+/g, ' ');
	const ids = (s.match(/#[\w-]+/g) || []).length;
	const classes = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!where\()[\w-]+/g) || []).length;
	const types = (s.replace(/:where\([^)]*\)/g, '').match(/(^|[\s>+~(])[a-z][\w-]*/gi) || []).length;
	return [ids, classes, types];
}
const outranks = (a, b) => {
	for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
	return false;
};

function rulesSetting(css, prop) {
	const found = [];
	postcss.parse(css).walkDecls(prop, (decl) => {
		const media = decl.parent.parent?.type === 'atrule' ? decl.parent.parent.params : '';
		found.push({ selector: decl.parent.selector, media, value: decl.value });
	});
	return found;
}

describe('the phone type floor in mobile.css', () => {
	it('nav.css still re-imports tokens.css, which is why the floor needs the extra weight', () => {
		expect(read('nav.css')).toMatch(/@import url\(['"]?\/tokens\.css['"]?\)/);
	});

	it('raises --text-xs to the 11px rung under 768px', () => {
		const floor = rulesSetting(read('mobile.css'), '--text-xs');
		expect(floor).toHaveLength(1);
		expect(floor[0].media).toMatch(/max-width:\s*768px/);
		expect(floor[0].value).toBe('0.6875rem');
	});

	it('out-ranks every --text-xs declaration in tokens.css, so a later copy cannot undo it', () => {
		const [floor] = rulesSetting(read('mobile.css'), '--text-xs');
		const tokens = rulesSetting(read('tokens.css'), '--text-xs');
		expect(tokens.length).toBeGreaterThan(0);
		for (const t of tokens) {
			for (const sel of t.selector.split(',')) {
				expect(
					outranks(specificity(floor.selector.trim()), specificity(sel.trim())),
					`${floor.selector} must out-rank ${sel.trim()}`,
				).toBe(true);
			}
		}
	});
});
