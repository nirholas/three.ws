import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { parseDesign, withForm } from '../src/cad/params.js';
import { CAD_OBJECT_SYSTEM, CAD_SYSTEM, cadSystem } from '../api/_lib/cad/prompt.js';
import { disconnectedError, forgeDesign } from '../api/_lib/cad/forge.js';
import { briefText, cleanPhotos, cleanReading, preparePhoto, readPhotos } from '../api/_lib/cad/photos.js';
import { cleanReview, reviewObject } from '../api/_lib/cad/review.js';
import { cleanRequest } from '../api/_lib/cad/service.js';

const READING = {
	subject: 'teapot',
	suitable: true,
	size_mm: [220, 140, 150],
	parts: [
		{ name: 'body', shape: 'lathe profile', size_mm: '140 wide', position: 'centre', count: 1, color: '#E6D9B2' },
		{ name: 'foot', shape: 'cylinder', size_mm: [10, 10, 5], position: 'under the body', count: 3, color: 'beige' },
	],
	details: 'glossy glaze',
};

const photo = async (width = 2000, height = 1000) => {
	const bytes = await sharp({ create: { width, height, channels: 3, background: '#c08040' } })
		.withExif({ IFD0: { Make: 'SecretCam' } })
		.jpeg()
		.toBuffer();
	return `data:image/jpeg;base64,${bytes.toString('base64')}`;
};

describe('CAD Forge object form', () => {
	const CODE = '# title: Lamp\n# summary: A lamp.\nfrom build123d import *\nresult = Box(1, 1, 1)';

	it('reads the form from the program and defaults to a part', () => {
		expect(parseDesign(CODE).form).toBe('part');
		expect(parseDesign('# form: object\n# form: part').form).toBe('object');
	});

	it('writes the form line under the header, once', () => {
		const object = withForm(CODE, 'object');
		expect(object.split('\n').slice(0, 4)).toEqual(['# title: Lamp', '# summary: A lamp.', '# form: object', 'from build123d import *']);
		expect(withForm(object, 'object')).toBe(object);
		expect(parseDesign(withForm(object, 'part')).form).toBe('part');
		expect(withForm(CODE, 'part')).toBe(CODE);
	});

	it('gives objects their own rules and leaves the part prompt alone', () => {
		expect(cadSystem('part')).toBe(CAD_SYSTEM);
		expect(CAD_SYSTEM).not.toContain('Compound(label=');
		expect(CAD_OBJECT_SYSTEM.startsWith(CAD_SYSTEM)).toBe(true);
	});

	it('only faults an object for pieces that touch nothing', () => {
		expect(disconnectedError({ solids: 5, floating: [] }, 'object')).toBeNull();
		expect(disconnectedError({ solids: 5 }, 'object')).toBeNull();
		expect(disconnectedError({ solids: 5, floating: ['spout'] }, 'object').message).toContain('"spout" floats free');
		expect(disconnectedError({ solids: 2 }, 'part').message).toContain('2 separate solids');
		expect(disconnectedError({ solids: 1 }, 'part')).toBeNull();
	});

	it('repairs a floating piece once and returns a program marked as an object', async () => {
		const writes = [];
		const builds = [
			{ ok: true, metrics: { solids: 3, floating: ['knob'] }, artifacts: {} },
			{ ok: true, metrics: { solids: 3, floating: [] }, artifacts: {} },
		];
		const design = await forgeDesign({
			prompt: 'a teapot',
			form: 'object',
			writeImpl: async ({ user, form }) => {
				writes.push({ user, form });
				return { code: CODE, model: 'm', provider: 'p' };
			},
			buildImpl: async () => builds.shift(),
			reviewImpl: async () => null,
		});
		expect(writes).toHaveLength(2);
		expect(writes.every((w) => w.form === 'object')).toBe(true);
		expect(writes[1].user).toContain('"knob" floats free');
		expect(design.build.metrics.floating).toEqual([]);
		expect(parseDesign(design.code).form).toBe('object');
	});
});

