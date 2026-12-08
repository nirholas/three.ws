// S3-compatible storage client (works with AWS S3, Cloudflare R2, Backblaze B2, etc.)

import {
	S3Client,
	PutObjectCommand,
	GetObjectCommand,
	DeleteObjectCommand,
	HeadObjectCommand,
	CopyObjectCommand,
	ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from './env.js';
import {
	fallbackBucket,
	fallbackPut,
	fallbackCopy,
	fallbackGet,
	fallbackHead,
	fallbackDelete,
	fallbackList,
	fallbackCanPresign,
	fallbackPresignPut,
	noteFallback,
} from './storage-fallback.js';

// Lazy client — S3Client constructor reads env credentials eagerly, so defer
// until first use to keep this module importable without storage configured.
let _r2;
function getR2() {
	if (!_r2) {
		_r2 = new S3Client({
			region: 'auto',
			endpoint: env.S3_ENDPOINT,
			credentials: {
				accessKeyId: env.S3_ACCESS_KEY_ID,
				secretAccessKey: env.S3_SECRET_ACCESS_KEY,
			},
			// AWS SDK v3 ≥ 3.730 adds CRC32 to every PutObject by default.
			// Browsers can't compute/send that header, so presigned PUT URLs
			// would be rejected by R2. Opt out until we add client-side CRC32.
			requestChecksumCalculation: 'WHEN_REQUIRED',
			responseChecksumValidation: 'WHEN_REQUIRED',
		});
	}
	return _r2;
}
// Raw S3 client with no cooldown. The health sensor and credential probe use it
// so they measure R2 itself instead of reading back our own short-circuit.
export function r2Unguarded() {
	return getR2();
}

// Credential-rejection cooldown. A revoked or rotated R2 token answers 401/403
// to everything until the owner replaces it, yet with the GCS fallback serving
// the bytes every /cdn request still paid a doomed R2 round trip first. After
// one credential rejection the client now fails fast (no network call, same
// error class callers already route to the fallback) for CooldownMs, then lets
// one request through to re-test R2, so a fixed credential recovers on its own.
// Only armed while a fallback bucket exists: without one a fast failure would
// buy nothing, and callers keep their exact prior behavior.
const R2_CRED_COOLDOWN_MS = 60_000;
let _r2CredRejectedUntil = 0;

export function r2CredentialCooldownActive() {
	return Date.now() < _r2CredRejectedUntil;
}

export function resetR2CredentialCooldown() {
	_r2CredRejectedUntil = 0;
}

function isCredentialRejection(err) {
	const status = err?.$metadata?.httpStatusCode;
	if (status === 401 || status === 403) return true;
	return /^(Unauthorized|SignatureDoesNotMatch|InvalidAccessKeyId)$/.test(String(err?.name || err?.Code || ''));
}

async function guardedSend(...args) {
	if (fallbackBucket() && r2CredentialCooldownActive()) {
		throw Object.assign(new Error('Unauthorized: R2 credential rejected (cooling down)'), {
			name: 'Unauthorized',
			$metadata: { httpStatusCode: 401 },
		});
	}
	try {
		const out = await getR2().send(...args);
		_r2CredRejectedUntil = 0;
		return out;
	} catch (err) {
		if (fallbackBucket() && isCredentialRejection(err)) {
			_r2CredRejectedUntil = Date.now() + R2_CRED_COOLDOWN_MS;
		}
		throw err;
	}
}

export const r2 = /** @type {S3Client} */ (new Proxy(
	{},
	{
		get(_t, prop) {
			if (prop === 'send') return guardedSend;
			return getR2()[prop];
		},
	},
));

// True only when every var the read/write helpers below dereference is present:
// the client needs the endpoint plus credentials, putObject/presignGet need the
// bucket, and publicUrl() needs the public domain. Callers that would otherwise
// claim a batch of work and fail every item on `Missing required env var: S3_…`
// gate on this and skip the tick instead (api/cron/avatar-thumbnail-*.js).
export function objectStorageConfigured() {
	// Trimmed, because a credential that is nothing but a newline is not
	// configured storage: it signs every request into a `SignatureDoesNotMatch`
	// while every truthiness check above it reads healthy (see env.js secret()).
	const set = (name) => Boolean(String(process.env[name] ?? '').trim());
	return (
		set('S3_ENDPOINT') &&
		set('S3_BUCKET') &&
		set('S3_PUBLIC_DOMAIN') &&
		set('S3_ACCESS_KEY_ID') &&
		set('S3_SECRET_ACCESS_KEY')
	);
}

// A failure caused by object storage being unconfigured, unreachable, or
// rejecting our credentials says nothing about the asset being processed: the
// same GLB succeeds once storage is healthy. Batch runners working off a bounded
// retry ledger use this to hand the attempt back instead of permanently retiring
// a blameless row (see renderBatch in avatar-thumbs.js). Deliberately strict, as
// with isBrowserInfrastructureError: an unlisted error is the asset's fault, so a
// genuinely broken model still retires instead of being retried forever.
// Exported as a pattern string so the SQL repair path can ask the same question
// with `~*` instead of maintaining a second, drifting copy (see
// resetInfrastructureFailures in avatar-thumbs.js). JS/POSIX-ERE compatible.
// `does not match the signature` is the S3 error's human MESSAGE; the compact
// `SignatureDoesNotMatch` form only ever appears in err.name / err.Code, never in
// the sentence the SDK throws. Matching the name alone (as this did until
// 2026-09-07) meant the single most common credential fault sailed past every
// caller of this helper, including the batch runners that use it to decide
// whether an asset is blameless, and surfaced to users as a raw "Check your
// secret access key" in the browser.
// `unauthorized` covers the OTHER shape a bad token takes: a ROTATED secret
// answers SignatureDoesNotMatch, but a REVOKED or deleted access key id answers
// a bare `Unauthorized` instead, which nothing here matched. That gap is
// invisible until it fires, because both faults present identically to a user
// and only one of them reached the public-domain failover in cdn-object.js and
// the avatar GLB proxy. Object-level denial is `AccessDenied` (already listed
// above), so `Unauthorized` from S3 is always the credential and never the
// object: classifying it as infrastructure blames nothing that deserves blame.
export const STORAGE_ERROR_PATTERN =
	'missing required env var: s3_|invalidaccesskeyid|signaturedoesnotmatch|does not match the signature|unauthorized|nosuchbucket|notentitled|enable r2 through|access denied|econnrefused|enotfound|socket hang up|econnreset';

const STORAGE_ERROR_RE = new RegExp(STORAGE_ERROR_PATTERN, 'i');

export function isStorageInfrastructureError(err) {
	// The SDK splits one fault across three fields: name/Code carry the compact
	// code, message carries the sentence. Judge all of them, so neither shape
	// escapes.
	const text = [err?.name, err?.Code, err?.message ?? (err == null ? '' : String(err))]
		.filter(Boolean)
		.join(' ');
	if (STORAGE_ERROR_RE.test(text)) return true;
	// A HEAD response has no body, so a rejected credential reaches us as name
	// `Unknown`, message `UnknownError`, and only the status says what happened.
	// R2 has no per-object permissions, so a 401 or 403 is always the credential.
	const status = err?.$metadata?.httpStatusCode;
	return status === 401 || status === 403;
}

// Cached liveness of the storage credential, for the one caller shape that
// cannot recover on its own: an endpoint that hands the BROWSER a presigned URL.
// objectStorageConfigured() above only proves the vars are present, and a
// present-but-rejected secret signs a URL that looks perfect and answers 403
// SignatureDoesNotMatch on use. That 403 carries no CORS header, so the page
// never sees a status at all: it sees a rejected fetch and reports a network
// fault, which is how a rotated R2 token read as "Network error during upload"
// to every /forge user on 2026-09-07 while the endpoint reported 200 OK.
//
// The probe is the same signed one-key list the health sensor uses (a rejected
// credential fails identically for reads and writes, so one read proves both).
// Results are cached and single-flighted so a six-slot burst costs one probe,
// and a rejection is re-checked often enough that a fixed credential recovers
// within seconds without a redeploy.
const CRED_OK_TTL_MS = 60_000;
const CRED_FAIL_TTL_MS = 15_000;
let _credProbe = null;
let _credProbeInFlight = null;

async function runCredProbe() {
	const started = Date.now();
	try {
		await r2Unguarded().send(new ListObjectsV2Command({ Bucket: env.S3_BUCKET, MaxKeys: 1 }), {
			abortSignal: AbortSignal.timeout(3_000),
		});
		return { at: started, ok: true, reason: null, message: null };
	} catch (err) {
		// Fail CLOSED only on the deterministic class (the credential itself was
		// rejected): that never fixes itself on retry, and every presigned URL we
		// hand out until it is fixed is guaranteed to fail in the browser. A
		// timeout or a dropped socket is transient and may well be the probe's own
		// bad luck, so fail OPEN there and let the real PUT decide rather than
		// taking uploads down over one flaky list.
		const transient = /timeout|aborted|econnreset|socket hang up/i.test(String(err?.message || ''));
		const rejected = isStorageInfrastructureError(err) && !transient;
		return {
			at: started,
			ok: !rejected,
			reason: rejected ? 'rejected' : null,
			message: rejected ? String(err?.message || err).slice(0, 200) : null,
		};
	}
}

/**
 * Whether a browser upload can land somewhere right now. A rejected R2
 * credential still counts as usable when the GCS fallback bucket can take the
 * upload instead (`diverted: true`): presignUpload() then signs for that bucket,
 * and every read helper and /cdn/ already look there.
 * @returns {Promise<{ ok: boolean, reason: 'unconfigured'|'rejected'|null, message: string|null, diverted?: boolean }>}
 */
export async function objectStorageUsable() {
	const verdict = await r2CredentialVerdict();
	if (verdict.reason === 'rejected' && (await fallbackCanPresign())) {
		return { ok: true, reason: null, message: verdict.message, diverted: true };
	}
	return verdict;
}

async function r2CredentialVerdict() {
	if (!objectStorageConfigured()) {
		return { ok: false, reason: /** @type {const} */ ('unconfigured'), message: null };
	}
	const ttl = _credProbe?.ok ? CRED_OK_TTL_MS : CRED_FAIL_TTL_MS;
	if (_credProbe && Date.now() - _credProbe.at < ttl) return _credProbe;
	if (!_credProbeInFlight) {
		_credProbeInFlight = runCredProbe()
			.then((result) => {
				_credProbe = result;
				return result;
			})
			.finally(() => {
				_credProbeInFlight = null;
			});
	}
	return _credProbeInFlight;
}

// Drops the cached verdict. Tests use it to probe a fresh state; production
// never needs it, because both TTLs above expire on their own.
export function resetObjectStorageUsableCache() {
	_credProbe = null;
	_credProbeInFlight = null;
}

// Short-lived signed URL for direct browser upload (PUT). While R2 refuses our
// credential (and a fallback bucket exists), the URL is signed for the GCS
// fallback bucket under the same key instead, because an R2 URL would answer
// 401 to the browser. The optional checksum is R2-only; the endpoints verify
// size after upload through headObject(), which reads the fallback too.
export async function presignUpload({ key, contentType, checksumSha256 }) {
	if (fallbackBucket()) {
		const rejected = r2CredentialCooldownActive() || (await r2CredentialVerdict()).reason === 'rejected';
		if (rejected && (await fallbackCanPresign())) {
			return fallbackPresignPut({ key, contentType, expiresIn: 300 });
		}
	}
	// Do NOT include ContentLength in the command — that adds content-length to
	// X-Amz-SignedHeaders, which browsers omit from CORS preflights (it is a
	// "forbidden" request header). R2 would then reject the preflight, causing
	// a network-level failure before the PUT response is ever checked.
	// Size is validated server-side via headObject after upload.
	const cmd = new PutObjectCommand({
		Bucket: env.S3_BUCKET,
		Key: key,
		ContentType: contentType,
		ChecksumSHA256: checksumSha256,
	});
	return getSignedUrl(r2, cmd, { expiresIn: 300 });
}

// Signed URL for GET (used for private avatars or temporary shares).
export async function presignGet({ key, expiresIn = 600 }) {
	if (isAbsoluteUrl(key)) return key; // first-party/externally-hosted: already a public URL
	const cmd = new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key });
	return getSignedUrl(r2, cmd, { expiresIn });
}

