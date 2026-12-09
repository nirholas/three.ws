#!/usr/bin/env node
/**
 * Copy objects that were diverted to the GCS fallback bucket back into R2.
 *
 * While R2 refuses our credential, api/_lib/r2.js writes into
 * STORAGE_FALLBACK_BUCKET under the same key (see api/_lib/storage-fallback.js),
 * and /cdn keeps serving those keys from GCS. Once R2 answers again, run this to
 * move them home, so R2 is once more the single source of every object.
 *
 *   node --env-file=.env.local scripts/storage-fallback-backfill.mjs --dry-run
 *   node --env-file=.env.local scripts/storage-fallback-backfill.mjs
 *   node --env-file=.env.local scripts/storage-fallback-backfill.mjs --delete-after
 *
 * An object R2 already holds with the same size and MD5, or wrote after the GCS
 * copy (R2 is authoritative again once it answers), is skipped. --delete-after
 * removes the GCS copy only after a HEAD on R2 confirms the copied size and MD5,
 * or that R2's own copy is the newer one, so nothing is deleted that R2 cannot
 * serve. Objects are worked on
 * 32 at a time (--concurrency=N, 1 to 256), and a [progress] tally goes to stderr
 * every 1,000 objects. Reads keep falling back to GCS for any key the
 * run did not move, so a partial run is safe to repeat.
 *
 * Needs S3_* (R2) and STORAGE_FALLBACK_BUCKET in the env. Off Cloud Run, GCS
 * calls are signed as the operator's gcloud login (`gcloud auth login`).
 */
import { pathToFileURL } from 'node:url';

const GCS_JSON = 'https://storage.googleapis.com/storage/v1';

/**
 * Pure orchestration, injected I/O, so it is testable without either store.
 * @param {{
 *   list: () => AsyncIterable<{ name: string, size: number, md5?: string|null, updated?: string|null }>,
 *   r2Head: (key: string) => Promise<{ ContentLength?: number, ETag?: string, LastModified?: Date } | null>,
 *   r2Put: (obj: { key: string, body: Buffer, contentType?: string|null, metadata?: Record<string,string> }) => Promise<void>,
 *   gcsGet: (key: string) => Promise<{ body: Buffer, contentType?: string|null, metadata?: Record<string,string> } | null>,
 *   gcsDelete: (key: string) => Promise<void>,
 *   dryRun?: boolean,
 *   deleteAfter?: boolean,
 *   concurrency?: number,
 *   log?: (line: string) => void,
 *   progress?: (tally: object) => void,
 * }} io
 */
