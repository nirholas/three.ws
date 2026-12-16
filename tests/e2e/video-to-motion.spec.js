/**
 * /video-to-motion regression cover. Two engines sit behind the page. Server
 * capture is driven against a stubbed /api/motion-swap; capture in the browser
 * is driven with the video pass replaced by two known performers, so the real
 * solver, stage and exports run on landmarks this file controls (the pose model
 * itself needs a download and minutes of CPU, and tests/group-mocap.test.js
 * covers the tracking). /api/auth/me and /api/agents are stubbed throughout:
 *   • the empty state (dropzone) renders with no console errors at three
 *     breakpoints (320, 768, 1440)
 *   • a successful capture drives processing → ready, enables the export
 *     buttons, and shows the trim row
 *   • a failed capture shows the failed overlay with a retry path back to
 *     empty; a 429 shows the limit overlay
 *   • a non-Mixamo (Daz/Genesis bone names) rig uploaded through the file
 *     input retargets in the browser with no error surfaced in #vtm-status
 *
 * The clip.json fixture is a two-keyframe clip on the canonical skeleton
 * (Hips only), the smallest shape retargetClipToObject accepts.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAZ_RIG = readFileSync(path.join(HERE, '..', '_fixtures', 'daz-rig.glb'));

const CLIP_JSON = {
	name: 'video-to-motion-test',
	duration: 1,
	tracks: [
		{
			name: 'Hips.quaternion',
			type: 'quaternion',
			times: [0, 1],
			values: [0, 0, 0, 1, 0, 0, 0, 1],
		},
		{
			name: 'Hips.position',
			type: 'vector',
			times: [0, 1],
			values: [0, 1, 0, 0, 1, 0],
		},
	],
};

// Server capture is a choice on the page now; the browser engine is the default.
async function openForServer(page) {
	await page.goto('/video-to-motion');
	await page.selectOption('#vtm-engine', 'server');
}

// Stands in for reading the video: two people standing side by side, one with
// their arms raised, B hidden for a moment. Everything after it is real code.
const STAND_IN = `
export * from '/src/group-mocap/capture.js?real';
import { buildCapture } from '/src/group-mocap/capture.js?real';
export async function captureGroup(file, { onProgress, count }) {
	onProgress({ stage: 'read', done: 1 });
	const body = (up) => {
		const p = Array.from({ length: 33 }, () => [0, 0, 0]);
		p[0] = [0, -0.72, -0.1];
		for (const [s, o] of [[1, 0], [-1, 1]]) {
			p[7 + o] = [0.07 * s, -0.7, 0];
			p[11 + o] = [0.18 * s, -0.5, 0];
			p[13 + o] = [0.24 * s, up ? -0.75 : -0.25, 0];
			p[15 + o] = [0.26 * s, up ? -1 : 0, -0.05];
			for (const k of [17, 19, 21]) p[k + o] = [0.26 * s, up ? -1.08 : 0.08, -0.06];
			p[23 + o] = [0.1 * s, 0, 0];
			p[25 + o] = [0.1 * s, 0.44, -0.03];
			p[27 + o] = [0.1 * s, 0.86, 0];
			p[29 + o] = [0.1 * s, 0.91, 0.04];
			p[31 + o] = [0.1 * s, 0.91, -0.13];
		}
		return p;
	};
	const n = 30;
	const cast = [[false, 400], [true, 900]].map(([up, x], i) => {
		const world = body(up);
		const points = world.map((p) => ({ x: x + p[0] * 240, y: 360 + p[1] * 240, v: 1 }));
		const seen = (t) => !(i === 1 && t >= 12 && t < 20);
		return {
			points: Array.from({ length: n }, (_, t) => (seen(t) ? points : null)),
			world: Array.from({ length: n }, (_, t) => (seen(t) ? world : null)),
		};
	});
	window.__count = count;
	return buildCapture({
		width: 1280, height: 720, fps: 30, frameCount: n, stride: 1, truncated: false,
		ids: ['A', 'B'], overlaps: [], cast,
		boxes: cast.map(() => Array.from({ length: n }, () => ({ x: 0, y: 0, h: 400 }))),
	});
}`;

async function openWithTwoPeople(page) {
	await page.route(
		(url) => url.pathname.endsWith('/src/group-mocap/capture.js') && !url.search.includes('real'),
		(r) => r.fulfill({ contentType: 'text/javascript', body: STAND_IN }),
	);
	await page.goto('/video-to-motion');
	await page.setInputFiles('#vtm-file', { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('fake-video-bytes') });
	await expect(page.locator('#vtm-export-glb')).toBeEnabled({ timeout: 60_000 });
}

function glbJson(path) {
	const bytes = readFileSync(path);
	return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'));
}

async function stubSignedOut(page) {
	await page.route('**/api/auth/me', (r) => r.fulfill({ json: {} }));
}

