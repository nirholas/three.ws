// GET /api/cron/forge-thumbnail-backfill
//
// Steady-state drain of the Forge thumbnail coverage gap.
//
// ~79% of finished forge models ship with `preview_image_url = NULL` — the free
// NVIDIA/TRELLIS lane (the majority of all generations) is geometry-first and
// paints no reference image, and the client-side poster capture only fires while
// the maker is watching their own result. So every card that renders those
// models — the "Fresh from the Forge" showcase, the gallery, creator portfolios,
// /community, /search — falls back to a gradient placeholder, and the browse
// loop that brings people back looks broken because most of it is empty squares.
//
// Each tick claims the most-recent previewless models, renders each GLB to a
// 512² WebP with the shared headless-chromium renderer, uploads it, and fills the
// preview slot — object confirmed in R2 before the key is committed, so a card
// never points at a missing image. Fill-only: a poster the maker captured in the
// meantime always wins.
//
// Env:
//   CRON_SECRET                       required (Bearer)
//   FORGE_THUMBNAIL_RENDER_BATCH      models rendered per tick (default 8, max 24)
//   FORGE_THUMBNAIL_CONCURRENCY       parallel renders (default 2, max 3)
//   FORGE_THUMBNAIL_UPGRADE_BATCH     legacy PNGs re-encoded per tick (default 25, max 100)
//   FORGED_THUMBNAIL_RENDER_BATCH     /forged props rendered per tick (default 2, max 8)
//
// /forged props: every tick also renders a few of the agent-bought props in
// forge_autonomous_props that have no thumbnail yet (api/_lib/forged-thumbs.js),
// after the creations batch and inside the same deadline, so the gallery's
// cards become lazy images instead of one live GLB download each. A small
// fixed share per tick means a large creations backlog can never starve it.
//
// Bounds: the renders share the API container with live traffic, so the env
// values are clamped (THUMB_BOUNDS) and a value that is not a number falls back
// to the default. Each tick also hands renderBatch a deadline: no render starts
// after it, and claims it did not reach get their attempt back, so a slow tick
// ends inside maxDuration instead of overlapping the next one.
//
// Sizing: a render is ~3-6s, so 8 models at concurrency 2 lands ~25-40s, inside
// maxDuration=120. At */5 that is ~96 models/hour. A large legacy PNG backlog
// is drained faster with scripts/upgrade-forge-thumbnails.mjs, which runs the
// same upgradeLegacyBatch() in bulk. `?dry_run=1` reports coverage without
// rendering. Skips cleanly when forge persistence is unconfigured.

import { json, method, wrapCron } from '../_lib/http.js';
import { logger } from '../_lib/usage.js';
import { forgeStoreEnabled } from '../_lib/forge-store.js';
import { renderBatch, coverage, upgradeLegacyBatch } from '../_lib/forge-thumbs.js';
import { renderForgedThumbBatch } from '../_lib/forged-thumbs.js';
import { requireCron } from '../_lib/cron-auth.js';
import { backgroundOff } from '../_lib/forge-background-budget.js';

export const maxDuration = 120;

const log = logger('forge-thumbnail-backfill');

// Ceilings for the env-tunable sizes, and the default used for a missing or
// non-numeric value.
export const THUMB_BOUNDS = {
	renderBatch: { min: 0, max: 24, fallback: 8 },
	concurrency: { min: 1, max: 3, fallback: 2 },
	upgradeBatch: { min: 0, max: 100, fallback: 25 },
	forgedBatch: { min: 0, max: 8, fallback: 2 },
};

// Time left in maxDuration for the render that started just before the
// deadline: the chromium lane's stage timeouts on a warm browser (20s page
// load, 15s settle, 15s screenshot in render-glb.js) plus the GLB fetch and the
// upload. A cold browser launch or a crash retry can run past it; wrapCron's
// maxDurationMs still answers the scheduler on time, and render-glb's own
// render slot caps how many renders the container runs at once.
export const WORST_RENDER_MS = 55_000;

function bounded(raw, { min, max, fallback }) {
	const n = raw == null || raw === '' ? NaN : Math.floor(Number(raw));
	if (!Number.isFinite(n) || n < min) return fallback;
	return Math.min(n, max);
}

