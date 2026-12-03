// A builder's lead endpoint and HMAC secret never sit readable in object storage.
//
// The bug this pins: published homes live at homes/<slug>/home.json in the
// public bucket, which serves any key to anyone at the public bucket domain.
// The record carried builder.lead_url and builder.lead_secret in plaintext, and
// every ERP ingest wrote them straight back. Anyone who knew a home's slug
// (it is in the page URL) could read the secret and forge signed "reserve"
// leads into the builder's CRM. The lead settings are now stored only as one
// secret-box ciphertext (builder.lead_sealed); the page and the lead route
// still see the opened values in memory.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const store = vi.hoisted(() => {
	process.env.WALLET_ENCRYPTION_KEY = 'homes-lead-sealing-test-key-0123456789abcdef';
	return { objects: new Map(), puts: [] };
});

vi.mock('../api/_lib/r2.js', () => ({
	putObject: async ({ key, body }) => {
		store.puts.push({ key, body: body.toString('utf8') });
		store.objects.set(key, Buffer.from(body));
	},
	getPublicObjectBuffer: async (key) => {
		if (!store.objects.has(key)) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
		return store.objects.get(key);
	},
}));
vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => {
	const actual = await importOriginal();
	const ok = async () => ({ success: true });
	return { ...actual, limits: new Proxy({}, { get: () => ok }), clientIp: () => '127.0.0.1' };
});

const { default: handler, loadHome, publicHome, validateHome, storedHome } = await import('../api/homes.js');
const { createHash } = await import('node:crypto');

const SLUG = 'sealed-test-home';
const KEY = `homes/${SLUG}/home.json`;
const TOKEN = 'ingest-token-for-the-test';
const sample = JSON.parse(readFileSync(new URL('../data/homes/two-bed-apartment/home.json', import.meta.url), 'utf8'));
const LEAD = { lead_url: 'https://crm.builder.example/hooks/leads', lead_secret: 'whsec-builder-topsecret' };
const legacyRecord = () => ({
	...sample,
	builder: { ...sample.builder, ...LEAD, ingest_token_hash: createHash('sha256').update(TOKEN).digest('hex') },
});

function call({ method = 'POST', url, headers = {}, body = '' }) {
	const req = {
		method,
		url,
		headers: { host: 'three.ws', ...headers },
		on(event, cb) {
			if (event === 'data') cb(Buffer.from(body));
			if (event === 'end') cb();
			return this;
		},
		once(event, cb) { return this.on(event, cb); },
		off() { return this; },
		removeListener() { return this; },
		[Symbol.asyncIterator]: async function* () { yield Buffer.from(body); },
	};
	const out = {};
	let payload = '';
	const res = {
		statusCode: 200,
		headersSent: false,
		writableEnded: false,
		setHeader: (k, v) => (out[k.toLowerCase()] = v),
		getHeader: (k) => out[k.toLowerCase()],
		removeHeader: (k) => delete out[k.toLowerCase()],
		writeHead(status, h = {}) {
			this.statusCode = status;
			for (const [k, v] of Object.entries(h)) out[k.toLowerCase()] = v;
			return this;
		},
		write: (chunk) => (payload += chunk),
		end(chunk) {
			if (chunk) payload += chunk;
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
	return Promise.resolve(handler(req, res)).then(() => ({ status: res.statusCode, body: payload ? JSON.parse(payload) : null }));
}

const csvFor = (home) =>
	['group,option,price', ...home.options.groups.flatMap((g) => g.options.map((o) => `${g.id},${o.id},${o.price + 1}`))].join('\n');

beforeEach(() => {
	store.objects.clear();
	store.puts = [];
});

describe('storedHome', () => {
	it('keeps the lead endpoint and secret out of the stored JSON', async () => {
		const text = JSON.stringify(await storedHome(validateHome(legacyRecord(), SLUG)));
		expect(text).not.toContain('crm.builder.example');
		expect(text).not.toContain('whsec-builder-topsecret');
		expect(text).toMatch(/"lead_sealed":"(v2|kms1):/);
	});

	it('round-trips through storage so lead delivery still has both values', async () => {
		store.objects.set(KEY, Buffer.from(JSON.stringify(await storedHome(validateHome(legacyRecord(), SLUG)))));
		const home = await loadHome(SLUG);
		expect(home.builder.lead_url).toBe(LEAD.lead_url);
		expect(home.builder.lead_secret).toBe(LEAD.lead_secret);
	});

	it('writes no sealed field when the builder has no lead settings', async () => {
		const stored = await storedHome(validateHome({ ...sample, builder: { ...sample.builder, lead_url: null, lead_secret: null } }, SLUG));
		expect(stored.builder.lead_sealed).toBeUndefined();
	});
});

describe('publicHome', () => {
	it('never shows the sealed blob to buyers', async () => {
		store.objects.set(KEY, Buffer.from(JSON.stringify(await storedHome(validateHome(legacyRecord(), SLUG)))));
		const view = publicHome(await loadHome(SLUG));
		expect(view.builder.lead_sealed).toBeUndefined();
		expect(view.builder.leads).toBe(true);
	});
});

describe('ERP ingest', () => {
	it('seals a legacy plaintext record when it writes the new options', async () => {
		store.objects.set(KEY, Buffer.from(JSON.stringify(legacyRecord())));
		const r = await call({
			url: `/api/homes?action=ingest&plan=${SLUG}`,
			headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'text/csv' },
			body: csvFor(validateHome(legacyRecord(), SLUG)),
		});
		expect(r.status).toBe(200);
		expect(store.puts).toHaveLength(1);
		expect(store.puts[0].body).not.toContain('whsec-builder-topsecret');
		expect(store.puts[0].body).not.toContain('crm.builder.example');
		const home = await loadHome(SLUG);
		expect(home.builder.lead_secret).toBe(LEAD.lead_secret);
		expect(home.builder.lead_url).toBe(LEAD.lead_url);
	});

	it('keeps a sealed blob it cannot open instead of erasing the lead settings', async () => {
		const sealed = await storedHome(validateHome(legacyRecord(), SLUG));
		const blob = sealed.builder.lead_sealed;
		store.objects.set(KEY, Buffer.from(JSON.stringify(sealed)));
		const before = process.env.WALLET_ENCRYPTION_KEY;
		process.env.WALLET_ENCRYPTION_KEY = 'a-different-key-this-process-holds-000000000';
		const prevJwt = process.env.JWT_SECRET;
		delete process.env.JWT_SECRET;
		try {
			const r = await call({
				url: `/api/homes?action=ingest&plan=${SLUG}`,
				headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'text/csv' },
				body: csvFor(validateHome(legacyRecord(), SLUG)),
			});
			expect(r.status).toBe(200);
		} finally {
			process.env.WALLET_ENCRYPTION_KEY = before;
			if (prevJwt !== undefined) process.env.JWT_SECRET = prevJwt;
		}
		expect(JSON.parse(store.puts.at(-1).body).builder.lead_sealed).toBe(blob);
		expect((await loadHome(SLUG)).builder.lead_secret).toBe(LEAD.lead_secret);
	});
});