async function stubSuccessfulCapture(page) {
	await page.route('**/api/motion-swap', (r) => {
		const body = r.request().postDataJSON?.() || {};
		if (body.action === 'upload') {
			return r.fulfill({
				json: {
					upload_url: 'https://cdn.example.invalid/upload-slot',
					public_url: 'https://cdn.example.invalid/video.mp4',
					method: 'PUT',
					headers: { 'content-type': 'video/mp4' },
				},
			});
		}
		return r.fulfill({ json: { job_id: 'job-1', eta_seconds: 1 } });
	});
	await page.route('https://cdn.example.invalid/upload-slot', (r) => r.fulfill({ status: 200, body: '' }));
	await page.route('**/api/motion-swap?job=job-1', (r) =>
		r.fulfill({ json: { status: 'done', clip_url: 'https://cdn.example.invalid/clip.json' } }),
	);
	await page.route('https://cdn.example.invalid/clip.json', (r) => r.fulfill({ json: CLIP_JSON }));
}

test.describe('/video-to-motion', () => {
	test.beforeEach(async ({ page }) => {
		await stubSignedOut(page);
	});

	for (const width of [320, 768, 1440]) {
		test(`empty state renders with no console errors at ${width}px`, async ({ page }) => {
			test.setTimeout(90_000);
			const errors = [];
			page.on('console', (msg) => {
				if (msg.type() === 'error') errors.push(msg.text());
			});
			page.on('pageerror', (err) => errors.push(String(err)));

			await page.setViewportSize({ width, height: 900 });
			await page.goto('/video-to-motion');

			await expect(page.locator('#vtm-drop')).toBeVisible();
			await expect(page.locator('#vtm-stage-processing')).toBeHidden();
			await expect(page.locator('#vtm-export-glb')).toBeDisabled();
			await expect(page.locator('#vtm-save-signed-out')).toBeVisible();

			expect(errors).toEqual([]);
		});
	}

	test('a successful capture reaches the ready stage and enables export', async ({ page }) => {
		test.setTimeout(90_000);
		await stubSuccessfulCapture(page);
		await openForServer(page);

		await page.setInputFiles('#vtm-file', {
			name: 'clip.mp4',
			mimeType: 'video/mp4',
			buffer: Buffer.from('fake-video-bytes'),
		});

		await expect(page.locator('#vtm-stage-processing')).toBeVisible();
		await expect(page.locator('#vtm-trim-row')).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('#vtm-export-glb')).toBeEnabled();
		await expect(page.locator('#vtm-export-bvh')).toBeEnabled();
	});

	test('a failed capture shows the failed overlay, and retry returns to empty', async ({ page }) => {
		test.setTimeout(90_000);
		await page.route('**/api/motion-swap', (r) => {
			const body = r.request().postDataJSON?.() || {};
			if (body.action === 'upload') {
				return r.fulfill({
					json: {
						upload_url: 'https://cdn.example.invalid/upload-slot',
						public_url: 'https://cdn.example.invalid/video.mp4',
						method: 'PUT',
						headers: { 'content-type': 'video/mp4' },
					},
				});
			}
			return r.fulfill({ json: { job_id: 'job-2', eta_seconds: 1 } });
		});
		await page.route('https://cdn.example.invalid/upload-slot', (r) => r.fulfill({ status: 200, body: '' }));
		await page.route('**/api/motion-swap?job=job-2', (r) =>
			r.fulfill({ json: { status: 'failed', error: 'No person detected in the frame.' } }),
		);
		await openForServer(page);

		await page.setInputFiles('#vtm-file', {
			name: 'clip.mp4',
			mimeType: 'video/mp4',
			buffer: Buffer.from('fake-video-bytes'),
		});

		await expect(page.locator('#vtm-stage-failed')).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('#vtm-fail-reason')).toHaveText('No person detected in the frame.');

		await page.locator('#vtm-retry').click();
		await expect(page.locator('#vtm-stage-empty')).toBeVisible();
	});

	test('a 429 shows the capture-limit overlay', async ({ page }) => {
		test.setTimeout(90_000);
		await page.route('**/api/motion-swap', (r) => {
			const body = r.request().postDataJSON?.() || {};
			if (body.action === 'upload') {
				return r.fulfill({
					json: {
						upload_url: 'https://cdn.example.invalid/upload-slot',
						public_url: 'https://cdn.example.invalid/video.mp4',
						method: 'PUT',
						headers: { 'content-type': 'video/mp4' },
					},
				});
			}
			return r.fulfill({ status: 429, json: { message: 'Too many captures from this connection.' } });
		});
		await page.route('https://cdn.example.invalid/upload-slot', (r) => r.fulfill({ status: 200, body: '' }));
		await openForServer(page);

		await page.setInputFiles('#vtm-file', {
			name: 'clip.mp4',
			mimeType: 'video/mp4',
			buffer: Buffer.from('fake-video-bytes'),
		});

		await expect(page.locator('#vtm-stage-limit')).toBeVisible({ timeout: 30_000 });
	});

	test('a non-Mixamo (Daz/Genesis) rig uploaded via file input retargets with no error', async ({ page }) => {
		test.setTimeout(90_000);
		await stubSuccessfulCapture(page);
		await openForServer(page);

		await page.setInputFiles('#vtm-file', {
			name: 'clip.mp4',
			mimeType: 'video/mp4',
			buffer: Buffer.from('fake-video-bytes'),
		});
		await expect(page.locator('#vtm-export-glb')).toBeEnabled({ timeout: 30_000 });

		await page.setInputFiles('#vtm-avatar-file', {
			name: 'daz-rig.glb',
			mimeType: 'model/gltf-binary',
			buffer: DAZ_RIG,
		});

		// A failed retarget surfaces its message in #vtm-status with
		// data-kind="error"; a successful one clears #vtm-status entirely.
		await expect(page.locator('#vtm-status[data-kind="error"]')).toBeHidden({ timeout: 15_000 });
		await expect(page.locator('#vtm-export-glb')).toBeEnabled();
	});
});

