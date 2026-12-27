// Drift guard between /api/forge (api/forge.js) and its ChatGPT clone
// /api/gpt-forge (api/gpt-forge.js).
//
// The clone exists to diverge in behavior, so this does NOT pin byte parity
// (tests/api/gpt-forge-clone.test.js explains why). What it pins is the
// contract surface: the error codes each handler can answer with, the body
// fields it reads from a request, the query parameters it accepts and the
// request headers it reads. Fixes to one file have repeatedly missed the
// other (forge-hardening order 154 found a storage-outage fix, a view-label
// fix and the API-key credits payer that never reached the clone). When one
// side gains an error code or option the other lacks, this fails and names
// it, so the author either ports it or records here why the difference is
// intended.
//
// Every intentional difference carries its reason. An entry that no longer
// matches either file fails too, so the list stays true.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, it, expect } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FORGE = 'api/forge.js';
const CLONE = 'api/gpt-forge.js';

// Comments mention codes and fields in prose; only code counts.
function stripComments(src) {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.split('\n')
		.map((line) => line.replace(/^\s*\/\/.*$/, ''))
		.join('\n');
}

function collect(src, patterns) {
	const out = new Set();
	for (const re of patterns) for (const m of src.matchAll(re)) out.add(m[1]);
	return out;
}

const EXTRACTORS = {
	'error code': (src) =>
		collect(src, [/\berror(?:_code)?:\s*'([a-z0-9_]+)'/g, /\bforgeFailureBody\(\s*'([a-z0-9_]+)'/g]),
	'body field': (src) =>
		collect(src, [/\bbody\??\.([a-zA-Z_][a-zA-Z0-9_]*)/g, /\bbody\??\.?\[\s*'([a-zA-Z_]+)'\s*\]/g]),
	'query parameter': (src) =>
		collect(src, [/searchParams\.(?:get|has)\(\s*'([a-zA-Z_]+)'/g, /\bq\.(?:get|has)\(\s*'([a-zA-Z_]+)'/g]),
	'request header': (src) => collect(src, [/\breq\.headers(?:\?\.)?\[\s*'([a-z0-9-]+)'\s*\]/g]),
};

// Present in api/forge.js only, on purpose.
const FORGE_ONLY = {
	'error code': {
		invalid_progress_id:
			'The website sends a progress_id so the forge page can show live stage crumbs; ChatGPT polls the job instead.',
		invalid_world:
			'Admitting a forged model into a world is a website destination; the ChatGPT clone only returns the model.',
	},
	'body field': {
		progress_id: 'Website stage crumbs (see invalid_progress_id).',
		destination: 'Website creation context (world or agent destination); ChatGPT has no destination picker.',
		source: 'Website creation context that tags which page started the forge.',
		visibility: 'Website creation context for a public or private gallery entry; ChatGPT results stay private to the account.',
	},
	'query parameter': {
		progress: 'The website progress-crumb poll endpoint.',
		status: 'The free-generation status line the website pages and bots read before anyone presses Generate; ChatGPT only polls the jobs it submitted.',
		territory: 'GET ?territory lists the engines a visitor region excludes, for the website engine picker; ChatGPT has no picker and hears the exclusion in the refusal itself.',
	},
	'request header': {
		'x-forge-background':
			'Set only by api/forge-batch.js (kit items) and the daily smoke cron, both of which call /api/forge; nothing sends it to the clone.',
	},
};

// Present in api/gpt-forge.js only, on purpose.
const CLONE_ONLY = {
	'error code': {
		unknown_job: 'The clone resolves submit tickets (t1. handles) and job ids itself and names a mistyped or expired one.',
	},
	'body field': {
		line_url: 'The waiting-line answer is rewritten to the ChatGPT line page, which only the clone serves.',
	},
	'query parameter': {},
	'request header': {},
};

const sources = {
	[FORGE]: stripComments(readFileSync(join(ROOT, FORGE), 'utf8')),
	[CLONE]: stripComments(readFileSync(join(ROOT, CLONE), 'utf8')),
};

describe('api/forge.js and api/gpt-forge.js accept the same contract', () => {
	for (const [kind, extract] of Object.entries(EXTRACTORS)) {
		const forge = extract(sources[FORGE]);
		const clone = extract(sources[CLONE]);

		it(`every ${kind} in ${FORGE} is in ${CLONE} or listed as forge-only`, () => {
			const missing = [...forge].filter((x) => !clone.has(x) && !(x in FORGE_ONLY[kind])).sort();
			expect(
				missing,
				`${FORGE} has ${kind}(s) ${missing.join(', ')} that ${CLONE} lacks. Port the change to ${CLONE}, ` +
					`or add each to FORGE_ONLY['${kind}'] in tests/api/gpt-forge-parity.test.js with the reason it is website-only.`,
			).toEqual([]);
		});

		it(`every ${kind} in ${CLONE} is in ${FORGE} or listed as clone-only`, () => {
			const missing = [...clone].filter((x) => !forge.has(x) && !(x in CLONE_ONLY[kind])).sort();
			expect(
				missing,
				`${CLONE} has ${kind}(s) ${missing.join(', ')} that ${FORGE} lacks. Port the change to ${FORGE}, ` +
					`or add each to CLONE_ONLY['${kind}'] in tests/api/gpt-forge-parity.test.js with the reason it is ChatGPT-only.`,
			).toEqual([]);
		});

		it(`every listed ${kind} difference is still a real difference`, () => {
			const staleForge = Object.keys(FORGE_ONLY[kind]).filter((x) => !forge.has(x) || clone.has(x));
			const staleClone = Object.keys(CLONE_ONLY[kind]).filter((x) => !clone.has(x) || forge.has(x));
			expect(
				[...staleForge, ...staleClone].sort(),
				`These listed ${kind} differences no longer hold; remove them from the lists in tests/api/gpt-forge-parity.test.js.`,
			).toEqual([]);
		});
	}

	it('the extractors see the shared contract, so an empty match cannot pass silently', () => {
		const codes = EXTRACTORS['error code'](sources[CLONE]);
		for (const code of ['storage_unavailable', 'rate_limited', 'reference_moderated']) {
			if (EXTRACTORS['error code'](sources[FORGE]).has(code)) expect(codes.has(code), code).toBe(true);
		}
		expect(codes.size).toBeGreaterThan(20);
		expect(EXTRACTORS['body field'](sources[CLONE]).has('prompt')).toBe(true);
		expect(EXTRACTORS['query parameter'](sources[CLONE]).size).toBeGreaterThan(2);
	});
});
