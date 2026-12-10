import { describe, it, expect } from 'vitest';
import { RULES, auditSource, scriptLinesOf, compareToBaseline } from '../scripts/audit-3d-drift.mjs';

const rulesOf = (rel, text) => auditSource(rel, text).map((f) => f.rule);

describe('auditSource', () => {
	it('flags a renderer built outside the guarded factory', () => {
		const src = "const renderer = new THREE.WebGLRenderer({ antialias: true });\nrenderer.setPixelRatio(Math.min(devicePixelRatio, 2));";
		expect(rulesOf('src/a.js', src)).toEqual(['unguarded-renderer']);
		expect(rulesOf('src/a.js', src.replace('new THREE.WebGLRenderer', 'createRenderer'))).toEqual([]);
	});

	it('lets the factories construct, and does not ask them for a pixel ratio', () => {
		expect(rulesOf('src/webgl-support.js', 'export function createRenderer(options) {\n\treturn new WebGLRenderer(options);\n}')).toEqual([]);
		expect(rulesOf('src/renderer-factory.js', 'export async function createAutoRenderer(options) {\n\treturn createWebGLRenderer(options);\n}')).toEqual([]);
	});

	it('flags an uncapped pixel ratio and accepts a capped one', () => {
		const lead = 'const renderer = createRenderer();\n';
		expect(rulesOf('src/a.js', `${lead}renderer.setPixelRatio(window.devicePixelRatio);`)).toEqual(['pixel-ratio']);
		expect(rulesOf('src/a.js', `${lead}renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));`)).toEqual([]);
		expect(rulesOf('src/a.js', `${lead}renderer.setPixelRatio(cappedPixelRatio());`)).toEqual([]);
	});

	it('flags a renderer that never sets a pixel ratio, unless a pipeline sets it', () => {
		expect(rulesOf('src/a.js', 'const renderer = createRenderer();')).toEqual(['pixel-ratio']);
		expect(rulesOf('src/a.js', 'const renderer = createRenderer();\napplyStudioLook(renderer, scene);')).toEqual([]);
		expect(rulesOf('src/a.js', 'const renderer = createRenderer();\napplyCinematicDefaults(renderer);')).toEqual([]);
	});

	it('flags literal exposure, lens, damping and near-black stage values', () => {
		expect(rulesOf('src/a.js', 'renderer.toneMappingExposure = 1.05;')).toEqual(['exposure']);
		expect(rulesOf('src/a.js', 'applyCinematicDefaults(renderer, { exposure: 0.92 });\nconst renderer = createRenderer();')).toEqual(['exposure']);
		expect(rulesOf('src/a.js', 'const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);')).toEqual(['lens']);
		expect(rulesOf('src/a.js', 'controls.dampingFactor = 0.06;')).toEqual(['damping']);
		expect(rulesOf('src/a.js', 'renderer.setClearColor(0x0b0d13, 1);')).toEqual(['stage']);
		expect(rulesOf('src/a.js', "scene.background = new THREE.Color('#05060a');")).toEqual(['stage']);
	});

	it('accepts the named values', () => {
		const src = [
			'renderer.toneMappingExposure = EXPOSURE.stage;',
			'const camera = new THREE.PerspectiveCamera(LENS.portrait, 1, 0.1, 100);',
			'controls.dampingFactor = ORBIT.dampingFactor;',
			'renderer.setClearColor(STAGE.base, 1);',
			'scene.background = new THREE.Color(STAGE.deep);',
		].join('\n');
		expect(rulesOf('src/a.js', src)).toEqual([]);
	});

	it('leaves colours that are not a stage alone: bright, or fully transparent', () => {
		expect(rulesOf('src/a.js', 'renderer.setClearColor(0x87ceeb, 1);')).toEqual([]);
		expect(rulesOf('src/a.js', 'renderer.setClearColor(0x000000, 0);')).toEqual([]);
	});

	it('flags a turntable in a file that never consults reduced motion', () => {
		expect(rulesOf('src/a.js', 'controls.autoRotate = true;')).toEqual(['idle-motion']);
		expect(rulesOf('src/a.js', 'controls.autoRotate = idleMotionAllowed();')).toEqual([]);
		expect(rulesOf('src/a.js', "const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;\ncontrols.autoRotate = true;")).toEqual([]);
	});

	it('excuses a deliberate value that says why, on the line or the line above', () => {
		expect(rulesOf('src/a.js', 'renderer.toneMappingExposure = 0.92; // 3d-ok: daylit campus, the sun is the key')).toEqual([]);
		expect(rulesOf('src/a.js', '// 3d-ok: neon club grade\nrenderer.toneMappingExposure = 1.3;')).toEqual([]);
	});

	it('does not excuse a note with no reason', () => {
		expect(rulesOf('src/a.js', 'renderer.toneMappingExposure = 0.92; // 3d-ok:')).toEqual(['exposure']);
	});

	it('ignores values that only appear in comments', () => {
		expect(rulesOf('src/a.js', '// was: renderer.toneMappingExposure = 1.05;\n/* controls.dampingFactor = 0.06; */\nconst x = renderer.toneMappingExposure;')).toEqual([]);
	});

	it('keeps reading after a line comment that mentions a path ending in /*', () => {
		const src = '// Reads /api/twin/:id/*; this page only draws it.\nrenderer.toneMappingExposure = 1.3;\nconst renderer = new WebGLRenderer();\nrenderer.setPixelRatio(1);';
		expect(rulesOf('src/a.js', src)).toEqual(['exposure', 'unguarded-renderer']);
	});

	it('does not take a comment opener inside a string or a regex for a comment', () => {
		expect(rulesOf('src/a.js', "const files = glob('src/**/*.js');\nrenderer.toneMappingExposure = 1.3;")).toEqual(['exposure']);
		expect(rulesOf('src/a.js', 'const bare = text.replace(/\\/\\*.*$/, "");\nrenderer.toneMappingExposure = 1.3;')).toEqual(['exposure']);
		expect(rulesOf('src/a.js', "const docs = 'https://three.ws/docs'; renderer.toneMappingExposure = 1.3;")).toEqual(['exposure']);
	});

	it('still hides a value inside a block comment that runs over several lines', () => {
		const src = '/*\n * renderer.toneMappingExposure = 1.3;\n */\nconst x = renderer.toneMappingExposure;';
		expect(rulesOf('src/a.js', src)).toEqual([]);
	});

	it('reads a script block that is not JavaScript without losing the comment rules', () => {
		const html = '<script type="x-shader/x-fragment">\n@group(0) @binding(0) var<uniform> u: f32; // see shaders/*\n</script>\n<script type="module">\n// was: controls.dampingFactor = 0.06;\ncontrols.dampingFactor = 0.06;\n</script>';
		expect(auditSource('pages/a.html', html)).toEqual([{ rule: 'damping', line: 6, text: 'controls.dampingFactor = 0.06;' }]);
	});

	it('holds a static public page to the ladder values, since it cannot import the names', () => {
		const onLadder = 'const renderer = new THREE.WebGLRenderer();\nrenderer.setPixelRatio(Math.min(devicePixelRatio, 2));\nrenderer.toneMappingExposure = 1.1;\nconst camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);\ncontrols.dampingFactor = 0.08;\nrenderer.setClearColor(0x0a0a0a, 1);';
		expect(rulesOf('public/demo.js', onLadder)).toEqual([]);
		expect(rulesOf('public/demo.js', 'renderer.toneMappingExposure = 1.05;')).toEqual(['exposure']);
		expect(rulesOf('src/demo.js', 'renderer.toneMappingExposure = 1.1;')).toEqual(['exposure']);
	});

	it('reads only the script blocks of an HTML page and keeps real line numbers', () => {
		const html = '<style>\n.x { dampingFactor: 0.06; }\n</style>\n<script type="module">\ncontrols.dampingFactor = 0.06;\n</script>\n<p>controls.dampingFactor = 0.06;</p>';
		expect(auditSource('pages/a.html', html)).toEqual([{ rule: 'damping', line: 5, text: 'controls.dampingFactor = 0.06;' }]);
	});

	it('does not audit the vocabulary file itself', () => {
		expect(rulesOf('src/render/standards.js', 'export const ORBIT = { dampingFactor: 0.08 };')).toEqual([]);
	});
});

