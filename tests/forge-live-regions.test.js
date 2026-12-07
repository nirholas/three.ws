// Both Forge pages (/forge and Forge Studio) speak the wait through one polite
// announcer (src/forge-sr.js), once per change.
//
// Before this, each page marked its whole #stage section aria-live="polite", so
// every step label, the result panel's dozens of controls and each tool that
// mounted into it were read out as they changed, on top of the announcer. The
// timeline's own announcements are tested in tests/forge-timeline.test.js; this
// pins that neither page turns the stage back into a live region and that Forge
// Studio, which has no timeline, still names each step once as it starts.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

function fnBody(src, name) {
	const start = src.search(new RegExp(`function ${name}\\(`));
	if (start < 0) throw new Error(`${name} not found`);
	const open = src.indexOf('{', start);
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		if (src[i] === '{') depth++;
		else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
	}
	throw new Error(`${name} has no closing brace`);
}

describe.each([['pages/forge.html'], ['pages/forge-studio.html']])('%s', (html) => {
	it('does not make the whole stage a live region', () => {
		const tag = read(html).match(/<section[^>]*\bid="stage"[^>]*>/);
		expect(tag, 'the #stage section exists').toBeTruthy();
		expect(tag[0]).not.toMatch(/aria-live="(polite|assertive)"/);
	});
});

describe('/forge stage list', () => {
	it('is not a live region either: the timeline announces each step itself', () => {
		const tag = read('pages/forge.html').match(/<ol[^>]*\bid="gen-stages"[^>]*>/);
		expect(tag).toBeTruthy();
		expect(tag[0]).not.toMatch(/aria-live="(polite|assertive)"/);
	});
});

describe('Forge Studio steps', () => {
	const src = read('src/forge-studio/forge.js');

	it('announces a step when it becomes active, once', () => {
		const body = fnBody(src, 'setStep');
		expect(body).toMatch(/state === 'active'/);
		expect(body).toMatch(/announcePolite\(/);
		expect(body).toMatch(/announcedStep/);
	});

	it('forgets the last announced step when a new run starts', () => {
		const reset = src.indexOf('// Reset the generating panel to its real starting state for this run.');
		expect(reset).toBeGreaterThan(-1);
		const next = src.slice(reset, reset + 400);
		expect(next).toMatch(/announcedStep = null;/);
	});
});
