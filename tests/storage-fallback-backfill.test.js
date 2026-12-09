/**
 * scripts/storage-fallback-backfill.mjs moves objects diverted to the GCS
 * fallback bucket back into R2 once the R2 credential works again. It must copy
 * what R2 lacks, skip what R2 already holds, and never delete a GCS copy that R2
 * cannot be shown to serve.
 */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { backfill } from '../scripts/storage-fallback-backfill.mjs';

const md5 = (buf) => createHash('md5').update(buf).digest('hex');

// withMd5 makes both fakes report content hashes the way the real stores do: the
// GCS listing's md5Hash (as hex here) and R2's quoted single-part ETag.
// gcsUpdated / r2Modified give per-key timestamps the way the real stores report
// them: the GCS listing's `updated` and R2's LastModified.
function stores({ gcs, r2 = {}, putFails = new Set(), withMd5 = false, multipart = new Set(), gcsUpdated = {}, r2Modified = {} }) {
	const gcsMap = new Map(Object.entries(gcs).map(([k, v]) => [k, Buffer.from(v)]));
	const r2Map = new Map(Object.entries(r2).map(([k, v]) => [k, Buffer.from(v)]));
	return {
		gcsMap,
		r2Map,
		io: {
			list: async function* () {
				for (const [name, body] of gcsMap) {
						const item = withMd5 ? { name, size: body.length, md5: md5(body) } : { name, size: body.length };
						if (gcsUpdated[name]) item.updated = gcsUpdated[name];
						yield item;
					}
			},
			r2Head: async (key) => {
				if (!r2Map.has(key)) return null;
				const body = r2Map.get(key);
				const head = { ContentLength: body.length };
				if (withMd5) head.ETag = multipart.has(key) ? `"${md5(body)}-2"` : `"${md5(body)}"`;
				if (r2Modified[key]) head.LastModified = new Date(r2Modified[key]);
				return head;
			},
			r2Put: async ({ key, body }) => {
				if (putFails.has(key)) throw new Error('Unauthorized');
				r2Map.set(key, body);
			},
			gcsGet: async (key) => (gcsMap.has(key) ? { body: gcsMap.get(key), contentType: 'model/gltf-binary', metadata: {} } : null),
			gcsDelete: async (key) => {
				gcsMap.delete(key);
			},
		},
	};
}