function isMissingObject(err) {
	const code = err?.Code || err?.name;
	return code === 'NoSuchKey' || code === 'NotFound' || err?.$metadata?.httpStatusCode === 404;
}

// Whether a failed R2 READ should be retried against the GCS fallback bucket
// (api/_lib/storage-fallback.js): R2 could not answer at all, or answered that
// it does not have the key, which is exactly the state of an object written
// while R2 was refusing writes and not yet copied back.
function readFallsBack(err) {
	return Boolean(fallbackBucket()) && (isStorageInfrastructureError(err) || isMissingObject(err));
}

// Whether a failed R2 WRITE should be diverted to the fallback bucket. Only an
// infrastructure refusal qualifies: an object-level fault (too large, bad
// checksum) is the caller's and would fail identically anywhere.
function writeFallsBack(err) {
	return Boolean(fallbackBucket()) && isStorageInfrastructureError(err);
}

export async function headObject(key) {
	if (isAbsoluteUrl(key)) return null; // not a bucket object
	try {
		return await r2.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
	} catch (err) {
		if (readFallsBack(err)) {
			const head = await fallbackHead(key).catch(() => null);
			if (head) {
				noteFallback('head', key, err);
				return head;
			}
		}
		if (err?.$metadata?.httpStatusCode === 404) return null;
		throw err;
	}
}

