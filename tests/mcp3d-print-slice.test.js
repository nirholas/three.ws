import { beforeAll, describe, expect, it, vi } from 'vitest';

const HASH = 'a'.repeat(32);
let createSlicePlateTool, SliceError, TOOLS, TOOL_CATALOG, studioX402Amount;
const PLATE = `https://cdn.test/print/job/${HASH}/plate-2.stl`;
const REPORT = { time_s: 9414, filament_g: 26.9, layers: 143, nozzle_c: 220, bed_c: 60, size_mm: [40, 30, 28.6] };

beforeAll(async () => {
	process.env.S3_PUBLIC_DOMAIN = 'https://cdn.test';
	({ createSlicePlateTool } = await import('../api/_mcp3d/tools/print-slice.js'));
	({ SliceError } = await import('../api/_lib/print/slice-plate.js'));
	({ TOOLS, TOOL_CATALOG } = await import('../api/_mcp3d/catalog.js'));
	({ studioX402Amount } = await import('../api/_mcp3d/pricing.js'));
});

function setup(over = {}) {
	const files = new Map();
	const slice = vi.fn(async () => ({ gcode: Buffer.from('G28\n'), report: REPORT }));
	const storage = {
		read: async () => Buffer.from('stl'),
		known: async (key) => files.get(key)?.report ?? null,
		save: async (key, body, report) => files.set(key, { body, report }),
		url: (key) => `https://three.ws/cdn/${key}`,
	};
	const tool = createSlicePlateTool({ slice, storage, configured: () => true, limiter: async () => ({ success: true }), origin: () => 'https://three.ws', ...over });
	const call = async (args) => (await tool.handler({ plate_url: PLATE, printer: 'prusa-mk4s', ...args }, { userId: 'u' })).structuredContent;
	return { call, slice, files };
}

describe('slice_print_plate', () => {
	it('returns the file, what it takes, and where to look at it first', async () => {
		const { call } = setup();
		expect(await call()).toEqual({
			gcode_url: `https://three.ws/cdn/print/job/${HASH}/plate-2-prusa-mk4s-pla.gcode`,
			printer: 'Prusa MK4S', material: 'pla', supports: true,
			print_time_s: 9414, filament_g: 26.9, layers: 143, nozzle_c: 220, bed_c: 60, size_mm: [40, 30, 28.6],
			preview_url: `https://three.ws/print?job=${HASH}&plates=2&printer=prusa-mk4s`,
		});
	});

	it('slices the same settings once, and other settings again', async () => {
		const { call, slice, files } = setup();
		await call();
		await call();
		expect(slice).toHaveBeenCalledTimes(1);
		await call({ supports: false });
		await call({ material: 'petg' });
		expect(slice).toHaveBeenCalledTimes(3);
		expect(files.size).toBe(3);
	});

	it('refuses a file this site did not make, and a printer it has no profile for', async () => {
		const { call, slice } = setup();
		expect(await call({ plate_url: 'https://evil.test/print/job/x/plate-1.stl' })).toMatchObject({ code: 'plate_expired' });
		expect(await call({ printer: 'bambu-a1' })).toMatchObject({ code: 'validation_error', message: expect.stringContaining('Bambu Studio') });
		expect(slice).not.toHaveBeenCalled();
	});

	it('passes on why a plate cannot be sliced, and says when slicing is off', async () => {
		const bad = setup({ slice: async () => { throw new SliceError('slice_fit', 'The plate does not fit.', 422); } });
		expect(await bad.call()).toMatchObject({ code: 'slice_fit', message: 'The plate does not fit.' });
		expect(await setup({ configured: () => false }).call()).toMatchObject({ code: 'slicer_unavailable' });
	});
});

describe('the print tools on the 3D server', () => {
	it('are listed, callable and free for a signed-in caller', () => {
		for (const name of ['prepare_print_job', 'slice_print_plate']) {
			expect(TOOL_CATALOG.some((t) => t.name === name)).toBe(true);
			expect(TOOLS[name].handler).toBeTypeOf('function');
			expect(studioX402Amount(name, {})).toBeNull();
		}
	});
});