describe('storage fallback backfill', () => {
	it('copies what R2 lacks and skips what it already holds at the same size', async () => {
		const s = stores({ gcs: { 'forge/a.glb': 'aaaa', 'forge/b.glb': 'bb' }, r2: { 'forge/b.glb': 'bb' } });
		const tally = await backfill(s.io);
		expect(tally).toMatchObject({ seen: 2, copied: 1, skipped: 1, deleted: 0, failed: 0 });
		expect(s.r2Map.get('forge/a.glb').toString()).toBe('aaaa');
		expect(s.gcsMap.size).toBe(2);
	});

	it('re-copies an R2 object whose size differs from the fallback copy', async () => {
		const s = stores({ gcs: { 'k.glb': 'full-bytes' }, r2: { 'k.glb': 'trunc' } });
		const tally = await backfill(s.io);
		expect(tally.copied).toBe(1);
		expect(s.r2Map.get('k.glb').toString()).toBe('full-bytes');
	});

	it('re-copies an R2 object of the same size but different content, and only then drops the GCS copy', async () => {
		// An object rewritten during the outage at the same byte length: R2 holds the
		// stale pre-outage bytes, GCS the newer ones. Size alone calls it "home" and
		// --delete-after would throw the newer copy away.
		const s = stores({ gcs: { 'provenance/p.json': 'new-bytes!' }, r2: { 'provenance/p.json': 'old-bytes!' }, withMd5: true });
		const tally = await backfill({ ...s.io, deleteAfter: true });
		expect(tally).toMatchObject({ copied: 1, skipped: 0, deleted: 1, failed: 0 });
		expect(s.r2Map.get('provenance/p.json').toString()).toBe('new-bytes!');
	});

	it('keeps an R2 copy written after the fallback copy, and lets --delete-after drop the stale GCS one', async () => {
		// Once R2 answers again every write lands there and reads prefer it, but the
		// outage-era copy stays in GCS. A co-signed provenance record rewritten into
		// R2 after the fix must not be rolled back to its older fallback bytes.
		const s = stores({
			gcs: { 'provenance/p.json': 'ed25519-only' },
			r2: { 'provenance/p.json': 'co-signed-v2!' },
			withMd5: true,
			gcsUpdated: { 'provenance/p.json': '2026-11-20T10:00:00.000Z' },
			r2Modified: { 'provenance/p.json': '2026-12-09T17:00:00.000Z' },
		});
		const tally = await backfill({ ...s.io, deleteAfter: true });
		expect(tally).toMatchObject({ copied: 0, skipped: 1, deleted: 1, failed: 0 });
		expect(s.r2Map.get('provenance/p.json').toString()).toBe('co-signed-v2!');
		expect(s.gcsMap.has('provenance/p.json')).toBe(false);
	});

	it('still re-copies when the fallback copy is the newer one', async () => {
		const s = stores({
			gcs: { 'k.json': 'outage-rewrite' },
			r2: { 'k.json': 'pre-outage-xx' },
			withMd5: true,
			gcsUpdated: { 'k.json': '2026-11-20T10:00:00.000Z' },
			r2Modified: { 'k.json': '2026-11-01T10:00:00.000Z' },
		});
		const tally = await backfill(s.io);
		expect(tally).toMatchObject({ copied: 1, skipped: 0 });
		expect(s.r2Map.get('k.json').toString()).toBe('outage-rewrite');
	});

	it('skips an identical object when both stores report the same MD5', async () => {
		const s = stores({ gcs: { 'same.glb': 'abcd' }, r2: { 'same.glb': 'abcd' }, withMd5: true });
		const tally = await backfill({ ...s.io, deleteAfter: true });
		expect(tally).toMatchObject({ copied: 0, skipped: 1, deleted: 1 });
	});

	it('re-copies when R2 reports a multipart ETag that cannot be compared to the MD5', async () => {
		const s = stores({ gcs: { 'big.glb': 'wxyz' }, r2: { 'big.glb': 'wxyz' }, withMd5: true, multipart: new Set(['big.glb']) });
		const tally = await backfill(s.io);
		expect(tally).toMatchObject({ copied: 1, skipped: 0 });
	});

	it('works on several objects at once, never more than the concurrency limit, and still tallies every one', async () => {
		// A serial HEAD per object took 20 minutes to cover a few thousand of the
		// 217,613 objects in the production fallback bucket.
		const gcs = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}.glb`, `body-${i}`]));
		const s = stores({ gcs });
		let inFlight = 0;
		let peak = 0;
		const r2Head = async (key) => {
			inFlight += 1;
			peak = Math.max(peak, inFlight);
			await new Promise((r) => setImmediate(r));
			inFlight -= 1;
			return s.io.r2Head(key);
		};
		const tally = await backfill({ ...s.io, r2Head, concurrency: 8 });
		expect(peak).toBe(8);
		expect(tally).toMatchObject({ seen: 40, copied: 40, failed: 0 });
		expect(s.r2Map.size).toBe(40);
	});

	it('reports progress once per thousand objects, even with many workers in flight', async () => {
		const gcs = Object.fromEntries(Array.from({ length: 2500 }, (_, i) => [`k${i}`, 'x']));
		const s = stores({ gcs, r2: gcs });
		const r2Head = async (key) => {
			await new Promise((r) => setImmediate(r));
			return s.io.r2Head(key);
		};
		// The real listing fetches pages of 1,000: workers finish their objects while
		// the next page is still on its way and the count sits at 1,000.
		const list = async function* () {
			let n = 0;
			for await (const item of s.io.list()) {
				if (n > 0 && n % 1000 === 0) await new Promise((r) => setTimeout(r, 20));
				n += 1;
				yield item;
			}
		};
		const seenAt = [];
		await backfill({ ...s.io, list, r2Head, concurrency: 16, progress: (t) => seenAt.push(t.seen) });
		expect(seenAt).toEqual([1000, 2000]);
	});

	it('changes nothing on a dry run', async () => {
		const s = stores({ gcs: { 'forge/a.glb': 'aaaa' } });
		const tally = await backfill({ ...s.io, dryRun: true, deleteAfter: true });
		expect(tally.copied).toBe(1);
		expect(s.r2Map.size).toBe(0);
		expect(s.gcsMap.size).toBe(1);
	});

	it('deletes the GCS copy only after R2 verifies it, and keeps it when the copy failed', async () => {
		const s = stores({ gcs: { 'ok.glb': 'aaaa', 'bad.glb': 'bbbb' }, putFails: new Set(['bad.glb']) });
		const tally = await backfill({ ...s.io, deleteAfter: true });
		expect(tally).toMatchObject({ copied: 1, deleted: 1, failed: 1 });
		expect(s.gcsMap.has('ok.glb')).toBe(false);
		expect(s.gcsMap.has('bad.glb')).toBe(true);
	});
});
