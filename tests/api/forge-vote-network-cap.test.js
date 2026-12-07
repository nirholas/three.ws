// One vote per voter per model, changeable, and resistant to a simple script.
//
// The voter is the hashed browser id (x-forge-client). A script that mints a
// fresh id for every request is a brand new "voter" each time, so the primary
// key alone cannot stop it. The contest standings already count at most
// VOTES_PER_NETWORK_PER_ENTRY votes from one network (hashed IP) per model
// (api/_lib/forge-off-standings.js), but castVote stored and returned the raw
// tally, so the same script inflated forge_creations.vote_count, the number
// every "Top" sort outside a contest reads (the archive, the showcase, the
// Sketchfab cron). These run the real store SQL on an in-process Postgres.

import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
vi.mock('../../api/_lib/env.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, databaseConfigured: () => true };
});
vi.mock('../../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, objectStorageConfigured: () => true };
});

const { castVote, removeVote } = await import('../../api/_lib/forge-store.js');
const { VOTES_PER_NETWORK_PER_ENTRY } = await import('../../api/_lib/forge-off-standings.js');

let creationId;

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
}, 120_000);

beforeEach(async () => {
	creationId = randomUUID();
	await holder.db.sql`
		insert into forge_creations (id, client_key, prompt, status, glb_url, visibility)
		values (${creationId}, ${'maker-key'}, ${'a brass lantern'}, 'done', ${'https://three.ws/cdn/forge/x.glb'}, 'public')
	`;
});

describe('castVote: per-network cap', () => {
	it('stops a script that rotates browser ids from one network at the cap', async () => {
		const results = [];
		for (let i = 0; i < VOTES_PER_NETWORK_PER_ENTRY + 3; i++) {
			results.push(await castVote({ creationId, voterKey: `scripted-${i}`, ipHash: 'one-network' }));
		}
		const counted = results.filter((r) => r?.voted === true);
		expect(counted).toHaveLength(VOTES_PER_NETWORK_PER_ENTRY);
		const refused = results.slice(VOTES_PER_NETWORK_PER_ENTRY);
		for (const r of refused) {
			expect(r).toMatchObject({ voted: false, capped: true, voteCount: VOTES_PER_NETWORK_PER_ENTRY });
		}
		const [row] = await holder.db.sql`select vote_count from forge_creations where id = ${creationId}`;
		expect(row.vote_count).toBe(VOTES_PER_NETWORK_PER_ENTRY);
	});

	it('still counts votes from other networks after one network is capped', async () => {
		for (let i = 0; i < VOTES_PER_NETWORK_PER_ENTRY + 2; i++) {
			await castVote({ creationId, voterKey: `n1-${i}`, ipHash: 'network-1' });
		}
		const other = await castVote({ creationId, voterKey: 'n2-0', ipHash: 'network-2' });
		expect(other).toMatchObject({ voted: true, voteCount: VOTES_PER_NETWORK_PER_ENTRY + 1 });
	});

	it('keeps one vote per voter: a repeat is a no-op, not a second vote', async () => {
		await castVote({ creationId, voterKey: 'same-browser', ipHash: 'net' });
		const again = await castVote({ creationId, voterKey: 'same-browser', ipHash: 'net' });
		expect(again).toMatchObject({ voted: true, voteCount: 1 });
	});

	it('lets a voter change their mind, and frees the network slot they held', async () => {
		for (let i = 0; i < VOTES_PER_NETWORK_PER_ENTRY; i++) {
			await castVote({ creationId, voterKey: `v-${i}`, ipHash: 'net' });
		}
		const removed = await removeVote({ creationId, voterKey: 'v-0' });
		expect(removed).toMatchObject({ voted: false, voteCount: VOTES_PER_NETWORK_PER_ENTRY - 1 });
		const next = await castVote({ creationId, voterKey: 'v-new', ipHash: 'net' });
		expect(next).toMatchObject({ voted: true, voteCount: VOTES_PER_NETWORK_PER_ENTRY });
	});

	it('never lets the stored tally exceed the cap even if rows got past the write check', async () => {
		// Two concurrent requests can both pass the pre-insert count. The stored
		// tally is recomputed with the same cap, so a race never shows up in it.
		for (let i = 0; i < VOTES_PER_NETWORK_PER_ENTRY + 2; i++) {
			await holder.db.sql`
				insert into forge_votes (creation_id, voter_key, ip_hash) values (${creationId}, ${`raced-${i}`}, 'raced-net')
			`;
		}
		const r = await castVote({ creationId, voterKey: 'honest', ipHash: 'other-net' });
		expect(r.voteCount).toBe(VOTES_PER_NETWORK_PER_ENTRY + 1);
	});
});
