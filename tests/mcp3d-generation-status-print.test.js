// generation_status points a finished model at prepare_color_print, so an agent
// that just made a model knows the one call that turns it into a multi-color
// print. The provider poll and the size probe are the only stand-ins: the
// self-hosted backend's status call answers "done" with a GLB the way it does in
// production.

import { describe, expect, it, vi } from 'vitest';

process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

const GLB = 'https://three.ws/cdn/forge/3c0152ec-0acb-47e5-a0fd-532320b754fd.glb';

vi.mock('../api/_providers/gcp.js', async (orig) => ({
	...(await orig()),
	createRegenProvider: () => ({ status: async () => ({ status: 'done', resultGlbUrl: GLB }) }),
}));

vi.mock('../api/_lib/ssrf-guard.js', async (orig) => ({
	...(await orig()),
	fetchSafePublicUrlPinned: async () => ({ ok: true, headers: new Headers({ 'content-length': '2690000' }) }),
}));

vi.mock('../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	limits: new Proxy({}, { get: () => async () => ({ success: true, reset: Date.now() + 1000 }) }),
}));

const { toolDefs } = await import('../api/_mcp3d/tools/studio.js');
const { encodeJobToken } = await import('../api/_lib/forge-job-token.js');
const { toolDefs: printDefs } = await import('../api/_mcp3d/tools/print.js');

describe('generation_status on a finished model', () => {
	const tool = toolDefs.find((d) => d.name === 'generation_status');

	it('names prepare_color_print, a tool that exists, as the print step', async () => {
		const jobId = encodeJobToken({ provider: 'gcp', kind: 'text', taskId: 'task-123' });
		const out = await tool.handler({ job_id: jobId }, { userId: 'u1' }, { headers: {} });
		expect(out.structuredContent).toMatchObject({ job_id: jobId, status: 'done', glb_url: GLB, format: 'glb', size_bytes: 2690000 });
		const text = out.content[0].text;
		expect(text).toContain(`GLB: ${GLB}`);
		expect(text).toMatch(/print it in color.*prepare_color_print with this glb_url/);
		expect(printDefs.map((d) => d.name)).toContain('prepare_color_print');
		expect(tool.description).toContain('prepare_color_print');
	});
});