// One page of a prefix listing (key, size, last-modified). Used by sweepers that
// must walk a prefix; callers loop on `nextToken` until it is null.
//
// With a fallback bucket the walk covers both stores: every R2 page, then every
// GCS page, with the store named in the token (`r2:` / `gcs:`). Objects written
// while R2 refused the credential live only in GCS, and a sweep that listed R2
// alone never saw them (the forge purge drain, the anon-upload sweep, the PQ
// provenance backfill). A refusal from R2 hides only R2's half; the walk moves
// on to GCS. A key held by both stores can appear twice, which every sweeper
// tolerates (deletes and re-checks are idempotent).
const LIST_R2 = 'r2:';
const LIST_GCS = 'gcs:';

async function listR2Page({ prefix, continuationToken, maxKeys }) {
	const out = await r2.send(
		new ListObjectsV2Command({
			Bucket: env.S3_BUCKET,
			Prefix: prefix,
			ContinuationToken: continuationToken || undefined,
			MaxKeys: maxKeys,
		}),
	);
	return {
		objects: (out.Contents || []).map((o) => ({
			key: o.Key,
			size: o.Size ?? 0,
			lastModified: o.LastModified ?? null,
		})),
		nextToken: out.IsTruncated ? out.NextContinuationToken || null : null,
	};
}

