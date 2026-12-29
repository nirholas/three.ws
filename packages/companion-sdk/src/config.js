// Where a machine keeps its companion credentials.
//
// One small JSON file per user account, readable only by its owner because it
// holds a bearer token.
//
// Resolution order, most explicit first:
//   1. an argument passed in code,
//   2. COMPANION_TOKEN / THREEWS_COMPANION_TOKEN in the environment,
//   3. the config file below.

import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

export const DEFAULT_API_BASE = 'https://three.ws';

export function configPath() {
	if (process.env.COMPANION_CONFIG) return process.env.COMPANION_CONFIG;
	const base = process.env.XDG_CONFIG_HOME
		|| (process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : join(homedir(), '.config'));
	return join(base, 'three-ws', 'companion.json');
}

export function readConfig() {
	const path = configPath();
	if (!existsSync(path)) return {};
	try {
		const stored = JSON.parse(readFileSync(path, 'utf8'));
		if (stored && typeof stored === 'object' && !Array.isArray(stored)) return stored;
	} catch {
		// A damaged file counts as absent; the next `companion login` replaces it.
	}
	return {};
}

export function writeConfig(patch) {
	const path = configPath();
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const next = { ...readConfig(), ...patch, updated_at: new Date().toISOString() };
	// `mode` below only applies to a new file, so an existing one is closed to
	// other users before the token goes into it.
	if (existsSync(path)) {
		try {
			chmodSync(path, 0o600);
		} catch {
			/* filesystems without POSIX modes */
		}
	}
	writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
	return next;
}

function firstNumber(...values) {
	for (const value of values) {
		if (value === undefined || value === null || value === '') continue;
		if (Number.isFinite(Number(value))) return Number(value);
	}
	return null;
}

export function resolveCredentials({ token = null, apiBase = null } = {}) {
	const stored = readConfig();
	return {
		token: token || process.env.COMPANION_TOKEN || process.env.THREEWS_COMPANION_TOKEN || stored.token || null,
		apiBase: apiBase || process.env.COMPANION_API_BASE || stored.apiBase || DEFAULT_API_BASE,
		threshold: firstNumber(process.env.COMPANION_THRESHOLD, stored.threshold, 60),
	};
}
