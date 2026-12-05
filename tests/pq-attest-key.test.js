// npm run pq:attest-key plumbing (scripts/lib/pq-attest-secret.mjs): the pure
// pieces that decide what gets published, what the live server is believed to
// do, and which rollout step comes next. Pins:
//   - a new active key retires the previous one, and retired keys stay listed
//   - a kid cannot be re-listed under a different public key, and an entry a
//     verifier would silently drop is refused instead of written
//   - the live key document is read past the CDN cache and its signing marker
//     is what counts as "signing"
//   - the Cloud Run binding parse sees a plain-text seed as a problem
//   - the rollout never skips publish, deploy or backfill before signing or
//     requiring

import { describe, it, expect } from 'vitest';
import { kidsOf, upsertKey, fetchLiveKeys, serviceBinding, nextStep, PQ_SEED_SECRET } from '../scripts/lib/pq-attest-secret.mjs';
import { pqSignerFromSeed } from '../api/_lib/pq-attester.js';
import { toBase64url } from '../src/shared/pq-cosign.js';
import { PROJECT } from '../scripts/lib/cloud-run-env.mjs';

const A = pqSignerFromSeed(new Uint8Array(32).fill(51));
const B = pqSignerFromSeed(new Uint8Array(32).fill(52));
const EMPTY = { scheme: 'three.ws/pq-cosign/v1', alg: 'ML-DSA-87', keys: [] };

describe('upsertKey', () => {
	it('adds the first key as active and keeps the document header', () => {
		const doc = upsertKey(EMPTY, { kid: A.kid, publicKey: A.publicKey, created: '2026-12-03' });
		expect(doc.scheme).toBe('three.ws/pq-cosign/v1');
		expect(doc.keys).toEqual([{ kid: A.kid, alg: 'ML-DSA-87', status: 'active', created: '2026-12-03', publicKey: toBase64url(A.publicKey) }]);
		expect(kidsOf(doc)).toEqual([A.kid]);
		expect(EMPTY.keys).toEqual([]);
	});

	it('a new active key retires the old one, which stays listed', () => {
		const one = upsertKey(EMPTY, { kid: A.kid, publicKey: A.publicKey });
		const two = upsertKey(one, { kid: B.kid, publicKey: B.publicKey });
		expect(two.keys.map((k) => [k.kid, k.status])).toEqual([
			[A.kid, 'retired'],
			[B.kid, 'active'],
		]);
		expect(one.keys[0].status).toBe('active');
	});

	it('re-listing a known key only changes its status', () => {
		const one = upsertKey(EMPTY, { kid: A.kid, publicKey: toBase64url(A.publicKey) });
		const again = upsertKey(one, { kid: A.kid, publicKey: A.publicKey, status: 'retired' });
		expect(again.keys).toHaveLength(1);
		expect(again.keys[0].status).toBe('retired');
	});

	it('refuses a kid listed under a different public key', () => {
		const one = upsertKey(EMPTY, { kid: A.kid, publicKey: A.publicKey });
		expect(() => upsertKey(one, { kid: A.kid, publicKey: B.publicKey })).toThrow(/different public key/);
	});

	it('refuses an entry verifiers would silently drop', () => {
		expect(() => upsertKey(EMPTY, { kid: A.kid, publicKey: B.publicKey })).toThrow(/verifiers ignore/);
		expect(() => upsertKey(EMPTY, { kid: A.kid, publicKey: A.publicKey.slice(0, 100) })).toThrow(/verifiers ignore/);
		expect(() => upsertKey(EMPTY, { kid: A.kid, publicKey: A.publicKey, status: 'revoked' })).toThrow(/verifiers ignore/);
		expect(() => upsertKey(EMPTY, { kid: 'ed25519:abc', publicKey: A.publicKey })).toThrow(/not an ML-DSA-87 key id/);
	});
});

describe('fetchLiveKeys', () => {
	const served = {
		scheme: 'three.ws/pq-cosign/v1',
		alg: 'ML-DSA-87',
		required: false,
		keys: [
			{ kid: A.kid, alg: 'ML-DSA-87', status: 'retired', publicKey: toBase64url(A.publicKey) },
			{ kid: B.kid, alg: 'ML-DSA-87', status: 'active', publicKey: toBase64url(B.publicKey), signing: true },
		],
	};

	it('busts the CDN cache and reports the marked signing key', async () => {
		const seen = [];
		const fetchImpl = async (url, init) => {
			seen.push({ url, init });
			return { ok: true, status: 200, json: async () => served };
		};
		const live = await fetchLiveKeys({ url: 'https://three.ws/.well-known/three-ws-pq-keys', fetchImpl });
		expect(live).toMatchObject({ kids: [A.kid, B.kid], signing: B.kid, required: false });
		expect(seen[0].url).toMatch(/^https:\/\/three\.ws\/\.well-known\/three-ws-pq-keys\?fresh=\d+$/);
		expect(seen[0].init.headers['cache-control']).toBe('no-cache');
	});

	it('reports no signer when no key is marked, and only a literal true counts as required', async () => {
		const unmarked = { ...served, required: 'yes', keys: served.keys.map(({ signing: _s, ...k }) => k) };
		const live = await fetchLiveKeys({ fetchImpl: async () => ({ ok: true, json: async () => unmarked }) });
		expect(live.signing).toBeNull();
		expect(live.required).toBe(false);
	});

	it('throws on an HTTP error instead of reporting an empty key list', async () => {
		await expect(fetchLiveKeys({ fetchImpl: async () => ({ ok: false, status: 404 }) })).rejects.toThrow(/HTTP 404/);
	});
});

