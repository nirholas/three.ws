// Copy into a three.ws checkout's tests/ folder to run (it is not part of
// three.ws). Renders the grok-bot-3d-studio demo and
// listing assets through the teams studio's own output code (makePosters,
// makeTurntable, the CPU renderer, ffmpeg) and the rig_and_animate bake
// (applyPresetsToModel with a library clip). Object storage is swapped for a
// local folder; everything else is the shipped code path.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, vi } from 'vitest';

const OUT = process.env.DEMO_OUT || '/tmp/claude-1000/demo-out';
mkdirSync(OUT, { recursive: true });

vi.mock('../api/_lib/r2.js', async () => {
	const fs = await import('node:fs');
	const path = await import('node:path');
	const dir = process.env.DEMO_OUT || '/tmp/claude-1000/demo-out';
	return {
		objectStorageConfigured: () => true,
		headObject: async () => null,
		publicUrl: (key) => path.join(dir, 'store', key),
		putObject: async ({ key, body }) => {
			const p = path.join(dir, 'store', key);
			fs.mkdirSync(path.dirname(p), { recursive: true });
			fs.writeFileSync(p, body);
			return { key };
		},
	};
});

const CHAIR = 'https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/objects/polyhaven/glb/ArmChair_01.glb';
const LOD2 = 'https://three.ws/cdn/forge/optimized/e035e79089434bb74301b04b7f80229e8d68a637.glb';
const AVATAR = 'https://three.ws/avatars/default.glb';
const log = (...a) => console.log('[demo]', ...a);

describe('demo render', () => {
	it('posters, turntable, LOD render, rigged wave', async () => {
		const { makePosters, makeTurntable } = await import('../api/_mcp-studio/teams/outputs.js');
		const { renderGlbToPngCpu } = await import('../api/_lib/render-cpu.js');
		let t = Date.now();
		if (!process.env.DEMO_WAVE_ONLY) {
		const posters = process.env.DEMO_SKIP_POSTERS ? [] : await makePosters({ ws: 'demo', glbUrl: CHAIR, formats: ['slack', 'instagram_square', 'story', 'product_page'] });
		log('posters', Date.now() - t, 'ms', JSON.stringify(posters.map((p) => [p.format, p.width, p.height, p.url])));
		t = Date.now();
		const lod = process.env.DEMO_SKIP_POSTERS ? Buffer.alloc(0) : await renderGlbToPngCpu({ glbUrl: LOD2, width: 1080, height: 1080, background: '#f2f2f4', maxBytes: 60e6, supersample: 2 });
		if (lod.length) writeFileSync(join(OUT, 'chair-lod2.png'), lod);
		log('lod2 render', Date.now() - t, 'ms');
		t = Date.now();
		const tt = await makeTurntable({ ws: 'demo', glbUrl: CHAIR, aspect: 'square', seconds: 5 });
		log('turntable', Date.now() - t, 'ms', JSON.stringify(tt));
		if (process.env.DEMO_TT_ONLY) return;
		t = Date.now();
		const { applyPresetsToModel, loadClipJSON, loadManifest } = await import('../api/_mcp/tools/animations.js');
		const { fetchModel } = await import('../api/_lib/fetch-model.js');
		const lib = await loadManifest('https://three.ws');
		const def = lib.find((d) => d.name === 'wave');
		const fetched = await fetchModel(AVATAR, { maxBytes: 60e6 });
		const bytes = fetched?.bytes || fetched?.buffer || fetched;
		const clipJSON = await loadClipJSON('https://three.ws', def);
		const r = await applyPresetsToModel({ bytes: new Uint8Array(bytes), url: AVATAR, filename: 'model.glb', presets: [{ def, clipJSON }], format: 'glb' });
		const sc = r.structuredContent || {};
		const baked = Buffer.from(sc.glb_base64, 'base64');
		writeFileSync(join(OUT, 'avatar-wave.glb'), baked);
		log('rig bake', Date.now() - t, 'ms', `${sc.bones_matched}/${sc.bones_total} bones`, baked.length, 'bytes', 'library', lib.length);
		}
		t = Date.now();
		const { readFileSync: rf, mkdirSync: mk } = await import('node:fs');
		let baked2 = rf(join(OUT, 'avatar-wave.glb'));
		if (process.env.DEMO_MOTION) {
			const { applyPresetsToModel: apply2, loadClipJSON: clip2, loadManifest: man2 } = await import('../api/_mcp/tools/animations.js');
			const { fetchModel: fm2 } = await import('../api/_lib/fetch-model.js');
			const lib2 = await man2('https://three.ws');
			const def2 = lib2.find((d) => d.name === process.env.DEMO_MOTION);
			const got = await fm2(AVATAR, { maxBytes: 60e6 });
			const r2 = await apply2({ bytes: new Uint8Array(got.bytes || got), url: AVATAR, filename: 'model.glb', presets: [{ def: def2, clipJSON: await clip2('https://three.ws', def2) }], format: 'glb' });
			baked2 = Buffer.from(r2.structuredContent.glb_base64, 'base64');
			writeFileSync(join(OUT, `avatar-${process.env.DEMO_MOTION}.glb`), baked2);
			log('bake', process.env.DEMO_MOTION, `${r2.structuredContent.bones_matched}/${r2.structuredContent.bones_total}`, Date.now() - t, 'ms');
		}
		const { renderGlbToPngCpu: still } = await import('../api/_lib/render-cpu.js');
		const FR = join(OUT, `${process.env.DEMO_MOTION || 'wave'}-frames`);
		mk(FR, { recursive: true });
		for (let i = 0; i < 72; i += 1) {
			const png = await still({ glbBytes: new Uint8Array(baked2), width: 600, height: 600, background: '#f2f2f4', supersample: 1, clip: 0, time: i / 24, yaw: 20 });
			writeFileSync(join(FR, `f${String(i).padStart(3, '0')}.png`), png);
		}
		log('wave frames', Date.now() - t, 'ms');
		if (!process.env.DEMO_WAVE_ONLY) writeFileSync(join(OUT, 'summary.json'), JSON.stringify({ posters, turntable: tt, motion: { name: 'wave', bones_matched: sc.bones_matched, bones_total: sc.bones_total, bytes: baked.length, library: lib.length } }, null, 2));
	}, 7_200_000);
});
