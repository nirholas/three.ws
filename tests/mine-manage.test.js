// /mine owner actions: what each server answer becomes on the card, and which
// credentials each request carries. The real module runs against a stubbed
// fetch; the server side of these calls is covered by
// tests/api/forge-ownership-security.test.js and tests/forge-creation-manage.test.js.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ID = 'd1ecf868-868a-4acc-9b13-a9933511aaaa';
const TOKEN = 'fm1.abc_DEF.sig-123';

let store;
let next;
let calls;

beforeEach(() => {
	store = { 'forge:cid': 'cid-123', 'forge:manage': JSON.stringify({ [ID]: { token: TOKEN, at: 1 } }) };
	vi.stubGlobal('localStorage', {
		getItem: (k) => (k in store ? store[k] : null),
		setItem: (k, v) => {
			store[k] = String(v);
		},
	});
	calls = [];
	next = { status: 200, body: {} };
	vi.stubGlobal('fetch', vi.fn(async (url, init) => {
		calls.push({ url: String(url), init });
		if (next.throws) throw new TypeError('Failed to fetch');
		return { status: next.status, ok: next.status < 300, json: async () => next.body };
	}));
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

const mod = () => import('../src/mine-manage.js');

describe('setVisibility', () => {
	it('sends every owner credential this visitor holds', async () => {
		next = { status: 200, body: { visibility: 'private' } };
		const { setVisibility } = await mod();
		const out = await setVisibility(ID, 'private');
		expect(out).toMatchObject({ outcome: 'saved', visibility: 'private' });
		const { url, init } = calls[0];
		expect(url).toBe(`/api/forge-creation?id=${ID}`);
		expect(init.method).toBe('PATCH');
		expect(init.credentials).toBe('include');
		expect(init.headers['x-forge-client']).toBe('cid-123');
		expect(init.headers['x-forge-manage-token']).toBe(TOKEN);
		expect(JSON.parse(init.body)).toEqual({ visibility: 'private' });
	});

	it('maps a pending review, a block, a sign-in demand and a refusal to distinct outcomes', async () => {
		const { setVisibility } = await mod();
		next = { status: 202, body: { visibility: 'unlisted', pending: true, message: 'checking' } };
		expect(await setVisibility(ID, 'public')).toMatchObject({ outcome: 'pending', visibility: 'unlisted', message: 'checking' });
		next = { status: 403, body: { error: 'blocked_by_safety_review', message: 'blocked' } };
		expect(await setVisibility(ID, 'public')).toMatchObject({ outcome: 'blocked' });
		next = { status: 401, body: { error: 'sign_in_required', message: 'Sign in' } };
		expect(await setVisibility(ID, 'public')).toMatchObject({ outcome: 'sign_in' });
		next = { status: 404, body: { error: 'not_found' } };
		expect(await setVisibility(ID, 'unlisted')).toMatchObject({ outcome: 'not_yours' });
		next = { status: 503, body: { error: 'update_failed', message: 'later' } };
		expect(await setVisibility(ID, 'unlisted')).toMatchObject({ outcome: 'error', message: 'later' });
		next = { throws: true };
		expect((await setVisibility(ID, 'unlisted')).outcome).toBe('error');
	});
});

describe('deleteModel', () => {
	it('deletes and forgets the manage token', async () => {
		const { deleteModel } = await mod();
		expect((await deleteModel(ID)).outcome).toBe('deleted');
		expect(calls[0].init.method).toBe('DELETE');
		expect(JSON.parse(store['forge:manage'])[ID]).toBeUndefined();
	});

	it('treats a model that is already gone as gone, not as a failure', async () => {
		next = { status: 404, body: { deleted: false, error: 'not_found' } };
		const { deleteModel } = await mod();
		expect((await deleteModel(ID)).outcome).toBe('gone');
	});

	it('keeps the token and says nothing was removed when the server fails', async () => {
		next = { status: 503, body: { deleted: false, error: 'delete_failed', message: 'Nothing was removed; try again shortly.' } };
		const { deleteModel } = await mod();
		const out = await deleteModel(ID);
		expect(out).toMatchObject({ outcome: 'error', message: 'Nothing was removed; try again shortly.' });
		expect(JSON.parse(store['forge:manage'])[ID].token).toBe(TOKEN);
	});
});

describe('renameModel', () => {
	it('sends the name with every owner credential and reports the saved name', async () => {
		next = { status: 200, body: { title: 'Study lamp' } };
		const { renameModel } = await mod();
		const out = await renameModel(ID, 'Study lamp');
		expect(out).toMatchObject({ outcome: 'saved', title: 'Study lamp' });
		expect(calls[0].init.method).toBe('PATCH');
		expect(calls[0].init.headers['x-forge-client']).toBe('cid-123');
		expect(calls[0].init.headers['x-forge-manage-token']).toBe(TOKEN);
		expect(JSON.parse(calls[0].init.body)).toEqual({ title: 'Study lamp' });
	});

	it('reports a cleared name as going back to the prompt', async () => {
		next = { status: 200, body: { title: null } };
		const { renameModel } = await mod();
		const out = await renameModel(ID, '');
		expect(out.outcome).toBe('saved');
		expect(out.title).toBeNull();
		expect(out.message).toMatch(/prompt/);
	});

	it('maps a content refusal, a bad name, a refusal, an ended session and a fault to distinct outcomes', async () => {
		const { renameModel } = await mod();
		next = { status: 422, body: { error: 'rejected', message: 'That name did not pass the content check.' } };
		expect(await renameModel(ID, 'x')).toMatchObject({ outcome: 'rejected', message: 'That name did not pass the content check.' });
		next = { status: 400, body: { error: 'invalid_title' } };
		expect(await renameModel(ID, 'x')).toMatchObject({ outcome: 'invalid' });
		next = { status: 404, body: { error: 'not_found' } };
		expect(await renameModel(ID, 'x')).toMatchObject({ outcome: 'not_yours' });
		next = { status: 401, body: {} };
		expect(await renameModel(ID, 'x')).toMatchObject({ outcome: 'sign_in' });
		next = { status: 503, body: { error: 'update_failed', message: 'later' } };
		expect(await renameModel(ID, 'x')).toMatchObject({ outcome: 'error', message: 'later' });
		next = { throws: true };
		expect((await renameModel(ID, 'x')).outcome).toBe('error');
	});
});
