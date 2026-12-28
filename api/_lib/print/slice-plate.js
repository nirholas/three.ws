// The site's side of workers/slicer: one plate and a printer in, G-code out.

export const SLICE_MATERIALS = Object.freeze(['pla', 'petg']);
// The worker gives up at 75 s; Cloudflare cuts a request at 100 s.
const TIMEOUT_MS = 85_000;

export class SliceError extends Error {
	constructor(code, message, status) {
		super(message);
		this.code = code;
		this.status = status;
	}
}

export const slicerConfigured = () => Boolean(process.env.SLICER_URL && process.env.SLICER_KEY);

/**
 * @param {Buffer} stl  a binary STL in millimetres
 * @param {{ printer: string, material: string, supports: boolean }} opts
 * @returns {Promise<{ gcode: Buffer, report: { time_s: number, filament_g: number, layers: number, nozzle_c: number, bed_c: number, size_mm: number[] } }>}
 */
export async function slicePlate(stl, { printer, material, supports }, fetchImpl = fetch) {
	const query = new URLSearchParams({ printer, material, supports: supports ? '1' : '0' });
	let res;
	try {
		res = await fetchImpl(`${process.env.SLICER_URL.replace(/\/+$/, '')}/slice?${query}`, {
			method: 'POST',
			headers: { authorization: `Bearer ${process.env.SLICER_KEY}`, 'content-type': 'application/octet-stream' },
			body: stl,
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (res.ok) return { gcode: Buffer.from(await res.arrayBuffer()), report: JSON.parse(res.headers.get('x-slice-report')) };
	} catch (err) {
		console.error('[print/slice] slicer unreachable:', err?.message);
		throw new SliceError('slicer_unavailable', 'The printer file could not be made right now. Try again in a moment.', 503);
	}
	const problem = (await res.json().catch(() => null))?.error;
	// The worker words these for the person printing. Anything else is ours.
	if (res.status === 422 && problem?.message) throw new SliceError(`slice_${problem.kind}`, problem.message, 422);
	if (res.status === 503) throw new SliceError('slicer_busy', 'The slicer is busy. Try again in a moment.', 503);
	console.error('[print/slice] slicer answered', res.status, problem?.message);
	throw new SliceError('slicer_unavailable', 'The printer file could not be made right now. Try again in a moment.', 503);
}
