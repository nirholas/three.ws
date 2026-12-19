// renderGlbFramesCpu: a clip-less render turns at least a full circle by
// default (so a rig that cannot take a clip still moves), and minSpin: 0 lets a
// caller that renders one turntable in chunks (the teams studio's MP4) pass
// each chunk's exact share of the turn.
import { describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => []);
vi.mock('@three-ws/render', () => ({
	AvatarModel: { load: async () => ({ addClips: () => 0, dispose() {} }) },
	renderFrame: async () => ({}),
	renderFrames: async (model, opts) => {
		seen.push(opts.spin);
		return [];
	},
	encodePng: () => Buffer.alloc(0),
	encodeApng: () => Buffer.alloc(0),
	parseClipJson: () => null,
}));
vi.mock('../api/_lib/fetch-model.js', () => ({
	fetchModel: async () => ({ bytes: new Uint8Array([1, 2, 3, 4]) }),
	suppliedModelBytes: (b) => b,
}));
vi.mock('../api/_lib/pose-runtime.js', () => ({ thumbnailPoseClip: () => null }));

const { renderGlbFramesCpu } = await import('../api/_lib/render-cpu.js');

describe('renderGlbFramesCpu spin', () => {
	it('floors a clip-less render at a full turn by default', async () => {
		await renderGlbFramesCpu({ glbUrl: 'https://example.com/a.glb', frames: 12, spin: 36 });
		expect(seen.at(-1)).toBe(360);
	});
	it('passes the exact spin through with minSpin 0', async () => {
		await renderGlbFramesCpu({ glbUrl: 'https://example.com/b.glb', frames: 12, spin: 36, minSpin: 0 });
		expect(seen.at(-1)).toBe(36);
	});
});
