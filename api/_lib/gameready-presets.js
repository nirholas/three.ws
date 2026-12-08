// Game-ready engine presets: the conventions each engine reads differently,
// and the names a package uses in that engine's style.
//
// Pure data and string functions with no imports, so the Forge page
// (src/forge-gameready.js) reads the same presets the packager
// (api/_lib/gameready-package.js) builds from, and the page can only promise
// what a package holds. tests/api/gameready-presets.test.js pins that.

/**
 * The conventions each engine preset sets. Everything an engine reads
 * differently is here, and every field is checked by
 * tests/api/gameready-package.test.js.
 *
 * up / front are the axis system of the file the engine imports, written the
 * way the file declares it: for the FBX presets, the UpAxis and FrontAxis the
 * Blender bridge writes into GlobalSettings (workers/remesh/blender_fbx.py,
 * measured on tests/fixtures/gameready), which verifyFbx reads back; for the
 * GLB presets, the glTF convention (+Y up, the asset's front facing +Z). units
 * is how that file maps to metres. lodRatios are the triangle ratios of each level of
 * detail relative to LOD0; lodLayout says how they are delivered. collision is
 * the convex hull convention. packing is the metal/roughness texture layout the
 * engine's standard material wants.
 */
export const ENGINE_PRESETS = Object.freeze({
	unity: Object.freeze({
		id: 'unity',
		label: 'Unity',
		mainFormat: 'fbx',
		fbxEngine: 'unity',
		up: '+Y',
		front: '+Z',
		units: 'cm',
		nameCase: 'pascal',
		prefix: { static: '', rigged: '', material: '', texture: '' },
		lodRatios: Object.freeze([1, 0.5, 0.25]),
		lodLayout: 'lod-group',
		collision: 'collider-node',
		packing: 'metallic-smoothness',
	}),
	unreal: Object.freeze({
		id: 'unreal',
		label: 'Unreal Engine',
		mainFormat: 'fbx',
		fbxEngine: 'unreal',
		up: '+Z',
		front: '-Y',
		units: 'cm',
		nameCase: 'pascal',
		prefix: { static: 'SM_', rigged: 'SK_', material: 'M_', texture: 'T_' },
		lodRatios: Object.freeze([1]),
		lodLayout: 'engine-generated',
		collision: 'ucx',
		packing: 'orm',
	}),
	godot: Object.freeze({
		id: 'godot',
		label: 'Godot',
		mainFormat: 'glb',
		fbxEngine: null,
		up: '+Y',
		front: '+Z',
		units: 'm',
		nameCase: 'snake',
		prefix: { static: '', rigged: '', material: '', texture: '' },
		lodRatios: Object.freeze([1]),
		lodLayout: 'engine-generated',
		collision: 'godot-convcolonly',
		packing: 'gltf',
	}),
	gltf: Object.freeze({
		id: 'gltf',
		label: 'glTF (web, three.js, Babylon)',
		mainFormat: 'glb',
		fbxEngine: null,
		up: '+Y',
		front: '+Z',
		units: 'm',
		nameCase: 'snake',
		prefix: { static: '', rigged: '', material: '', texture: '' },
		lodRatios: Object.freeze([1, 0.5, 0.25]),
		lodLayout: 'separate-files',
		collision: 'none',
		packing: 'gltf',
	}),
});

export const ENGINE_IDS = Object.freeze(Object.keys(ENGINE_PRESETS));
export const DEFAULT_ENGINE = 'unity';

export function presetFor(engine) {
	return ENGINE_PRESETS[engine] || null;
}

// ── Names ───────────────────────────────────────────────────────────────────

function words(label) {
	const ascii = String(label ?? '')
		.normalize('NFKD')
		.replace(/[^\x20-\x7e]/g, '');
	return ascii.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 6);
}

/**
 * The asset's base name in the preset's case: PascalCase for Unity and Unreal
 * (the convention both engines' own sample content uses), snake_case for
 * Godot and the web. Always starts with a letter and stays short enough for
 * every engine's asset browser.
 */
