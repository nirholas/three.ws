#!/usr/bin/env node
// Re-render the hero frame (gallery thumbnail and share image) of saved Scene
// Forge scenes through the current three-live worker, and give scenes saved
// under the old generic "Hand-written scene" title a real one.
//
// Scenes built before 2026-12-02 carry the compiler's debug view as their hero:
// reference grid, AABB wireframes, node-name callouts and the "CAMERA" label.
// The worker now renders a clean beauty frame; this rebuilds each scene's
// script with it, uploads the frame under a content-addressed key (so no edge
// cache can serve the old one at the new URL), and points the row at it. The
// old hero object is left in place. Rerunning is safe: an unchanged frame
// hashes to the same key.
//
//   npm run scene-forge:rehero -- --prod-env                 dry run, every scene
//   npm run scene-forge:rehero -- --prod-env --apply         rebuild every scene
//   npm run scene-forge:rehero -- <scene-id>... --prod-env --apply
//
// --prod-env  read DATABASE_URL, PUBLIC_APP_ORIGIN, S3_*, STORAGE_FALLBACK_*,
//             GCP_THREE_LIVE_URL and THREE_LIVE_WORKER_TOKEN from the
//             three-ws-api Cloud Run service into this process only; nothing
//             is written to disk. Without it the script uses its own env.
//             When the shell already sets GCP_THREE_LIVE_URL and
//             THREE_LIVE_WORKER_TOKEN, that worker is used instead of
//             production's (a local build of an undeployed worker change):
//               GCP_THREE_LIVE_URL=http://localhost:8787 \
//               THREE_LIVE_WORKER_TOKEN=dev-token npm run scene-forge:rehero -- --prod-env --apply
//             Writes that land in the GCS fallback bucket are signed with
//             `gcloud auth print-access-token` (the operator's account).
// --limit N   at most N scenes, newest first (default 500).
//
// Exit codes: 0 every scene done (or the dry run listed them); 1 at least one
// scene failed to rebuild, upload or verify; 2 usage error.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { SERVICE, loadCloudRunEnv } from './lib/cloud-run-env.mjs';

const ENV_WANTED = /^(DATABASE_URL|PUBLIC_APP_ORIGIN|S3_[A-Z_]+|STORAGE_FALLBACK_[A-Z_]+|GCP_THREE_LIVE_URL|THREE_LIVE_WORKER_TOKEN)$/;
const WORKER_VARS = ['GCP_THREE_LIVE_URL', 'THREE_LIVE_WORKER_TOKEN'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENERIC_TITLE = 'Hand-written scene';

function usage(msg) {
	if (msg) console.error(`scene-forge-rehero: ${msg}`);
	console.error('Usage: npm run scene-forge:rehero -- [<scene-id>...] [--prod-env] [--apply] [--limit N]');
	process.exit(2);
}

function parseArgs(argv) {
	const out = { ids: [], apply: false, prodEnv: false, limit: 500 };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--apply') out.apply = true;
		else if (a === '--prod-env') out.prodEnv = true;
		else if (a === '--limit') {
			out.limit = Number.parseInt(argv[++i], 10);
			if (!Number.isInteger(out.limit) || out.limit < 1) usage('--limit needs a positive integer');
		} else if (UUID.test(a)) out.ids.push(a.toLowerCase());
		else usage(`unknown argument ${a}`);
	}
	return out;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.prodEnv) {
	const localWorker = WORKER_VARS.every((k) => process.env[k]);
	const n = loadCloudRunEnv({ wanted: ENV_WANTED, required: ['DATABASE_URL', 'S3_BUCKET', ...WORKER_VARS], keep: localWorker ? WORKER_VARS : [] });
	console.log(`loaded ${n} production env vars from ${SERVICE} (in memory only)${localWorker ? `; building with the worker at ${process.env.GCP_THREE_LIVE_URL}` : ''}`);
}