describe('CAD Forge object review', () => {
	const CODE = '# title: Chair\nfrom build123d import *\nresult = Box(1, 1, 1)';
	const built = { ok: true, metrics: { solids: 4, floating: [] }, artifacts: { glb: '' } };
	const run = async (looks, builds) => {
		const writes = [];
		const stages = [];
		const design = await forgeDesign({
			prompt: 'a chair',
			form: 'object',
			writeImpl: async ({ user }) => (writes.push(user), { code: `${CODE}\n# write ${writes.length}`, model: 'm', provider: 'p' }),
			buildImpl: async () => (builds ? builds.shift() : built),
			reviewImpl: async () => looks.shift(),
			onEvent: (e) => stages.push(e.stage),
		});
		return { design, writes, stages };
	};

	it('sends what looks wrong back to the writer and stops once it passes', async () => {
		const { design, writes, stages } = await run([{ score: 3, problems: ['legs: above the seat, should be below it'] }, { score: 9, problems: [] }]);
		expect(writes[1]).toContain('- legs: above the seat');
		expect(writes[1]).toContain('This program builds');
		expect(design.code).toContain('# write 2');
		expect(stages).toEqual(['writing', 'building', 'reviewing', 'repairing', 'building', 'reviewing', 'built']);
	});

	it('keeps the better version when a rewrite makes it worse', async () => {
		const { design } = await run([{ score: 6, problems: ['a'] }, { score: 4, problems: ['b'] }, { score: 5, problems: ['c'] }]);
		expect(design.code).toContain('# write 1');
	});

	it('keeps the accepted build when a rewrite no longer builds or nothing can judge it', async () => {
		const broken = { ok: false, error: { kind: 'runtime', message: 'x', line: 1 } };
		const { design } = await run([{ score: 5, problems: ['a'] }], [built, broken, broken, broken]);
		expect(design.code).toContain('# write 1');
		expect((await run([null])).writes).toHaveLength(1);
	});

	it('returns the first build instead of starting a rewrite it has no time for', async () => {
		let writes = 0;
		const design = await forgeDesign({
			prompt: 'a chair',
			form: 'object',
			budgetMs: 30_000,
			writeImpl: async () => (writes++, { code: CODE, model: 'm', provider: 'p' }),
			buildImpl: async () => built,
			reviewImpl: async ({ deadlineMs }) => (expect(deadlineMs).toBeLessThanOrEqual(30_000), { score: 2, problems: ['a'] }),
		});
		expect(writes).toBe(1);
		expect(design.code).toContain('# form: object');
	});

	it('survives a model it cannot draw', async () => {
		expect(await reviewObject({ glb: 'AAAA', request: 'x', describeImpl: async () => ({ json: { score: 9 } }) })).toBeNull();
		expect(cleanReview({ score: 14, problems: ['  a  b ', '', null] })).toEqual({ score: 10, problems: ['a b'] });
		expect(() => cleanReview({ problems: [] })).toThrow();
	});
});

describe('CAD Forge photo input', () => {
	it('accepts up to four data URIs or https URLs and refuses the rest', () => {
		expect(cleanPhotos(undefined)).toEqual([]);
		expect(cleanPhotos(['https://example.com/a.jpg', 'data:image/png;base64,AAAA'])).toHaveLength(2);
		expect(() => cleanPhotos(['http://example.com/a.jpg'])).toThrow(/https/);
		expect(() => cleanPhotos(['file:///etc/passwd'])).toThrow();
		expect(() => cleanPhotos('https://example.com/a.jpg')).toThrow(/list/);
		expect(() => cleanPhotos(Array(5).fill('https://example.com/a.jpg'))).toThrow(/at most 4/);
	});

	it('needs words or photos, and checks the form', () => {
		expect(cleanRequest({ images: ['https://example.com/a.jpg'] })).toMatchObject({ prompt: '', form: null });
		expect(cleanRequest({ prompt: 'a lamp', form: 'object' })).toMatchObject({ prompt: 'a lamp', photos: [], form: 'object' });
		expect(() => cleanRequest({})).toThrow(/Describe/);
		expect(() => cleanRequest({ prompt: 'a lamp', form: 'scene' })).toThrow(/form/);
	});

	it('scales a photo down, drops its EXIF and refuses what is not an image', async () => {
		const out = await preparePhoto(await photo());
		const meta = await sharp(Buffer.from(out.imageBase64, 'base64')).metadata();
		expect([meta.width, meta.height]).toEqual([1024, 512]);
		expect(meta.exif).toBeUndefined();
		await expect(preparePhoto(`data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}`)).rejects.toMatchObject({ code: 'invalid_image', status: 400 });
		await expect(preparePhoto(await photo(40, 40))).rejects.toMatchObject({ code: 'invalid_image' });
	});

	it('cleans a reading and turns it into a brief', () => {
		const reading = cleanReading(READING);
		expect(reading.parts[0].color).toBe('#e6d9b2');
		expect(reading.parts[1]).toMatchObject({ color: null, count: 3, size: '10 x 10 x 5' });
		const brief = briefText(reading, 'make it taller');
		expect(brief).toContain('220 x 140 x 150 mm');
		expect(brief).toContain('- foot (x3): cylinder');
		expect(brief).toContain('The person asked: make it taller');
		expect(() => cleanReading({ subject: 'x', parts: [] })).toThrow();
		expect(cleanReading({ ...READING, size_mm: [0, 1, 2] }).sizeMm).toBeNull();
	});

	it('sends every photo in one request and maps failures to clear errors', async () => {
		const photos = [await photo(), await photo(800, 800)];
		let seen;
		const { reading, reference } = await readPhotos({ photos, note: 'my pot', describeImpl: async (opts) => ((seen = opts), { json: READING }) });
		expect(reading.subject).toBe('teapot');
		expect(reference.mimeType).toBe('image/jpeg');
		expect(seen.extraImages).toHaveLength(1);
		expect(seen.prompt).toContain('my pot');
		await expect(readPhotos({ photos, describeImpl: async () => ({ json: { subject: 'a cat', suitable: false, reason: 'It is an animal.' } }) })).rejects.toMatchObject({ code: 'unsuitable_image', status: 422 });
		await expect(readPhotos({ photos, describeImpl: async () => Promise.reject(new Error('down')) })).rejects.toMatchObject({ code: 'vision_unavailable', status: 503 });
	});
});
