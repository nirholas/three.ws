/**
 * Scene kit: one idea in, a matching set of 3D objects out (docs/scene-kit.md,
 * page /forge/kit).
 *
 *   POST /api/scene-kit?action=propose  { idea, count? }
 *        -> { idea, style, objects: [{ name, prompt, size_m, forge_prompt }],
 *             model, provider, nvidia, estimate }
 *        Brainstorm 4 to 12 objects with Nemotron on NVIDIA NIM (falling back
 *        through the platform LLM chain), strictly validated. The idea is
 *        moderated first on chat's NemoGuard path.
 *   GET  /api/scene-kit?estimate=<n>
 *        -> the honest time for n objects from the image rung's current rate
 *           and the measured median Forge job.
 *   GET  /api/scene-kit?batch=<id>&deliver=zip      every GLB, manifest.json,
 *        import_kit.py (Blender) and a README, as one zip.
 *   GET  /api/scene-kit?batch=<id>&deliver=blender  import_kit.py alone; it
 *        downloads the GLBs itself.
 *   GET  /api/scene-kit?batch=<id>&deliver=usd      starts (or reads) one
 *        OpenUSD export per finished object on workers/usd-export, exactly as
 *        /api/forge/export-usd calls it, and answers their progress.
 *   GET  /api/scene-kit?batch=<id>&deliver=usd&download=1  when every export
 *        has finished: scene.usda referencing objects/<slug>/asset.usd on a
 *        ground plane at each size hint, plus each asset, as one zip.
 *
 * Generating the objects is not done here: the page starts the kit as a batch
 * of kind 'kit' on /api/forge-batch, which runs one object at a time and yields
 * the image rung to every interactive visitor (the fairness gate).
 */

import { Zip, ZipPassThrough, ZipDeflate, unzipSync } from 'fflate';
import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { resolveCreator, requireCreator } from './_lib/creator-account.js';
import { selfOrigin } from './_lib/self-origin.js';
import { sql } from './_lib/db.js';
import { REFERENCE_LINE, lineRate } from './_lib/forge-line.js';
import { DEFAULT_BACKEND_FOR_PATH, DEFAULT_TIER, estimateEtaSeconds } from './_lib/forge-tiers.js';
import { startUsdExport, UsdExportError } from './_lib/usd-export.js';
import { loadOwnedBatch, MAX_KIT_ITEMS } from './forge-batch.js';
import {
	SceneKitError,
	MIN_OBJECTS,
	MAX_OBJECTS,
	readIdea,
	brainstorm,
	kitPrompt,
	kitEstimate,
	slugs,
	composeStage,
	blenderScript,
	layoutKit,
} from './_lib/scene-kit.js';

const GLB_FETCH_TIMEOUT_MS = 60_000;
const MAX_GLB_BYTES = 120 * 1024 * 1024;

// ── estimate ────────────────────────────────────────────────

// The median wall time of a finished text-to-3D Forge job over the last day
// (the reference image plus the mesh), read from forge_creations. Cached per
// instance for a minute; a database outage falls back to the default lane's
// published estimate, and the basis says so.
let jobCache = { at: 0, value: null };
const JOB_CACHE_MS = 60_000;
const MIN_JOB_SAMPLES = 5;

async function measuredJob(now = Date.now()) {
	if (jobCache.value && now - jobCache.at < JOB_CACHE_MS) return jobCache.value;
	let value = null;
	try {
		const [row] = await sql`
			select count(*)::int as n,
				percentile_disc(0.5) within group (order by extract(epoch from (completed_at - created_at)) * 1000) as p50
			from forge_creations
			where status = 'done'
				and text_to_image_model is not null
				and completed_at is not null
				and completed_at >= created_at
				and created_at > now() - interval '1 day'
		`;
		if (row && row.n >= MIN_JOB_SAMPLES && Number(row.p50) > 0) {
			value = { ms: Math.round(Number(row.p50)), basis: 'measured', samples: row.n };
		}
	} catch {
		value = null;
	}
	if (!value) {
		const backendId = DEFAULT_BACKEND_FOR_PATH.image;
		value = { ms: estimateEtaSeconds({ backendId, tier: DEFAULT_TIER }) * 1000, basis: 'published', samples: 0 };
	}
	jobCache = { at: now, value };
	return value;
}

async function estimateFor(count) {
	const [rate, job] = await Promise.all([lineRate(REFERENCE_LINE).catch(() => null), measuredJob()]);
	return kitEstimate({ count, rate, job });
}

