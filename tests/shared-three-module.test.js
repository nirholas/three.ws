// src/shared/shared-three-module.js loads a CDN ES module that imports `three`
// so it runs against the embed's own bundled three instead of a second copy.
// The import() of a blob: URL only exists in a browser, so these pin the two
// pure halves: the specifier rewrite and the generated binding module.

import { describe, expect, it } from 'vitest';
import { bindingModuleSource, rewriteBareImports } from '../src/shared/shared-three-module.js';

describe('rewriteBareImports', () => {
	const map = { three: 'blob:three', 'three/addons/postprocessing/Pass.js': 'blob:pass' };

	it('points every mapped static import at its replacement URL', () => {
		const src = [
			'import * as THREE from "three";',
			"import { Color, Vector3 } from 'three';",
			'import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";',
			'export const x = 1;',
		].join('\n');
		expect(rewriteBareImports(src, map)).toBe(
			[
				'import * as THREE from "blob:three";',
				"import { Color, Vector3 } from 'blob:three';",
				'import { FullScreenQuad } from "blob:pass";',
				'export const x = 1;',
			].join('\n'),
		);
	});

	it('leaves relative and absolute URLs alone', () => {
		const src = 'import a from "./a.js";\nimport b from "https://cdn.example/b.js";';
		expect(rewriteBareImports(src, map)).toBe(src);
	});

	// A bare specifier nothing maps would fail in the browser with a resolution
	// error that names neither the package nor the fix; fail here instead.
	it('throws on a bare import it has no binding for', () => {
		expect(() => rewriteBareImports('import { X } from "three/addons/loaders/New.js";', map)).toThrow(
			/three\/addons\/loaders\/New\.js/,
		);
	});
});

describe('bindingModuleSource', () => {
	it('re-exports every identifier-shaped name from the global binding table', () => {
		const out = bindingModuleSource('__k', 'three', ['Color', 'Vector3', 'default', 'not-valid', '$ok']);
		expect(out).toBe(
			'const m = globalThis["__k"]["three"];\nexport const Color = m.Color;\nexport const Vector3 = m.Vector3;\nexport const $ok = m.$ok;\n',
		);
	});
});
