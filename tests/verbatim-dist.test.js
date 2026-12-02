// Vendored and publish-once HTML under dist/ must reach production byte for
// byte. Regression (2026-12-02): the post-build injectors wrote the site's tour
// boot, Atlas and inline-behaviors tags (and the Vite sweeps the __THREE__
// guard, mobile.css, easter eggs and the iOS bridge) into
// dist/three/live/three-live-sandbox.html, Google's three-live sandbox page.
// That page runs inside an opaque-origin iframe under its own CSP, which blocked
// every injected script, so each Scene Forge scene logged CSP violations.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listDistHtml } from '../scripts/lib/verbatim-dist.mjs';

const PAGE = '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8" />\n<title>t</title>\n</head>\n<body>\n<p>x</p>\n</body>\n</html>\n';
const INJECTORS = ['scripts/inject-tour-boot.mjs', 'scripts/inject-atlas.mjs', 'scripts/inject-inline-behaviors.mjs'];

let dist;
beforeEach(() => {
	dist = mkdtempSync(join(tmpdir(), 'verbatim-dist-'));
	mkdirSync(join(dist, 'three/live'), { recursive: true });
	mkdirSync(join(dist, 'ibm'), { recursive: true });
	mkdirSync(join(dist, 'docs/three'), { recursive: true });
	writeFileSync(join(dist, 'index.html'), PAGE);
	writeFileSync(join(dist, 'docs/guide.html'), PAGE);
	writeFileSync(join(dist, 'docs/three/page.html'), PAGE);
	writeFileSync(join(dist, 'threejs.html'), PAGE);
	writeFileSync(join(dist, 'three/live/three-live-sandbox.html'), PAGE);
	writeFileSync(join(dist, 'ibm/seismic.html'), PAGE);
});
afterEach(() => rmSync(dist, { recursive: true, force: true }));

describe('verbatim dist paths', () => {
	it('skips only the top-level three/ and ibm/ trees, not pages that merely share the name', () => {
		const rel = listDistHtml(dist).map((f) => f.slice(dist.length + 1)).sort();
		expect(rel).toEqual(['docs/guide.html', 'docs/three/page.html', 'index.html', 'threejs.html']);
	});

	it.each(INJECTORS)('%s leaves the three-live sandbox and the ibm pages untouched', (script) => {
		execFileSync(process.execPath, [script, dist], { stdio: 'pipe' });
		expect(readFileSync(join(dist, 'three/live/three-live-sandbox.html'), 'utf8')).toBe(PAGE);
		expect(readFileSync(join(dist, 'ibm/seismic.html'), 'utf8')).toBe(PAGE);
		expect(readFileSync(join(dist, 'index.html'), 'utf8')).not.toBe(PAGE);
	});
});