async function estimate(req, res, url) {
	const n = Number(url.searchParams.get('estimate'));
	if (!Number.isInteger(n) || n < 1 || n > MAX_KIT_ITEMS) {
		return json(res, 400, { error: 'invalid_count', message: `estimate must be a whole number from 1 to ${MAX_KIT_ITEMS}.` });
	}
	return json(res, 200, await estimateFor(n), { 'cache-control': 'no-store' });
}

// ── propose ─────────────────────────────────────────────────

async function propose(req, res) {
	const found = await resolveCreator(req, res);
	const key = found.user ? `user:${found.user.id}` : `ip:${clientIp(req)}`;
	const rl = await limits.sceneKitPropose(key);
	if (!rl.success) return rateLimited(res, rl, 'You have asked for a lot of kits this hour. Try again later.');
	const body = await readJson(req, 16_000).catch(() => null);
	const { idea, count } = readIdea(body);
	const kit = await brainstorm({ idea, count, userId: found.user?.id || null });
	const objects = kit.objects.map((o) => ({ ...o, forge_prompt: kitPrompt(o, kit.style) }));
	return json(res, 200, {
		idea: kit.idea,
		style: kit.style,
		objects,
		dropped: kit.dropped,
		provider: kit.provider,
		model: kit.model,
		nvidia: kit.nvidia,
		moderation: kit.moderation,
		limits: { min: MIN_OBJECTS, max: MAX_OBJECTS },
		estimate: await estimateFor(objects.length),
	});
}

// ── delivery ────────────────────────────────────────────────

function kitObjects(batch, origin) {
	const names = batch.items.map((i) => i.name || i.label || `Object ${i.index + 1}`);
	const slugList = slugs(names);
	return batch.items.map((item, i) => {
		const ok = item.status === 'done' && !!item.glb_url;
		const glb = item.glb_url ? new URL(item.glb_url, origin).toString() : null;
		return {
			index: item.index,
			name: names[i],
			slug: slugList[i],
			size_m: Number(item.size_m) || 1,
			prompt: item.prompt || '',
			status: item.status,
			ok,
			glb_url: ok ? glb : null,
			creation_id: item.creation_id || null,
			error: ok ? null : item.message || (item.status === 'done' ? 'no model file' : `not generated (${item.status})`),
		};
	});
}

const fileSafe = (s) =>
	String(s || 'kit')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40) || 'kit';

function manifest(batch, objects) {
	const layout = layoutKit(objects.map((o) => o.size_m));
	return {
		kind: 'three.ws/scene-kit',
		version: 1,
		kit_id: batch.batch_id,
		idea: batch.kit?.idea || '',
		style: batch.kit?.style || '',
		created_at: batch.created_at,
		units: 'meters, Z up; size_m is each object\'s longest dimension',
		ground: { width_m: layout.width, depth_m: layout.depth },
		objects: objects.map((o, i) => ({
			name: o.name,
			slug: o.slug,
			prompt: o.prompt,
			size_m: o.size_m,
			position_m: [layout.positions[i].x, layout.positions[i].y, 0],
			status: o.ok ? 'done' : 'not_generated',
			file: o.ok ? `models/${o.slug}.glb` : null,
			glb_url: o.glb_url,
			creation_id: o.creation_id,
			...(o.ok ? {} : { reason: o.error }),
		})),
		not_generated: objects.filter((o) => !o.ok).map((o) => o.name),
	};
}

function readme(batch, objects, extra = []) {
	const failed = objects.filter((o) => !o.ok);
	return [
		`three.ws scene kit: ${batch.kit?.idea || ''}`,
		`Style: ${batch.kit?.style || ''}`,
		'',
		`${objects.length - failed.length} of ${objects.length} objects generated.`,
		...(failed.length ? ['', 'Not generated:', ...failed.map((o) => `  - ${o.name}: ${o.error}`)] : []),
		'',
		...extra,
		'manifest.json lists every object with its prompt, size hint (meters) and place on the ground plane.',
		'Docs: https://three.ws/docs/scene-kit',
		'',
	].join('\n');
}

// Stream a zip to the response: entries are added in order, binary ones stored
// (GLBs and USD crates are already compressed), text ones deflated.
function zipStream(res, filename) {
	res.statusCode = 200;
	res.setHeader('content-type', 'application/zip');
	res.setHeader('content-disposition', `attachment; filename="${filename}"`);
	res.setHeader('cache-control', 'private, no-store');
	let done;
	const finished = new Promise((resolve, reject) => {
		done = { resolve, reject };
	});
	const zip = new Zip((err, chunk, final) => {
		if (err) return done.reject(err);
		res.write(Buffer.from(chunk));
		if (final) {
			res.end();
			done.resolve();
		}
	});
	const enc = new TextEncoder();
	return {
		text(name, body) {
			const f = new ZipDeflate(name, { level: 6 });
			zip.add(f);
			f.push(enc.encode(body), true);
		},
		bytes(name, data) {
			const f = new ZipPassThrough(name);
			zip.add(f);
			f.push(data, true);
		},
		async end() {
			zip.end();
			await finished;
		},
	};
}

