#!/usr/bin/env node
// Lists every server file that can spend the platform xAI key (GROK_API_KEY /
// XAI_API_KEY) and says whether it applies the internal-only rule.
//
// The rule (api/_lib/xai-access.js): a caller's own saved xAI key (BYOK) may
// always be used; the platform key serves internal (admin) accounts only, until
// the owner has tested every Grok feature. A file "spends" when it reads the key
// itself or calls one of the xAI client modules below. It is "gated" when it
// decides the caller first, through xaiKeyFor / hostXaiAllowed / xaiCallKey or
// one of the gated helpers built on them.
//
//   npm run check:xai-gate            print the report, exit 0
//   npm run check:xai-gate -- --strict  exit 1 while any file is ungated
//   npm run check:xai-gate -- --json    the same report as JSON
//
// Static, per file: a gated file can still have an ungated branch, so a "gated"
// row means the file applies the rule, not that every path in it was proven.
// Tests prove the paths; this script finds the files nobody has looked at yet.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCAN = ['api', 'server'];

// Modules that hold the key or the rule. They make a request for whoever their
// caller let in, so their callers are what this report judges.
const CLIENTS = new Map([
	['api/_lib/env.js', 'reads the environment'],
	['api/_lib/xai-access.js', 'the rule itself'],
	['api/_lib/xai-key-gate.js', 'holds the key out of process.env and opens it per API request for internal accounts only'],
	['api/_lib/xai-image.js', 'image client: takes opts.apiKey for a caller\'s own key'],
	['api/_lib/xai-video.js', 'video client: takes apiKey for a caller\'s own key'],
	['api/_lib/xai-tts.js', 'speech client'],
	['api/_lib/xai-usage.js', 'usage ledger: compares a key with the platform key, never sends it'],
	['api/_lib/agent-grok-key.js', 'the saved BYOK key store'],
]);
// The client functions that send a paid request. Importing only a presence
// check (xaiImageConfigured), an error class or a constant spends nothing.
const SPENDERS = {
	'xai-image': ['generateXaiImage', 'editXaiImage'],
	'xai-video': ['createVideoJob'],
	'xai-tts': ['synthesizeXaiSpeech'],
};
const CLIENT_IMPORT = /import\s*\{([^}]*)\}\s*from\s*['"][^'"]*\/(xai-image|xai-video|xai-tts)\.js['"]/g;
const KEY_READ = /\b(GROK_API_KEY|XAI_API_KEY|XAI_INTERNAL_KEY)\b/;
const GATE = /\b(xaiKeyFor|hostXaiAllowed|xaiCallKey|critiqueGrokKey|isInternalAccount)\b/;

const args = new Set(process.argv.slice(2));

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		if (name === 'node_modules' || name.startsWith('.')) continue;
		const p = join(dir, name);
		const st = statSync(p);
		if (st.isDirectory()) walk(p, out);
		else if (/\.(m?js)$/.test(name)) out.push(p);
	}
	return out;
}

// Comments name the key in prose ("not the platform's GROK_API_KEY"); only code counts.
function code(src) {
	return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const rows = [];
for (const abs of SCAN.flatMap((d) => walk(join(ROOT, d)))) {
	const file = relative(ROOT, abs).split('\\').join('/');
	if (CLIENTS.has(file)) continue;
	const src = code(readFileSync(abs, 'utf8'));
	const lines = src.split('\n');
	const keyLines = lines.flatMap((l, i) => (KEY_READ.test(l) ? [i + 1] : []));
	const clients = [];
	for (const [, names, mod] of src.matchAll(CLIENT_IMPORT)) {
		const imported = names.split(',').map((n) => n.trim().split(/\s+as\s+/)[0]);
		for (const fn of SPENDERS[mod]) if (imported.includes(fn) && !clients.includes(fn)) clients.push(fn);
	}
	if (!keyLines.length && !clients.length) continue;
	rows.push({ file, gated: GATE.test(src), keyLines, clients });
}
rows.sort((a, b) => Number(a.gated) - Number(b.gated) || a.file.localeCompare(b.file));

const ungated = rows.filter((r) => !r.gated);
if (args.has('--json')) {
	console.log(JSON.stringify({ clients: Object.fromEntries(CLIENTS), files: rows }, null, 2));
} else {
	const how = (r) => [r.keyLines.length ? `reads the key at line ${r.keyLines.join(', ')}` : '', r.clients.length ? `calls ${r.clients.join(', ')}` : ''].filter(Boolean).join('; ');
	console.log(`xAI platform key: ${rows.length} files can spend it, ${rows.length - ungated.length} gated, ${ungated.length} not gated.\n`);
	if (ungated.length) {
		console.log('Not gated (any signed-in user, or anyone, can spend the platform key here):');
		for (const r of ungated) console.log(`  ${r.file}  (${how(r)})`);
		console.log('');
	}
	console.log('Gated (BYOK, or the platform key for internal accounts only):');
	for (const r of rows.filter((x) => x.gated)) console.log(`  ${r.file}  (${how(r)})`);
	console.log('\nClient modules (judged through their callers):');
	for (const [f, why] of CLIENTS) console.log(`  ${f}  ${why}`);
}
if (args.has('--strict') && ungated.length) process.exit(1);