async function listFallbackPage({ prefix, pageToken, maxKeys }) {
	const page = await fallbackList({ prefix, pageToken: pageToken || null, maxKeys });
	return { objects: page.objects, nextToken: page.nextToken ? LIST_GCS + page.nextToken : null };
}

export async function listObjectsPage({ prefix, continuationToken, maxKeys = 1000 }) {
	const token = continuationToken || '';
	if (!fallbackBucket()) {
		return listR2Page({ prefix, continuationToken: token.startsWith(LIST_R2) ? token.slice(LIST_R2.length) : token, maxKeys });
	}
	if (token.startsWith(LIST_GCS)) return listFallbackPage({ prefix, pageToken: token.slice(LIST_GCS.length), maxKeys });

	let page;
	try {
		page = await listR2Page({ prefix, continuationToken: token.startsWith(LIST_R2) ? token.slice(LIST_R2.length) : token, maxKeys });
	} catch (err) {
		if (!isStorageInfrastructureError(err)) throw err;
		try {
			const fallback = await listFallbackPage({ prefix, pageToken: null, maxKeys });
			noteFallback('list', prefix, err);
			return fallback;
		} catch {
			throw err;
		}
	}
	// R2's half is done: hand over to the fallback bucket's first page.
	return { objects: page.objects, nextToken: page.nextToken ? LIST_R2 + page.nextToken : LIST_GCS };
}

