#!/usr/bin/env node
// Post-quantum source scan across one or many checkouts.
//
//   node scripts/pq-scan.mjs <repo-dir> [...]          human summary
//   node scripts/pq-scan.mjs --json <repo-dir> [...]   one JSON line per repo
//   node scripts/pq-scan.mjs --root <dir-of-repos>     every subdirectory
//
// Exit code 1 when any repo needs a fix (classical key establishment, a TLS
// setting or runtime that blocks ML-KEM, or sub-256-bit symmetric crypto), so
// it can gate a pass. Rules and classes: scripts/lib/pq-scan.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { scanRepo, summarize } from './lib/pq-scan.mjs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const rootIdx = args.indexOf('--root');
let dirs = args.filter((a, i) => !a.startsWith('--') && (rootIdx === -1 || i !== rootIdx + 1));
if (rootIdx !== -1) {
	const root = args[rootIdx + 1];
	if (!root) {
		console.error('--root needs a directory');
		process.exit(2);
	}
	dirs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(root, e.name)).sort();
}
if (!dirs.length) {
	console.error('usage: pq-scan.mjs [--json] <repo-dir> [...] | --root <dir>');
	process.exit(2);
}

let needsFix = false;
for (const dir of dirs) {
	const { files, hits } = scanRepo(dir);
	const { action, counts } = summarize(hits);
	if (action === 'fix') needsFix = true;
	const repo = path.basename(path.resolve(dir));
	if (json) {
		process.stdout.write(JSON.stringify({ repo, files, action, counts, hits }) + '\n');
		continue;
	}
	console.log(`${repo}: ${action} (${files} files) ${JSON.stringify(counts)}`);
	for (const h of hits.filter((h) => h.cls !== 'chain')) console.log(`  ${(h.allowed ? 'allowed' : h.cls).padEnd(7)} ${h.rule.padEnd(22)} ${h.file}:${h.line}  ${h.text}`);
}
// Set the code and let Node exit on its own: process.exit() would cut off a
// --json report still draining into a pipe.
process.exitCode = needsFix ? 1 : 0;
