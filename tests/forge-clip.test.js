// Tests for the Forge clip helpers (scripts/lib/forge-clip.mjs): argument
// parsing and its error messages, the loop-safe frame angles, the ffmpeg
// command, file names, and resolving Forge jobs and generations to a GLB.

import { describe, it, expect, vi } from 'vitest';
import { parseArgs, frameCount, frameAngle, ffmpegArgs, clipName, waitForJob, generate, FORMATS } from '../scripts/lib/forge-clip.mjs';

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe('parseArgs', () => {
	it('reads a GLB with defaults', () => {
		const o = parseArgs(['--glb', 'a.glb']);
		expect(o.source).toEqual({ kind: 'glb', value: 'a.glb' });
		expect(o.formats).toEqual(['square']);
		expect(o).toMatchObject({ seconds: 6, fps: 30, bg: '#0b0e14', caption: '', framesOnly: false, origin: 'https://three.ws' });
	});

	it('expands --format all and dedupes', () => {
		expect(parseArgs(['--job', 'abcd', '--format=all']).formats).toEqual(['square', 'portrait', 'landscape']);
		expect(parseArgs(['--job', 'abcd', '--format', 'square,square,portrait']).formats).toEqual(['square', 'portrait']);
	});

	it('needs exactly one source', () => {
		expect(() => parseArgs([])).toThrow(/exactly one/);
		expect(() => parseArgs(['--glb', 'a.glb', '--job', 'abcd'])).toThrow(/exactly one/);
	});

	it('says how to fix every bad value', () => {
		expect(() => parseArgs(['--glb', 'a.glb', '--format', 'tiktok'])).toThrow(/Unknown --format "tiktok"/);
		expect(() => parseArgs(['--glb', 'a.glb', '--seconds', '0'])).toThrow(/between 1 and 60/);
		expect(() => parseArgs(['--glb', 'a.glb', '--fps', '29'])).toThrow(/24, 25, 30 or 60/);
		expect(() => parseArgs(['--glb', 'a.glb', '--bg', 'red'])).toThrow(/#0b0e14/);
		expect(() => parseArgs(['--glb'])).toThrow(/needs a value/);
		expect(() => parseArgs(['--glb', '--job'])).toThrow(/needs a value/);
		expect(() => parseArgs(['a.glb'])).toThrow(/Unexpected argument/);
	});

	it('caps the caption and trims the origin', () => {
		const o = parseArgs(['--glb', 'a.glb', '--caption', 'x'.repeat(200), '--origin', 'http://localhost:3000/']);
		expect(o.caption).toHaveLength(80);
		expect(o.origin).toBe('http://localhost:3000');
	});

	it('returns help on its own', () => {
		expect(parseArgs(['--help'])).toEqual({ help: true });
	});
});

describe('frames', () => {
	it('covers one turn and stops one step short so the loop has no repeated frame', () => {
		const n = frameCount(6, 30);
		expect(n).toBe(180);
		expect(frameAngle(0, n)).toBe(0);
		expect(frameAngle(n, n)).toBeCloseTo(Math.PI * 2);
		expect(frameAngle(n - 1, n)).toBeLessThan(Math.PI * 2);
	});

	it('has the three social formats', () => {
		expect(FORMATS.portrait).toEqual({ width: 1080, height: 1920 });
	});
});

describe('ffmpegArgs', () => {
	it('writes yuv420p H.264 with faststart from PNGs on stdin', () => {
		const a = ffmpegArgs({ fps: 30, out: 'x.mp4' });
		expect(a.slice(a.indexOf('-i'), a.indexOf('-i') + 2)).toEqual(['-i', '-']);
		expect(a).toEqual(expect.arrayContaining(['libx264', 'yuv420p', '+faststart']));
		expect(a[a.indexOf('-framerate') + 1]).toBe('30');
		expect(a.at(-1)).toBe('x.mp4');
	});
});

describe('clipName', () => {
	it('makes a safe stem from each kind of source', () => {
		expect(clipName({ kind: 'glb', value: '/tmp/My Model.GLB' })).toBe('my-model');
		expect(clipName({ kind: 'glb', value: 'https://x.test/a/b/helmet.glb?sig=1' })).toBe('helmet');
		expect(clipName({ kind: 'job', value: 'AbC_123' })).toBe('job-abc-123');
		expect(clipName({ kind: 'prompt', value: 'A brass diving helmet!' })).toBe('a-brass-diving-helmet');
		expect(clipName({ kind: 'glb', value: 'a.glb' }, '../../etc')).toBe('etc');
		expect(clipName({ kind: 'prompt', value: '!!!' })).toBe('clip');
	});
});

describe('waitForJob', () => {
	it('polls until done and returns the GLB URL', async () => {
		const fetchImpl = vi.fn().mockResolvedValueOnce(json(200, { status: 'running' })).mockResolvedValueOnce(json(200, { status: 'done', glb_url: 'https://x.test/m.glb' }));
		const seen = [];
		const url = await waitForJob('job_123', { fetchImpl, wait: async () => {}, onStatus: (s) => seen.push(s) });
		expect(url).toBe('https://x.test/m.glb');
		expect(seen).toEqual(['running', 'done']);
		expect(fetchImpl.mock.calls[0][0]).toBe('https://three.ws/api/forge?job=job_123');
	});

	it('reports a failed job with its reason', async () => {
		const fetchImpl = vi.fn().mockResolvedValue(json(200, { status: 'failed', message: 'lane down' }));
		await expect(waitForJob('job_123', { fetchImpl })).rejects.toThrow('Job job_123 failed: lane down');
	});

	it('rejects ids that are not job ids before calling anything', async () => {
		const fetchImpl = vi.fn();
		await expect(waitForJob('../../admin', { fetchImpl })).rejects.toThrow(/does not look like/);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('gives up after the timeout', async () => {
		let t = 0;
		const fetchImpl = vi.fn().mockResolvedValue(json(200, { status: 'running' }));
		await expect(waitForJob('job_123', { fetchImpl, timeoutMs: 60000, now: () => (t += 40000), wait: async () => {} })).rejects.toThrow(/still "running" after 1 minutes/);
	});

	it('surfaces an HTTP error', async () => {
		const fetchImpl = vi.fn().mockResolvedValue(json(404, { error: 'not_found' }));
		await expect(waitForJob('job_123', { fetchImpl })).rejects.toThrow('Forge answered 404 for job job_123: not_found');
	});
});

describe('generate', () => {
	it('needs an API key and says where to get one', async () => {
		await expect(generate({ kind: 'prompt', value: 'x' }, {})).rejects.toThrow(/dashboard\/api-keys/);
	});

	it('returns an inline result straight away', async () => {
		const fetchImpl = vi.fn().mockResolvedValue(json(200, { status: 'done', glb_url: 'https://x.test/a.glb', job_id: null }));
		await expect(generate({ kind: 'prompt', value: 'a barrel' }, { apiKey: 'k', fetchImpl })).resolves.toBe('https://x.test/a.glb');
		const [url, init] = fetchImpl.mock.calls[0];
		expect(url).toBe('https://three.ws/api/forge');
		expect(init.headers.authorization).toBe('Bearer k');
		expect(JSON.parse(init.body)).toEqual({ prompt: 'a barrel', tier: 'draft' });
	});

	it('polls when the lane answers with a job id', async () => {
		const fetchImpl = vi.fn().mockResolvedValueOnce(json(202, { status: 'queued', job_id: 'job_9' })).mockResolvedValueOnce(json(200, { status: 'done', glb_url: 'https://x.test/b.glb' }));
		await expect(generate({ kind: 'image-url', value: 'https://x.test/p.jpg' }, { apiKey: 'k', fetchImpl, wait: async () => {} })).resolves.toBe('https://x.test/b.glb');
		expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ image_urls: ['https://x.test/p.jpg'], tier: 'standard' });
	});

	it('only sends public https image URLs', async () => {
		const fetchImpl = vi.fn();
		await expect(generate({ kind: 'image-url', value: 'file:///etc/passwd' }, { apiKey: 'k', fetchImpl })).rejects.toThrow(/public https URL/);
		expect(fetchImpl).not.toHaveBeenCalled();
	});
});
