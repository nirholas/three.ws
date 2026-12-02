// Tests for the pure halves of api/homes.js: record validation, what a buyer may
// see, lead payload checks and signed delivery. Uses the shipped sample home.

import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateHome, publicHome, buildLeadPayload, deliverLead } from '../api/homes.js';
import { verifyQuote, defaultSelection } from '../src/homes/rules.js';

const rawHome = JSON.parse(readFileSync(new URL('../data/homes/two-bed-apartment/home.json', import.meta.url), 'utf8'));
const SLUG = 'two-bed-apartment';
const withBuilder = (b) => ({ ...rawHome, builder: { ...rawHome.builder, ...b } });
const quoteFor = (home) => verifyQuote(home.options, defaultSelection(home.options), { plan: home.slug });

describe('validateHome', () => {
	it('accepts the shipped sample and stamps the slug', () => {
		const home = validateHome(rawHome, SLUG);
		expect(home.slug).toBe(SLUG);
		expect(home.plan.walls.length).toBeGreaterThan(0);
		expect(home.options.groups.length).toBeGreaterThan(0);
	});

	it('rejects a non-object record', () => {
		expect(() => validateHome(null, SLUG)).toThrow(/object/);
	});

	it('drops lead and site URLs that are not https', () => {
		const home = validateHome(withBuilder({ lead_url: 'http://crm.example/hook', site: 'javascript:alert(1)' }), SLUG);
		expect(home.builder.lead_url).toBeNull();
		expect(home.builder.site).toBeNull();
	});

	it('drops furniture without an https model URL and strips markup from titles', () => {
		const home = validateHome(
			{ ...rawHome, furniture: [{ role: 'Sofa', url: 'http://x/y.glb' }, { role: 'Sofa', url: 'https://x/y.glb', title: '<b>Grey</b> sofa' }] },
			SLUG,
		);
		expect(home.furniture).toHaveLength(1);
		expect(home.furniture[0].role).toBe('sofa');
		expect(home.furniture[0].title).not.toMatch(/[<>]/);
	});

	it('keeps only a 64 hex character ingest token hash', () => {
		expect(validateHome(withBuilder({ ingest_token_hash: 'abc' }), SLUG).builder.ingest_token_hash).toBeNull();
		const good = 'a'.repeat(64);
		expect(validateHome(withBuilder({ ingest_token_hash: good }), SLUG).builder.ingest_token_hash).toBe(good);
	});
});

describe('publicHome', () => {
	it('never exposes the lead endpoint, secret or token hash', () => {
		const home = validateHome(withBuilder({ lead_url: 'https://crm.example/hook', lead_secret: 's3cret', ingest_token_hash: 'b'.repeat(64) }), SLUG);
		const view = publicHome(home);
		const text = JSON.stringify(view);
		expect(text).not.toContain('crm.example');
		expect(text).not.toContain('s3cret');
		expect(text).not.toContain('b'.repeat(64));
		expect(view.builder.leads).toBe(true);
	});

	it('reports leads off when the builder has no endpoint', () => {
		expect(publicHome(validateHome(withBuilder({ lead_url: null }), SLUG)).builder.leads).toBe(false);
	});
});

describe('buildLeadPayload', () => {
	const home = validateHome(rawHome, SLUG);
	const quote = quoteFor(home);

	it('requires a reachable email and a name', () => {
		expect(() => buildLeadPayload(home, { name: 'Sam', email: 'nope' }, quote)).toThrow(/email/i);
		expect(() => buildLeadPayload(home, { name: ' ', email: 'sam@example.com' }, quote)).toThrow(/name/i);
	});

	it('carries the re-derived quote, not client numbers', () => {
		const p = buildLeadPayload(home, { name: 'Sam', email: 'sam@example.com', kind: 'reserve', lot: 'Lot 7', total: 1 }, quote);
		expect(p.kind).toBe('reserve');
		expect(p.lot).toBe('Lot 7');
		expect(p.configuration.total).toBe(quote.total);
		expect(p.contact.email).toBe('sam@example.com');
	});

	it('only attaches a lot to a reservation', () => {
		expect(buildLeadPayload(home, { name: 'Sam', email: 'sam@example.com', lot: 'Lot 7' }, quote).lot).toBeNull();
	});
});

describe('deliverLead', () => {
	const home = validateHome(withBuilder({ lead_url: 'https://crm.example/hook', lead_secret: 'topsecret' }), SLUG);
	const payload = buildLeadPayload(home, { name: 'Sam', email: 'sam@example.com' }, quoteFor(home));

	it('signs the exact body with HMAC SHA-256', async () => {
		let seen;
		await deliverLead(home, payload, async (url, init) => {
			seen = { url, init };
			return { ok: true, status: 200 };
		});
		expect(seen.url).toBe('https://crm.example/hook');
		const expected = `sha256=${createHmac('sha256', 'topsecret').update(seen.init.body).digest('hex')}`;
		expect(seen.init.headers['x-three-ws-signature']).toBe(expected);
		expect(JSON.parse(seen.init.body).id).toBe(payload.id);
	});

	it('sends no signature header when the builder set no secret', async () => {
		const open = validateHome(withBuilder({ lead_url: 'https://crm.example/hook', lead_secret: null }), SLUG);
		let headers;
		await deliverLead(open, payload, async (_u, init) => ((headers = init.headers), { ok: true, status: 200 }));
		expect(headers['x-three-ws-signature']).toBeUndefined();
	});

	it('turns a builder error into a 502 lead_rejected', async () => {
		await expect(deliverLead(home, payload, async () => ({ ok: false, status: 500 }))).rejects.toMatchObject({ status: 502, code: 'lead_rejected' });
	});
});
