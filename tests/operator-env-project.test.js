// Production's three-ws-api runs in aerial-vehicle-466722-p5 (back from project three-ws on
// 2026-12-07, when that project's trial billing ended). The operator env helpers
// read production's credentials and settings off that service, so with no
// override they must ask aerial-vehicle-466722-p5, not the unbilled project whose copy of the
// service no longer runs.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { spawnSync, execFileSync } = vi.hoisted(() => ({ spawnSync: vi.fn(), execFileSync: vi.fn() }));
vi.mock('node:child_process', () => ({ spawnSync, execFileSync }));

const projectArg = (args) => {
	const i = args.indexOf('--project');
	if (i >= 0) return args[i + 1];
	const eq = args.find((a) => a.startsWith('--project='));
	return eq ? eq.slice('--project='.length) : null;
};

beforeEach(() => {
	spawnSync.mockReset();
	execFileSync.mockReset();
	vi.resetModules();
	delete process.env.GCP_PROJECT;
	delete process.env.THREE_WS_API_PROJECT;
});

describe('operator env helpers target the production project', () => {
	it('cloud-run-env reads three-ws-api from aerial-vehicle-466722-p5', async () => {
		spawnSync.mockReturnValue({ status: 0, stdout: JSON.stringify({ spec: { template: { spec: { containers: [{ env: [{ name: 'X', value: '1' }] }] } } } }), stderr: '' });
		const mod = await import('../scripts/lib/cloud-run-env.mjs');
		mod.loadCloudRunEnv({ wanted: /^X$/ });
		expect(projectArg(spawnSync.mock.calls[0][1])).toBe('aerial-vehicle-466722-p5');
		expect(mod.PROJECT).toBe('aerial-vehicle-466722-p5');
	});

	it('service-env describes three-ws-api in aerial-vehicle-466722-p5', async () => {
		execFileSync.mockReturnValue('{}');
		const mod = await import('../scripts/lib/service-env.mjs');
		mod.describeService();
		mod.accessSecretVersion('S');
		expect(projectArg(execFileSync.mock.calls[0][1])).toBe('aerial-vehicle-466722-p5');
		expect(projectArg(execFileSync.mock.calls[1][1])).toBe('aerial-vehicle-466722-p5');
	});

	it('THREE_WS_API_PROJECT still overrides both', async () => {
		process.env.THREE_WS_API_PROJECT = 'elsewhere';
		spawnSync.mockReturnValue({ status: 0, stdout: JSON.stringify({ spec: { template: { spec: { containers: [{ env: [] }] } } } }), stderr: '' });
		execFileSync.mockReturnValue('{}');
		const a = await import('../scripts/lib/cloud-run-env.mjs');
		const b = await import('../scripts/lib/service-env.mjs');
		a.loadCloudRunEnv({ wanted: /^X$/ });
		b.describeService();
		expect(projectArg(spawnSync.mock.calls[0][1])).toBe('elsewhere');
		expect(projectArg(execFileSync.mock.calls[0][1])).toBe('elsewhere');
	});
});
