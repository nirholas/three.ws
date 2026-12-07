// The remesh worker writes an FBX in the axis system its `fbx_engine` field
// names (workers/remesh/main.py: unity is Y up, unreal is Z up). The provider
// built the /process body from a fixed list of fields and left fbx_engine out,
// so every FBX came back in Unity axes whatever the caller asked for.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fetchUpstreamMock = vi.fn();
vi.mock('../api/_lib/upstream-fetch.js', () => ({
	fetchUpstream: (...args) => fetchUpstreamMock(...args),
}));

const ENV = {
	GCP_RECONSTRUCTION_KEY: 'test-bearer-key',
	GCP_REMESH_URL: 'https://remesh.example.test',
	PUBLIC_APP_ORIGIN: 'https://three.ws',
};
const prior = {};
let createRegenProvider;

function sentBody() {
	expect(fetchUpstreamMock).toHaveBeenCalledTimes(1);
	return JSON.parse(fetchUpstreamMock.mock.calls[0][1].body);
}

beforeEach(async () => {
	for (const [k, v] of Object.entries(ENV)) {
		prior[k] = process.env[k];
		process.env[k] = v;
	}
	fetchUpstreamMock.mockReset();
	fetchUpstreamMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ task_id: 't1' }) });
	vi.resetModules();
	({ createRegenProvider } = await import('../api/_providers/gcp.js'));
});

afterEach(() => {
	for (const k of Object.keys(ENV)) {
		if (prior[k] === undefined) delete process.env[k];
		else process.env[k] = prior[k];
	}
});

const submit = (params) => createRegenProvider().submit({
	mode: 'remesh',
	sourceUrl: 'https://three.ws/cdn/forge/gameready/abc/engine.glb',
	params: { remesh_mode: 'triangle', operation: 'convert', output_format: 'fbx', ...params },
});

describe('gcp provider remesh body', () => {
	it('forwards fbx_engine so an Unreal FBX is written Z up', async () => {
		await submit({ fbx_engine: 'unreal' });
		expect(sentBody()).toMatchObject({ output_format: 'fbx', fbx_engine: 'unreal' });
	});

	it('leaves fbx_engine out when the caller did not choose one, so the worker default applies', async () => {
		await submit({});
		expect(sentBody()).not.toHaveProperty('fbx_engine');
	});

	it('drops an fbx_engine the worker does not know instead of sending it to be refused', async () => {
		await submit({ fbx_engine: 'maya' });
		expect(sentBody()).not.toHaveProperty('fbx_engine');
	});
});
