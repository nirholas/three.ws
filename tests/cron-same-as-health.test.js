// The daily check on the official profiles published in the Organization
// sameAs (api/cron/same-as-health.js). The schema only drops a profile when
// listings:verify runs, so this cron is what makes a deleted or hijacked
// profile reach a human instead of sitting in every page's structured data.
import { test, expect, vi, beforeEach } from 'vitest';

const sent = [];
const cache = new Map();

vi.mock('../api/_lib/alerts.js', () => ({
	sendOpsAlert: async (title, detail, opts) => {
		sent.push({ title, detail, opts });
	},
}));
vi.mock('../api/_lib/cron-auth.js', () => ({ requireCron: () => true }));
vi.mock('../api/_lib/cache.js', () => ({
	cacheGet: async (k) => (cache.has(k) ? cache.get(k) : null),
	cacheSet: async (k, v) => {
		cache.set(k, v);
	},
}));

const handler = (await import('../api/cron/same-as-health.js')).default;
const { INCONCLUSIVE_ALERT_AFTER } = await import('../api/cron/same-as-health.js');
const { load, sameAsList } = await import('../scripts/listings.mjs');

const db = load();
const published = db.entries.filter((e) => e.same_as && e.status === 'live');
const fetched = published.filter((e) => !e.manual);
const manual = published.filter((e) => e.manual);

function makeRes() {
	return {
		statusCode: 0,
		body: null,
		headersSent: false,
		writableEnded: false,
		setHeader() {},
		getHeader() {},
		status(code) {
			this.statusCode = code;
			return this;
		},
		end(payload) {
			this.writableEnded = true;
			if (payload && this.body === null) {
				try {
					this.body = JSON.parse(payload);
				} catch {
					this.body = payload;
				}
			}
			return this;
		},
		json(payload) {
			this.body = payload;
			return this;
		},
	};
}

/** Every profile renders three.ws unless `overrides[url]` says otherwise. */
function stubFetch(overrides = {}) {
	const calls = [];
	vi.stubGlobal('fetch', async (url) => {
		calls.push(String(url));
		const o = overrides[String(url)] || { status: 200, body: '<title>three.ws</title> "name":"@three-ws/sdk" "name":"three.ws"' };
		return new Response(o.body ?? '', { status: o.status });
	});
	return calls;
}

async function run() {
	const res = makeRes();
	await handler({ method: 'GET', headers: {}, query: {} }, res);
	return res;
}

const target = (e) => e.verify_url || e.url;

beforeEach(() => {
	sent.length = 0;
	cache.clear();
	vi.unstubAllGlobals();
});

test('checks every published profile that is not hand-verified and stays quiet when all render', async () => {
	expect(fetched.length).toBeGreaterThan(10);
	expect(sameAsList(db).length).toBe(published.length);
	const calls = stubFetch();
	const res = await run();
	expect(res.statusCode).toBe(200);
	expect(res.body.checked).toBe(fetched.length);
	expect(res.body.healthy).toBe(fetched.length);
	expect(res.body.gone).toEqual([]);
	expect(sent).toEqual([]);
	expect(calls.sort()).toEqual(fetched.map(target).sort());
});

test('a profile that answers 404 pages once, by name, with the fix in the detail', async () => {
	const victim = fetched[0];
	stubFetch({ [target(victim)]: { status: 404 } });
	const res = await run();
	expect(res.body.gone).toEqual([victim.id]);
	expect(sent).toHaveLength(1);
	expect(sent[0].title).toContain(victim.name);
	expect(sent[0].detail).toContain(`npm run listings:verify -- --id ${victim.id}`);
	expect(sent[0].opts).toMatchObject({ severity: 'warn', signature: `same-as-gone:${victim.id}` });
});

test('an inconclusive profile pages only after it stays inconclusive, and recovers silently', async () => {
	const flaky = fetched[1];
	const blocked = { [target(flaky)]: { status: 403 } };
	for (let day = 1; day < INCONCLUSIVE_ALERT_AFTER; day++) {
		stubFetch(blocked);
		const res = await run();
		expect(res.body.inconclusive).toEqual([expect.objectContaining({ id: flaky.id, streak: day })]);
	}
	expect(sent).toEqual([]);

	stubFetch(blocked);
	await run();
	expect(sent).toHaveLength(1);
	expect(sent[0].opts.signature).toBe(`same-as-inconclusive:${flaky.id}`);

	stubFetch();
	const healthy = await run();
	expect(healthy.body.inconclusive).toEqual([]);
	stubFetch(blocked);
	const again = await run();
	expect(again.body.inconclusive[0].streak).toBe(1);
	expect(sent).toHaveLength(1);
});

test('hand-verified profiles are listed for a person to check and never fetched', async () => {
	expect(manual.length).toBeGreaterThan(0);
	const calls = stubFetch();
	const res = await run();
	expect(res.body.manual).toEqual(manual.map((e) => e.id));
	for (const e of manual) expect(calls).not.toContain(target(e));
});
