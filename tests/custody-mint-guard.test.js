// Mechanical guard: every file that mints a platform-held key for a user or an
// agent must also consult the custody policy (api/_lib/custody-policy.js). A new
// caller of the key generators that skips the policy would silently take custody
// of a new account's funds, which three.ws no longer does. Add the policy check
// to the file, or, for a wallet that is not a user's, justify an allowlist entry
// here in a comment.

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const CALL = /\bgenerate(?:Solana)?AgentWallet\s*\(/g;

// Files allowed to call a generator without the policy:
const ALLOW = new Map([
	// The generators' own definitions. Policy is enforced by the getOrCreate*,
	// ensure* and provision* helpers in the same file and by every other caller.
	['api/_lib/agent-wallet.js', 'defines the generators; the helpers there check the policy'],
	// Rotating an EXISTING wallet's key (after an owner key export) replaces a
	// key the account already holds. Rotation is never blocked: it is how an
	// owner of an existing wallet takes custody back.
	['api/agents/wallet-custody.js', 'rotation of an existing wallet'],
]);

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		if (name === 'node_modules' || name.startsWith('.')) continue;
		const full = join(dir, name);
		const st = statSync(full);
		if (st.isDirectory()) walk(full, out);
		else if (/\.(?:js|mjs|cjs|ts)$/.test(name)) out.push(full);
	}
	return out;
}

function callers() {
	const hits = [];
	for (const top of ['api', 'workers']) {
		let files = [];
		try {
			files = walk(join(ROOT, top));
		} catch {
			continue;
		}
		for (const file of files) {
			const rel = relative(ROOT, file);
			const src = readFileSync(file, 'utf8');
			const calls = [...src.matchAll(CALL)].filter((m) => {
				const lineStart = src.lastIndexOf('\n', m.index) + 1;
				const line = src.slice(lineStart, src.indexOf('\n', m.index));
				return !/^\s*(?:export\s+)?(?:async\s+)?function\b/.test(line) && !/^\s*(?:\/\/|\*)/.test(line);
			});
			if (calls.length) hits.push({ rel, src });
		}
	}
	return hits;
}

describe('platform key minting is gated by the custody policy', () => {
	const hits = callers();

	it('finds the known callers (the scan is not vacuous)', () => {
		const names = hits.map((h) => h.rel);
		expect(names).toContain('api/user/wallet/index.js');
		expect(names).toContain('api/_lib/agent-create.js');
		expect(names.length).toBeGreaterThanOrEqual(8);
	});

	it('every caller outside the allowlist references custody-policy', () => {
		const offenders = hits
			.filter((h) => !ALLOW.has(h.rel))
			.filter((h) => !/custody-policy/.test(h.src))
			.map((h) => h.rel);
		expect(offenders, `mint a key only after the custody policy allows it: ${offenders.join(', ')}`).toEqual([]);
	});

	it('the allowlist has no stale entries', () => {
		const names = new Set(hits.map((h) => h.rel));
		for (const rel of ALLOW.keys()) expect(names.has(rel), `${rel} no longer calls a generator`).toBe(true);
	});
});
