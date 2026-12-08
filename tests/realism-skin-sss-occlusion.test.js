// SkinSSSPass (src/shared/realism/skin-sss.js) treats a pixel as skin when the
// skin-only mask render is the nearest surface there: the mask's depth must match
// the scene depth. That match used the same tolerance as the blur's
// depth-discontinuity test, 0.4% of the model's size (8 mm on a 2 m figure), so
// hair and glasses frames lying a few millimetres over the face and scalp passed
// as skin and were blurred. On a Tesla T4 the off/sss pixel diff of the default
// avatar lit up the whole hair cap and the glasses. These tests pin the identity
// test to a tolerance that rejects a surface 2 mm in front of the skin, while the
// blur keeps its wider continuity tolerance across gentle skin curvature.

import { describe, it, expect } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { SkinSSSPass } from '../src/shared/realism/skin-sss.js';
import { createSssUniforms, syncSssUniforms } from '../src/shared/realism/skin-sss-tsl.js';

function syncedPass(contentSize) {
	const pass = new SkinSSSPass(new Scene(), new PerspectiveCamera(35, 1.5, 0.05, 100));
	pass.setContentSize(contentSize);
	pass.initialize(null, false, undefined);
	pass._syncUniforms(pass._blurH);
	pass._syncUniforms(pass._blurV);
	return pass;
}

describe('SkinSSSPass skin identity test', () => {
	it('rejects hair or a glasses frame 2 mm in front of the skin on a 2 m figure', () => {
		const pass = syncedPass(2);
		for (const m of [pass._blurH, pass._blurV]) {
			expect(m.uniforms.skinTol.value).toBeGreaterThan(0);
			expect(m.uniforms.skinTol.value).toBeLessThan(0.002);
		}
		pass.dispose();
	});

	it('scales the identity tolerance with the model and keeps it tighter than the blur continuity test', () => {
		const small = syncedPass(0.5);
		const big = syncedPass(4);
		expect(big._blurH.uniforms.skinTol.value).toBeCloseTo(small._blurH.uniforms.skinTol.value * 8, 10);
		for (const pass of [small, big]) {
			const u = pass._blurH.uniforms;
			expect(u.skinTol.value).toBeLessThan(u.depthTol.value);
			pass.dispose();
		}
	});

	it('compares the mask depth with the scene depth under the identity tolerance', () => {
		const pass = syncedPass(2);
		const frag = pass._blurH.fragmentShader;
		expect(frag).toMatch(/uniform float skinTol;/);
		expect(frag).toMatch(/abs\(lin\(texture2D\(tMaskDepth, uv\)\.r\) - z\) < skinTol/);
		pass.dispose();
	});
});

describe('WebGPU skin identity test', () => {
	it('uses the same tight identity tolerance as WebGL2 and keeps the wider continuity tolerance', () => {
		const camera = new PerspectiveCamera(35, 1.5, 0.05, 100);
		camera.updateProjectionMatrix();
		const u = createSssUniforms();
		syncSssUniforms(u, camera, 2);
		const gl = syncedPass(2);
		expect(u.skinTol.value).toBeCloseTo(gl._blurH.uniforms.skinTol.value, 12);
		expect(u.skinTol.value).toBeLessThan(0.002);
		expect(u.depthTol.value).toBeCloseTo(gl._blurH.uniforms.depthTol.value, 12);
		gl.dispose();
	});
});