// Imported after the env is loaded: these modules read it at import time.
const { sql } = await import('../api/_lib/db.js');
const { putObject, cdnUrl, objectStorageConfigured } = await import('../api/_lib/r2.js');
const { buildScene, sceneWorkerConfigured } = await import('../api/_lib/scene-forge/worker.js');
const { updateSceneCard } = await import('../api/_lib/scene-forge/store.js');
const { codeSceneTitle } = await import('../api/_lib/scene-forge/service.js');
const { parseSceneMeta } = await import('../api/_lib/scene-forge/prompt.js');

if (opts.apply && !sceneWorkerConfigured()) usage('GCP_THREE_LIVE_URL and THREE_LIVE_WORKER_TOKEN are not set (pass --prod-env)');
if (opts.apply && !objectStorageConfigured()) usage('object storage is not configured (pass --prod-env)');

// While R2 refuses its credential every write lands in the GCS fallback bucket.
// Off Cloud Run, sign those writes as the operator (gcloud) rather than as this
// machine's metadata identity, whose scopes do not include storage writes.
if (opts.apply && process.env.STORAGE_FALLBACK_BUCKET && !process.env.K_SERVICE) {
	const { useOperatorAccessToken } = await import('../api/_lib/gcp-auth.js');
	const r = spawnSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' });
	if (r.status !== 0) usage(`gcloud auth print-access-token failed (${(r.stderr || '').trim().split('\n').pop()}); run gcloud auth login or set CLOUDSDK_CORE_ACCOUNT`);
	useOperatorAccessToken(r.stdout);
}

const rows = opts.ids.length
	? await sql`
		select s.id, s.title, s.prompt, s.code, s.files->>'hero' as hero, p.title as parent_title
		from scene_forge_scenes s left join scene_forge_scenes p on p.id = s.parent_id
		where s.id = any(${opts.ids}::uuid[])
		order by s.created_at desc`
	: await sql`
		select s.id, s.title, s.prompt, s.code, s.files->>'hero' as hero, p.title as parent_title
		from scene_forge_scenes s left join scene_forge_scenes p on p.id = s.parent_id
		order by s.created_at desc
		limit ${opts.limit}`;

const missing = opts.ids.filter((id) => !rows.some((r) => r.id === id));
for (const id of missing) console.error(`${id}  no such scene`);
console.log(`${rows.length} scene(s)${opts.apply ? '' : ' (dry run: pass --apply to rebuild)'}`);

let failed = missing.length;
for (const row of rows) {
	const label = `${row.id}  "${row.title}"`;
	if (!opts.apply) {
		console.log(`${label}\n    hero ${row.hero || '(none)'}`);
		continue;
	}
	try {
		const build = await buildScene(row.code);
		if (!build?.ok || !build.hero?.base64) throw new Error(`build ${build?.stage || 'failed'}: ${build?.error || 'no hero frame'}`);
		const png = Buffer.from(build.hero.base64, 'base64');
		const key = `scene-forge/${row.id}/hero-${createHash('sha256').update(png).digest('hex').slice(0, 16)}.png`;
		await putObject({ key, body: png, contentType: 'image/png', metadata: { source: 'scene-forge-rehero' } });
		const hero = cdnUrl(key);
		const res = await fetch(hero, { headers: { 'cache-control': 'no-cache' } });
		const type = res.headers.get('content-type') || '';
		await res.body?.cancel().catch(() => {});
		if (!res.ok || !type.startsWith('image/png')) throw new Error(`uploaded frame does not serve: ${res.status} ${type}`);
		let title = null;
		if (row.title === GENERIC_TITLE) {
			const next = codeSceneTitle({ meta: parseSceneMeta(row.code), parent: row.parent_title ? { title: row.parent_title } : null, prompt: row.prompt || '', validation: build.validation });
			if (next !== GENERIC_TITLE) title = next;
		}
		if (!(await updateSceneCard(row.id, { hero, title }))) throw new Error('row update changed nothing');
		console.log(`${label}\n    hero ${hero} (${png.length} bytes)${title ? `\n    title "${title}"` : ''}`);
	} catch (err) {
		failed++;
		console.error(`${label}\n    FAILED ${err?.message || err}`);
	}
}

process.exit(failed ? 1 : 0);
