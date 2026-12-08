// Runs scripts/check-model-viewer-version.mjs as part of the suite. Two builds
// of <model-viewer> in one document collide, and 4.3.x floods the console with
// leftover debug logs. The NVIDIA Brev image still pinned 4.3.1 after the rest
// of the tree moved to 4.4.0, and no test ran the check to say so.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');

describe('model-viewer version pin', () => {
	it('every served reference uses the one pinned build', () => {
		const run = spawnSync(process.execPath, ['scripts/check-model-viewer-version.mjs'], {
			cwd: ROOT,
			encoding: 'utf8',
		});
		expect(run.status, run.stdout + run.stderr).toBe(0);
	});
});
