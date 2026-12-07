// Every other way into Forge (the homepage, /forge-spark, the embed's "Make
// your own" link, remix links) hands a prompt over as /forge?prompt=...
// URLSearchParams already decodes that value; /forge and the Forge Studio copy
// then ran decodeURIComponent over it a second time. A prompt with a bare "%"
// ("50% scale bust") threw URIError at module top level, which stopped the
// rest of the page script, and an encoded "%25" came back as the wrong text.
// These tests run each page's own query handler, sliced from its source.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { promptFromQuery } from '../src/forge-entry-handoff.js';

function handlerFrom(file) {
	const src = readFileSync(file, 'utf8');
	const block = src.match(/\(function handleQueryParams\(\) \{[\s\S]*?\n\}\)\(\);/);
	if (!block) throw new Error(`handleQueryParams not found in ${file}`);
	return (search) => {
		const prompt = { value: '', focus() {}, dispatchEvent() {} };
		const env = { location: { search }, els: { prompt }, window: {} };
		// eslint-disable-next-line no-new-func
		const run = new Function(
			'location',
			'els',
			'setMode',
			'window',
			'promptFromQuery',
			'Event',
			block[0],
		);
		run(env.location, env.els, () => {}, env.window, promptFromQuery, class {});
		return prompt.value;
	};
}

describe.each([
	['src/forge.js', 1000],
	['src/forge-studio/forge.js', 300],
])('%s ?prompt= prefill', (file, max) => {
	const prefill = handlerFrom(file);

	it('keeps a bare percent sign instead of throwing', () => {
		expect(() => prefill('?prompt=50%25+scale+bust%')).not.toThrow();
		expect(prefill('?prompt=a+bust+at+50%')).toBe('a bust at 50%');
	});

	it('decodes the value exactly once', () => {
		expect(prefill('?prompt=100%2525+wool')).toBe('100%25 wool');
		expect(prefill('?prompt=a+potted+monstera+plant')).toBe('a potted monstera plant');
	});

	it('caps the prompt at the textarea maxlength', () => {
		expect(prefill(`?prompt=${'x'.repeat(max + 200)}`)).toHaveLength(max);
	});
});
