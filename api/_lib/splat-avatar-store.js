// Server side of the splat_avatar content type: a rigged Gaussian-splat avatar
// made from a person's scan on /splat-avatar (src/splat-avatar/rig-from-scan.js).
//
// It is stored like any GLB avatar (same presign upload, same avatars row, same
// thumbnail and agent attach), so every surface that plays a GLB plays it; the
// splat body is the THREEWS_splat_avatar extension inside that GLB. What this
// module adds on top of a plain upload:
//
//   validation   the stored object's JSON chunk must carry a version-1
//                extension with an allowed payload type and a bounded splat
//                count, and the object must fit the splat-avatar byte cap.
//   consent      the owner confirms the scan is of themselves or of a
//                consenting adult; the version, the subject and a hash of the
//                exact text are recorded in source_meta.
//   moderation   the browser's renders of the scan are screened with the
//                platform image rubric (content-safety.js). Anything but a
//                clean verdict keeps the avatar private and refuses sharing;
//                a minors hit pages the operator and preserves the object.
//
// No new column: the content type lives in source_meta.splat_avatar.

import { createHash } from 'node:crypto';
import { getObjectBuffer, getObjectRange } from './r2.js';
import { combineSignals, screenImageData } from './content-safety.js';
import { sendOpsAlert } from './alerts.js';
import {
	LIKENESS_CONSENT_SUBJECTS,
	LIKENESS_CONSENT_TEXT,
	LIKENESS_CONSENT_VERSION,
} from '../../src/splat-avatar/consent.js';

export const SPLAT_AVATAR_KIND = 'splat_avatar';
export const SPLAT_AVATAR_EXTENSION = 'THREEWS_splat_avatar';
export const SPLAT_AVATAR_VERSION = 1;
/** Largest stored splat avatar. 1.5M splats with full spherical harmonics as SPZ plus bindings fit well inside. */
export const SPLAT_AVATAR_MAX_BYTES = 160 * 1024 * 1024;
export const SPLAT_AVATAR_MAX_SPLATS = 1_500_000;
export const SPLAT_AVATAR_MIMES = Object.freeze(['application/x-spz', 'application/x-ply']);
/** Renders screened per avatar: front, sides and back. */
export const MAX_MODERATION_VIEWS = 4;
// Four views at this size stay inside readJson's 1 MB body limit once base64-encoded.
const MAX_VIEW_BYTES = 160 * 1024;

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const INITIAL_PREFIX = 256 * 1024;
const MAX_JSON_BYTES = 8 * 1024 * 1024;

