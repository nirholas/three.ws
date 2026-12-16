// The public report form on the real production schema (PGlite): what each kind
// needs, its deadline, the receipt and decision emails, the status lookup, the
// overdue warning, and the 24 month clean-up. Only mail and alerts are stubbed.

import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null, down: false, mail: [], alerts: [] }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		sql: (...args) => {
			if (holder.down) throw new Error('connection refused');
			return holder.db.sql(...args);
		},
	};
});
vi.mock('../api/_lib/alerts.js', () => ({ sendOpsAlert: async (...a) => void holder.alerts.push(a) }));
vi.mock('../api/_lib/email.js', () => ({ sendEmail: async (m) => (holder.mail.push(m), { data: { id: 'x' } }) }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { safetyReportWrite: async () => ({ success: true }), safetyReportRead: async () => ({ success: true }) },
	clientIp: () => '203.0.113.9',
}));

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';

let lib;
let handler;
const HOUR = 3600_000;

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = { ...createPgliteSql({ pg }), pg };
	lib = await import('../api/_lib/safety-reports.js');
	handler = (await import('../api/report.js')).default;
}, 240_000);

beforeEach(async () => {
	holder.down = false;
	holder.mail.length = 0;
	holder.alerts.length = 0;
	await holder.db.sql`delete from safety_reports`;
});

function call({ method = 'POST', url = '/api/report', body, headers = {} } = {}) {
	return new Promise((resolve) => {
		const sent = {};
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader(k, v) { sent[k.toLowerCase()] = v; },
			getHeader(k) { return sent[k.toLowerCase()]; },
			removeHeader(k) { delete sent[k.toLowerCase()]; },
			writeHead(code, h) { this.statusCode = code; for (const [k, v] of Object.entries(h || {})) this.setHeader(k, v); return this; },
			write() { return true; },
			end(out) { this.headersSent = true; resolve({ status: this.statusCode, headers: sent, body: out ? JSON.parse(String(out)) : null }); },
		};
		handler({
			method, url,
			headers: { host: 'three.ws', 'content-type': 'application/json', ...headers },
			rawBody: body === undefined ? undefined : Buffer.from(JSON.stringify(body)),
			socket: { remoteAddress: '203.0.113.9' },
		}, res);
	});
}

const IMAGE = {
	kind: 'intimate_image',
	urls: 'https://three.ws/m/abc',
	contact: 'sam@example.com',
	signed_name: 'Sam Example',
	good_faith: true,
};

