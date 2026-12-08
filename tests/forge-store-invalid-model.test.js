/**
 * A lane that reports "done" but hands back a file that is not a model.
 *
 * The truth table for lane failover (work order 110) has a row for "returns an
 * invalid model file". Before this guard, materializeCreation copied whatever
 * bytes the provider URL served into the bucket as `<id>.glb`, the geometry
 * passes each logged "delivering as-is" when they could not parse it, and the
 * row flipped to done. The user got a model that would never open, and the
 * failover chain never saw a failure it could act on.
 *
 * With `rejectInvalidModel` (the async poll handlers pass it) a body that is
 * not a binary glTF 2.0 file with at least one mesh primitive is refused: no
 * object is written, the row is left for the failure path, and the caller is
 * told why so it can hand the job to the next lane. Callers that do not opt in
 * see no change: the background finalizer that also completes the protected
 * self-host lane is outside this order.
 *
 * Only the network, database and object-storage boundaries are stubbed. The
 * GLB check runs against real bytes: the shipped fox.glb, an HTML error page,
 * and a truncated copy of the fox.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const FOX_GLB = readFileSync(resolve(process.cwd(), 'public/avatars/fox.glb'));
const HTML_PAGE = Buffer.from('<!doctype html><html><body><h1>502 Bad Gateway</h1></body></html>');

beforeAll(() => {
	Object.assign(process.env, {
		DATABASE_URL: 'postgres://test:test@localhost:5432/test',
		S3_ENDPOINT: 'https://s3.example.com',
		S3_BUCKET: 'test-bucket',
		S3_PUBLIC_DOMAIN: 'https://cdn.example.com',
		S3_ACCESS_KEY_ID: 'test-key',
		S3_SECRET_ACCESS_KEY: 'test-secret',
	});
});

const existingRow = {
	id: 'creation-invalid',
	status: 'generating',
	glb_url: null,
	glb_key: null,
	prompt: 'a fox',
	preview_image_url: null,
	backend: 'trellis_selfhost',
	tier: 'standard',
	path: 'image',
	created_at: new Date().toISOString(),
};

const sqlMock = vi.fn(async (strings) => {
	const text = strings.join(' ');
	if (text.includes('select')) return [existingRow];
	// The completion write is conditional and returns the row it flipped
	// (api/_lib/forge-store.js materializeCreation); an empty answer means
	// another writer finished the job first.
	if (text.includes("set status = 'done'")) return [{ id: 'flipped' }];
	return [];
});
vi.mock('../api/_lib/db.js', () => ({
	sql: (...args) => sqlMock(...args),
	isDbUnavailableError: () => false,
}));

const putObjectMock = vi.fn(async ({ key }) => ({ key }));
vi.mock('../api/_lib/r2.js', () => ({
	putObject: (...args) => putObjectMock(...args),
	objectStorageConfigured: () => true,
	publicUrl: (key) => `https://cdn.example.com/${key}`,
	cdnUrl: (key) => `https://app.example.com/cdn/${key}`,
}));

const recordGenerationEvent = vi.fn(async () => {});
vi.mock('../api/_lib/forge-events.js', () => ({
	recordGenerationEvent: (...args) => recordGenerationEvent(...args),
}));

vi.mock('../api/_lib/ssrf-guard.js', () => ({
	assertSafePublicUrl: async () => {},
	SsrfBlockedError: class SsrfBlockedError extends Error {},
}));

const { materializeCreation } = await import('../api/_lib/forge-store.js');

function stubFetch(buf, contentType = 'model/gltf-binary') {
	global.fetch = vi.fn(async () => ({
		ok: true,
		status: 200,
		headers: { get: () => contentType },
		arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
	}));
}

const doneWrites = () => sqlMock.mock.calls.filter(([strings]) => strings.join(' ').includes("status = 'done'"));

afterEach(() => {
	sqlMock.mockClear();
	putObjectMock.mockClear();
	recordGenerationEvent.mockClear();
	delete global.fetch;
});

describe('materializeCreation with rejectInvalidModel', () => {
	it('refuses an HTML error page served as the model: nothing stored, row not marked done', async () => {
		stubFetch(HTML_PAGE, 'text/html');
		const out = await materializeCreation({
			replicateJobId: 'job-html',
			clientKey: 'client-1',
			glbUrl: 'https://worker.example/tasks/x/result.glb',
			rejectInvalidModel: true,
		});
		expect(out).toMatchObject({ invalidModel: true });
		expect(out.error).toMatch(/not a glb/i);
		expect(out.glbUrl).toBeUndefined();
		expect(putObjectMock).not.toHaveBeenCalled();
		expect(doneWrites()).toHaveLength(0);
		expect(recordGenerationEvent).not.toHaveBeenCalled();
	});

	it('refuses a truncated GLB whose header promises more bytes than arrived', async () => {
		stubFetch(FOX_GLB.subarray(0, Math.floor(FOX_GLB.length / 3)));
		const out = await materializeCreation({
			replicateJobId: 'job-truncated',
			clientKey: 'client-1',
			glbUrl: 'https://worker.example/tasks/y/result.glb',
			rejectInvalidModel: true,
		});
		expect(out).toMatchObject({ invalidModel: true });
		expect(putObjectMock).not.toHaveBeenCalled();
		expect(doneWrites()).toHaveLength(0);
	});

	it('still materializes a real GLB exactly as before', async () => {
		stubFetch(FOX_GLB);
		const out = await materializeCreation({
			replicateJobId: 'job-fox',
			clientKey: 'client-1',
			glbUrl: 'https://worker.example/tasks/z/result.glb',
			rejectInvalidModel: true,
		});
		expect(out.invalidModel).toBeUndefined();
		expect(out.glbUrl).toBe(`https://app.example.com/cdn/forge/client-1/${existingRow.id}.glb`);
		expect(doneWrites()).toHaveLength(1);
	});
});

describe('materializeCreation without the option is unchanged', () => {
	// The background finalizer (api/cron/forge-finalize.js) and the synchronous
	// paths finalize the protected self-host lane and are outside this order, so
	// the guard is opt-in: a caller that does not ask for it sees exactly the
	// bytes-in, object-out behaviour it had before. The poll handlers opt in.
	it('a caller that does not opt in gets the same copy it got before', async () => {
		stubFetch(HTML_PAGE, 'text/html');
		const out = await materializeCreation({
			replicateJobId: 'job-html-legacy',
			clientKey: 'client-1',
			glbUrl: 'https://worker.example/tasks/x/result.glb',
		});
		expect(out?.invalidModel).toBeUndefined();
		expect(putObjectMock).toHaveBeenCalledTimes(1);
	});
});