export async function deleteObject(key) {
	if (isAbsoluteUrl(key)) return; // externally-hosted asset — nothing in our bucket to delete
	// The key may have been written while R2 refused writes, so it can live in
	// the fallback bucket too. Remove that copy first; R2 stays authoritative for
	// whether the delete as a whole succeeded.
	let removedFromFallback = false;
	if (fallbackBucket()) {
		removedFromFallback = await fallbackDelete(key).catch((err) => {
			console.warn(`[storage-fallback] delete ${key} failed: ${err?.message || err}`);
			return false;
		});
	}
	try {
		await r2.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
	} catch (err) {
		// An object written during an R2 outage lives only in the fallback bucket,
		// and that copy is now gone, so the delete did what the caller asked even
		// though R2 cannot be reached to confirm it never held one.
		if (removedFromFallback && isStorageInfrastructureError(err)) return;
		throw err;
	}
}

// verify: true sends the body's MD5 as Content-MD5. R2 and the GCS fallback
// both recompute it on receipt and refuse a mismatched write (S3 BadDigest, GCS
// 400), so a write that resolves is one whose bytes storage checked. Forge
// asks for it on every finished model (forge-store.js copyToBucket): a job is
// not done until its file is verifiably in our own storage. Needs the body in
// memory (a Buffer, Uint8Array or string); a stream is sent unverified.
export async function putObject({ key, body, contentType, metadata = {}, verify = false }) {
	const contentMd5 = verify ? bodyMd5(body) : undefined;
	try {
		await r2.send(
			new PutObjectCommand({
				Bucket: env.S3_BUCKET,
				Key: key,
				Body: body,
				ContentType: contentType,
				Metadata: metadata,
				...(contentMd5 ? { ContentMD5: contentMd5 } : {}),
			}),
		);
	} catch (err) {
		if (!writeFallsBack(err)) throw err;
		await fallbackPut({ key, body, contentType, metadata, contentMd5 });
		noteFallback('put', key, err);
	}
}

function bodyMd5(body) {
	if (!(Buffer.isBuffer(body) || body instanceof Uint8Array || typeof body === 'string')) return undefined;
	return createHash('md5').update(body).digest('base64');
}

// Server-side object copy (no download/re-upload). Used by avatar forks to
// duplicate a source GLB/thumbnail into the new owner's `u/{ownerId}/` namespace
// so the fork is a fully independent object. Returns false (and the caller can
// fall back to referencing the source URL) when the source is an absolute URL
// rather than a bucket object — those live outside our bucket and nothing needs
// copying.
export async function copyObject({ fromKey, toKey }) {
	if (isAbsoluteUrl(fromKey)) return false;
	try {
		await r2.send(
			new CopyObjectCommand({
				Bucket: env.S3_BUCKET,
				CopySource: `${env.S3_BUCKET}/${encodeR2Key(fromKey)}`,
				Key: toKey,
			}),
		);
	} catch (err) {
		// A missing source may simply have been written to the fallback bucket;
		// an infrastructure refusal means R2 cannot copy anything right now.
		if (!readFallsBack(err)) throw err;
		if (!(await fallbackCopy({ fromKey, toKey }))) {
			// The source lives only in R2, which cannot be written. Read it from
			// the public bucket domain (it is readable there without the
			// credential) and land the copy in the fallback bucket.
			if (!isStorageInfrastructureError(err)) throw err;
			const url = bucketDomainUrlOrNull(fromKey);
			const res = url ? await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null) : null;
			if (!res?.ok) throw err;
			await fallbackPut({
				key: toKey,
				body: Buffer.from(await res.arrayBuffer()),
				contentType: res.headers.get('content-type') || 'application/octet-stream',
			});
		}
		noteFallback('copy', toKey, err);
	}
	return true;
}

// Retry a failed R2 read against the fallback bucket; rethrow the R2 error when
// the fallback does not hold the key either (so NoSuchKey stays NoSuchKey).
async function readFromFallback(op, key, err, opts) {
	if (!readFallsBack(err)) throw err;
	const out = await fallbackGet(key, opts).catch(() => null);
	if (!out) throw err;
	noteFallback(op, key, err);
	return out;
}

export async function getObjectBuffer(key) {
	let Body;
	try {
		({ Body } = await r2.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key })));
	} catch (err) {
		return (await readFromFallback('get', key, err)).body;
	}
	const chunks = [];
	for await (const chunk of Body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	return Buffer.concat(chunks);
}