describe('filing', () => {
	it('gives an intimate image report 48 hours and pages the operator', async () => {
		const t0 = Date.now();
		const { status, body } = await call({ body: IMAGE });
		expect(status).toBe(201);
		expect(body.ref).toMatch(/^([2-9A-Z]{4}-){3}[2-9A-Z]{4}$/);
		const ms = new Date(body.due_at).getTime() - t0;
		expect(ms).toBeGreaterThan(47.9 * HOUR);
		expect(ms).toBeLessThanOrEqual(48.1 * HOUR);
		expect(holder.alerts[0][2].severity).toBe('critical');
	});

	it('keeps the link, the name and the address out of the alert and the receipt', async () => {
		await call({ body: { ...IMAGE, details: 'please hurry' } });
		const shown = JSON.stringify([holder.alerts, holder.mail.map(({ to, ...m }) => m)]);
		for (const secret of ['/m/abc', 'Sam', 'sam@example.com', 'please hurry', 'ntimate image shared without consent.']) {
			expect(shown).not.toContain(secret);
		}
		expect(holder.mail).toHaveLength(1);
		expect(holder.mail[0].to).toBe('sam@example.com');
	});

	it.each([
		['contact', { contact: '' }],
		['signed_name', { signed_name: ' ' }],
		['good_faith', { good_faith: false }],
		['good_faith', { good_faith: 'yes' }],
		['urls', { urls: '' }],
		['urls', { urls: 'javascript:alert(1)' }],
		['kind', { kind: 'constructor' }],
	])('asks for %s when it is missing or wrong', async (field, over) => {
		const { status, body } = await call({ body: { ...IMAGE, ...over } });
		expect(status).toBe(400);
		expect(body.field ?? body.details?.field).toBe(field);
		expect(await holder.db.sql`select 1 from safety_reports`).toHaveLength(0);
	});

	it('takes a child safety report with no name, address or explanation', async () => {
		const { status } = await call({ body: { kind: 'child_safety', urls: ['/m/x'] } });
		expect(status).toBe(201);
		expect(holder.mail).toHaveLength(0);
		const [row] = await holder.db.sql`select urls, contact from safety_reports`;
		expect(row).toEqual({ urls: ['https://three.ws/m/x'], contact: null });
	});

	it('takes a privacy request without an account, sooner for an opt-out', async () => {
		const del = await call({ body: { kind: 'privacy', request: 'delete', contact: 'a@b.co' } });
		const out = await call({ body: { kind: 'privacy', request: 'opt_out', contact: 'a@b.co' } });
		expect([del.status, out.status]).toEqual([201, 201]);
		const rows = await holder.db.sql`select request, due_at from safety_reports order by request`;
		const days = rows.map((r) => [r.request, Math.round((new Date(r.due_at) - Date.now()) / (24 * HOUR))]);
		expect(days).toEqual([['delete', 28], ['opt_out', 18]]);
		expect((await call({ body: { kind: 'privacy', request: 'toString', contact: 'a@b.co' } })).status).toBe(400);
	});

	it('tells the reporter a date only where the law sets one', async () => {
		const rules = await call({ body: { kind: 'rules', urls: '/m/x', details: 'asks for seed phrases', contact: 'a@b.co' } });
		expect(rules.body.due_at).toBe(null);
		expect((await lib.reportStatus(rules.body.ref)).due_at).toBe(null);
		await call({ body: { kind: 'privacy', request: 'access', contact: 'a@b.co' } });
		await call({ body: { kind: 'privacy', request: 'opt_out', contact: 'a@b.co' } });
		await call({ body: IMAGE });
		const said = holder.mail.map((m) => m.text);
		expect(said[0]).toMatch(/review it and email you the outcome/);
		expect(said[0]).not.toMatch(/UTC|hours|days/);
		expect(said[1]).toMatch(/within one month/);
		expect(said[2]).toMatch(/within 15 business days/);
		expect(said[3]).toMatch(/finish by .* UTC/);
	});

	it('confirms a withdrawal with its content and time, and lets no link through', async () => {
		const W = { kind: 'withdrawal', signed_name: "Zoë O'Neil", details: 'Pro plan, 16 December 2026', contact: 'zoe@example.com' };
		const { status, body } = await call({ body: W });
		expect(status).toBe(201);
		expect(holder.mail[0].text).toMatch(/Zoë O'Neil[\s\S]*Pro plan, 16 December 2026[\s\S]*Received: \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
		expect(holder.mail[0].text).toContain(body.ref);
		const [row] = await holder.db.sql`select due_at from safety_reports`;
		expect(new Date(row.due_at) - Date.now()).toBeLessThan(14 * 24 * HOUR);
		for (const over of [{ details: 'see https://evil.example/x' }, { details: 'evil.example' }, { signed_name: 'evil.example' }, { signed_name: 'a/b' }, { contact: '' }, { details: '' }]) {
			expect((await call({ body: { ...W, ...over } })).status, JSON.stringify(over)).toBe(400);
		}
		expect(holder.mail).toHaveLength(1);
	});

	it('never claims to have received a report it could not store', async () => {
		holder.down = true;
		const { status, body } = await call({ body: IMAGE });
		expect(status).toBe(503);
		expect(JSON.stringify(body)).toMatch(/abuse@three\.ws/);
	});

	it('stores the country but never the IP address', async () => {
		await call({ body: IMAGE, headers: { 'cf-ipcountry': 'FR' } });
		const [row] = await holder.db.sql`select * from safety_reports`;
		expect(row.country).toBe('FR');
		expect(JSON.stringify(row)).not.toContain('203.0.113.9');
	});
});

describe('following up', () => {
	it('shows status by reference, however it is typed, and nothing that identifies anyone', async () => {
		const { body } = await call({ body: IMAGE });
		const typed = body.ref.toLowerCase().replaceAll('-', ' ');
		const got = await call({ method: 'GET', url: `/api/report?ref=${encodeURIComponent(typed)}` });
		expect(got.status).toBe(200);
		expect(got.headers['cache-control']).toBe('no-store');
		expect(got.body.report).toMatchObject({ ref: body.ref, status: 'open', decision: null });
		expect(JSON.stringify(got.body)).not.toMatch(/Sam|sam@|\/m\/abc/);
	});

	it('answers 400 for half a reference and 404 for an unknown one', async () => {
		expect((await call({ method: 'GET', url: '/api/report?ref=ABC' })).status).toBe(400);
		expect((await call({ method: 'GET', url: '/api/report?ref=2222-2222-2222-2222' })).status).toBe(404);
	});

	it('closes a report once, with a reason, and tells the reporter how to appeal', async () => {
		const { body } = await call({ body: IMAGE });
		holder.mail.length = 0;
		await expect(lib.decideReport({ ref: body.ref, status: 'actioned', decision: 'ok', reviewedBy: 't' })).rejects.toThrow(/reason/);
		const done = await lib.decideReport({ ref: body.ref, status: 'actioned', decision: 'The model and its copies were deleted.', reviewedBy: 't' });
		expect(done.emailed).toBe(true);
		expect(holder.mail[0].text).toMatch(/deleted[\s\S]*reply to this email/);
		expect(await lib.decideReport({ ref: body.ref, status: 'declined', decision: 'changed our mind', reviewedBy: 't' })).toBe(null);
		expect((await lib.reportStatus(body.ref)).decision).toMatch(/deleted/);
	});

	it('warns about a report near its deadline, once per 12 hours, never a closed one', async () => {
		const { body } = await call({ body: IMAGE });
		const { body: later } = await call({ body: { kind: 'privacy', request: 'access', contact: 'a@b.co' } });
		await holder.db.sql`update safety_reports set due_at = now() - interval '1 hour' where ref = ${body.ref}`;
		holder.alerts.length = 0;
		expect(await lib.warnDueReports()).toBe(1);
		expect(holder.alerts[0][0]).toMatch(/OVERDUE/);
		expect(await lib.warnDueReports()).toBe(0);
		await holder.db.sql`update safety_reports set warned_at = null, status = 'actioned' where ref = ${body.ref}`;
		expect(await lib.warnDueReports()).toBe(0);
		expect((await lib.listReports()).map((r) => r.ref)).toEqual([later.ref]);
	});

	it('is deleted 24 months after closing, and kept while open', async () => {
		const { PRIVACY_RETENTION, purgePrivacyRetention } = await import('../api/_lib/privacy-retention.js');
		expect(PRIVACY_RETENTION.find((r) => r.table === 'safety_reports').hours).toBe(24 * 730);
		const a = await call({ body: IMAGE });
		const b = await call({ body: IMAGE });
		await holder.db.sql`update safety_reports set status = 'actioned', reviewed_at = now() - interval '731 days' where ref = ${a.body.ref}`;
		const out = await purgePrivacyRetention({
			sql: async (text, params) => (await holder.db.pg.query(text, params)).rows,
			tableExists: async (t) => t === 'safety_reports',
		});
		expect(out.errors).toBeUndefined();
		expect((await holder.db.sql`select ref from safety_reports`).map((r) => r.ref)).toEqual([b.body.ref]);
	});
});

describe('references', () => {
	it('are random, unambiguous and round-trip', () => {
		const seen = new Set(Array.from({ length: 2000 }, () => lib.newReference()));
		expect(seen.size).toBe(2000);
		for (const r of seen) {
			expect(r).not.toMatch(/[01OIL]/);
			expect(lib.parseReference(r)).toBe(r);
		}
	});
});