test.describe('/video-to-motion exports', () => {
	test.beforeEach(async ({ page }) => {
		await stubSignedOut(page);
	});

	test('GLB export is a well-formed glTF binary carrying the clip; BVH export is a well-formed hierarchy', async ({ page }) => {
		test.setTimeout(90_000);
		await stubSuccessfulCapture(page);
		await openForServer(page);
		await page.setInputFiles('#vtm-file', {
			name: 'clip.mp4',
			mimeType: 'video/mp4',
			buffer: Buffer.from('fake-video-bytes'),
		});
		await expect(page.locator('#vtm-export-glb')).toBeEnabled({ timeout: 30_000 });

		const [glbDownload] = await Promise.all([
			page.waitForEvent('download'),
			page.locator('#vtm-export-glb').click(),
		]);
		const glbBytes = readFileSync(await glbDownload.path());
		const dv = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
		expect(dv.getUint32(0, true)).toBe(0x46546c67); // 'glTF' magic
		expect(dv.getUint32(4, true)).toBe(2); // glTF version 2
		const jsonLen = dv.getUint32(12, true);
		const json = JSON.parse(Buffer.from(glbBytes.subarray(20, 20 + jsonLen)).toString('utf8'));
		expect(Array.isArray(json.animations)).toBe(true);
		expect(json.animations.length).toBeGreaterThan(0);
		expect(json.animations[0].channels.length).toBeGreaterThan(0);

		const [bvhDownload] = await Promise.all([
			page.waitForEvent('download'),
			page.locator('#vtm-export-bvh').click(),
		]);
		const bvhText = readFileSync(await bvhDownload.path(), 'utf8');
		expect(bvhText.startsWith('HIERARCHY')).toBe(true);
		expect(bvhText).toContain('ROOT Hips');
		expect(bvhText).toContain('MOTION');
		const frameMatch = bvhText.match(/Frames:\s*(\d+)/);
		expect(frameMatch).toBeTruthy();
		expect(Number(frameMatch[1])).toBeGreaterThan(0);
	});
});

