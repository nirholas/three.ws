// /forged thumbnails: give every agent-bought prop a real picture.
//
// The props in forge_autonomous_props are geometry-first (the Forge painted no
// reference image for them), so the gallery could only show each one as a live
// <model-viewer>, which downloads the whole GLB (1 to 3 MB each) for every card
// that scrolls into view. This module renders each finished, visible prop's
// GLB once to the same 512px WebP the Forge creation thumbnails use
// (api/_lib/forge-thumbs.js), uploads it, and stamps thumb_url, so a card is a
// ~40 KB lazy image and the 3D model loads only when someone opens it.
//
// The ledger lives on the row itself (thumb_attempts, thumb_claimed_at,
// thumb_error; added by ensureFeedColumns): a GLB that fails MAX_ATTEMPTS
// renders is retired, a lease frees a claim an OOM-killed render left behind,
// and a dead browser hands every attempt back. Driven by the forge thumbnail
// backfill cron (api/cron/forge-thumbnail-backfill.js).

import { sql } from './db.js';
import { putObject, cdnUrl } from './r2.js';
import { thumbBackdropFor } from './avatar-thumbs.js';
import { ensureFeedColumns } from './forged-feed.js';
import {
	THUMB_SIZE,
	THUMB_BACKGROUND,
	MAX_ATTEMPTS,
	LEASE_MINUTES,
	encodeThumbWebp,
	drainRenderJobs,
} from './forge-thumbs.js';

export function forgedThumbKeyFor(id) {
	return `forge/thumb/forged-${id}.webp`;
}

// Visible, finished props, split by whether they have a thumbnail, plus how
// many are retired as unrenderable.
export async function forgedThumbCoverage() {
	await ensureFeedColumns();
	const [row] = await sql`
		SELECT count(*)::int AS total,
		       count(*) FILTER (WHERE thumb_url IS NOT NULL)::int AS covered,
		       count(*) FILTER (WHERE thumb_url IS NULL)::int AS missing,
		       count(*) FILTER (WHERE thumb_url IS NULL AND thumb_attempts >= ${MAX_ATTEMPTS})::int AS exhausted
		FROM forge_autonomous_props
		WHERE hidden_at IS NULL AND status = 'done' AND glb_url IS NOT NULL
	`;
	return row || { total: 0, covered: 0, missing: 0, exhausted: 0 };
}

// Select and claim the newest props still missing a thumbnail in one
// statement; SKIP LOCKED keeps two ticks from claiming the same row. Hidden
// props are never rendered.
export async function claimForgedThumbs(limit = 2) {
	await ensureFeedColumns();
	return sql`
		UPDATE forge_autonomous_props p
		   SET thumb_attempts = p.thumb_attempts + 1, thumb_claimed_at = now()
		 WHERE p.id IN (
			SELECT id FROM forge_autonomous_props
			 WHERE hidden_at IS NULL AND status = 'done' AND glb_url IS NOT NULL
			   AND thumb_url IS NULL
			   AND thumb_attempts < ${MAX_ATTEMPTS}
			   AND (thumb_claimed_at IS NULL OR thumb_claimed_at < now() - (${LEASE_MINUTES} * interval '1 minute'))
			 ORDER BY ts DESC NULLS LAST, id DESC
			 LIMIT ${limit}
			 FOR UPDATE SKIP LOCKED
		 )
		RETURNING p.id, p.glb_url
	`;
}

// Model-attributable failure: the attempt stays charged so the row retires
// after MAX_ATTEMPTS; the lease is dropped so a retry can come sooner.
async function failForgedThumb(id, message) {
	await sql`
		UPDATE forge_autonomous_props
		   SET thumb_error = ${String(message).slice(0, 500)}, thumb_claimed_at = NULL
		 WHERE id = ${id}
	`.catch(() => {});
}

// The browser died or never reached this job: the model is blameless.
async function rollbackForgedThumb(id) {
	await sql`
		UPDATE forge_autonomous_props
		   SET thumb_attempts = greatest(0, thumb_attempts - 1), thumb_claimed_at = NULL
		 WHERE id = ${id}
	`.catch(() => {});
}

// Render one claimed prop, upload the WebP, then stamp thumb_url. The object
// is written before the row names it, so a card never points at a missing
// image. The URL is the same-origin /cdn/ form so a card's <img> is never hit
// by Opaque Response Blocking.
export async function renderForgedThumb({ id, glb_url: glbUrl }) {
	const t0 = Date.now();
	const { renderGlbToPng } = await import('./render-glb.js');
	const png = await renderGlbToPng({
		glbUrl,
		width: THUMB_SIZE,
		height: THUMB_SIZE,
		background: THUMB_BACKGROUND,
		backdrop: thumbBackdropFor(`forged-${id}`),
	});
	if (!png?.length) throw new Error('renderer returned no bytes');
	const webp = await encodeThumbWebp(png);
	const key = forgedThumbKeyFor(id);
	await putObject({ key, body: webp, contentType: 'image/webp', metadata: { 'forged-prop': String(id) } });
	const url = cdnUrl(key);
	await sql`
		UPDATE forge_autonomous_props
		   SET thumb_url = ${url}, thumb_error = NULL, thumb_claimed_at = NULL
		 WHERE id = ${id}
	`;
	return { id, key, url, bytes: webp.length, ms: Date.now() - t0 };
}

export async function renderForgedThumbBatch({ limit = 2, concurrency = 1, deadlineAt = null, onResult } = {}) {
	const jobs = await claimForgedThumbs(limit);
	return drainRenderJobs({
		jobs: jobs.map((j) => ({ id: Number(j.id), glb_url: j.glb_url })),
		concurrency,
		deadlineAt,
		render: renderForgedThumb,
		fail: failForgedThumb,
		rollback: rollbackForgedThumb,
		onResult,
	});
}
