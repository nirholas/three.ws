// Minimal reader for binary little-endian Gaussian-splat PLY files (the 3DGS
// layout: x y z, f_dc_*, f_rest_*, opacity, scale_*, rot_*), for running the
// stages that need only centres and opacities in Node. In the browser Spark
// decodes every format.

const TYPE_BYTES = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };

/**
 * Parse the header of a binary little-endian PLY.
 * @param {Uint8Array} bytes
 * @returns {{ count: number, properties: {name: string, type: string, offset: number}[], stride: number, dataOffset: number }}
 */
export function readPlyHeader(bytes) {
	const limit = Math.min(bytes.length, 64 * 1024);
	const text = new TextDecoder('latin1').decode(bytes.subarray(0, limit));
	const end = text.indexOf('end_header');
	if (!text.startsWith('ply') || end < 0) throw new Error('not a PLY file');
	const nl = text.indexOf('\n', end);
	if (nl < 0) throw new Error('PLY header is not terminated');
	const headerText = text.slice(0, nl + 1);
	if (!/format binary_little_endian 1\.0/.test(headerText)) throw new Error('only binary little-endian PLY is supported');
	let count = 0;
	let inVertex = false;
	const properties = [];
	let stride = 0;
	for (const raw of headerText.split('\n')) {
		const line = raw.trim();
		if (line.startsWith('element ')) {
			const [, name, n] = line.split(/\s+/);
			inVertex = name === 'vertex';
			if (inVertex) count = Number(n);
			else if (Number(n) > 0) throw new Error(`PLY element "${name}" is not supported`);
		} else if (line.startsWith('property ') && inVertex) {
			const parts = line.split(/\s+/);
			if (parts[1] === 'list') throw new Error('PLY list properties are not supported');
			const bytesPer = TYPE_BYTES[parts[1]];
			if (!bytesPer) throw new Error(`PLY property type ${parts[1]} is not supported`);
			properties.push({ name: parts[2], type: parts[1], offset: stride });
			stride += bytesPer;
		}
	}
	if (!Number.isInteger(count) || count < 0) throw new Error('PLY vertex count is not a number');
	return { count, properties, stride, dataOffset: nl + 1 };
}

/**
 * Splat centres and linear opacities from a 3DGS PLY.
 * @returns {{ count: number, positions: Float32Array, opacities: Float32Array, header: ReturnType<typeof readPlyHeader> }}
 */
export function readPlyCenters(bytes) {
	const header = readPlyHeader(bytes);
	const { count, properties, stride, dataOffset } = header;
	const prop = (name) => properties.find((p) => p.name === name);
	const px = prop('x'), py = prop('y'), pz = prop('z'), po = prop('opacity');
	if (!px || !py || !pz) throw new Error('PLY has no x/y/z');
	for (const p of [px, py, pz, po].filter(Boolean)) if (p.type !== 'float' && p.type !== 'float32') throw new Error(`PLY property ${p.name} must be float`);
	if (dataOffset + count * stride > bytes.length) throw new Error('PLY data is truncated');
	const view = new DataView(bytes.buffer, bytes.byteOffset + dataOffset, count * stride);
	const positions = new Float32Array(count * 3);
	const opacities = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		const o = i * stride;
		positions[i * 3] = view.getFloat32(o + px.offset, true);
		positions[i * 3 + 1] = view.getFloat32(o + py.offset, true);
		positions[i * 3 + 2] = view.getFloat32(o + pz.offset, true);
		opacities[i] = po ? 1 / (1 + Math.exp(-view.getFloat32(o + po.offset, true))) : 1;
	}
	return { count, positions, opacities, header };
}
