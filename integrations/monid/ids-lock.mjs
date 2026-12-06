#!/usr/bin/env node
// Adds the three.ws endpoint ids to a monid-ai/monid checkout's connectors/ids.lock.json.
//
// Monid's lock is a sorted list of every published endpoint id. Its own
// `deno task ids:check --update` would also rewrite lines for other providers
// whose ids drifted upstream, so this adds only the threews lines, each at its
// sorted position, and leaves the rest of the file byte-for-byte.
//
// Usage: node integrations/monid/ids-lock.mjs <path to connectors/ids.lock.json>

import { readFileSync, writeFileSync } from 'node:fs';

export const THREEWS_IDS = ['threews#api/print/color', 'threews#image-to-3d', 'threews#text-to-3d'];

/** Returns the lock text with every THREEWS_IDS entry present, or the input unchanged. */
export function addThreewsIds(text) {
	const lock = JSON.parse(text);
	if (!Array.isArray(lock.endpoints)) throw new Error('ids.lock.json has no endpoints array');
	const missing = THREEWS_IDS.filter((id) => !lock.endpoints.includes(id));
	if (!missing.length) return text;
	lock.endpoints = [...lock.endpoints, ...missing].sort();
	// Deno fmt style: 4-space indent, trailing newline.
	return `${JSON.stringify(lock, null, 4)}\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const file = process.argv[2];
	if (!file) {
		console.error('usage: node integrations/monid/ids-lock.mjs <connectors/ids.lock.json>');
		process.exit(2);
	}
	const before = readFileSync(file, 'utf8');
	const after = addThreewsIds(before);
	if (after !== before) writeFileSync(file, after);
	console.log(after === before ? 'threews ids already in the lock' : `added threews ids to ${file}`);
}
