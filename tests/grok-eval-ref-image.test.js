// Unit tests for the pure pieces of scripts/grok-eval-ref-image.mjs: the
// reference-image analyzer (fed real PNGs rendered with sharp), the objective
// score, the concurrency gate that serializes the image step, and the
// side-by-side images the report embeds.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzeReferenceImage, objectiveScore, createGate, writeSideBySides } from '../scripts/grok-eval-ref-image.mjs';

async function png(svgBody, size = 512) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="#ffffff"/>${svgBody}</svg>`;
	return sharp(Buffer.from(svg)).png().toBuffer();
}

describe('analyzeReferenceImage', () => {
	it('passes one centered subject on a clean white ground', async () => {
		const a = await analyzeReferenceImage(await png('<circle cx="256" cy="256" r="150" fill="#b03020"/>'));
		expect(a.checks.bgClean).toBe(true);
		expect(a.checks.singleSubject).toBe(true);
		expect(a.checks.centered).toBe(true);
		expect(a.checks.saneFill).toBe(true);
		expect(a.checks.notCropped).toBe(true);
	});

	it('flags two separate subjects', async () => {
		const a = await analyzeReferenceImage(
			await png('<circle cx="140" cy="256" r="90" fill="#203080"/><circle cx="372" cy="256" r="90" fill="#203080"/>'),
		);
		expect(a.checks.singleSubject).toBe(false);
	});

	it('flags a subject cut off by the frame edge', async () => {
		const a = await analyzeReferenceImage(await png('<rect x="300" y="100" width="300" height="300" fill="#207040"/>'));
		expect(a.checks.notCropped).toBe(false);
		expect(a.checks.centered).toBe(false);
	});

	it('flags a tiny subject as a bad fill', async () => {
		const a = await analyzeReferenceImage(await png('<circle cx="256" cy="256" r="12" fill="#111111"/>'));
		expect(a.checks.saneFill).toBe(false);
	});
});

describe('objectiveScore', () => {
	it('scores 100 when every check passes and 0 when none do', () => {
		const full = {
			image: { checks: { bgClean: true, singleSubject: true, centered: true, saneFill: true, notCropped: true } },
			mesh: { ok: true, metrics: { closed: true } },
			render: { ok: true },
		};
		expect(objectiveScore(full)).toBe(100);
		expect(objectiveScore({})).toBe(0);
	});

	it('drops exactly the weight of a failed stage', () => {
		const row = {
			image: { checks: { bgClean: true, singleSubject: true, centered: true, saneFill: true, notCropped: true } },
			mesh: { ok: true, metrics: { closed: false } },
			render: { ok: false },
		};
		expect(objectiveScore(row)).toBe(75);
	});
});

describe('createGate', () => {
	it('never runs more than n tasks at once and keeps FIFO order', async () => {
		const gate = createGate(1);
		let active = 0;
		let peak = 0;
		const order = [];
		const task = (id) =>
			gate(async () => {
				active++;
				peak = Math.max(peak, active);
				await new Promise((r) => setImmediate(r));
				order.push(id);
				active--;
				return id;
			});
		const out = await Promise.all([task('a'), task('b'), task('c')]);
		expect(out).toEqual(['a', 'b', 'c']);
		expect(order).toEqual(['a', 'b', 'c']);
		expect(peak).toBe(1);
	});

	// Pollinations' free tier answers 402 FREE_LIMIT ("1 image every 45 seconds
	// per IP") to any call that starts sooner, so the gate spaces task starts.
	// The free rung is the LAST rung of the ladder, reached ~40 s into a step,
	// so spacing must count from when the previous task finished, not started.
	it('starts each task at least minIntervalMs after the previous one finished', async () => {
		const gate = createGate(1, { minIntervalMs: 60 });
		const spans = [];
		await Promise.all(
			[0, 1, 2].map(() =>
				gate(async () => {
					const start = Date.now();
					await new Promise((r) => setTimeout(r, 40));
					spans.push([start, Date.now()]);
				}),
			),
		);
		expect(spans).toHaveLength(3);
		expect(spans[1][0] - spans[0][1]).toBeGreaterThanOrEqual(55);
		expect(spans[2][0] - spans[1][1]).toBeGreaterThanOrEqual(55);
	});

	it('releases the slot when a task throws', async () => {
		const gate = createGate(1);
		await expect(gate(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
		await expect(gate(async () => 'next')).resolves.toBe('next');
	});
});

// The side-by-side tiles are composited from raw images in .cache/, which is
// gitignored. A --report-only rebuild on a checkout without that cache must keep
// the images already committed under docs/evals/img/ instead of dropping them.
describe('writeSideBySides', () => {
	let root;
	const prompts = [{ id: 'props-01', category: 'props', prompt: 'a brass telescope' }];
	const row = {
		reference: { ok: true, path: '.cache/grok-eval-ref-image/baseline/props-01.ref.png' },
		render: { ok: true, path: '.cache/grok-eval-ref-image/baseline/props-01.render.png' },
	};
	const results = { rows: { 'baseline:props-01': row }, judgments: {}, runs: [] };
	const dirs = () => ({ root, imgDir: join(root, 'docs/evals/img'), reportDir: join(root, 'docs/evals') });

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'ref-image-sbs-'));
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	it('composites the cached images and records what each tile shows', async () => {
		mkdirSync(join(root, '.cache/grok-eval-ref-image/baseline'), { recursive: true });
		for (const p of [row.reference.path, row.render.path]) writeFileSync(join(root, p), await png('<circle cx="256" cy="256" r="150" fill="#b03020"/>'));
		const out = await writeSideBySides(prompts, results, dirs());
		expect(out).toEqual([{ id: 'props-01', category: 'props', prompt: 'a brass telescope', file: 'img/ref-image-props-01.jpg', cells: ['Baseline reference', 'Baseline render'] }]);
		expect(existsSync(join(root, 'docs/evals/img/ref-image-props-01.jpg'))).toBe(true);
		const manifest = JSON.parse(readFileSync(join(root, 'docs/evals/img/ref-image-side-by-side.json'), 'utf8'));
		expect(manifest['props-01']).toEqual(['Baseline reference', 'Baseline render']);
	});

	it('keeps a committed image, with its recorded captions, when the cache is gone', async () => {
		mkdirSync(join(root, 'docs/evals/img'), { recursive: true });
		writeFileSync(join(root, 'docs/evals/img/ref-image-props-01.jpg'), await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).jpeg().toBuffer());
		writeFileSync(join(root, 'docs/evals/img/ref-image-side-by-side.json'), JSON.stringify({ 'props-01': ['Baseline reference', 'Baseline render'] }));
		const out = await writeSideBySides(prompts, results, dirs());
		expect(out).toEqual([{ id: 'props-01', category: 'props', prompt: 'a brass telescope', file: 'img/ref-image-props-01.jpg', cells: ['Baseline reference', 'Baseline render'] }]);
	});

	it('skips a prompt with neither a cache nor a captioned committed image', async () => {
		mkdirSync(join(root, 'docs/evals/img'), { recursive: true });
		writeFileSync(join(root, 'docs/evals/img/ref-image-props-01.jpg'), await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).jpeg().toBuffer());
		expect(await writeSideBySides(prompts, results, dirs())).toEqual([]);
	});
});
