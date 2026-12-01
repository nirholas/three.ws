// The site's own pages load <agent-3d> from a content-addressed directory that
// is cached for a year, instead of the moving /agent-3d/latest/ channel, which
// is only cacheable for an hour (five minutes at the edge). That short life on
// a 1.35 MB gzipped bundle is what made repeat visits to /classic slow at
// random. See scripts/pin-agent-3d-build.mjs.

import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadRouteTable, resolvePhase1 } from '../server/route-resolve.mjs';
import { buildDirName, rewriteHtml } from '../scripts/pin-agent-3d-build.mjs';

const { phase1Routes } = loadRouteTable(fileURLToPath(new URL('../vercel.json', import.meta.url)));

function routeFor(pathname) {
	const url = new URL(`https://three.ws${pathname}`);
	const req = { method: 'GET', headers: { host: 'three.ws' } };
	return resolvePhase1(phase1Routes, req, url);
}

const DIR = 'b-0123456789abcdef';

describe('pinned <agent-3d> build', () => {
	it('serves a b-<hash> directory immutable, with the embed CORS headers', () => {
		const r = routeFor(`/agent-3d/${DIR}/agent-3d.js`);
		expect(r.path).toBe(`/agent-3d/${DIR}/agent-3d.js`);
		expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable');
		expect(r.headers['access-control-allow-origin']).toBe('*');
		expect(r.headers['cross-origin-resource-policy']).toBe('cross-origin');
	});

	it('keeps the latest channel short-lived for third-party embeds', () => {
		expect(routeFor('/agent-3d/latest/agent-3d.js').headers['cache-control']).toMatch(/max-age=3600/);
	});

	it('does not treat a malformed build name as immutable', () => {
		expect(routeFor('/agent-3d/b-xyz/agent-3d.js').headers['cache-control'] ?? '').not.toMatch(/immutable/);
	});

	it('rewrites absolute and root-relative latest-channel script tags', () => {
		const html =
			'<script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>' +
			'<script src="/agent-3d/latest/agent-3d.js" type="module"></script>';
		const { html: out, count } = rewriteHtml(html, DIR);
		expect(count).toBe(2);
		expect(out).not.toContain('/agent-3d/latest/');
		expect(out.match(new RegExp(`src="/agent-3d/${DIR}/agent-3d\\.js"`, 'g'))).toHaveLength(2);
	});

	it('leaves escaped code samples, other channels and other scripts alone', () => {
		const html =
			'<code>&lt;script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"&gt;</code>' +
			'<script type="module" src="https://three.ws/agent-3d/1.5.2/agent-3d.js"></script>' +
			'<script src="/nav.js" defer></script>';
		const { html: out, count } = rewriteHtml(html, DIR);
		expect(count).toBe(0);
		expect(out).toBe(html);
	});

	it('is idempotent', () => {
		const once = rewriteHtml('<script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>', DIR).html;
		expect(rewriteHtml(once, DIR)).toEqual({ html: once, count: 0 });
	});

	it('names the directory from every file, so a changed chunk gets a new URL', () => {
		const a = [{ name: 'agent-3d.js', bytes: Buffer.from('entry') }, { name: 'chunk.js', bytes: Buffer.from('one') }];
		const b = [{ name: 'agent-3d.js', bytes: Buffer.from('entry') }, { name: 'chunk.js', bytes: Buffer.from('two') }];
		expect(buildDirName(a)).toMatch(/^b-[0-9a-f]{16}$/);
		expect(buildDirName(a)).toBe(buildDirName([...a].reverse()));
		expect(buildDirName(a)).not.toBe(buildDirName(b));
		expect(routeFor(`/agent-3d/${buildDirName(a)}/agent-3d.js`).headers['cache-control']).toMatch(/immutable/);
	});
});
