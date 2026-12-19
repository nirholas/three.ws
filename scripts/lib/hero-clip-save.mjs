// Where scripts/hero-clip-e2e.mjs puts a finished Grok clip, decided before it
// creates the paid job: upload when storage is configured, save to --out when
// it is not, and refuse up front when there is neither, so a run never pays
// for a clip it cannot keep.

import { join } from 'node:path';

/**
 * @param {{ missing: string[], outDir: string|null }} opts
 * @returns {{ action: 'store' } | { action: 'local', file: string } | { action: 'refuse', message: string }}
 */
export function clipSavePlan({ missing, outDir }) {
	if (!missing.length) return { action: 'store' };
	if (outDir) return { action: 'local', file: join(outDir, 'clip.mp4') };
	return {
		action: 'refuse',
		message: `storage is not configured here (missing ${missing.join(', ')}); pass --out <dir> to keep the clip on this machine instead. No video job was created.`,
	};
}
