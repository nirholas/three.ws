// @ts-check
// Object storage (Cloudflare R2) credential + reachability sensor.
//
// Why this exists: on 2026-09-07 the bucket credential stopped verifying and
// EVERY signed operation began failing with `SignatureDoesNotMatch`: the forge
// could not park a reference image, so text→3D returned a 502 for every user on
// every surface, and /cdn/* answered `upstream_error` for every avatar,
// thumbnail and GLB on the site. Production healthz reported `forge_generation:
// ok, 89% success` throughout, because the outcome sensor reads rows in
// forge_creations and this failure happens BEFORE the row is written: a total
// outage looked exactly like a quiet hour. Nothing else in the platform holds a
// signal for "our storage credential is rejected", so it went unseen for hours
// and was reported by users, not by us.
//
// The probe is a signed, read-only ListObjectsV2 capped at one key. It touches
// no object in particular (so it cannot be fooled by a deleted canary), it costs
// one Class-B operation, and it exercises the exact thing that broke: the
// signature. A rejected credential fails the same way for reads and writes, so
// one read proves both.
//
// Verdicts:
//   unknown  : storage isn't configured on this deployment (local/dev): neutral.
//   ok       : the bucket answered a signed request.
//   down     : the credential was rejected, or the endpoint is unreachable.
//   degraded : the bucket answered, but slowly enough to hurt every asset read;
//              or R2 failed but the GCS fallback bucket (STORAGE_FALLBACK_BUCKET,
//              ../storage-fallback.js) answered, so writes and reads are being
//              diverted there and generation keeps working. The credential still
//              needs a human; the platform just is not down while it waits.

import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { r2Unguarded, r2CredentialCooldownActive, objectStorageConfigured, isStorageInfrastructureError } from '../r2.js';
import { env } from '../env.js';
import { fallbackBucket, fallbackFetch, fallbackStoreName } from '../storage-fallback.js';

const PROBE_TIMEOUT_MS = 3_000;
// R2 normally answers a one-key list in well under 200ms from Cloud Run. A
// second is already slow enough that every gallery page feels it, so it is worth
// surfacing before it becomes an outage.
const SLOW_MS = 1_000;
// A single retry, inside one invocation, with a short backoff. This absorbs a
// one-off transient network blip so it never pages as DOWN, but it cannot and
// must not mask a sustained outage: a bucket that is still down 200-500ms later
// stays classified down, exactly as a bucket that has been down for days does.
// See prompts/finish/_context/production-100-OWNER-ACTIONS.md row 36.
const RETRY_BACKOFF_MS = 300;

/**
 * Classify a probe outcome. Pure, so the thresholds and the credential-vs-latency
 * distinction are unit-testable without a bucket.
 * @param {{ configured: boolean, ok?: boolean, latencyMs?: number, error?: unknown }} probe
 * @returns {{ status: 'ok'|'degraded'|'down'|'unknown', detail: string, hint?: string }}
 */
export function classifyObjectStorageProbe(probe) {
	if (!probe?.configured) {
		return { status: 'unknown', detail: 'object storage not configured on this deployment' };
	}
	if (probe.ok) {
		const ms = Math.round(Number(probe.latencyMs) || 0);
		if (ms >= SLOW_MS) {
			return {
				status: 'degraded',
				detail: `bucket reachable but slow (signed list ${ms}ms)`,
				hint: 'Every avatar, thumbnail and generated GLB is read through this bucket. Check the R2 endpoint region and Cloud Run egress before it turns into read timeouts.',
			};
		}
		return { status: 'ok', detail: `signed read ok (${ms}ms)` };
	}
	const err = /** @type {any} */ (probe.error);
	const message = String(err?.message || err || 'unknown error');
	// The compact code lives in name/Code and the sentence in message, so read
	// both: `SignatureDoesNotMatch` never appears in the text a user or a log
	// line sees (see isStorageInfrastructureError in ../r2.js).
	const rejected = /signaturedoesnotmatch|does not match the signature|invalidaccesskeyid|access denied|forbidden|unauthorized/i.test(
		[err?.name, err?.Code, message].filter(Boolean).join(' '),
	) || err?.$metadata?.httpStatusCode === 401 || err?.$metadata?.httpStatusCode === 403;
	return {
		status: 'down',
		detail: rejected
			? `bucket rejected our credential: ${message.slice(0, 160)}`
			: `bucket unreachable: ${message.slice(0, 160)}`,
		hint: rejected
			? 'The credential is wrong, not the code, and NO lane failover routes around it: the forge cannot park a reference image, uploads cannot land, and /cdn falls back to the rate-limited public bucket domain. `SignatureDoesNotMatch` with a working access key id means the SECRET is wrong: on Cloudflare R2 the secret access key is the token\'s SHA-256 digest, not the API token value, and a trailing newline in the stored secret fails identically (env.js trims it, so a padded value can only come from a store that is read elsewhere). Re-set S3_SECRET_ACCESS_KEY on the Cloud Run service and redeploy nothing else.'
			: 'The bucket endpoint is unreachable from Cloud Run. Check S3_ENDPOINT and Cloudflare R2 status; reads fail over to the public bucket domain meanwhile, writes do not fail over at all.',
	};
}