// Keys already warned about, so a credential fault logs once per process per key
// instead of once per edge-cache miss.
const publicFallbackWarned = new Set();

// Read an object whose bytes are PUBLIC anyway (a CC0 library manifest, a
// rendered thumbnail) with the signed read first and the bucket's own public CDN
// domain as the fallback.
//
// The signed read stays first because it is authoritative: it sees a freshly
// published manifest the instant it lands, while the CDN may still be serving
// the previous copy. But it is also the only part of a public read that can fail
// for a reason having nothing to do with the object. On 2026-09-09 the
// production S3 secret stopped matching its access key id, every signed GET came
// back SignatureDoesNotMatch, and the whole CC0 asset catalog (511 objects, the
// character library, the animation clips) read as empty to every visitor, while
// the exact same bytes stayed downloadable by anyone on the public domain those
// manifests already hand out. A credential fault must not be able to empty a
// route that serves public bytes.
//
// Both paths failing rethrows the SIGNED error, so callers that treat NoSuchKey
// as "not uploaded yet" keep working unchanged.
export async function getPublicObjectBuffer(key) {
	let signedErr;
	try {
		return await getObjectBuffer(key);
	} catch (err) {
		signedErr = err;
	}
	const url = bucketDomainUrlOrNull(key);
	if (!url) throw signedErr;
	let res;
	try {
		res = await fetch(url, { signal: AbortSignal.timeout(8000) });
	} catch {
		throw signedErr;
	}
	// A CDN 404 means the object genuinely is not there; surface the signed error
	// so a NoSuchKey stays a NoSuchKey upstream rather than becoming an HTTP 404
	// nobody has a branch for.
	if (!res.ok) throw signedErr;
	const buf = Buffer.from(await res.arrayBuffer());
	if (!publicFallbackWarned.has(key)) {
		publicFallbackWarned.add(key);
		console.warn(`[r2] signed read of ${key} failed (${signedErr?.name || 'error'}: ${signedErr?.message || signedErr}); served it from the public CDN instead`);
	}
	return buf;
}

// Read an object together with the user metadata it was stored with. Used by
// caches that key on a stable path and decide freshness from a stamp in the
// metadata (the glance PNG cache stores the card's ETag there), so a stale
// object is overwritten in place instead of piling up a new key per version.
// Returns null when the object does not exist.
export async function getObjectWithMetadata(key) {
	let out;
	try {
		out = await r2.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
	} catch (err) {
		if (readFallsBack(err)) {
			const fb = await fallbackGet(key).catch(() => null);
			if (fb) {
				noteFallback('get', key, err);
				return { body: fb.body, metadata: fb.metadata, contentType: fb.contentType || null };
			}
		}
		if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NoSuchKey') return null;
		throw err;
	}
	const chunks = [];
	for await (const chunk of out.Body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	return { body: Buffer.concat(chunks), metadata: out.Metadata || {}, contentType: out.ContentType || null };
}

// Read just the leading `length` bytes of an object via an HTTP Range request.
// Used by the rig classifier to read a GLB's glTF JSON chunk (which lives at
// the file head) without downloading the whole — potentially large — mesh.
export async function getObjectRange(key, length) {
	const range = `bytes=0-${length - 1}`;
	let Body;
	try {
		({ Body } = await r2.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Range: range })));
	} catch (err) {
		return (await readFromFallback('range', key, err, { range })).body;
	}
	const chunks = [];
	for await (const chunk of Body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	return Buffer.concat(chunks);
}

// Public CDN URL for objects served via R2 custom domain / r2.dev.
//
// First-party / externally-hosted avatars store an absolute URL in their
// `storage_key` (e.g. https://three.ws/avatars/realistic-male.glb) rather than
// an R2 object key — these models live outside the bucket and are already
// fully-qualified, so they pass through untouched. Every bucket-backed key
// (the `u/{ownerId}/…` form) resolves against the CDN domain exactly as before,
// so existing avatars are unaffected.
//
// The URL handed out is the first-party /cdn/<key> proxy, not the bucket's raw
// *.r2.dev domain. That domain only serves objects that live in R2, and every
// object written while R2 refuses our credential lives in the GCS fallback
// bucket instead (storage-fallback.js), which only /cdn/ can read. Until
// 2026-11-25 this returned the raw domain, and /api/explore handed out 38
// avatar GLB links that all answered 404 while /cdn/ served the same keys.
// The bucket domain is still read first so a deployment without object storage
// fails loud here, exactly as before: an upload path must not hand out a URL
// for bytes it has nowhere to put.
export function publicUrl(key) {
	if (isAbsoluteUrl(key)) return key;
	void env.S3_PUBLIC_DOMAIN;
	return cdnUrl(key);
}

