// Routes that accept an API key or OAuth token must check the scope the action
// needs (api/_lib/auth.js requestUserHasScope). These nine accepted any valid
// bearer, so an `inference`-only key or a read-only MCP client could reprice an
// agent's paid skills, rewrite its persona or voice, write memories that are
// fed to the model, or export its private memory.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { assertBearerScope, scopeByMethod } from '../api/_lib/bearer-scope.js';

describe('assertBearerScope', () => {
	const bearer = (scope) => ({ userId: 'u1', scope });

	it('passes when the token holds the scope', () => {
		expect(() => assertBearerScope(bearer('agents:read agents:write'), 'agents:write')).not.toThrow();
	});

	it('throws a 403 insufficient_scope naming what is missing', () => {
		let err = null;
		try {
			assertBearerScope(bearer('inference'), 'agents:write');
		} catch (e) {
			err = e;
		}
		expect(err).toMatchObject({ status: 403, code: 'insufficient_scope' });
		expect(err.message).toContain('agents:write');
	});

	it('honours implied scopes', () => {
		expect(() => assertBearerScope(bearer('wallet:write'), 'wallet:trade')).not.toThrow();
	});

	it('rejects an empty grant', () => {
		expect(() => assertBearerScope(bearer(''), 'memory:read')).toThrow();
	});
});

describe('scopeByMethod', () => {
	it('picks the read scope for safe methods and the write scope otherwise', () => {
		expect(scopeByMethod({ method: 'GET' }, 'agents:read', 'agents:write')).toBe('agents:read');
		expect(scopeByMethod({ method: 'head' }, 'agents:read', 'agents:write')).toBe('agents:read');
		expect(scopeByMethod({ method: 'PUT' }, 'agents:read', 'agents:write')).toBe('agents:write');
		expect(scopeByMethod({ method: 'DELETE' }, 'agents:read', 'agents:write')).toBe('agents:write');
	});
});

describe('every bearer branch on these routes checks a scope', () => {
	const ROUTES = [
		'api/agent-skill-price.js',
		'api/monetization/prices.js',
		'api/agents/[id]/skill-prices.js',
		'api/agents/_id/pricing/[skill].js',
		'api/agent-memory.js',
		'api/memory/curate.js',
		'api/agents/_id/brain.js',
		'api/agents/_id/persona.js',
		'api/agents/_id/voice.js',
	];
	for (const file of ROUTES) {
		it(file, () => {
			const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
			const branches = src.match(/if \(bearer\)[^\n]*/g) || [];
			expect(branches.length, 'has a bearer branch').toBeGreaterThan(0);
			expect(src).toMatch(/assertBearerScope\(bearer,/);
			for (const line of branches) expect(line).not.toMatch(/^if \(bearer\) return (\{ userId: bearer\.userId \}|bearer\.userId);$/);
		});
	}
});
