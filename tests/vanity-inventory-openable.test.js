// The premium vanity storefront listed and sold rows the server could not open.
// On 2026-12-07 production moved from project three-ws to aerial-vehicle-466722-p5
// and the three-ws KMS key became unreachable when that project lost billing.
// 406 rows were still `available` and none of the 404 KMS rows was sealed under a
// key the vault can unwrap. A buyer of any of them got a 502 `decrypt_failed`, and the
// replenish cron and the grinder read those rows as stock, so the patterns were
// never ground again.
//
// A KMS envelope names its key in plaintext JSON, so the store can tell from SQL
// alone which rows it can sell: a LIKE prefix on the base64 of the envelope's
// opening bytes. These tests pin the prefix to the real envelope serialization.
process.env.WALLET_ENCRYPTION_KEY ||= 'vitest-ephemeral-wallet-key-000000000000000000';
process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { sealWithKms, kmsEnvelopeLikePrefix } from '../api/_lib/kms-envelope.js';
import { sellableKmsEnvelopePatterns, SCHEME_KMS_ENVELOPE, SCHEME_SECRETBOX } from '../api/_lib/vanity-vault.js';
import { encryptSecret } from '../api/_lib/secret-box.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => ({ ...(await importActual()), sql: (...args) => holder.db.sql(...args) }));
// The store builds its column-list fragment at load, so the adapter exists first;
// each test then swaps in a fresh database behind it.
holder.db = createPgliteSql();
const store = await import('../api/_lib/vanity-inventory-store.js');

const LIVE = 'projects/aerial-vehicle-466722-p5/locations/us-central1/keyRings/three-vanity/cryptoKeys/inventory-secrets';
const STRANDED = 'projects/three-ws/locations/us-central1/keyRings/three-vanity/cryptoKeys/inventory-secrets';
const fakeWrap = async (dek) => Buffer.from(dek).toString('base64');

// Postgres LIKE with no `_` in the pattern and a single trailing `%`.
const likeMatches = (pattern, value) => {
	expect(pattern.endsWith('%')).toBe(true);
	expect(pattern.slice(0, -1)).not.toMatch(/[%_]/);
	return value.startsWith(pattern.slice(0, -1));
};

describe('kmsEnvelopeLikePrefix', () => {
	it('matches every envelope sealed under its key and none sealed under another', async () => {
		const pattern = kmsEnvelopeLikePrefix(LIVE);
		for (let i = 0; i < 20; i++) {
			const mine = await sealWithKms(`secret-${i}`, LIVE, { wrap: fakeWrap });
			const theirs = await sealWithKms(`secret-${i}`, STRANDED, { wrap: fakeWrap });
			expect(likeMatches(pattern, mine)).toBe(true);
			expect(likeMatches(pattern, theirs)).toBe(false);
		}
	});

	it('does not match a key whose name merely extends the configured one', async () => {
		const longer = await sealWithKms('s', `${LIVE}-old`, { wrap: fakeWrap });
		expect(likeMatches(kmsEnvelopeLikePrefix(LIVE), longer)).toBe(false);
	});

	it('refuses a value that is not a KMS key name', () => {
		expect(() => kmsEnvelopeLikePrefix('')).toThrow();
		expect(() => kmsEnvelopeLikePrefix('not-a-key')).toThrow();
	});
});

describe('sellableKmsEnvelopePatterns', () => {
	const saved = process.env.VANITY_KMS_KEY;
	afterEach(() => {
		if (saved === undefined) delete process.env.VANITY_KMS_KEY;
		else process.env.VANITY_KMS_KEY = saved;
	});

	it('is the prefix of the one key the vault unwraps vault envelopes with', () => {
		process.env.VANITY_KMS_KEY = LIVE;
		expect(sellableKmsEnvelopePatterns()).toEqual([kmsEnvelopeLikePrefix(LIVE)]);
	});

	it('is empty when no vault key is configured, so no vault KMS row is sold', () => {
		delete process.env.VANITY_KMS_KEY;
		expect(sellableKmsEnvelopePatterns()).toEqual([]);
	});
});

