// The dashboard page fade-in on .dn-main-inner must not leave a transform on
// the element once it finishes. Any transform (even translateY(0)) makes that
// element the containing block for position:fixed descendants, so a dialog or
// overlay mounted inside the page was pinned to the whole scrolled column
// instead of the viewport and opened off-screen under the top bar.
// `animation-fill-mode: both|forwards` keeps the final keyframe's transform.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/dashboard-next/shell.css', import.meta.url), 'utf8')
	.replace(/\/\*[\s\S]*?\*\//g, '');

function rulesFor(selector) {
	const out = [];
	const re = /([^{}]+)\{([^{}]*)\}/g;
	let m;
	while ((m = re.exec(css))) {
		if (m[1].split(',').map((s) => s.trim()).includes(selector)) out.push(m[2]);
	}
	return out;
}

describe('dashboard shell page fade-in', () => {
	it('does not keep the final transform on .dn-main-inner', () => {
		const animations = rulesFor('.dn-main-inner')
			.flatMap((body) => [...body.matchAll(/animation\s*:\s*([^;]+)/g)].map((a) => a[1]))
			.filter((a) => !/^\s*none\b/.test(a));
		expect(animations.length).toBeGreaterThan(0);
		for (const a of animations) expect(a).not.toMatch(/\b(both|forwards)\b/);
	});
});