const RENDER_BATCH = bounded(process.env.FORGE_THUMBNAIL_RENDER_BATCH, THUMB_BOUNDS.renderBatch);
const CONCURRENCY = bounded(process.env.FORGE_THUMBNAIL_CONCURRENCY, THUMB_BOUNDS.concurrency);
const UPGRADE_BATCH = bounded(process.env.FORGE_THUMBNAIL_UPGRADE_BATCH, THUMB_BOUNDS.upgradeBatch);
const FORGED_BATCH = bounded(process.env.FORGED_THUMBNAIL_RENDER_BATCH, THUMB_BOUNDS.forgedBatch);

export default wrapCron(async (req, res) => {
	const startedAt = Date.now();
	if (!method(req, res, ['GET'])) return;
	if (!requireCron(req, res)) return;

	// Renders upload to R2 and read/write the DB — no store, nothing to do.
	if (!forgeStoreEnabled()) {
		return json(res, 200, { ok: false, reason: 'persistence_unconfigured' });
	}

	const url = new URL(req.url || '/', 'https://three.ws');
	const dryRun = url.searchParams.get('dry_run') === '1';

	// FORGE_BACKGROUND=off stops every background render. Renders share the
	// container's CPU with people's requests (no image rung, GPU or model call),
	// so the switch is the only lever they need; previewless rows wait.
	if (!dryRun && backgroundOff()) {
		return json(res, 200, { ok: true, background: 'off', rendered: 0, note: 'FORGE_BACKGROUND is off: background renders are switched off' });
	}

	const deadlineAt = startedAt + maxDuration * 1000 - WORST_RENDER_MS;
	// The /forged share of the tick. Never claims once the deadline has passed,
	// and a failure here is logged and reported without failing the tick.
	const runForged = async () => {
		if (!FORGED_BATCH || Date.now() >= deadlineAt) return null;
		try {
			const r = await renderForgedThumbBatch({ limit: FORGED_BATCH, concurrency: 1, deadlineAt });
			for (const x of r.results) {
				if (x.status === 'done') log.info('forged_rendered', { id: x.id, bytes: x.bytes, ms: x.ms });
				else if (x.status === 'failed') log.warn('forged_render_failed', { id: x.id, error: x.error });
			}
			return { claimed: r.claimed, rendered: r.rendered, failed: r.failed, aborted: r.aborted };
		} catch (err) {
			log.warn('forged_batch_failed', { message: err?.message });
			return { error: err?.message || 'forged_batch_failed' };
		}
	};

	const cov = await coverage();
	if (dryRun) {
		return json(res, 200, { ok: true, dry_run: true, coverage: cov, render_batch: RENDER_BATCH });
	}

	const runUpgrade = () =>
		UPGRADE_BATCH
			? upgradeLegacyBatch({ limit: UPGRADE_BATCH }).catch((err) => {
					log.warn('upgrade_failed', { message: err?.message });
					return null;
				})
			: null;

	// Rows whose render attempts are exhausted stay "missing" forever, so gate on
	// what is still renderable, not on missing, or the upgrade never runs.
	const renderable = Math.max(0, cov.missing - (cov.exhausted || 0));
	if (RENDER_BATCH === 0 || renderable === 0) {
		const upgrade = await runUpgrade();
		const forged = await runForged();
		return json(res, 200, { ok: true, coverage: cov, rendered: 0, upgrade, forged, note: 'nothing to render' });
	}

	let result;
	try {
		result = await renderBatch({ limit: RENDER_BATCH, concurrency: CONCURRENCY, deadlineAt });
	} catch (err) {
		log.warn('render_batch_failed', { message: err?.message });
		const forged = await runForged();
		return json(res, 200, { ok: false, reason: `render_failed: ${err?.message}`, coverage: cov, forged });
	}

	for (const r of result.results) {
		if (r.status === 'done') log.info('rendered', { id: r.id, bytes: r.bytes, ms: r.ms });
		else if (r.status === 'failed') log.warn('render_failed', { id: r.id, error: r.error });
	}
	if (result.aborted) log.warn('batch_aborted', { reason: result.aborted });
	if (result.deadline) log.warn('batch_out_of_time', { claimed: result.claimed, rendered: result.rendered });

	// The exhausted ledger can count rows that have since been covered, so a
	// render tick may claim nothing. Spend that tick on the upgrade instead.
	const upgrade = result.claimed === 0 ? await runUpgrade() : null;
	const forged = await runForged();

	return json(res, 200, {
		ok: true,
		coverage: cov,
		claimed: result.claimed,
		rendered: result.rendered,
		failed: result.failed,
		aborted: result.aborted,
		deadline: result.deadline,
		upgrade,
		forged,
	});
}, { maxDurationMs: maxDuration * 1000 });
