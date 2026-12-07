#!/usr/bin/env node
// validate-usdz: check a USDZ file against the package rules Apple Quick Look
// enforces (zip, every entry stored uncompressed, 64-byte aligned data, the
// root .usda/.usdc layer first, no encryption). Uses the same validator the
// tests and the browser share (src/usdz-validate.js).
//
// Usage:
//   node scripts/validate-usdz.mjs <file.usdz | https://.../model.usdz> [...more]
//
// For a URL it also checks what the server sends: Quick Look only opens a
// USDZ served as model/vnd.usdz+zip (or the older model/usd), and it is
// size-sensitive, so the byte count is reported. Exit code 0 only when every
// input passes.

import { readFile } from 'node:fs/promises';
import { validateUsdz } from '../src/usdz-validate.js';

const USDZ_TYPES = new Set(['model/vnd.usdz+zip', 'model/usd', 'model/vnd.pixar.usd']);

async function load(input) {
	if (/^https?:\/\//i.test(input)) {
		const res = await fetch(input, { signal: AbortSignal.timeout(60_000) });
		if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${input}`);
		const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
		return { bytes: new Uint8Array(await res.arrayBuffer()), type };
	}
	return { bytes: new Uint8Array(await readFile(input)), type: null };
}

async function check(input) {
	const { bytes, type } = await load(input);
	const report = validateUsdz(bytes);
	const errors = [...report.errors];
	if (type !== null && !USDZ_TYPES.has(type)) {
		errors.push(`served as "${type || 'no content-type'}"; Quick Look needs model/vnd.usdz+zip.`);
	}
	const mb = (bytes.length / (1024 * 1024)).toFixed(2);
	console.log(`\n${input}`);
	console.log(`  ${bytes.length} bytes (${mb} MB)${type !== null ? `, content-type ${type || '(none)'}` : ''}`);
	for (const e of report.entries) {
		console.log(`  entry ${e.name}  method ${e.method}  ${e.size} bytes  data at ${e.dataOffset}${e.dataOffset % 64 ? ' (misaligned)' : ''}`);
	}
	if (errors.length) {
		for (const e of errors) console.log(`  FAIL ${e}`);
	} else {
		console.log('  PASS: stored, 64-byte aligned, root layer first');
	}
	return errors.length === 0;
}

const inputs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!inputs.length) {
	console.error('validate-usdz: pass one or more .usdz files or URLs');
	process.exit(2);
}

let ok = true;
for (const input of inputs) {
	try {
		if (!(await check(input))) ok = false;
	} catch (err) {
		console.log(`\n${input}\n  FAIL ${err.message}`);
		ok = false;
	}
}
process.exit(ok ? 0 : 1);