// The bucket's raw public-domain URL for a key. Only the /cdn/ proxy and the
// avatar GLB proxy use it, as their last-resort read when R2's signed read
// fails: they must reach the bucket directly, never their own /cdn/ route.
// Nothing else should hand this URL out (see publicUrl above).
export function bucketDomainUrl(key) {
	if (isAbsoluteUrl(key)) return key;
	return `${env.S3_PUBLIC_DOMAIN}/${encodeR2Key(key)}`;
}

export function bucketDomainUrlOrNull(key) {
	if (!key) return null;
	try {
		return bucketDomainUrl(key);
	} catch {
		return null;
	}
}

function isAbsoluteUrl(key) {
	return typeof key === 'string' && /^https?:\/\//i.test(key);
}

// publicUrl() for a READ path that only wants to render a stored object.
//
// `env.S3_PUBLIC_DOMAIN` throws when object storage isn't configured on a
// deployment, which is the right signal for an upload path (there is nowhere to
// put the bytes) but the wrong one for a feed: a missing thumbnail is a designed
// empty state, and one un-renderable key should never take down a whole list
// response. Read paths call this and render their placeholder on null; write
// paths keep calling publicUrl() so a misconfigured deployment still fails loud.
export function publicUrlOrNull(key) {
	if (!key) return null;
	try {
		return publicUrl(key);
	} catch {
		return null;
	}
}

