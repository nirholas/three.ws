#!/usr/bin/env node
// Prove the storage fallback bucket works, with the code production runs:
// write, read, range, list, copy, conditional write, a browser upload, delete.
//
//   node scripts/storage-fallback-check.mjs
//
// Reads STORAGE_FALLBACK_* from the environment, writes only under
// ops/fallback-check/ and removes what it wrote. Prints no key or signed URL.
// Exits 1 when a call the app depends on fails. `--wait 180` keeps retrying the
// first write for that many seconds, because a new access policy takes a while
// to apply.

import { createHash, randomUUID } from 'node:crypto';
import {
	fallbackBucket,
	fallbackCopy,
	fallbackDelete,
	fallbackGet,
	fallbackHead,
	fallbackList,
	fallbackPresignPut,
	fallbackPut,
	fallbackPutIfGeneration,
	fallbackStoreName,
} from '../api/_lib/storage-fallback.js';

const waitAt = process.argv.indexOf('--wait');
const waitMs = waitAt > 0 ? Number(process.argv[waitAt + 1]) * 1000 : 0;
const ORIGIN = 'https://three.ws';
const dir = `ops/fallback-check/${randomUUID()}`;
const key = `${dir}/a b's.glb`;
const body = Buffer.from(`three.ws storage check ${new Date().toISOString()}`);
const md5 = createHash('md5').update(body).digest('base64');

const must = (ok, what) => {
	if (!ok) throw new Error(what);
};

async function firstWrite() {
	const until = Date.now() + waitMs;
	for (;;) {
		try {
			return await fallbackPut({ key, body, contentType: 'model/gltf-binary', metadata: { check: 'yes' }, contentMd5: md5 });
		} catch (err) {
			if (Date.now() >= until) throw err;
			await new Promise((r) => setTimeout(r, 5_000));
		}
	}
}

const STEPS = [
	['write with checksum', firstWrite],
	['read back', async () => {
		const got = await fallbackGet(key);
		must(got?.body.equals(body), 'the bytes differ');
		must(got.metadata.check === 'yes', 'the metadata is missing');
	}],
	['read a range', async () => must((await fallbackGet(key, { range: 'bytes=0-4' })).body.toString() === 'three', 'wrong range')],
	['head', async () => must((await fallbackHead(key))?.ContentLength === body.length, 'wrong length')],
	['missing key answers null', async () => must((await fallbackGet(`${dir}/none`)) === null, 'expected null')],
	['copy', async () => must(await fallbackCopy({ fromKey: key, toKey: `${dir}/copy.glb` }), 'the source was not found')],
	['list', async () => must((await fallbackList({ prefix: `${dir}/` })).objects.some((o) => o.key === key), 'the object is not listed')],
	['create only if absent', async () => {
		const at = { key: `${dir}/state.json`, body: '{}', contentType: 'application/json' };
		const version = await fallbackPutIfGeneration({ ...at, ifGenerationMatch: '0' });
		must(version, 'the first create was refused');
		must((await fallbackPutIfGeneration({ ...at, ifGenerationMatch: '0' })) === null, 'a second create was accepted');
		must(await fallbackPutIfGeneration({ ...at, ifGenerationMatch: version }), 'a replace of the current version was refused');
	}],
	['browser upload', async () => {
		const url = await fallbackPresignPut({ key: `${dir}/upload.glb`, contentType: 'model/gltf-binary' });
		const preflight = await fetch(url, {
			method: 'OPTIONS',
			headers: { origin: ORIGIN, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type' },
		});
		const allowed = preflight.headers.get('access-control-allow-origin');
		const put = await fetch(url, { method: 'PUT', headers: { origin: ORIGIN, 'content-type': 'model/gltf-binary' }, body });
		must(put.ok, `the signed upload answered ${put.status}`);
		must(preflight.ok && (allowed === '*' || allowed === ORIGIN), `the store does not allow uploads from ${ORIGIN} (CORS)`);
	}],
];

if (!fallbackBucket()) {
	console.error('STORAGE_FALLBACK_BUCKET is not set');
	process.exit(1);
}
console.log(`${fallbackStoreName()} bucket ${fallbackBucket()}`);
let failed = 0;
for (const [name, step] of STEPS) {
	try {
		await step();
		console.log(`  ok    ${name}`);
	} catch (err) {
		failed += 1;
		console.log(`  FAIL  ${name}: ${String(err?.message || err).slice(0, 240)}`);
		if (step === firstWrite) break;
	}
}
for (const name of ["a b's.glb", 'copy.glb', 'state.json', 'upload.glb']) await fallbackDelete(`${dir}/${name}`).catch(() => {});
process.exit(failed ? 1 : 0);