describe('serviceBinding', () => {
	const svc = (env, serviceAccountName = 'three-ws@aerial-vehicle-466722-p5.iam.gserviceaccount.com') => ({
		spec: { template: { spec: { serviceAccountName, containers: [{ env }] } } },
	});

	it('reads a pinned secret version, the require flag and the runtime identity', () => {
		const b = serviceBinding(
			svc([
				{ name: 'OTHER', value: 'x' },
				{ name: 'PQ_ATTEST_SEED', valueFrom: { secretKeyRef: { name: PQ_SEED_SECRET, key: '3' } } },
				{ name: 'PQ_COSIGN_REQUIRED', value: '1' },
			]),
		);
		expect(b).toEqual({ secret: PQ_SEED_SECRET, version: 3, plaintext: false, required: true, serviceAccount: 'three-ws@aerial-vehicle-466722-p5.iam.gserviceaccount.com' });
	});

	it('keeps "latest" as a string and flags a plain-text seed', () => {
		expect(serviceBinding(svc([{ name: 'PQ_ATTEST_SEED', valueFrom: { secretKeyRef: { name: PQ_SEED_SECRET, key: 'latest' } } }])).version).toBe('latest');
		const plain = serviceBinding(svc([{ name: 'PQ_ATTEST_SEED', value: 'seed' }, { name: 'PQ_COSIGN_REQUIRED', value: 'true' }]));
		expect(plain).toMatchObject({ secret: null, version: null, plaintext: true, required: false });
	});

	it('handles a service with no env at all', () => {
		expect(serviceBinding({})).toEqual({ secret: null, version: null, plaintext: false, required: false, serviceAccount: null });
	});
});

describe('nextStep', () => {
	const base = {
		versions: [1],
		newestKid: A.kid,
		committedKids: [A.kid],
		workingKids: [A.kid],
		live: { kids: [A.kid], signing: A.kid, required: true },
		bound: { secret: PQ_SEED_SECRET, version: 1, plaintext: false, required: true },
	};
	const step = (over) => nextStep({ ...base, ...over }).step;

	it('walks the rollout in order', () => {
		expect(step({ versions: [], newestKid: null, committedKids: [], workingKids: [], live: { kids: [], signing: null, required: false }, bound: { plaintext: false } })).toBe('init');
		expect(step({ workingKids: [], committedKids: [] })).toBe('publish');
		expect(step({ committedKids: [] })).toBe('commit');
		expect(step({ live: null })).toBe('check-live');
		expect(step({ live: { kids: [], signing: null, required: false } })).toBe('deploy');
		expect(step({ live: { kids: [A.kid], signing: null, required: false }, bound: { version: null, plaintext: false } })).toBe('bind');
		expect(step({ live: { kids: [A.kid], signing: A.kid, required: false } })).toBe('backfill-and-require');
		expect(step({})).toBe('done');
	});

	it('never binds a key the live server does not publish, even when it is committed', () => {
		expect(step({ live: { kids: [], signing: null, required: false }, bound: { version: null, plaintext: false } })).toBe('deploy');
	});

	it('waits instead of rebinding when the service already mounts the newest version', () => {
		expect(step({ live: { kids: [A.kid], signing: null, required: false }, bound: { version: 1, plaintext: false } })).toBe('wait');
	});

	it('after a rotation, binds the new key and then offers to disable the old seed', () => {
		const rotated = { versions: [2, 1], newestKid: B.kid, committedKids: [A.kid, B.kid], workingKids: [A.kid, B.kid] };
		expect(step({ ...rotated, live: { kids: [A.kid, B.kid], signing: A.kid, required: true } })).toBe('bind');
		const done = nextStep({ ...base, ...rotated, live: { kids: [A.kid, B.kid], signing: B.kid, required: true }, bound: { version: 2, plaintext: false } });
		expect(done.step).toBe('disable-old-seeds');
		expect(done.command).toBe(`gcloud secrets versions disable 1 --secret=${PQ_SEED_SECRET} --project=${PROJECT}`);
	});

	it('a plain-text seed on the service comes before everything else', () => {
		expect(step({ bound: { plaintext: true } })).toBe('move-to-secret');
	});
});