export function assetBaseName(label, engine) {
	const preset = presetFor(engine) || ENGINE_PRESETS[DEFAULT_ENGINE];
	let parts = words(label);
	if (!parts.length) parts = ['model'];
	let name = preset.nameCase === 'snake'
		? parts.map((w) => w.toLowerCase()).join('_')
		: parts.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('');
	if (/^[0-9]/.test(name)) name = (preset.nameCase === 'snake' ? 'model_' : 'Model') + name;
	return name.slice(0, 40);
}

/** Every name a package uses, derived from one base name and the preset. */
export function assetNames(base, engine, { rigged = false } = {}) {
	const preset = presetFor(engine) || ENGINE_PRESETS[DEFAULT_ENGINE];
	const snake = preset.nameCase === 'snake';
	const root = `${rigged ? preset.prefix.rigged : preset.prefix.static}${base}`;
	const sep = '_';
	const slot = (s) => (snake ? s.toLowerCase() : s);
	return {
		root,
		lod: (i) => (preset.lodLayout === 'lod-group' && !rigged ? `${root}${sep}LOD${i}` : root),
		lodFile: (i) => (i === 0 ? `${root}.glb` : `${root}${sep}${slot('LOD')}${i}.glb`),
		material: (i, count) => {
			const m = snake ? `${base}_mat` : `${preset.prefix.material}${base}${preset.prefix.material ? '' : '_Mat'}`;
			return count > 1 && i > 0 ? `${m}${sep}${i + 1}` : m;
		},
		texture: (slotName, materialIndex = 0) => {
			const owner = materialIndex > 0 ? `${base}${sep}${materialIndex + 1}` : base;
			return `${preset.prefix.texture}${owner}${sep}${slot(slotName)}`;
		},
		collider: preset.collision === 'ucx'
			? `UCX_${root}_00`
			: preset.collision === 'godot-convcolonly'
				? `${root}-convcolonly`
				: preset.collision === 'collider-node'
					? `${root}${sep}Collider`
					: null,
		mainFile: `${root}.${preset.mainFormat}`,
		folder: `${base}_gameready_${preset.id}`,
	};
}

const AXIS_WORD = { '+X': 'X', '+Y': 'Y', '+Z': 'Z' };

function percent(ratio) {
	return `${Math.round(ratio * 100)}%`;
}

/**
 * What a package for one engine holds, in short lines for the page, derived
 * from the preset fields so the page and the package cannot disagree.
 * Placeholder names use <Name> (Pascal presets) or <name> (snake presets).
 *
 * @param {string} engine
 * @returns {{ id:string, label:string, file:string, lines:string[] }|null}
 */
export function presetSummary(engine) {
	const preset = presetFor(engine);
	if (!preset) return null;
	const file = preset.mainFormat.toUpperCase();
	const forward = AXIS_WORD[preset.front];
	const axes = [`${AXIS_WORD[preset.up]} up`, forward ? `${forward} forward` : null].filter(Boolean).join(', ');
	const scale = preset.mainFormat === 'fbx' ? 'real-world size' : 'metres';
	const placeholder = preset.nameCase === 'snake' ? '<name>' : '<Name>';
	const names = assetNames(placeholder, engine);
	const lods = preset.lodRatios.map(percent).join(', ');
	const lodLine = {
		'lod-group': `${preset.lodRatios.length} levels of detail (${lods}) named for a LOD Group`,
		'separate-files': `${preset.lodRatios.length} levels of detail (${lods}) as separate GLB files`,
		'engine-generated': preset.id === 'unreal'
			? 'One mesh: Unreal builds the levels of detail (or use Nanite)'
			: `One mesh: ${preset.label} builds the levels of detail on import`,
	}[preset.lodLayout];
	const collisionLine = {
		'collider-node': `Convex collider mesh (${names.collider})`,
		ucx: `Convex collision (${names.collider})`,
		'godot-convcolonly': `Convex collision (${names.collider})`,
		none: 'No collision mesh: add one in your physics engine',
	}[preset.collision];
	const packingLine = {
		'metallic-smoothness': 'Metallic/smoothness map when the source has a metal/roughness texture',
		orm: 'ORM packed map when the source has a metal/roughness texture',
		gltf: 'glTF metal/roughness material',
	}[preset.packing];
	return { id: preset.id, label: preset.label, file, lines: [`${file}, ${axes}, ${scale}`, lodLine, collisionLine, packingLine] };
}