describe('scriptLinesOf', () => {
	it('blanks everything outside script tags, line for line', () => {
		expect(scriptLinesOf('<p>a</p>\n<script>one();\ntwo();</script><p>b</p>\n<p>c</p>')).toEqual(['', 'one();', 'two();', '']);
	});
	it('handles a script that opens and closes on one line', () => {
		expect(scriptLinesOf('<div><script>x = 1;</script></div>')).toEqual(['x = 1;']);
	});
});

describe('compareToBaseline', () => {
	const run = (rules) => ({ rules: { ...Object.fromEntries(RULES.map((r) => [r, 0])), ...rules } });

	it('passes when nothing moved', () => {
		expect(compareToBaseline(run({ lens: 3 }), run({ lens: 3 }))).toEqual({ worse: [], better: false });
	});
	it('reports the rule that got worse', () => {
		expect(compareToBaseline(run({ lens: 4 }), run({ lens: 3 })).worse).toEqual([{ rule: 'lens', now: 4, was: 3 }]);
	});
	it('does not let one rule improving pay for another getting worse', () => {
		const { worse, better } = compareToBaseline(run({ lens: 1, stage: 2 }), run({ lens: 3, stage: 1 }));
		expect(worse).toEqual([{ rule: 'stage', now: 2, was: 1 }]);
		expect(better).toBe(true);
	});
	it('treats a rule missing from an old baseline as zero', () => {
		expect(compareToBaseline(run({ damping: 1 }), { rules: {} }).worse).toEqual([{ rule: 'damping', now: 1, was: 0 }]);
	});
});