/**
 * One signed `ListObjectsV2Command` probe. Split out (rather than inlined in
 * gatherObjectStorageHealth) so tests can inject a synthetic probe without
 * mocking the AWS SDK or the thing under test's public contract.
 * @returns {Promise<void>}
 */
async function probeOnce() {
	await r2Unguarded().send(new ListObjectsV2Command({ Bucket: env.S3_BUCKET, MaxKeys: 1 }), {
		abortSignal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
	});
}

/**
 * Signed HEAD of a key that never exists in the fallback bucket: a 404 proves the
 * runtime service account can reach and authorize against the bucket, at the
 * cost of one Class-B operation. fallbackFetch throws on anything but 404/2xx.
 * @returns {Promise<void>}
 */
async function probeFallbackOnce() {
	await fallbackFetch('ops/health-probe', { method: 'HEAD' });
}

/**
 * @param {() => Promise<void>} probe
 * @returns {Promise<{ ok: boolean, latencyMs: number, error?: unknown }>}
 */
async function timeProbe(probe) {
	const started = Date.now();
	try {
		await probe();
		return { ok: true, latencyMs: Date.now() - started };
	} catch (error) {
		return { ok: false, latencyMs: Date.now() - started, error };
	}
}

/**
 * Run the signed probe, retrying once after a short backoff on failure, and
 * classify the outcome. When R2 fails and a GCS fallback bucket is configured,
 * probe that too: a healthy fallback turns DOWN into DEGRADED. Never throws.
 * @param {{ probe?: () => Promise<void>, fallback?: { bucket: string|null, probe: () => Promise<void> } }} [opts] test-only overrides
 * @returns {Promise<{ name: 'object_storage', label: string, status: string, detail: string, hint?: string, metrics?: object }>}
 */
export async function gatherObjectStorageHealth({ probe = probeOnce, fallback } = {}) {
	const base = { name: /** @type {const} */ ('object_storage'), label: 'Object storage (Cloudflare R2)' };
	if (!objectStorageConfigured()) {
		const v = classifyObjectStorageProbe({ configured: false });
		return { ...base, status: v.status, detail: v.detail };
	}
	let result = await timeProbe(probe);
	let retried = false;
	if (!result.ok) {
		await new Promise((resolve) => setTimeout(resolve, RETRY_BACKOFF_MS));
		result = await timeProbe(probe);
		retried = true;
	}
	if (result.ok) {
		const v = classifyObjectStorageProbe({ configured: true, ok: true, latencyMs: result.latencyMs });
		return {
			...base,
			status: v.status,
			detail: v.detail,
			...(v.hint ? { hint: v.hint } : {}),
			metrics: { latencyMs: result.latencyMs, ...(retried ? { retried: true } : {}) },
		};
	}
	const v = classifyObjectStorageProbe({ configured: true, ok: false, latencyMs: result.latencyMs, error: result.error });
	const metrics = { latencyMs: result.latencyMs, retried, credentialFault: isStorageInfrastructureError(result.error), r2Cooldown: r2CredentialCooldownActive() };
	const fb = fallback ?? { bucket: fallbackBucket(), probe: probeFallbackOnce };
	if (fb.bucket) {
		const fbResult = await timeProbe(fb.probe);
		if (fbResult.ok) {
			return {
				...base,
				status: 'degraded',
				detail: `R2 ${v.detail}; writes and reads are diverted to the ${fallbackStoreName()} fallback bucket ${fb.bucket}`,
				hint: `Generation keeps working on the fallback, so this is not an outage, but R2 still needs its credential fixed. ${v.hint || ''} Once R2 answers again, run \`node scripts/storage-fallback-backfill.mjs\` to copy the diverted objects back.`.trim(),
				metrics: { ...metrics, fallback: 'ok', fallbackLatencyMs: fbResult.latencyMs },
			};
		}
		const fbMessage = String(/** @type {any} */ (fbResult.error)?.message || fbResult.error || 'unknown error').slice(0, 160);
		return {
			...base,
			status: 'down',
			detail: `R2 ${v.detail}; the ${fallbackStoreName()} fallback ${fb.bucket} failed too: ${fbMessage}`,
			hint: `${v.hint || ''} The fallback bucket must also be reachable: ${fallbackStoreName() === 'S3' ? 'check STORAGE_FALLBACK_S3_* and that its user may manage objects in the bucket.' : 'check it exists and that the runtime service account holds roles/storage.objectAdmin on it.'}`.trim(),
			metrics: { ...metrics, fallback: 'failed' },
		};
	}
	return {
		...base,
		status: v.status,
		detail: v.detail,
		...(v.hint ? { hint: v.hint } : {}),
		metrics,
	};
}
