#!/usr/bin/env node
// Where the distribution and token-utility work stands, read live from production.
//
//   npm run distribution:status                 # against https://three.ws
//   npm run distribution:status -- --json
//   npm run distribution:status -- --base http://localhost:3000
//
// Read-only and keyless. Exits 1 while anything is open. What each item means and how to
// close it: docs/distribution-checklist.md.

import { runItems } from './lib/distribution-items.mjs';

const args = process.argv.slice(2);
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : 'https://three.ws';

async function read(path) {
	const res = await fetch(new URL(path, base), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
	const body = await res.json().catch(() => null);
	if (!body) throw new Error(`HTTP ${res.status} with no JSON body`);
	return body;
}

const results = await runItems(read);
const openItems = results.filter((r) => !r.done);

if (args.includes('--json')) {
	console.log(JSON.stringify(results.map(({ id, title, done, detail, waiting_on }) => ({ id, title, done, detail, waiting_on })), null, 2));
} else {
	for (const r of results) {
		console.log(`${r.done ? '[done]' : '[open]'} ${r.title}  (${r.id})`);
		console.log(`       ${r.detail}`);
		if (r.waiting_on.length) console.log(`       do first: ${r.waiting_on.join(', ')}`);
	}
	console.log(`\n${results.length - openItems.length} of ${results.length} done. How to close each one: docs/distribution-checklist.md`);
}
process.exit(openItems.length ? 1 : 0);
