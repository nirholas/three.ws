// The E2B grant burn report (scripts/lib/e2b-usage-report.mjs) over the real
// sandbox schema in an in-process Postgres: only `e2b` executions count, the
// estimate bills each microVM's whole life at its size, and the Pro fee is
// added per month since the grant.

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { buildReport, e2bComputeUsd, e2bRates, formatReport, proMonthsSince, E2B_DEFAULTS } from '../scripts/lib/e2b-usage-report.mjs';

const USER = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-20T12:00:00Z');
let db;

beforeAll(async () => {
	db = createPgliteSql();
	await db.exec(`
		create table users (id uuid primary key, plan text);
		create table agent_identities (id uuid primary key);
		insert into users (id, plan) values ('${USER}', 'pro');
	`);
	for (const f of ['20260922220000_agent_sandbox.sql', '20261210210000_sandbox_e2b_backend.sql']) {
		await db.exec(fs.readFileSync(path.resolve(__dirname, '../api/_lib/migrations', f), 'utf8'));
	}
	await db.sql`insert into sandbox_runs (run_id, user_id, backend) values ('r1', ${USER}, 'e2b')`;
	const add = (seq, backend, status, startedAgoH, seconds, limits, charged) => db.sql`
		insert into sandbox_executions (run_id, user_id, seq, kind, backend, code, status, limits, wall_ms, charged_usd, started_at, finished_at)
		values ('r1', ${USER}, ${seq}, 'code', ${backend}, 'x', ${status}, ${JSON.stringify(limits)}::jsonb, ${seconds * 800}, ${charged},
		        ${new Date(NOW.getTime() - startedAgoH * 3_600_000).toISOString()}::timestamptz,
		        ${new Date(NOW.getTime() - startedAgoH * 3_600_000 + seconds * 1000).toISOString()}::timestamptz)`;
	// 2 vCPU / 2 GiB for 100 s an hour ago; 1 vCPU / 1 GiB for 50 s three days ago (failed);
	// 4 vCPU / 4 GiB for 10 s twenty days ago (before the 7-day window); a cloudrun row that must not count.
	await add(1, 'e2b', 'succeeded', 1, 100, { cpu: 2, memoryMb: 2048 }, 0.01);
	await add(2, 'e2b', 'error', 72, 50, { cpu: 1, memoryMb: 1024 }, 0);
	await add(3, 'e2b', 'succeeded', 480, 10, { cpu: 4, memoryMb: 4096 }, 0.002);
	await add(4, 'cloudrun', 'succeeded', 1, 1000, { cpu: 8, memoryMb: 8192 }, 1);
});
afterAll(async () => {
	await db?.close?.();
});

describe('rates', () => {
	it('defaults to the published E2B prices and the $20,000 grant, and honors overrides', () => {
		expect(e2bRates({})).toEqual({ ...E2B_DEFAULTS });
		const r = e2bRates({ E2B_VCPU_SECOND_USD: '0.00002', E2B_CREDIT_GRANT_USD: '25000', E2B_CREDIT_GRANTED_AT: '2027-01-01', E2B_PRO_MONTHLY_USD: '' });
		expect(r).toMatchObject({ vcpuSecondUsd: 0.00002, grantUsd: 25000, grantedAt: '2027-01-01', proMonthlyUsd: 150 });
		expect(e2bRates({ E2B_GIB_SECOND_USD: 'abc', E2B_CREDIT_GRANTED_AT: 'soon' })).toMatchObject({ gibSecondUsd: 0.0000045, grantedAt: '2026-12-10' });
	});

	it('prices vCPU-seconds and GiB-seconds and counts Pro months including the current one', () => {
		expect(e2bComputeUsd({ vcpuSeconds: 1000, gibSeconds: 1000 }, E2B_DEFAULTS)).toBeCloseTo(0.0185, 10);
		expect(proMonthsSince('2026-12-10', new Date('2026-12-31T00:00:00Z'))).toBe(1);
		expect(proMonthsSince('2026-12-10', new Date('2027-01-01T00:00:00Z'))).toBe(2);
		expect(proMonthsSince('2026-12-10', new Date('2026-11-01T00:00:00Z'))).toBe(1);
	});
});

describe('buildReport', () => {
	it('sums only e2b executions per window at each VM size', async () => {
		const rep = await buildReport(db.sql, { env: {}, now: NOW });
		const [day, week, month] = rep.windows;
		expect(day).toMatchObject({ executions: 1, succeeded: 1, errored: 0 });
		expect(day.vcpu_seconds).toBeCloseTo(200, 6);
		expect(day.gib_seconds).toBeCloseTo(200, 6);
		expect(day.computeUsd).toBeCloseTo(200 * 0.000014 + 200 * 0.0000045, 10);
		expect(week).toMatchObject({ executions: 2, succeeded: 1, errored: 1 });
		expect(week.vm_seconds).toBeCloseTo(150, 6);
		expect(month.executions).toBe(3);
		expect(month.vcpu_seconds).toBeCloseTo(200 + 50 + 40, 6);
		expect(month.charged_usd).toBeCloseTo(0.012, 6);
		expect(month.program_seconds).toBeCloseTo((100 + 50 + 10) * 0.8, 6);
	});

	it('counts only executions since the grant, adds the Pro fee, and reports what is left', async () => {
		const rep = await buildReport(db.sql, { env: {}, now: NOW });
		// The 20-days-ago row predates the 2026-12-10 grant.
		expect(rep.sinceGrant.executions).toBe(2);
		expect(rep.sinceGrant.proMonths).toBe(1);
		const compute = (200 + 50) * 0.000014 + (200 + 50) * 0.0000045;
		expect(rep.sinceGrant.spentUsd).toBeCloseTo(compute + 150, 8);
		expect(rep.remainingUsd).toBeCloseTo(20_000 - compute - 150, 6);
		expect(rep.runwayMonths).toBeGreaterThan(100);
		const text = formatReport(rep);
		expect(text).toMatch(/since the grant \(2026-12-10\): 2 executions/);
		expect(text).toMatch(/of \$20000\.00/);
		expect(text).toMatch(/E2B dashboard \(Usage\) is the bill of record/);
	});
});
