// Compare two directory trees byte for byte, for the standalone mirror sync's
// --check mode (scripts/sync-standalone-repos.mjs).

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Every file under `dir`, as a path relative to `dir`, skipping .git. */
export function filesOf(dir, prefix = '') {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		if (e.name === '.git') return [];
		const rel = prefix ? `${prefix}/${e.name}` : e.name;
		return e.isDirectory() ? filesOf(join(dir, e.name), rel) : [rel];
	});
}

/**
 * The first difference between two trees, as a short reason ("changed
 * README.md"), or null when they match byte for byte. Naming it lets a reader
 * tell a version bump from a staging bug without re-running the sync by hand.
 */
export function treeDifference(stagedDir, liveDir) {
	const stagedFiles = new Set(filesOf(stagedDir));
	const liveFiles = new Set(filesOf(liveDir));
	for (const f of [...stagedFiles].sort()) {
		if (!liveFiles.has(f)) return `new ${f}`;
		if (!readFileSync(join(stagedDir, f)).equals(readFileSync(join(liveDir, f)))) return `changed ${f}`;
	}
	const gone = [...liveFiles].sort().find((f) => !stagedFiles.has(f));
	return gone ? `removed ${gone}` : null;
}
