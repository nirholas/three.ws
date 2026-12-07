// The no-WebGL2 fallback draws a still preview from the two formats Forge's
// image-to-splat lane writes. These decode real byte layouts built here.
import { describe, expect, it } from 'vitest';
import { decodePreviewPoints, projectPreview } from '../src/splat-preview.js';

function splatBuffer(points) {
	const buf = new ArrayBuffer(points.length * 32);
	const v = new DataView(buf);
	const b = new Uint8Array(buf);
	points.forEach(([x, y, z, r, g, bl, a], i) => {
		const o = i * 32;
		v.setFloat32(o, x, true); v.setFloat32(o + 4, y, true); v.setFloat32(o + 8, z, true);
		v.setFloat32(o + 12, 0.01, true); v.setFloat32(o + 16, 0.01, true); v.setFloat32(o + 20, 0.01, true);
		b.set([r, g, bl, a, 255, 128, 128, 128], o + 24);
	});
	return buf;
}

function plyBuffer(points, { extra = '' } = {}) {
	const header = `ply\nformat binary_little_endian 1.0\n${extra}element vertex ${points.length}\nproperty float x\nproperty float y\nproperty float z\nproperty float f_dc_0\nproperty float f_dc_1\nproperty float f_dc_2\nproperty float opacity\nend_header\n`;
	const head = new TextEncoder().encode(header);
	const extraBytes = extra ? 2 * 4 : 0; // the test's "face" element: 2 rows of one int
	const buf = new ArrayBuffer(head.length + extraBytes + points.length * 28);
	new Uint8Array(buf).set(head);
	const v = new DataView(buf);
	points.forEach((p, i) => p.forEach((n, j) => v.setFloat32(head.length + extraBytes + i * 28 + j * 4, n, true)));
	return buf;
}

describe('decodePreviewPoints', () => {
	it('reads the 32-byte .splat layout', () => {
		const pts = decodePreviewPoints(splatBuffer([[1, 2, 3, 10, 20, 30, 200], [-1, -2, -3, 40, 50, 60, 255]]), 'splat');
		expect(pts.count).toBe(2);
		expect([pts.x[1], pts.y[1], pts.z[1]]).toEqual([-1, -2, -3]);
		expect([pts.r[0], pts.g[0], pts.b[0], pts.a[0]]).toEqual([10, 20, 30, 200]);
	});

	it('reads a 3DGS binary PLY: SH DC to colour, opacity logit to alpha, after an earlier element', () => {
		const pts = decodePreviewPoints(plyBuffer([[0.5, 1, 2, 0, 1, -1, 0]], { extra: 'element face 2\nproperty int idx\n' }), 'ply');
		expect(pts.count).toBe(1);
		expect(pts.x[0]).toBe(0.5);
		expect(pts.r[0]).toBe(128); // 0.5 * 255 rounded by the clamped array
		expect(pts.g[0]).toBe(Math.round((0.5 + 0.28209479177387814) * 255));
		expect(pts.b[0]).toBe(Math.round((0.5 - 0.28209479177387814) * 255));
		expect(pts.a[0]).toBe(128); // sigmoid(0) = 0.5
	});

	it('subsamples to the point cap', () => {
		const many = Array.from({ length: 1000 }, (_, i) => [i, 0, 0, 1, 1, 1, 255]);
		expect(decodePreviewPoints(splatBuffer(many), 'splat', { maxPoints: 100 }).count).toBe(100);
	});

	it('returns null for what it cannot read', () => {
		expect(decodePreviewPoints(new ArrayBuffer(64), 'spz')).toBe(null);
		expect(decodePreviewPoints(new TextEncoder().encode('ply\nformat ascii 1.0\nend_header\n').buffer, 'ply')).toBe(null);
		const truncated = plyBuffer([[0, 0, 0, 0, 0, 0, 0]]).slice(0, -4);
		expect(decodePreviewPoints(truncated, 'ply')).toBe(null);
		expect(decodePreviewPoints(new ArrayBuffer(0), 'splat')).toBe(null);
	});
});

describe('projectPreview', () => {
	const head = decodePreviewPoints(splatBuffer([
		[0, -1, 0, 255, 0, 0, 255], // y = -1: the top of a Y-down capture
		[0, 1, 0, 0, 0, 255, 255],
		[0, 0, 1, 0, 255, 0, 255],
		[0, 0, -1, 0, 255, 0, 255],
	]), 'splat');

	it('puts a Y-down capture the right way up when flipped, and as stored when not', () => {
		const flipped = projectPreview(head, { width: 100, height: 100, flip: true });
		expect(flipped.sy[0]).toBeLessThan(flipped.sy[1]);
		const raw = projectPreview(head, { width: 100, height: 100, flip: false });
		expect(raw.sy[0]).toBeGreaterThan(raw.sy[1]);
	});

	it('paints far to near and keeps the subject inside the frame', () => {
		const { sx, sy, order } = projectPreview(head, { width: 200, height: 100, flip: false });
		expect(order[0]).toBe(3); // z = -1 is farthest from a camera on +z
		expect(order.at(-1)).toBe(2);
		for (const i of order) {
			expect(sx[i]).toBeGreaterThanOrEqual(0); expect(sx[i]).toBeLessThanOrEqual(200);
			expect(sy[i]).toBeGreaterThanOrEqual(0); expect(sy[i]).toBeLessThanOrEqual(100);
		}
	});

	it('skips points that are not finite', () => {
		const bad = decodePreviewPoints(splatBuffer([[NaN, 0, 0, 1, 1, 1, 1], [0, 0, 0, 1, 1, 1, 1]]), 'splat');
		expect(projectPreview(bad, { width: 10, height: 10 }).order).toEqual([1]);
	});
});
