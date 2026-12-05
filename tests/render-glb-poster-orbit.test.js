// scripts/render-glb-poster.mjs documents --orbit as the way to shoot a poster
// from a chosen camera. The shared harness used to recompute the camera from the
// model's shape after load, which silently threw the caller's orbit away: a
// front, a side and a back render of one model came out byte-identical. This
// renders a real GLB from two opposite pinned orbits in headless Chromium and
// requires two different pictures.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const script = join(root, 'scripts/render-glb-poster.mjs');
const glb = 'public/avatars/fox.glb';

let dir;
beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'poster-orbit-'));
});
afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

function render(name, orbit) {
	const out = join(dir, `${name}.png`);
	const run = spawnSync(process.execPath, [script, glb, out, '--size=256', `--orbit=${orbit}`], {
		cwd: root,
		encoding: 'utf8',
		timeout: 150_000,
	});
	expect(run.status, run.stderr).toBe(0);
	return readFileSync(out);
}

describe('render-glb-poster --orbit', () => {
	it('shoots the model from the camera the caller pinned', () => {
		const front = render('front', '0deg 75deg auto');
		const back = render('back', '180deg 75deg auto');
		expect(front.length).toBeGreaterThan(0);
		expect(back.length).toBeGreaterThan(0);
		expect(front.equals(back)).toBe(false);
	}, 320_000);
});
