import { createHash } from 'node:crypto';
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

// /api/forge-upload behind the studio MCP lane. get_photo_upload_url
// (api/_mcp-studio/teams/tools.js) calls this endpoint with the platform's
// on-behalf credential, built by creatorForgeAuth (api/_mcp/creator-gate.js):
// the deployment secret in x-forge-seed and the signed-in account in
// x-forge-on-behalf-user, with no cookie or bearer. The handler used to read
// only the session, so every such call answered 401 sign_in_required and no
// workspace could upload a photo. The teams unit tests replace the fetch to
// this endpoint with a canned 200, so they never saw it.
//
// Here the headers come from the real creatorForgeAuth and go through the real
// handler and the real creator-account resolution; only the session lookup,
// storage, the rate limiter and the hash salt are replaced.

const SECRET = 'test-cron-secret-for-forge-upload-0123456789';
const savedSecret = process.env.CRON_SECRET;
process.env.CRON_SECRET = SECRET;

const requestUser = vi.fn();
const presign = vi.fn();
const uploadLimit = vi.fn();

vi.mock('../api/_lib/auth.js', () => ({ getRequestUser: (req) => requestUser(req) }));
vi.mock('../api/_lib/r2.js', () => ({
	presignUpload: (args) => presign(args),
	publicUrl: (key) => `https://three.ws/cdn/${key}`,
	objectStorageUsable: async () => ({ ok: true }),
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { upload: (key) => uploadLimit(key) },
	clientIp: () => '127.0.0.1',
}));
const sha = (raw) => createHash('sha256').update(raw).digest('hex');
vi.mock('../api/_lib/forge-store.js', () => ({
	hashClient: (raw) => (raw ? sha(raw) : 'anon'),
}));

const { default: handler } = await import('../api/forge-upload.js');
const { creatorForgeAuth } = await import('../api/_mcp/creator-gate.js');

const prefixFor = (userId) => `forge/uploads/${sha(`user:${userId}`).slice(0, 12)}/`;

function call({ body = { content_type: 'image/jpeg', size_bytes: 2048 }, headers = {} } = {}) {
	return new Promise((resolve) => {
		const sent = {};
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader(k, v) { sent[k.toLowerCase()] = v; },
			getHeader(k) { return sent[k.toLowerCase()]; },
			removeHeader(k) { delete sent[k.toLowerCase()]; },
			writeHead(code, h) { this.statusCode = code; Object.entries(h || {}).forEach(([k, v]) => this.setHeader(k, v)); return this; },
			write() { return true; },
			end(out) { this.headersSent = true; resolve({ status: this.statusCode, body: out ? JSON.parse(String(out)) : null }); },
		};
		handler(
			{
				method: 'POST',
				url: '/api/forge-upload',
				headers: { host: 'three.ws', 'content-type': 'application/json', ...headers },
				rawBody: Buffer.from(JSON.stringify(body)),
				socket: { remoteAddress: '127.0.0.1' },
			},
			res,
		);
	});
}

// The exact headers the studio lane's selfCall sends (teams/tools.js).
function studioLaneHeaders(account) {
	return { 'content-type': 'application/json', accept: 'application/json', ...creatorForgeAuth(account, { headers: {} }) };
}

const WORKSPACE_USER = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
	requestUser.mockReset();
	presign.mockReset();
	uploadLimit.mockReset();
	requestUser.mockResolvedValue(null);
	presign.mockResolvedValue('https://storage.example/signed');
	uploadLimit.mockResolvedValue({ success: true });
});

afterAll(() => {
	if (savedSecret === undefined) delete process.env.CRON_SECRET;
	else process.env.CRON_SECRET = savedSecret;
});

describe('POST /api/forge-upload from a platform job acting for an account', () => {
	it('presigns for the studio lane, under the prefix of the account it acts for', async () => {
		const headers = studioLaneHeaders({ userId: WORKSPACE_USER, source: 'bearer' });
		// The lane really does send the platform credential and no session of its own.
		expect(headers['x-forge-seed']).toBe(SECRET);
		expect(headers['x-forge-on-behalf-user']).toBe(WORKSPACE_USER);
		expect(headers.cookie).toBeUndefined();
		expect(headers.authorization).toBeUndefined();

		const got = await call({ headers });
		expect(got.status).toBe(200);
		expect(got.body.upload_url).toBe('https://storage.example/signed');
		expect(got.body.method).toBe('PUT');
		expect(got.body.storage_key.startsWith(prefixFor(WORKSPACE_USER))).toBe(true);
		expect(got.body.storage_key).toMatch(/\/[0-9a-f-]{36}\.jpg$/);
		expect(got.body.public_url).toBe(`https://three.ws/cdn/${got.body.storage_key}`);
		expect(presign).toHaveBeenCalledWith({ key: got.body.storage_key, contentType: 'image/jpeg' });
		expect(uploadLimit).toHaveBeenCalledWith(`forge:user:${WORKSPACE_USER}`);
		// The account came from the platform header; no session lookup was needed.
		expect(requestUser).not.toHaveBeenCalled();
	});

	it('refuses an on-behalf header that comes with a wrong seed', async () => {
		const got = await call({ headers: { 'x-forge-seed': 'not-the-secret', 'x-forge-on-behalf-user': WORKSPACE_USER } });
		expect(got.status).toBe(401);
		expect(got.body.error).toBe('sign_in_required');
		expect(presign).not.toHaveBeenCalled();
		expect(uploadLimit).not.toHaveBeenCalled();
	});

	it('refuses an on-behalf header with no seed at all', async () => {
		const got = await call({ headers: { 'x-forge-on-behalf-user': WORKSPACE_USER } });
		expect(got.status).toBe(401);
		expect(got.body.error).toBe('sign_in_required');
		expect(presign).not.toHaveBeenCalled();
	});

	it('refuses a correct seed that names no account (uploads are always per account)', async () => {
		const got = await call({ headers: { 'x-forge-seed': SECRET } });
		expect(got.status).toBe(401);
		expect(got.body.error).toBe('sign_in_required');
		expect(presign).not.toHaveBeenCalled();
	});

	it('with a wrong seed, a signed-in caller uploads as themselves, never as the account they named', async () => {
		requestUser.mockResolvedValue({ id: 'user-1' });
		const got = await call({ headers: { cookie: 'session=abc', 'x-forge-seed': 'guess', 'x-forge-on-behalf-user': WORKSPACE_USER } });
		expect(got.status).toBe(200);
		expect(got.body.storage_key.startsWith(prefixFor('user-1'))).toBe(true);
		expect(uploadLimit).toHaveBeenCalledWith('forge:user:user-1');
	});

	it('still serves a signed-in session and an API key unchanged', async () => {
		requestUser.mockResolvedValueOnce({ id: 'user-1' });
		const session = await call({ headers: { cookie: 'session=abc' } });
		expect(session.status).toBe(200);
		expect(session.body.storage_key.startsWith(prefixFor('user-1'))).toBe(true);

		requestUser.mockResolvedValueOnce({ id: 'user-2', source: 'bearer', scope: '' });
		const key = await call({ headers: { authorization: 'Bearer tw_key' } });
		expect(key.status).toBe(200);
		expect(key.body.storage_key.startsWith(prefixFor('user-2'))).toBe(true);
	});
});