// Reverse of publicUrl(): resolve a public CDN URL back to the bucket key it
// serves, or null when the URL lives outside our bucket. Lets deletion paths
// find the stored object behind a URL-bearing column (e.g. a forge creation's
// preview_image_url) so the bytes are actually removed, not just unlinked.
//
// Both forms the bucket is served under resolve: the first-party /cdn/<key>
// proxy that cdnUrl() writes, and the raw public domain publicUrl() wrote
// before that. The /cdn/ prefix is checked first because it needs no bucket
// configuration.
export function keyFromPublicUrl(url) {
	if (typeof url !== 'string') return null;
	const cdnPrefix = `${env.APP_ORIGIN}/cdn/`;
	const prefix = url.startsWith(cdnPrefix) ? cdnPrefix : `${env.S3_PUBLIC_DOMAIN}/`;
	if (!url.startsWith(prefix)) return null;
	const path = url.slice(prefix.length).split(/[?#]/)[0];
	if (!path) return null;
	try {
		return path.split('/').map(decodeURIComponent).join('/');
	} catch {
		return null;
	}
}

// A thumbnail_key written by the pre-fix avatar-OG cache (it derived `_og.png`
// from an absolute storage_key, so the "key" was a full origin URL that
// publicUrl() passes through verbatim — pointing at the site instead of the R2
// CDN, where no object exists). Such keys 404; callers use this to drop or
// self-heal them rather than surface a broken image.
export function isLegacyOgThumbnailKey(thumbnailKey) {
	return /^https?:\/\/.*_og\.png$/i.test(String(thumbnailKey || ''));
}

// The ONE way to turn a stored thumbnail_key into a URL for an <img>.
//
// A thumbnail_key only resolves to a real image when it is a relative R2 key.
// Legacy poisoned keys (absolute, origin-pointing `*_og.png`) 404 — and a 404
// answered with a `text/plain` body is refused by Chrome's Opaque Response
// Blocking when it was requested as an image (net::ERR_BLOCKED_BY_ORB), so the
// browser logs an error instead of quietly showing nothing. Return null and let
// the caller render its designed placeholder.
//
// Every read path that surfaces a thumbnail to a browser must go through this,
// not bare publicUrl(). See docs/avatar-thumbnails.md.
export function thumbnailUrl(thumbnailKey) {
	if (!thumbnailKey || isLegacyOgThumbnailKey(thumbnailKey)) return null;
	return storedObjectUrl(thumbnailKey);
}

// The ONE way to turn a stored object reference (an avatar storage_key, a
// thumbnail_key, a legacy absolute bucket URL) into a URL a browser loads.
//
// The bucket's raw public *.r2.dev domain no longer serves objects (Cloudflare
// answers 404 "Public access" for every key), so read paths must never hand it
// out. Bucket keys and legacy raw-domain URLs both resolve to /cdn/<key>;
// external absolute URLs (first-party /avatars/*.glb, a caller's own model)
// pass through untouched. Null when there is nothing to render, so a list
// response degrades to its designed placeholder instead of throwing.
export function storedObjectUrl(keyOrUrl) {
	if (!keyOrUrl) return null;
	// keyFromPublicUrl() reads S3_PUBLIC_DOMAIN, which throws when object
	// storage isn't configured. cdnUrlOrNull() needs no bucket domain at all,
	// so a thrown lookup must not stop this read path from resolving /cdn/.
	let key = keyOrUrl;
	try {
		key = keyFromPublicUrl(keyOrUrl) || keyOrUrl;
	} catch {
		// object storage unconfigured: fall through with the raw key.
	}
	return cdnUrlOrNull(key);
}

// A stored *_url column (forge_creations.preview_image_url, glb_url,
// web_glb_url) written before the fix that routed those writes through
// cdnUrl() still carries the raw public *.r2.dev domain. That domain trips
// Chrome's Opaque Response Blocking on an <img>/model-viewer load, so a read
// path serving one of these columns to a browser must normalize it here
// rather than return it verbatim. Anything already on cdnUrl()'s form, or an
// external URL (a caller's own reference image), passes through untouched.
export function normalizeStoredUrl(url) {
	const key = keyFromPublicUrl(url);
	return key ? cdnUrl(key) : url;
}

export function encodeR2Key(key) {
	return key.split('/').map(encodeURIComponent).join('/');
}

// URL for an object served through the first-party /cdn/<key> proxy
// (api/cdn-object.js) instead of the raw public *.r2.dev domain publicUrl()
// returns. The proxy already streams the signed read and falls back to the
// public domain on its own (see isStorageInfrastructureError's callers
// there), so routing API responses through it gives every caller that
// failover and the rate-limit-avoiding edge cache for free, not just the
// handful of callers that happened to link to /cdn/ directly. publicUrl()
// stays the low-level primitive /cdn/ itself calls internally; this is what
// gets handed to a browser or API consumer instead.
export function cdnUrl(key) {
	if (isAbsoluteUrl(key)) return key;
	return `${env.APP_ORIGIN}/cdn/${encodeR2Key(key)}`;
}

// The URL a GPU worker (or any other off-box reader) should fetch for a stored
// object. A raw public-bucket URL (S3_PUBLIC_DOMAIN/<key>) only resolves while
// the object lives in R2; anything written during an R2 credential outage sits
// in the GCS fallback bucket, where only the first-party /cdn/<key> proxy can
// read it. So our own bucket URLs are rewritten to /cdn/ (query and fragment
// dropped, they are not part of the key) and every other URL, including inline
// data URIs and third-party hosts, passes through untouched. Never throws: a
// deployment with no object storage configured has no bucket URLs to rewrite.
export function workerReadableUrl(url) {
	if (typeof url !== 'string') return url;
	const domain = String(process.env.S3_PUBLIC_DOMAIN || '').trim().replace(/\/+$/, '');
	if (!domain || !url.startsWith(`${domain}/`)) return url;
	const path = url.slice(domain.length + 1).split(/[?#]/)[0];
	if (!path) return url;
	try {
		return cdnUrl(path.split('/').map(decodeURIComponent).join('/'));
	} catch {
		return url;
	}
}

// cdnUrl() for a READ path, same null-degrades-gracefully contract as
// publicUrlOrNull(): a missing key is a designed empty state, not a thrown
// error that takes down the rest of a list response.
export function cdnUrlOrNull(key) {
	if (!key) return null;
	try {
		return cdnUrl(key);
	} catch {
		return null;
	}
}