// The store's real SQL, against an in-process Postgres carrying the production
// vanity_inventory migrations. Three rows share one pattern: a secret-box row, a
// vault KMS row under the configured key, and one under the stranded key.
describe('vanity-inventory-store: only rows the vault can open are stock', () => {
	const MIGRATIONS = [
		'20260706120000_vanity_premium_inventory.sql',
		'20260725170000_vanity_difficulty_model.sql',
	].map((f) => readFileSync(new URL(`../api/_lib/migrations/${f}`, import.meta.url), 'utf8'));
	const ADDR = {
		box: 'THREEbox1111111111111111111111111111111111',
		live: 'THREElive111111111111111111111111111111111',
		stranded: 'THREEstranded11111111111111111111111111111',
	};
	const saved = process.env.VANITY_KMS_KEY;
	afterEach(() => {
		if (saved === undefined) delete process.env.VANITY_KMS_KEY;
		else process.env.VANITY_KMS_KEY = saved;
	});

	beforeEach(async () => {
		process.env.VANITY_KMS_KEY = LIVE;
		const pg = new PGlite();
		for (const m of MIGRATIONS) await pg.exec(m);
		holder.db = createPgliteSql({ pg });
		const rows = [
			[ADDR.box, await encryptSecret('box-secret'), SCHEME_SECRETBOX, 3],
			[ADDR.live, await sealWithKms('live-secret', LIVE, { wrap: fakeWrap }), SCHEME_KMS_ENVELOPE, 5],
			[ADDR.stranded, await sealWithKms('lost-secret', STRANDED, { wrap: fakeWrap }), SCHEME_KMS_ENVELOPE, 40],
		];
		for (const [address, ct, scheme, price] of rows) {
			await pg.query(
				`INSERT INTO vanity_inventory (address, prefix, ignore_case, pattern_label, secret_ciphertext, secret_scheme, price_usd)
				 VALUES ($1, 'THREE', false, 'THREE…', $2, $3, $4)`,
				[address, ct, scheme, price],
			);
		}
	});

	it('lists, counts and prices only the openable rows', async () => {
		const listed = (await store.listAvailable({ limit: 50 })).map((r) => r.address).sort();
		expect(listed).toEqual([ADDR.box, ADDR.live].sort());
		expect(await store.countAvailable({})).toBe(2);
		const stats = await store.inventoryStats();
		expect(stats).toMatchObject({ available: 2, unopenable: 1, maxPrice: 5 });
	});

	it('tells the grinder the pattern still has openable stock, counting only that stock', async () => {
		expect(await store.availableTargetPatterns()).toEqual([
			{ prefix: 'THREE', suffix: null, ignoreCase: false, count: 2 },
		]);
	});

	it('never reserves or claims a stranded row, and the detail reads unavailable', async () => {
		expect(await store.reserveForPurchase(ADDR.stranded, { paymentId: 'p1', purchaser: 'b' })).toMatchObject({
			ok: false,
			reason: 'unopenable',
		});
		expect((await store.getPublicItem(ADDR.stranded)).status).toBe('unavailable');
		expect((await store.getPublicItem(ADDR.live)).status).toBe('available');
		expect((await store.reserveForPurchase(ADDR.live, { paymentId: 'p2', purchaser: 'b' })).ok).toBe(true);

		const claimed = [];
		for (const id of ['c1', 'c2', 'c3']) {
			const r = await store.claimMatchingPattern({ prefix: 'THREE', paymentId: id, purchaser: 'b' });
			if (r.ok) claimed.push(r.item.address);
		}
		expect(claimed).toEqual([ADDR.box]);
		expect(await store.hasAvailableMatch({ prefix: 'THREE' })).toBe(false);
	});

	it('sells no vault KMS row at all when the process has no vault key', async () => {
		delete process.env.VANITY_KMS_KEY;
		expect((await store.listAvailable({ limit: 50 })).map((r) => r.address)).toEqual([ADDR.box]);
	});
});