async function fetchBytes(url, max = MAX_GLB_BYTES) {
	const u = new URL(url);
	if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('not an http(s) URL');
	const r = await fetch(u, { signal: AbortSignal.timeout(GLB_FETCH_TIMEOUT_MS) });
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	const buf = new Uint8Array(await r.arrayBuffer());
	if (buf.byteLength > max) throw new Error(`over ${Math.round(max / 1048576)} MB`);
	return buf;
}

async function ownedKit(req, res, who, batchId) {
	const { queue, batch } = await loadOwnedBatch(req, who, batchId);
	if (!queue) {
		json(res, 503, { error: 'queue_unavailable', message: 'Kits are unavailable right now. Try again in a few minutes.' });
		return null;
	}
	if (!batch || batch.kind !== 'kit') {
		json(res, 404, { error: 'kit_not_found', message: 'No kit with that id on your account in the last 24 hours.' });
		return null;
	}
	return batch;
}

async function deliverZip(req, res, batch, objects) {
	const done = objects.filter((o) => o.ok);
	if (!done.length) return json(res, 409, { error: 'nothing_ready', message: 'No object of this kit has finished yet.' });
	const z = zipStream(res, `${fileSafe(batch.kit?.idea)}-kit.zip`);
	for (const o of objects) {
		if (!o.ok) continue;
		try {
			z.bytes(`models/${o.slug}.glb`, await fetchBytes(o.glb_url));
		} catch (err) {
			o.ok = false;
			o.error = `download failed: ${err.message}`;
		}
	}
	z.text('manifest.json', JSON.stringify(manifest(batch, objects), null, 2));
	z.text('import_kit.py', blenderScript({ idea: batch.kit?.idea || '', style: batch.kit?.style || '', objects }));
	z.text(
		'README.txt',
		readme(batch, objects, [
			'Blender: run import_kit.py (blender --python import_kit.py, or Text Editor > Run Script). It imports models/*.glb at the kit layout.',
			'OpenUSD: download the USD stage from the kit page (it runs one export per object).',
			'',
		]),
	);
	await z.end();
}

function deliverBlender(res, batch, objects) {
	if (!objects.some((o) => o.ok)) return json(res, 409, { error: 'nothing_ready', message: 'No object of this kit has finished yet.' });
	res.statusCode = 200;
	res.setHeader('content-type', 'text/x-python; charset=utf-8');
	res.setHeader('content-disposition', `attachment; filename="${fileSafe(batch.kit?.idea)}-import_kit.py"`);
	res.setHeader('cache-control', 'private, no-store');
	res.end(blenderScript({ idea: batch.kit?.idea || '', style: batch.kit?.style || '', objects }));
}

// One export per finished object, started or read in parallel. The worker
// content-addresses its jobs, so asking again for the same GLB and options
// answers the running or finished task instead of starting a second one.
async function usdExports(objects) {
	return Promise.all(
		objects.map(async (o) => {
			if (!o.ok) return { ...o, usd: { status: 'skipped' } };
			try {
				const job = await startUsdExport({ src: o.glb_url, prompt: o.prompt || undefined, label: o.name.slice(0, 60), size_m: o.size_m });
				return { ...o, usd: job };
			} catch (err) {
				const message = err instanceof UsdExportError ? err.message : 'The OpenUSD exporter could not be reached.';
				return { ...o, usd: { status: 'error', error: message, code: err?.code || 'worker_unavailable' } };
			}
		}),
	);
}

function usdView(batch, rows) {
	const exporting = rows.filter((r) => r.ok);
	const pending = exporting.filter((r) => r.usd.status === 'queued' || r.usd.status === 'running');
	const exported = exporting.filter((r) => r.usd.status === 'done' && r.usd.files?.zip);
	const notConfigured = exporting.some((r) => r.usd.code === 'not_configured');
	return {
		kit_id: batch.batch_id,
		status: notConfigured ? 'unavailable' : pending.length ? 'running' : exported.length ? 'ready' : 'failed',
		ready: !pending.length && exported.length > 0,
		objects: rows.map((r) => ({
			name: r.name,
			slug: r.slug,
			status: r.ok ? r.usd.status : 'not_generated',
			stage: r.usd.stage_label || null,
			progress: r.usd.progress ?? null,
			error: r.ok ? r.usd.error || null : r.error,
		})),
		...(notConfigured ? { message: rows.find((r) => r.usd.code === 'not_configured').usd.error } : {}),
	};
}