test.describe('/video-to-motion in the browser', () => {
	test.beforeEach(async ({ page }) => {
		await stubSignedOut(page);
	});

	test('captures without calling the server and gives each person their own avatar', async ({ page }) => {
		test.setTimeout(120_000);
		const uploads = [];
		page.on('request', (r) => {
			if (r.url().includes('/api/motion-swap')) uploads.push(r.url());
		});
		await openWithTwoPeople(page);
		expect(uploads).toEqual([]);
		const people = page.locator('.vtm-person');
		await expect(people).toHaveCount(2);
		await expect(people.nth(0)).toContainText('Standard');
		await expect(people.nth(1)).toContainText('Michelle');
		await expect(people.nth(1)).toContainText('seen 73%');
		await expect(page.locator('.vtm-check')).toHaveText(['0:00.4 B out of sight']);

		// Changing an avatar changes the selected performer only.
		await people.nth(1).click();
		await page.locator('.vtm-avatar-chip', { hasText: 'X Bot' }).click();
		await expect(people.nth(1)).toContainText('X Bot');
		await expect(people.nth(0)).toContainText('Standard');
		await expect(page.locator('#vtm-status')).toBeHidden();
	});

	test('exports the cast in one file and one person on their own', async ({ page }) => {
		test.setTimeout(120_000);
		await openWithTwoPeople(page);
		const save = async (who, id) => {
			await page.selectOption('#vtm-export-target', who);
			const [download] = await Promise.all([page.waitForEvent('download'), page.locator(id).click()]);
			return { name: download.suggestedFilename(), path: await download.path() };
		};
		const group = await save('all', '#vtm-export-glb');
		expect(group.name).toBe('motion-group.glb');
		const all = glbJson(group.path);
		expect(all.nodes.filter((n) => /^Performer[ _][AB]$/.test(n.name || ''))).toHaveLength(2);
		expect(all.animations).toHaveLength(1);
		const one = await save('B', '#vtm-export-glb');
		expect(one.name).toBe('motion-B.glb');
		expect(glbJson(one.path).animations[0].channels.length).toBeLessThan(all.animations[0].channels.length);
		const bvh = await save('B', '#vtm-export-bvh');
		expect(readFileSync(bvh.path, 'utf8')).toMatch(/Frames: 30\b/);
	});

	test('swapping two people says so, and swapping a person with themselves is refused', async ({ page }) => {
		test.setTimeout(120_000);
		await openWithTwoPeople(page);
		await page.locator('#vtm-swap-go').click();
		await expect(page.locator('#vtm-status')).toContainText('A and B are swapped from');
		await page.selectOption('#vtm-swap-b', 'A');
		await page.locator('#vtm-swap-go').click();
		await expect(page.locator('#vtm-status')).toContainText('Choose two different performers');
	});

	test('a server that is down offers the browser instead', async ({ page }) => {
		test.setTimeout(120_000);
		await page.route('**/api/motion-swap', (r) => r.fulfill({ status: 503, json: { error: 'unconfigured', message: 'x' } }));
		await openForServer(page);
		await page.setInputFiles('#vtm-file', { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('fake-video-bytes') });
		await expect(page.locator('#vtm-fail-reason')).toContainText('Server capture is offline');
		await expect(page.locator('#vtm-local')).toBeVisible();
	});

	test('a converter that is down points to the GLB', async ({ page }) => {
		test.setTimeout(120_000);
		await page.route('**/api/avatar/presign-glb', (r) =>
			r.fulfill({ json: { upload_url: 'https://cdn.example.invalid/glb', public_url: 'https://cdn.example.invalid/a.glb' } }),
		);
		await page.route('https://cdn.example.invalid/glb', (r) => r.fulfill({ status: 200, body: '' }));
		await page.route('**/api/forge-remesh', (r) => r.fulfill({ status: 502, json: { error: 'x' } }));
		await openWithTwoPeople(page);
		await page.locator('#vtm-export-fbx').click();
		await expect(page.locator('#vtm-status')).toContainText('Download the GLB instead');
		await expect(page.locator('#vtm-export-fbx')).toBeEnabled();
	});

	test('a file no browser can read fails with a way back', async ({ page }) => {
		test.setTimeout(120_000);
		await page.goto('/video-to-motion');
		await page.setInputFiles('#vtm-file', { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('fake-video-bytes') });
		await expect(page.locator('#vtm-fail-reason')).toContainText('cannot play that video', { timeout: 60_000 });
		await page.locator('#vtm-retry').click();
		await expect(page.locator('#vtm-drop')).toBeVisible();
	});
});