// Whether R2's copy is provably the fallback copy. The size must match, and when
// the listing carries the object's MD5 the content must match too: R2's ETag for
// a single-part object is that MD5. An object rewritten during the outage at the
// same byte length differs only there, and calling it "home" would keep R2's
// stale bytes and let --delete-after drop the newer ones. A multipart ETag
// ("<hash>-<parts>") cannot be compared, so it counts as not proven and the
// object is copied again, which is harmless when the bytes were identical.
export function r2HoldsSameObject(item, head) {
	if (!head || Number(head.ContentLength) !== Number(item.size)) return false;
	if (!item.md5) return true;
	const etag = String(head.ETag || '').replace(/"/g, '').toLowerCase();
	return /^[0-9a-f]{32}$/.test(etag) && etag === String(item.md5).toLowerCase();
}

// Whether R2 already serves the current version of the key. Either it holds the
// same bytes, or it was written after the fallback copy: once R2 answers again
// every write lands there and reads prefer it, while the outage-era copy stays in
// GCS. Copying that over R2 would roll back every object rewritten since the fix
// (co-signed provenance records among them), so a newer R2 copy wins and the
// GCS copy is stale.
export function r2IsCurrent(item, head) {
	if (r2HoldsSameObject(item, head)) return true;
	const r2Time = head?.LastModified ? new Date(head.LastModified).getTime() : NaN;
	const gcsTime = item.updated ? new Date(item.updated).getTime() : NaN;
	return Number.isFinite(r2Time) && Number.isFinite(gcsTime) && r2Time > gcsTime;
}

export async function backfill({ list, r2Head, r2Put, gcsGet, gcsDelete, dryRun = false, deleteAfter = false, concurrency = 1, log = () => {}, progress = () => {} }) {
	const tally = { seen: 0, copied: 0, skipped: 0, deleted: 0, failed: 0 };
	// Workers share one iterator. An async generator queues concurrent next()
	// calls, so each object is handed to exactly one worker and listing pages are
	// still fetched one at a time.
	const items = list()[Symbol.asyncIterator]();
	const worker = async () => {
		for (let next = await items.next(); !next.done; next = await items.next()) {
			tally.seen += 1;
			// Checked as the object is counted, not after it finishes: other workers
			// finish while the next listing page loads and the count holds still.
			if (tally.seen % 1000 === 0) progress({ ...tally });
			await moveOne(next.value);
		}
	};
	const moveOne = async (item) => {
		try {
			const existing = await r2Head(item.name);
			const alreadyHome = r2IsCurrent(item, existing);
			if (!alreadyHome) {
				if (dryRun) {
					log(`would copy ${item.name} (${item.size} bytes)`);
					tally.copied += 1;
					return;
				}
				const obj = await gcsGet(item.name);
				if (!obj) {
					log(`vanished before copy: ${item.name}`);
					tally.skipped += 1;
					return;
				}
				await r2Put({ key: item.name, body: obj.body, contentType: obj.contentType, metadata: obj.metadata });
				tally.copied += 1;
				log(`copied ${item.name} (${obj.body.length} bytes)`);
			} else {
				tally.skipped += 1;
			}
			if (deleteAfter && !dryRun) {
				// After a copy R2 is always the newer one, so only the bytes prove it.
				const verify = await r2Head(item.name);
				if (alreadyHome ? r2IsCurrent(item, verify) : r2HoldsSameObject(item, verify)) {
					await gcsDelete(item.name);
					tally.deleted += 1;
				} else {
					log(`kept GCS copy of ${item.name}: R2 copy did not verify (size or MD5)`);
				}
			}
		} catch (err) {
			tally.failed += 1;
			log(`failed ${item.name}: ${err?.name || 'Error'}: ${String(err?.message || err).slice(0, 200)}`);
		}
	};
	await Promise.all(Array.from({ length: Math.max(1, Math.floor(concurrency)) }, worker));
	return tally;
}

async function* listBucket(bucket, getToken) {
	let pageToken = '';
	do {
		const url = new URL(`${GCS_JSON}/b/${encodeURIComponent(bucket)}/o`);
		url.searchParams.set('fields', 'items(name,size,md5Hash,updated),nextPageToken');
		url.searchParams.set('maxResults', '1000');
		if (pageToken) url.searchParams.set('pageToken', pageToken);
		// A fresh token per page: a drain of a large bucket outlives one token.
		const res = await fetch(url, { headers: { authorization: `Bearer ${await getToken()}` }, signal: AbortSignal.timeout(30_000) });
		if (!res.ok) throw new Error(`list ${bucket} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
		const page = await res.json();
		// md5Hash is base64; R2's ETag is hex. Composite objects carry none.
		for (const item of page.items || []) {
			yield { name: item.name, size: Number(item.size), md5: item.md5Hash ? Buffer.from(item.md5Hash, 'base64').toString('hex') : null, updated: item.updated || null };
		}
		pageToken = page.nextPageToken || '';
	} while (pageToken);
}

async function main() {
	const args = new Set(process.argv.slice(2));
	const dryRun = args.has('--dry-run');
	const deleteAfter = args.has('--delete-after');
	const concArg = process.argv.slice(2).find((a) => a.startsWith('--concurrency='));
	const concurrency = concArg ? Number(concArg.split('=')[1]) : 32;
	if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 256) {
		console.error('--concurrency must be an integer from 1 to 256.');
		process.exit(2);
	}

	const { fallbackBucket, fallbackGet, fallbackDelete } = await import('../api/_lib/storage-fallback.js');
	const { getGcpAccessToken } = await import('../api/_lib/gcp-auth.js');
	const { r2 } = await import('../api/_lib/r2.js');
	const { env } = await import('../api/_lib/env.js');
	const { HeadObjectCommand, PutObjectCommand } = await import('@aws-sdk/client-s3');

	const bucket = fallbackBucket();
	if (!bucket) {
		console.error('STORAGE_FALLBACK_BUCKET is not set; there is no fallback bucket to drain.');
		process.exit(2);
	}

	// Refuse to start while R2 still rejects us: every copy would fail, and a
	// plain putObject() would just divert the bytes back into the same bucket.
	try {
		await r2.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: 'ops/backfill-preflight' }));
	} catch (err) {
		const status = err?.$metadata?.httpStatusCode;
		if (status !== 404) {
			console.error(`R2 is not healthy yet (${err?.name || 'Error'} ${status ?? ''}); fix the credential first.`);
			process.exit(1);
		}
	}

	// Off Cloud Run, sign GCS calls as the operator's gcloud login, refreshed before
	// it lapses (scripts/lib/operator-gcp-token.mjs): a workstation's metadata
	// identity has no access to the fallback bucket.
	if (!process.env.K_SERVICE) {
		const { useGcloudOperatorToken } = await import('./lib/operator-gcp-token.mjs');
		useGcloudOperatorToken();
	}
	const tally = await backfill({
		list: () => listBucket(bucket, getGcpAccessToken),
		r2Head: async (key) => {
			try {
				return await r2.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
			} catch (err) {
				if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return null;
				throw err;
			}
		},
		r2Put: ({ key, body, contentType, metadata }) =>
			r2.send(
				new PutObjectCommand({
					Bucket: env.S3_BUCKET,
					Key: key,
					Body: body,
					ContentType: contentType || 'application/octet-stream',
					Metadata: metadata,
				}),
			),
		gcsGet: (key) => fallbackGet(key),
		gcsDelete: (key) => fallbackDelete(key),
		dryRun,
		deleteAfter,
		concurrency,
		log: (line) => console.log(line),
		progress: (t) => console.error(`[progress] ${JSON.stringify(t)}`),
	});
	console.log(`\n${dryRun ? '[dry run] ' : ''}gs://${bucket} -> R2 ${env.S3_BUCKET}: ${JSON.stringify(tally)}`);
	if (tally.failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
	main().catch((err) => {
		console.error(err);
		process.exit(1);
	});
}
