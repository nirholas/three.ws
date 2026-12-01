// Processor erasure (api/_lib/processor-erasure.js): the GDPR Article 17(2)
// step that asks PostHog to delete a purged account's person, events and
// recordings. Runs the real queue against a real Postgres (PGlite); only the
// PostHog HTTP call is replaced, at the fetch boundary.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const dbState = { pg: null };

vi.mock('../api/_lib/db.js', () => {
	const run = async (text, params) => (await dbState.pg.query(text, params)).rows;
	const lazy = (text, params) => ({ text, params, then: (resolve, reject) => run(text, params).then(resolve, reject) });
	const sql = (first, ...values) => {
		if (typeof first === 'string') return lazy(first, values[0] || []);
		const text = first.reduce((acc, part, i) => acc + part + (i < values.length ? `$${i + 1}` : ''), '');
		return lazy(text, values);
	};
	return { sql, isDbUnavailableError: () => false, isDbCapacityError: () => false };
});

const { processErasureQueue, posthogConfig, posthogBulkDelete, POSTHOG } = await import('../api/_lib/processor-erasure.js');

const MIGRATION = readFileSync(new URL('../api/_lib/migrations/20261128190000_processor_erasure_requests.sql', import.meta.url), 'utf8');
const ENV = { POSTHOG_PERSONAL_API_KEY: 'phx_test_key', POSTHOG_PROJECT_ID: '4242' };

async function q(text, params = []) {
	return (await dbState.pg.query(text, params)).rows;
}

async function enqueue(n) {
	const ids = [];
	for (let i = 0; i < n; i += 1) {
		const [r] = await q(`insert into processor_erasure_requests (processor, subject) values ($1, gen_random_uuid()::text) returning subject`, [POSTHOG]);
		ids.push(r.subject);
	}
	return ids;
}

function fetchReturning(status, body = {}) {
	return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
}

beforeEach(async () => {
	dbState.pg = new PGlite();
	await dbState.pg.exec(MIGRATION);
});

describe('posthogConfig', () => {
	it('needs both the personal key and the project id', () => {
		expect(posthogConfig({})).toBeNull();
		expect(posthogConfig({ POSTHOG_PERSONAL_API_KEY: 'phx_x' })).toBeNull();
		expect(posthogConfig({ POSTHOG_PROJECT_ID: '1' })).toBeNull();
		expect(posthogConfig(ENV)).toEqual({ key: 'phx_test_key', project: '4242', host: 'https://us.posthog.com' });
		expect(posthogConfig({ ...ENV, POSTHOG_API_HOST: 'https://eu.posthog.com/' }).host).toBe('https://eu.posthog.com');
	});
});

describe('posthogBulkDelete', () => {
	it('posts the distinct ids to the bulk delete endpoint with events and recordings', async () => {
		const fetchImpl = fetchReturning(202, { persons_found: 1, persons_queued_for_deletion: 1 });
		const out = await posthogBulkDelete(['u-1', 'u-2'], posthogConfig(ENV), fetchImpl);

		expect(out).toEqual({ found: 1, queued: 1 });
		const [url, init] = fetchImpl.mock.calls[0];
		expect(url).toBe('https://us.posthog.com/api/projects/4242/persons/bulk_delete/');
		expect(init.method).toBe('POST');
		expect(init.headers.authorization).toBe('Bearer phx_test_key');
		expect(JSON.parse(init.body)).toEqual({ distinct_ids: ['u-1', 'u-2'], delete_events: true, delete_recordings: true });
	});

	it('treats a refusal, a reported deletion error or a network failure as a failure', async () => {
		const cfg = posthogConfig(ENV);
		await expect(posthogBulkDelete(['u'], cfg, fetchReturning(403))).rejects.toMatchObject({ code: 'posthog_http_403' });
		await expect(posthogBulkDelete(['u'], cfg, fetchReturning(202, { deletion_errors: [{ id: 'u' }] }))).rejects.toMatchObject({ code: 'posthog_deletion_errors' });
		await expect(
			posthogBulkDelete(['u'], cfg, vi.fn(async () => { throw new TypeError('fetch failed'); })),
		).rejects.toMatchObject({ code: 'posthog_unreachable' });
	});
});

describe('processErasureQueue', () => {
	it('keeps every request queued while PostHog is not configured', async () => {
		await enqueue(3);
		const fetchImpl = fetchReturning(202);

		const out = await processErasureQueue({ env: {}, fetchImpl });

		expect(out).toMatchObject({ processor: POSTHOG, configured: false, erased: 0, failed: 0, pending: 3 });
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(await q(`select count(*)::int as n from processor_erasure_requests`)).toEqual([{ n: 3 }]);
	});

	it('removes requests PostHog accepts, in batches of 100', async () => {
		const subjects = await enqueue(150);
		const fetchImpl = fetchReturning(202, { persons_found: 0, persons_queued_for_deletion: 0 });

		const out = await processErasureQueue({ env: ENV, fetchImpl });

		expect(out).toMatchObject({ configured: true, erased: 150, failed: 0, pending: 0, error: null });
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		const sent = fetchImpl.mock.calls.flatMap(([, init]) => JSON.parse(init.body).distinct_ids);
		expect(sent.sort()).toEqual([...subjects].sort());
		expect(await q(`select count(*)::int as n from processor_erasure_requests`)).toEqual([{ n: 0 }]);
	});

	it('keeps a refused request with its error code and counts the attempt', async () => {
		await enqueue(2);

		const out = await processErasureQueue({ env: ENV, fetchImpl: fetchReturning(401) });

		expect(out).toMatchObject({ erased: 0, failed: 2, pending: 2, error: 'posthog_http_401' });
		const rows = await q(`select attempts, last_error, last_attempt_at from processor_erasure_requests`);
		expect(rows).toHaveLength(2);
		for (const r of rows) {
			expect(r.attempts).toBe(1);
			expect(r.last_error).toBe('posthog_http_401');
			expect(r.last_attempt_at).toBeInstanceOf(Date);
		}

		const retry = await processErasureQueue({ env: ENV, fetchImpl: fetchReturning(202) });
		expect(retry).toMatchObject({ erased: 2, failed: 0, pending: 0 });
	});
});
