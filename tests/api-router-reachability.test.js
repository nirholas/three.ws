/**
 * Every route a table-driven API router declares must be reachable through the
 * file resolver that actually serves /api/* (server/route-resolve.mjs, the same
 * Vercel-style precedence production uses).
 *
 * The bug this pins: api/workspaces/[...route].js declares GET and POST on
 * /api/workspaces itself (list and create workspaces), but a [...catchall].js
 * file needs at least one segment after its directory, and there was no
 * index.js beside it. So the bare /api/workspaces answered 404 "No API route
 * matches" in production and locally, for signed-in users too, and the Scene
 * Studio's Assets tab and the /workspace page could never list or create a
 * workspace. The 2026-12-08 console sweep caught it as a 404 on /scene.
 *
 * Each router exposes its table as `handler.routes` and `handler.base`
 * (api/_lib/agents-v1/http.js), so this walks the real tables, not a copy.
 * Each URL first goes through the vercel.json rewrites (phase 1), as a real
 * request does, since several routers are reached only through one.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveApi, apiSegments, loadRouteTable, resolvePhase1 } from '../server/route-resolve.mjs';

const ROOT = join(import.meta.dirname, '..');
const API = join(ROOT, 'api');
const { phase1Routes } = loadRouteTable(join(ROOT, 'vercel.json'));

function routerFiles(dir = API, out = []) {
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		if (e.name.startsWith('_') || e.name.startsWith('.')) continue;
		const full = join(dir, e.name);
		if (e.isDirectory()) routerFiles(full, out);
		else if (e.name.endsWith('.js') && /defineRouter\(/.test(readFileSync(full, 'utf8'))) out.push(full);
	}
	return out;
}

// A concrete URL for a route pattern. Every :param becomes a synthetic UUID,
// which also satisfies the rewrites that only match an agent id.
const PARAM = '00000000-0000-4000-8000-000000000001';
function concrete(base, path) {
	const joined = `${base}/${path}`.replace(/\/+/g, '/');
	return joined.split('/').map((s) => (s.startsWith(':') ? PARAM : s)).join('/');
}

// The api/ path a request for `url` is served from after the rewrites.
function served(url) {
	const r = resolvePhase1(phase1Routes, { headers: {} }, new URL(`http://three.ws${url}`));
	return r.terminal ? null : r.path;
}

const loaded = new Map();
async function load(file) {
	if (!loaded.has(file)) loaded.set(file, (await import(pathToFileURL(file).href)).default);
	return loaded.get(file);
}

const files = routerFiles();

describe('table-driven API routers', () => {
	it('finds the routers', () => {
		expect(files.length).toBeGreaterThan(10);
		expect(files.map((f) => relative(ROOT, f))).toContain('api/workspaces/[...route].js');
	});

	it.each(files.map((f) => [relative(ROOT, f), f]))('every route in %s reaches a handler that serves it', async (_rel, file) => {
		const handler = await load(file);
		expect(Array.isArray(handler.routes), 'defineRouter must expose its table').toBe(true);
		const unreachable = [];
		for (const route of handler.routes) {
			const url = concrete(handler.base, route.path);
			const target = served(url);
			const hit = target && resolveApi(API, apiSegments(target) || [], {});
			const mod = hit && (await load(hit.file).catch(() => null));
			const ok = mod?.routes?.some((r) => r.method === route.method && r.name === route.name);
			if (!ok) unreachable.push(`${route.method} ${url} (${route.name}) -> ${hit ? relative(ROOT, hit.file) : 'no file'}`);
		}
		expect(unreachable).toEqual([]);
	});
});
