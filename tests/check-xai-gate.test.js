// scripts/check-xai-gate.mjs: the report of which server files can spend the
// platform xAI key and whether they apply the internal-only rule. It reads the
// real tree, so these cases pin files whose status is settled by their own tests.

import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';

const SCRIPT = new URL('../scripts/check-xai-gate.mjs', import.meta.url).pathname;
const report = JSON.parse(execFileSync(process.execPath, [SCRIPT, '--json'], { encoding: 'utf8' }));
const row = (file) => report.files.find((r) => r.file === file);

describe('check:xai-gate', () => {
	it('counts the gated Forge image paths as gated', () => {
		for (const f of ['api/forge-image-edit.js', 'api/_lib/forge-image-steps.js', 'api/_lib/region-edit-job.js', 'api/_mcp3d/text-to-image.js', 'api/_lib/forge-reference-image.js']) {
			expect(row(f), f).toMatchObject({ gated: true });
		}
	});

	it('names the paid client call a file makes', () => {
		expect(row('api/_lib/forge-image-steps.js').clients).toEqual(expect.arrayContaining(['generateXaiImage', 'editXaiImage']));
	});

	it('leaves out a file that only checks whether a key is configured', () => {
		expect(row('api/_lib/forge-tool-availability.js')).toBeUndefined();
		expect(row('api/tts/voices.js')).toBeUndefined();
	});

	it('judges the client modules through their callers, not as rows', () => {
		expect(Object.keys(report.clients)).toEqual(expect.arrayContaining(['api/_lib/xai-image.js', 'api/_lib/xai-access.js']));
		expect(row('api/_lib/xai-image.js')).toBeUndefined();
	});

	it('--strict fails exactly while some file is ungated', () => {
		const run = spawnSync(process.execPath, [SCRIPT, '--strict'], { encoding: 'utf8' });
		expect(run.status).toBe(report.files.some((r) => !r.gated) ? 1 : 0);
	});
});