async function deliverUsd(req, res, batch, objects, download) {
	if (!objects.some((o) => o.ok)) return json(res, 409, { error: 'nothing_ready', message: 'No object of this kit has finished yet.' });
	const rows = await usdExports(objects);
	const view = usdView(batch, rows);
	if (!download) return json(res, 200, view, { 'cache-control': 'no-store' });
	if (!view.ready) {
		return json(res, 409, { error: 'usd_not_ready', message: 'The OpenUSD exports are still running. Poll without download=1 until ready.', ...view });
	}
	const staged = [];
	const assets = [];
	for (const r of rows) {
		if (!r.ok || r.usd.status !== 'done' || !r.usd.files?.zip) {
			staged.push({ ...r, ok: false, error: r.ok ? `OpenUSD export failed: ${r.usd.error || r.usd.status}` : r.error });
			continue;
		}
		try {
			const files = unzipSync(await fetchBytes(r.usd.files.zip));
			let report = null;
			if (r.usd.files.report) report = JSON.parse(new TextDecoder().decode(await fetchBytes(r.usd.files.report, 8 * 1024 * 1024)));
			assets.push({ slug: r.slug, name: r.name, files, report, summary: r.usd.summary || null });
			staged.push(r);
		} catch (err) {
			staged.push({ ...r, ok: false, error: `OpenUSD package download failed: ${err.message}` });
		}
	}
	const stage = composeStage({ idea: batch.kit?.idea || '', style: batch.kit?.style || '', objects: staged });
	const z = zipStream(res, `${fileSafe(batch.kit?.idea)}-usd-stage.zip`);
	z.text('scene.usda', stage.usda);
	for (const a of assets) {
		for (const [name, data] of Object.entries(a.files)) {
			if (name.endsWith('/')) continue;
			const clean = name.replace(/^\/+/, '');
			if (clean.split('/').includes('..')) continue;
			z.bytes(`objects/${a.slug}/${clean}`, data);
		}
	}
	z.text(
		'validation.json',
		JSON.stringify(
			{
				note: 'Each object was validated by the usd-export worker (OpenUSD UsdValidation and the NVIDIA omniverse-asset-validator). scene.usda only references those assets.',
				objects: assets.map((a) => ({ name: a.name, slug: a.slug, summary: a.summary, validation: a.report?.validation ?? null })),
			},
			null,
			2,
		),
	);
	z.text('manifest.json', JSON.stringify(manifest(batch, staged), null, 2));
	z.text(
		'README.txt',
		readme(batch, staged, [
			'scene.usda: open in usdview, NVIDIA Omniverse or Isaac Sim. Z up, meters, a ground plane with a collider and a physics scene.',
			'Each object is objects/<slug>/asset.usd (with its textures), scaled to its size hint and placed at its spot on the ground.',
			'',
		]),
	);
	await z.end();
}

async function deliver(req, res, url) {
	const who = await requireCreator(req, res, { action: 'download a scene kit' });
	if (!who) return;
	const rl = await limits.sceneKitDeliver(who.user ? `user:${who.user.id}` : `ip:${clientIp(req)}`);
	if (!rl.success) return rateLimited(res, rl);
	const batchId = (url.searchParams.get('batch') || '').trim();
	const batch = await ownedKit(req, res, who, batchId);
	if (!batch) return;
	const objects = kitObjects(batch, selfOrigin(req));
	const kind = url.searchParams.get('deliver');
	if (kind === 'zip') return deliverZip(req, res, batch, objects);
	if (kind === 'blender') return deliverBlender(res, batch, objects);
	if (kind === 'usd') return deliverUsd(req, res, batch, objects, url.searchParams.get('download') === '1');
	return json(res, 400, { error: 'invalid_delivery', message: 'deliver must be zip, blender or usd.' });
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	const url = new URL(req.url, 'http://localhost');
	try {
		if (req.method === 'POST') {
			const action = url.searchParams.get('action') || 'propose';
			if (action !== 'propose') return json(res, 400, { error: 'invalid_action', message: 'action must be propose.' });
			return await propose(req, res);
		}
		if (url.searchParams.has('estimate')) return await estimate(req, res, url);
		if (url.searchParams.has('deliver')) return await deliver(req, res, url);
		return json(res, 400, {
			error: 'invalid_request',
			message: 'POST ?action=propose with { idea }, or GET ?estimate=<n>, or GET ?batch=<id>&deliver=zip|blender|usd.',
		});
	} catch (err) {
		if (err instanceof SceneKitError) {
			const { status, code, message, categories } = err;
			return json(res, status, { error: code, message, ...(categories ? { categories } : {}) });
		}
		throw err;
	}
});