export class SplatAvatarError extends Error {
	constructor(status, code, message) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

export const likenessConsentSha256 = () => createHash('sha256').update(LIKENESS_CONSENT_TEXT).digest('hex');

/**
 * Check the consent the client sent against the current text.
 * @param {unknown} input { subject, version, accepted }
 * @param {Date} [now]
 */
export function parseLikenessConsent(input, now = new Date()) {
	if (!input || typeof input !== 'object') {
		throw new SplatAvatarError(400, 'consent_required', 'confirm the scan is of you or of an adult who gave permission before saving');
	}
	if (input.accepted !== true) {
		throw new SplatAvatarError(400, 'consent_required', 'the likeness consent box must be ticked to save a scanned avatar');
	}
	if (!Object.hasOwn(LIKENESS_CONSENT_SUBJECTS, input.subject)) {
		throw new SplatAvatarError(400, 'consent_subject', `consent subject must be one of: ${Object.keys(LIKENESS_CONSENT_SUBJECTS).join(', ')}`);
	}
	if (input.version !== LIKENESS_CONSENT_VERSION) {
		throw new SplatAvatarError(409, 'consent_outdated', 'the consent text changed; reload the page and confirm again');
	}
	return {
		subject: input.subject,
		version: LIKENESS_CONSENT_VERSION,
		text_sha256: likenessConsentSha256(),
		accepted_at: now.toISOString(),
	};
}

/** The glTF JSON object of a GLB prefix, or null when the prefix is short of the whole JSON chunk. */
export function readGlbJsonPrefix(buf) {
	if (buf.length < 20) throw new SplatAvatarError(415, 'invalid_glb', 'the stored object is not a GLB');
	if (buf.readUInt32LE(0) !== GLB_MAGIC || buf.readUInt32LE(4) !== 2) {
		throw new SplatAvatarError(415, 'invalid_glb', 'the stored object is not a binary glTF 2.0 file');
	}
	const total = buf.readUInt32LE(8);
	const jsonLength = buf.readUInt32LE(12);
	if (buf.readUInt32LE(16) !== CHUNK_JSON) throw new SplatAvatarError(415, 'invalid_glb', 'the GLB does not start with a JSON chunk');
	if (20 + jsonLength > buf.length) return { json: null, need: 20 + jsonLength, total };
	try {
		return { json: JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8')), need: 20 + jsonLength, total };
	} catch {
		throw new SplatAvatarError(415, 'invalid_glb', 'the GLB JSON chunk does not parse');
	}
}

/**
 * Validate the splat-avatar extension of a parsed glTF JSON object.
 * @returns {{ version: number, count: number, splat_mime: string, joints: number, binding_style: string, binding_source: string }}
 */
export function validateSplatAvatarJson(json, { sizeBytes }) {
	const ext = json?.extensions?.[SPLAT_AVATAR_EXTENSION];
	if (!ext) throw new SplatAvatarError(422, 'not_splat_avatar', `the GLB has no ${SPLAT_AVATAR_EXTENSION} extension`);
	if (ext.version !== SPLAT_AVATAR_VERSION) {
		throw new SplatAvatarError(422, 'splat_avatar_version', `splat avatar version ${ext.version} is not supported (expected ${SPLAT_AVATAR_VERSION})`);
	}
	const mime = ext.splats?.mimeType;
	if (!SPLAT_AVATAR_MIMES.includes(mime)) {
		throw new SplatAvatarError(422, 'splat_payload_type', `splat payload type ${mime} is not allowed (${SPLAT_AVATAR_MIMES.join(', ')})`);
	}
	const count = ext.splats?.count;
	if (!Number.isInteger(count) || count < 1) throw new SplatAvatarError(422, 'splat_count', 'the splat count is missing');
	if (count > SPLAT_AVATAR_MAX_SPLATS) {
		throw new SplatAvatarError(413, 'too_many_splats', `${count} splats exceeds the limit of ${SPLAT_AVATAR_MAX_SPLATS}`);
	}
	const view = json.bufferViews?.[ext.splats.bufferView];
	if (!view || view.byteOffset + view.byteLength > sizeBytes) {
		throw new SplatAvatarError(422, 'splat_payload_range', 'the splat payload lies outside the file');
	}
	const skin = json.skins?.[ext.skin ?? 0];
	if (!skin?.joints?.length) throw new SplatAvatarError(422, 'splat_avatar_skin', 'the splat avatar has no skeleton to animate');
	for (const key of ['joints', 'weights']) {
		const acc = json.accessors?.[ext[key]];
		if (!acc || acc.count !== count || acc.type !== 'VEC4') {
			throw new SplatAvatarError(422, 'splat_binding', `the per-splat ${key} do not cover all ${count} splats`);
		}
	}
	return {
		version: ext.version,
		count,
		splat_mime: mime,
		joints: skin.joints.length,
		binding_style: ext.binding?.style || 'bone4',
		binding_source: ext.binding?.source || null,
	};
}

/** Read and validate the stored object's splat-avatar extension (ranged read of the JSON chunk only). */
export async function inspectSplatAvatarObject(storageKey, sizeBytes, { readRange = getObjectRange } = {}) {
	if (sizeBytes > SPLAT_AVATAR_MAX_BYTES) {
		throw new SplatAvatarError(413, 'payload_too_large', `a splat avatar may be at most ${SPLAT_AVATAR_MAX_BYTES / 1048576} MB; this one is ${(sizeBytes / 1048576).toFixed(1)} MB`);
	}
	let buf = await readRange(storageKey, Math.min(INITIAL_PREFIX, sizeBytes));
	let parsed = readGlbJsonPrefix(buf);
	if (!parsed.json) {
		if (parsed.need > MAX_JSON_BYTES) throw new SplatAvatarError(422, 'invalid_glb', 'the GLB JSON chunk is unreasonably large');
		buf = await readRange(storageKey, parsed.need);
		parsed = readGlbJsonPrefix(buf);
		if (!parsed.json) throw new SplatAvatarError(422, 'invalid_glb', 'the GLB JSON chunk is truncated');
	}
	if (parsed.total !== sizeBytes) throw new SplatAvatarError(422, 'invalid_glb', 'the GLB header length does not match the stored object');
	return validateSplatAvatarJson(parsed.json, { sizeBytes });
}

/**
 * True when a stored GLB carries the splat-avatar extension. handleCreate uses
 * it to refuse a scan uploaded without the consent and safety block. Reads the
 * JSON chunk only; an unreadable object answers false and the normal create
 * path decides what to do with it.
 */
export async function glbCarriesSplatAvatar(storageKey, sizeBytes, { readRange = getObjectRange } = {}) {
	try {
		let parsed = readGlbJsonPrefix(await readRange(storageKey, Math.min(INITIAL_PREFIX, sizeBytes)));
		if (!parsed.json && parsed.need > 0 && parsed.need <= MAX_JSON_BYTES) {
			parsed = readGlbJsonPrefix(await readRange(storageKey, parsed.need));
		}
		const json = parsed.json;
		return !!json && ((Array.isArray(json.extensionsUsed) && json.extensionsUsed.includes(SPLAT_AVATAR_EXTENSION)) || !!json.extensions?.[SPLAT_AVATAR_EXTENSION]);
	} catch {
		return false;
	}
}

/** source_meta keys only the server writes: a client cannot claim a screened scan. */
export const SERVER_OWNED_META_KEYS = Object.freeze(['kind', SPLAT_AVATAR_KIND, 'likeness_consent']);

/** Decode the browser's renders: data:image/(jpeg|png);base64 URLs, each bounded. */
export function parseModerationViews(views) {
	if (!Array.isArray(views) || !views.length) {
		throw new SplatAvatarError(400, 'views_required', 'the rendered views of the scan are required for the safety screen');
	}
	return views.slice(0, MAX_MODERATION_VIEWS).map((v, i) => {
		const m = typeof v === 'string' ? /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(v) : null;
		if (!m) throw new SplatAvatarError(400, 'invalid_view', `view ${i + 1} is not a JPEG or PNG data URL`);
		if ((m[2].length * 3) / 4 > MAX_VIEW_BYTES) throw new SplatAvatarError(413, 'view_too_large', `view ${i + 1} is over ${MAX_VIEW_BYTES / 1024} KB`);
		return { mimeType: m[1], base64: m[2] };
	});
}

/**
 * Screen the views. Never throws: an outage comes back as 'undecided'.
 * @returns {Promise<{ verdict: 'clear'|'blocked'|'undecided', categories: string[], csam: boolean, reasons: string[], models: string[], checked_at: string }>}
 */
export async function screenSplatAvatarViews(views, { screen = screenImageData } = {}) {
	const results = await Promise.all(views.map((v) => screen(v.base64, v.mimeType)));
	const [image, ...sources] = results;
	const combined = combineSignals({ text: null, image, sources });
	return {
		...combined,
		models: [...new Set(results.map((r) => r.model).filter(Boolean))],
		checked_at: new Date().toISOString(),
	};
}

/** Visibility after moderation: the request stands only on a clean verdict. */
export function splatAvatarVisibility(requested, moderation) {
	return moderation.verdict === 'clear' ? requested : 'private';
}

/**
 * Everything handleCreate needs for a splat avatar: validated metadata, the
 * moderation verdict and the visibility it allows.
 * @param {{ storageKey: string, sizeBytes: number, requestedVisibility: string, splat: { consent: unknown, views: unknown, quality?: unknown } }} p
 */
export async function prepareSplatAvatarCreate({ storageKey, sizeBytes, requestedVisibility, splat }, deps = {}) {
	const consent = parseLikenessConsent(splat?.consent, deps.now);
	const views = parseModerationViews(splat?.views);
	const info = await inspectSplatAvatarObject(storageKey, sizeBytes, deps);
	const moderation = await screenSplatAvatarViews(views, deps);
	return {
		visibility: splatAvatarVisibility(requestedVisibility, moderation),
		moderation,
		sourceMeta: {
			kind: SPLAT_AVATAR_KIND,
			is_rigged: true,
			[SPLAT_AVATAR_KIND]: { ...info, quality: sanitizeQuality(splat?.quality), moderation },
			likeness_consent: consent,
		},
	};
}

/** Keep only the numeric scores and the pose label: the quality report is display data, never trusted input. */
export function sanitizeQuality(q) {
	if (!q || typeof q !== 'object') return null;
	const out = {};
	for (const [k, v] of Object.entries(q)) {
		if (k === 'overall' && Number.isFinite(v)) out.overall = Math.round(v * 1000) / 1000;
		else if (v && typeof v === 'object' && Number.isFinite(v.score)) out[k] = Math.round(v.score * 1000) / 1000;
		if (Object.keys(out).length >= 12) break;
	}
	if (typeof q.pose?.pose === 'string' && /^[AT]$/.test(q.pose.pose)) out.pose = q.pose.pose;
	return out;
}

/** The moderation block of a stored avatar's source_meta, or null for any other avatar. */
export function splatModerationOf(sourceMeta) {
	return sourceMeta?.[SPLAT_AVATAR_KIND]?.moderation || null;
}

/** True when a splat avatar may not be shared (public or unlisted). */
export function splatShareBlocked(sourceMeta) {
	const m = splatModerationOf(sourceMeta);
	return !!m && m.verdict !== 'clear';
}

/**
 * Retry the screen for a splat avatar whose verdict is 'undecided' (the vision
 * lanes could not answer at create time), using its stored front render. Only an
 * undecided verdict is retried: a blocked one waits for a person. Returns the
 * new source_meta when the verdict changed, or null.
 * @param {{ sourceMeta: object, thumbnailKey: string | null }} p
 */
export async function rescreenSplatAvatar({ sourceMeta, thumbnailKey }, { readObject = getObjectBuffer, screen = screenImageData } = {}) {
	const current = splatModerationOf(sourceMeta);
	if (!current || current.verdict !== 'undecided' || !thumbnailKey) return null;
	let bytes;
	try {
		bytes = await readObject(thumbnailKey);
	} catch {
		return null;
	}
	if (!bytes?.length) return null;
	const result = await screen(Buffer.from(bytes).toString('base64'), 'image/png');
	const combined = combineSignals({ text: null, image: result });
	if (combined.verdict === 'undecided') return null;
	const moderation = {
		...combined,
		models: result.model ? [result.model] : [],
		checked_at: new Date().toISOString(),
		rescreened_from: 'thumbnail',
	};
	return { ...sourceMeta, [SPLAT_AVATAR_KIND]: { ...sourceMeta[SPLAT_AVATAR_KIND], moderation } };
}

/** A minors hit: the object is evidence and is never deleted by the owner's delete. */
export function splatAvatarPreserved(sourceMeta) {
	return splatModerationOf(sourceMeta)?.csam === true;
}

/** Page the operator about a blocked scan. Never throws. */
export async function alertSplatAvatarBlocked({ avatarId, userId, moderation }) {
	if (moderation.verdict !== 'blocked') return;
	try {
		await sendOpsAlert(
			moderation.csam ? 'CSAM screen hit on a scanned splat avatar' : 'Content screen blocked a scanned splat avatar',
			[
				`avatar ${avatarId} (owner ${userId})`,
				`categories: ${moderation.categories.join(', ') || 'unspecified'}`,
				moderation.csam
					? 'Kept private and PRESERVED: the owner cannot delete the object. Follow docs/ops/content-safety.md.'
					: 'Kept private; sharing is refused until a person reviews it.',
			].join('\n'),
			{ signature: `splat-avatar-safety:${moderation.csam ? 'csam' : 'blocked'}:${avatarId}`, severity: moderation.csam ? 'critical' : 'warn' },
		);
	} catch (err) {
		console.warn('[splat-avatar] ops alert failed', err?.message);
	}
}
