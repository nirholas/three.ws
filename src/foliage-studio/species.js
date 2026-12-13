// The species catalog and the parameter schema the editor renders as
// controls. A species is { id, name, category, kind, params }; a plant in the
// library is a species' params after the user has edited them, plus a seed.

import { LEAF_PROFILES } from './leaf-shapes.js';
import { BARK_TYPES } from './textures.js';

export const KINDS = Object.freeze(['model', 'tree', 'bush', 'palm', 'grass', 'flower', 'fern', 'mushroom', 'cactus', 'succulent', 'rock']);

export const CATEGORIES = Object.freeze([
	{ id: 'broadleaf', label: 'Broadleaf trees' },
	{ id: 'conifer', label: 'Conifers' },
	{ id: 'tropical', label: 'Palms' },
	{ id: 'shrub', label: 'Shrubs' },
	{ id: 'grass', label: 'Grasses and grain' },
	{ id: 'flower', label: 'Flowers' },
	{ id: 'fern', label: 'Ferns' },
	{ id: 'fungi', label: 'Fungi' },
	{ id: 'desert', label: 'Desert' },
	{ id: 'rock', label: 'Rocks' },
]);

const opts = (list) => list.map((x) => (typeof x === 'string' ? { id: x, label: x[0].toUpperCase() + x.slice(1) } : x));
const PROFILE_OPTS = LEAF_PROFILES;
const PETAL_OPTS = LEAF_PROFILES.filter((p) => p.id.startsWith('petal') || ['round', 'heart', 'ovate', 'elliptic'].includes(p.id));
const LAYOUTS = opts(['twig', 'cluster', 'needles', 'spray', 'single', 'none']);
const SHAPES = opts(['spherical', 'conical', 'hemispherical', 'cylindrical', 'tapered', 'flame', 'inverse', 'umbrella']);

const r = (key, label, min, max, step, group) => ({ key, label, type: 'range', min, max, step, group });
const c = (key, label, group) => ({ key, label, type: 'color', group });
const s = (key, label, options, group) => ({ key, label, type: 'select', options, group });
const b = (key, label, group) => ({ key, label, type: 'bool', group });

const TREE_SCHEMA = [
	r('height', 'Height (m)', 0.5, 40, 0.1, 'Shape'),
	r('trunkRadius', 'Trunk radius (m)', 0.01, 1.6, 0.01, 'Shape'),
	r('trunkTaper', 'Trunk taper', 0.05, 0.9, 0.01, 'Shape'),
	r('flare', 'Root flare', 0, 1.5, 0.05, 'Shape'),
	r('lean', 'Lean (deg)', -35, 35, 1, 'Shape'),
	r('stems', 'Stems', 1, 12, 1, 'Shape'),
	r('stemSpread', 'Stem spread (deg)', 0, 70, 1, 'Shape'),
	s('shape', 'Crown shape', SHAPES, 'Shape'),
	r('crownBase', 'Crown starts at', 0, 0.9, 0.01, 'Shape'),
	r('gnarl', 'Gnarl', 0, 1.2, 0.01, 'Shape'),
	r('upward', 'Reach for light', -0.6, 1.2, 0.01, 'Shape'),
	r('droop', 'Droop', 0, 2, 0.01, 'Shape'),
	r('levels', 'Branch levels', 1, 3, 1, 'Branches'),
	r('branches.0', 'Main branches', 1, 90, 1, 'Branches'),
	r('angles.0', 'Main angle (deg)', 5, 120, 1, 'Branches'),
	r('lengths.0', 'Main length', 0.05, 1.2, 0.01, 'Branches'),
	r('branches.1', 'Twigs', 0, 24, 1, 'Branches'),
	r('angles.1', 'Twig angle (deg)', 5, 110, 1, 'Branches'),
	r('lengths.1', 'Twig length', 0.05, 1, 0.01, 'Branches'),
	r('branches.2', 'Fine twigs', 0, 16, 1, 'Branches'),
	r('angles.2', 'Fine angle (deg)', 5, 100, 1, 'Branches'),
	r('lengths.2', 'Fine length', 0.05, 1, 0.01, 'Branches'),
	r('childStart', 'Twigs start at', 0, 0.9, 0.01, 'Branches'),
	s('leafLayout', 'Card layout', LAYOUTS, 'Leaves'),
	s('leafProfile', 'Leaf shape', PROFILE_OPTS, 'Leaves'),
	r('leafCount', 'Leaves per card', 1, 14, 1, 'Leaves'),
	r('leafSize', 'Card size (m)', 0.05, 2.5, 0.01, 'Leaves'),
	r('leafDensity', 'Cards per metre', 0, 40, 0.5, 'Leaves'),
	r('leafStart', 'Leaves start at', 0, 0.95, 0.01, 'Leaves'),
	r('leafUp', 'Leaves face up', -1, 1.5, 0.01, 'Leaves'),
	r('leafLevels', 'Leafy levels', 1, 2, 1, 'Leaves'),
	c('leafColor', 'Leaf colour', 'Leaves'),
	c('stemColor', 'Twig colour', 'Leaves'),
	r('colorVariance', 'Colour variance', 0, 3, 0.05, 'Leaves'),
	r('normalBlend', 'Canopy softness', 0, 1, 0.01, 'Leaves'),
	b('deciduous', 'Drops leaves in winter', 'Leaves'),
	s('barkType', 'Bark', BARK_TYPES, 'Bark'),
	c('barkColor', 'Bark colour', 'Bark'),
	r('flex', 'Flexibility', 0, 3, 0.05, 'Wind'),
];

const PALM_SCHEMA = [
	r('height', 'Height (m)', 1, 30, 0.1, 'Trunk'),
	r('trunkRadius', 'Trunk radius (m)', 0.05, 0.8, 0.01, 'Trunk'),
	r('trunkTaper', 'Trunk taper', 0.2, 1, 0.01, 'Trunk'),
	r('flare', 'Root flare', 0, 1.5, 0.05, 'Trunk'),
	r('lean', 'Lean (deg)', -35, 35, 1, 'Trunk'),
	r('gnarl', 'Curve', 0, 1, 0.01, 'Trunk'),
	s('barkType', 'Bark', BARK_TYPES, 'Trunk'),
	c('barkColor', 'Bark colour', 'Trunk'),
	r('fronds', 'Fronds', 4, 32, 1, 'Fronds'),
	r('frondLength', 'Frond length (m)', 0.5, 8, 0.05, 'Fronds'),
	r('frondWidth', 'Frond width (m)', 0.2, 3, 0.05, 'Fronds'),
	r('frondRise', 'Frond rise', 0, 2, 0.01, 'Fronds'),
	r('frondDroop', 'Frond droop', 0, 2, 0.01, 'Fronds'),
	c('leafColor', 'Frond colour', 'Fronds'),
	r('flex', 'Flexibility', 0, 3, 0.05, 'Wind'),
];

const GRASS_SCHEMA = [
	r('height', 'Height (m)', 0.05, 3, 0.01, 'Blades'),
	r('blades', 'Blades', 3, 120, 1, 'Blades'),
	r('spread', 'Tuft radius (m)', 0.01, 0.6, 0.01, 'Blades'),
	r('splay', 'Splay', 0, 2.5, 0.01, 'Blades'),
	r('bend', 'Bend', 0, 1.2, 0.01, 'Blades'),
	r('bladeWidth', 'Blade width (m)', 0.002, 0.06, 0.001, 'Blades'),
	c('leafColor', 'Base colour', 'Blades'),
	c('tipColor', 'Tip colour', 'Blades'),
	b('grainHeads', 'Seed heads', 'Heads'),
	r('headChance', 'Heads per blade', 0, 1, 0.01, 'Heads'),
	r('headLength', 'Head length (m)', 0.01, 0.4, 0.005, 'Heads'),
	r('headRadius', 'Head radius (m)', 0.002, 0.04, 0.001, 'Heads'),
	c('headColor', 'Head colour', 'Heads'),
	r('flex', 'Flexibility', 0, 3, 0.05, 'Wind'),
];

const FLOWER_SCHEMA = [
	r('height', 'Stem height (m)', 0.05, 2.5, 0.01, 'Stem'),
	r('heads', 'Stems', 1, 12, 1, 'Stem'),
	r('nod', 'Nod', 0, 1, 0.01, 'Stem'),
	r('stemRadius', 'Stem radius (m)', 0.001, 0.02, 0.0005, 'Stem'),
	r('stemLeaves', 'Leaves', 0, 10, 1, 'Stem'),
	r('leafSize', 'Leaf size (m)', 0.02, 0.5, 0.005, 'Stem'),
	s('leafProfile', 'Leaf shape', PROFILE_OPTS, 'Stem'),
	c('leafColor', 'Leaf colour', 'Stem'),
	s('form', 'Bloom form', opts(['radial', 'spike']), 'Bloom'),
	r('petals', 'Petals', 3, 40, 1, 'Bloom'),
	r('petalLayers', 'Petal layers', 1, 5, 1, 'Bloom'),
	r('petalLength', 'Petal length (m)', 0.005, 0.25, 0.001, 'Bloom'),
	r('petalWidth', 'Petal width (m)', 0.003, 0.15, 0.001, 'Bloom'),
	r('cup', 'Cup', 0, 1, 0.01, 'Bloom'),
	r('petalDroop', 'Petal droop', -0.5, 1.5, 0.01, 'Bloom'),
	r('florets', 'Florets (spike)', 6, 80, 1, 'Bloom'),
	s('petalProfile', 'Petal shape', PETAL_OPTS, 'Bloom'),
	c('petalColor', 'Petal colour', 'Bloom'),
	c('petalBase', 'Petal base colour', 'Bloom'),
	r('centerSize', 'Centre size (m)', 0, 0.08, 0.001, 'Bloom'),
	r('centerDome', 'Centre dome', 0, 2, 0.01, 'Bloom'),
	c('centerColor', 'Centre colour', 'Bloom'),
];

const FERN_SCHEMA = [
	r('height', 'Height (m)', 0.1, 3, 0.01, 'Fronds'),
	r('fronds', 'Fronds', 3, 40, 1, 'Fronds'),
	r('frondLength', 'Frond length (m)', 0.1, 4, 0.01, 'Fronds'),
	r('frondWidth', 'Frond width (m)', 0.03, 1.5, 0.01, 'Fronds'),
	r('frondRise', 'Rise', 0, 2.5, 0.01, 'Fronds'),
	r('frondDroop', 'Droop', 0, 2.5, 0.01, 'Fronds'),
	r('pinnae', 'Leaflet pairs', 6, 40, 1, 'Fronds'),
	s('leafProfile', 'Leaflet shape', PROFILE_OPTS, 'Fronds'),
	c('leafColor', 'Colour', 'Fronds'),
];

const MUSHROOM_SCHEMA = [
	r('cluster', 'Cluster', 1, 12, 1, 'Cap'),
	s('capShape', 'Cap shape', opts(['convex', 'flat', 'conical', 'bell']), 'Cap'),
	r('capRadius', 'Cap radius (m)', 0.005, 0.4, 0.001, 'Cap'),
	r('capHeight', 'Cap height (m)', 0.003, 0.3, 0.001, 'Cap'),
	c('capColor', 'Cap colour', 'Cap'),
	r('spots', 'Spots', 0, 60, 1, 'Cap'),
	c('spotColor', 'Spot colour', 'Cap'),
	c('gillColor', 'Gill colour', 'Cap'),
	r('stemHeight', 'Stem height (m)', 0.005, 0.5, 0.001, 'Stem'),
	r('stemRadius', 'Stem radius (m)', 0.002, 0.1, 0.001, 'Stem'),
	c('stemColor', 'Stem colour', 'Stem'),
];

const CACTUS_SCHEMA = [
	s('form', 'Form', opts(['saguaro', 'cluster', 'barrel', 'pads']), 'Body'),
	r('height', 'Height (m)', 0.1, 14, 0.05, 'Body'),
	r('radius', 'Radius (m)', 0.03, 1, 0.01, 'Body'),
	r('ribs', 'Ribs', 0, 30, 1, 'Body'),
	r('ribDepth', 'Rib depth', 0, 0.4, 0.01, 'Body'),
	r('arms', 'Arms', 0, 6, 1, 'Body'),
	r('columns', 'Columns', 2, 16, 1, 'Body'),
	r('pads', 'Pads', 1, 20, 1, 'Body'),
	c('barkColor', 'Skin colour', 'Body'),
	c('bloomColor', 'Bloom colour', 'Body'),
];

const SUCCULENT_SCHEMA = [
	r('leafCount', 'Leaves', 5, 80, 1, 'Rosette'),
	r('leafLength', 'Leaf length (m)', 0.02, 2, 0.01, 'Rosette'),
	r('leafWidth', 'Leaf width (m)', 0.005, 0.4, 0.001, 'Rosette'),
	r('outerAngle', 'Outer angle', -0.3, 1.5, 0.01, 'Rosette'),
	r('innerAngle', 'Inner angle', 0.2, 1.6, 0.01, 'Rosette'),
	r('curl', 'Curl', -0.5, 1.5, 0.01, 'Rosette'),
	c('leafColor', 'Colour', 'Rosette'),
	c('tipColor', 'Tip colour', 'Rosette'),
];

const ROCK_SCHEMA = [
	r('height', 'Size (m)', 0.05, 12, 0.05, 'Rock'),
	r('roughness', 'Roughness', 0, 1, 0.01, 'Rock'),
	r('stretch', 'Stretch', 0.5, 3, 0.01, 'Rock'),
	r('squash', 'Height ratio', 0.15, 1.5, 0.01, 'Rock'),
	r('facets', 'Facets', 1, 12, 1, 'Rock'),
	c('rockColor', 'Colour', 'Rock'),
];

const MODEL_SCHEMA = [r('scale', 'Scale', 0.01, 20, 0.01, 'Model')];

export const SCHEMAS = Object.freeze({
	model: MODEL_SCHEMA,
	tree: TREE_SCHEMA,
	bush: TREE_SCHEMA,
	palm: PALM_SCHEMA,
	grass: GRASS_SCHEMA,
	flower: FLOWER_SCHEMA,
	fern: FERN_SCHEMA,
	mushroom: MUSHROOM_SCHEMA,
	cactus: CACTUS_SCHEMA,
	succulent: SUCCULENT_SCHEMA,
	rock: ROCK_SCHEMA,
});

// ── Presets ──────────────────────────────────────────────────────────────────

const AUTUMN_WARM = ['#e0a526', '#d9731f', '#b8401f', '#c9891d'];
const AUTUMN_GOLD = ['#e8c23a', '#d9a521', '#c99a1c'];
const AUTUMN_RED = ['#b8281f', '#cf4422', '#9e1f2a', '#d9661f'];

const tree = (o) => ({
	kind: 'tree',
	height: 12,
	trunkRadius: 0.32,
	trunkTaper: 0.25,
	flare: 0.35,
	lean: 0,
	stems: 1,
	stemSpread: 25,
	shape: 'spherical',
	crownBase: 0.35,
	gnarl: 0.3,
	upward: 0.15,
	droop: 0.1,
	levels: 3,
	branches: [9, 5, 3],
	angles: [55, 45, 40],
	lengths: [0.5, 0.5, 0.45],
	childStart: 0.2,
	leafLayout: 'twig',
	leafProfile: 'ovate',
	leafCount: 7,
	leafSize: 0.55,
	leafDensity: 7,
	leafStart: 0.25,
	leafUp: 0.25,
	leafLevels: 2,
	leafColor: '#4f7a2c',
	stemColor: '#5b4632',
	colorVariance: 1,
	normalBlend: 0.75,
	deciduous: true,
	autumn: AUTUMN_WARM,
	barkType: 'furrowed',
	barkColor: '#6a5643',
	flex: 1,
	...o,
});

const conifer = (o) =>
	tree({
		shape: 'conical',
		crownBase: 0.12,
		gnarl: 0.12,
		upward: -0.05,
		droop: 0.35,
		levels: 2,
		branches: [46, 6, 0],
		angles: [95, 50, 40],
		lengths: [0.28, 0.45, 0.4],
		childStart: 0.1,
		leafLayout: 'needles',
		leafProfile: 'needle',
		leafSize: 0.6,
		leafDensity: 6,
		leafStart: 0.1,
		leafUp: 0.1,
		leafLevels: 1,
		leafColor: '#2f5530',
		deciduous: false,
		barkType: 'plated',
		barkColor: '#5d4636',
		trunkTaper: 0.05,
		normalBlend: 0.6,
		...o,
	});

const bush = (o) =>
	tree({
		kind: 'bush',
		height: 1.6,
		trunkRadius: 0.035,
		stems: 7,
		stemSpread: 32,
		crownBase: 0.05,
		levels: 2,
		branches: [7, 4, 0],
		angles: [40, 45, 40],
		lengths: [0.5, 0.45, 0.4],
		leafLayout: 'spray',
		leafProfile: 'elliptic',
		leafCount: 8,
		leafSize: 0.32,
		leafDensity: 14,
		leafStart: 0.1,
		leafLevels: 2,
		barkType: 'smooth',
		barkColor: '#6a5a48',
		flare: 0,
		flex: 1.4,
		...o,
	});

const palm = (o) => ({
	kind: 'palm',
	height: 9,
	trunkRadius: 0.2,
	trunkTaper: 0.65,
	flare: 0.6,
	lean: 8,
	gnarl: 0.25,
	upward: 0.15,
	levels: 0,
	barkType: 'palm',
	barkColor: '#8a7356',
	fronds: 16,
	frondLength: 4,
	frondWidth: 1.4,
	frondRise: 0.7,
	frondDroop: 0.9,
	leafColor: '#4c7a2a',
	stemColor: '#6b6a2c',
	flex: 1,
	...o,
});

const grass = (o) => ({
	kind: 'grass',
	height: 0.45,
	blades: 26,
	spread: 0.1,
	splay: 1,
	bend: 0.35,
	bladeWidth: 0.012,
	leafColor: '#4e8a34',
	tipColor: '#9fc463',
	grainHeads: false,
	headChance: 0.5,
	headLength: 0.08,
	headRadius: 0.008,
	headColor: '#c8a95a',
	flex: 1,
	...o,
});

const flower = (o) => ({
	kind: 'flower',
	height: 0.45,
	heads: 1,
	nod: 0.15,
	stemRadius: 0.003,
	stemLeaves: 3,
	leafSize: 0.1,
	leafProfile: 'lanceolate',
	leafColor: '#4c7d32',
	form: 'radial',
	petals: 8,
	petalLayers: 1,
	petalLength: 0.035,
	petalWidth: 0.02,
	cup: 0.2,
	petalDroop: 0.3,
	florets: 28,
	petalProfile: 'petal-round',
	petalColor: '#e8e2d0',
	petalBase: '#e8d79a',
	centerSize: 0.008,
	centerDome: 0.6,
	centerColor: '#d9a520',
	...o,
});

export const SPECIES = Object.freeze([
	// Broadleaf
	{ id: 'oak', name: 'English oak', category: 'broadleaf', params: tree({ height: 14, trunkRadius: 0.5, gnarl: 0.55, shape: 'hemispherical', crownBase: 0.28, branches: [8, 6, 3], angles: [62, 50, 40], lengths: [0.62, 0.5, 0.45], leafProfile: 'oak', leafColor: '#4a6f2a', leafSize: 1.12 }) },
	{ id: 'maple', name: 'Sugar maple', category: 'broadleaf', params: tree({ height: 13, shape: 'spherical', leafProfile: 'maple', leafLayout: 'cluster', leafCount: 5, leafSize: 0.96, leafColor: '#4f7d2a', autumn: AUTUMN_RED, barkType: 'furrowed', barkColor: '#5d5146' }) },
	{ id: 'birch', name: 'Silver birch', category: 'broadleaf', params: tree({ height: 15, trunkRadius: 0.2, trunkTaper: 0.12, shape: 'tapered', crownBase: 0.3, droop: 0.45, branches: [14, 5, 3], angles: [45, 50, 45], lengths: [0.4, 0.55, 0.5], leafProfile: 'birch', leafSize: 0.67, leafDensity: 8, leafColor: '#6b9435', autumn: AUTUMN_GOLD, barkType: 'birch', barkColor: '#e8e4da', flex: 1.4 }) },
	{ id: 'aspen', name: 'Quaking aspen', category: 'broadleaf', params: tree({ height: 16, trunkRadius: 0.2, trunkTaper: 0.12, shape: 'cylindrical', crownBase: 0.45, branches: [12, 4, 2], lengths: [0.3, 0.5, 0.45], leafProfile: 'round', leafLayout: 'cluster', leafCount: 6, leafSize: 0.64, leafColor: '#6f9a3a', autumn: AUTUMN_GOLD, barkType: 'birch', barkColor: '#d9d8c8', flex: 1.6 }) },
	{ id: 'beech', name: 'European beech', category: 'broadleaf', params: tree({ height: 18, trunkRadius: 0.45, gnarl: 0.2, shape: 'spherical', crownBase: 0.25, branches: [10, 5, 3], angles: [48, 50, 40], leafProfile: 'elliptic', leafSize: 0.88, leafColor: '#55802e', autumn: ['#c98a2a', '#b56a24', '#9c5a22'], barkType: 'smooth', barkColor: '#8d8a80' }) },
	{ id: 'willow', name: 'Weeping willow', category: 'broadleaf', params: tree({ height: 11, trunkRadius: 0.45, gnarl: 0.5, shape: 'spherical', crownBase: 0.3, droop: 1.6, upward: -0.1, branches: [8, 8, 4], angles: [55, 30, 25], lengths: [0.55, 0.8, 0.6], leafProfile: 'willow', leafLayout: 'twig', leafCount: 10, leafSize: 0.96, leafDensity: 10, leafUp: -0.8, leafColor: '#7a9c3f', autumn: AUTUMN_GOLD, barkType: 'furrowed', barkColor: '#5e5344', flex: 2 }) },
	{ id: 'cherry', name: 'Cherry blossom', category: 'broadleaf', params: tree({ height: 7, trunkRadius: 0.22, gnarl: 0.6, shape: 'umbrella', crownBase: 0.3, branches: [6, 6, 4], angles: [58, 50, 40], lengths: [0.7, 0.5, 0.45], leafProfile: 'petal-round', leafLayout: 'spray', leafCount: 9, leafSize: 0.72, leafDensity: 9, leafColor: '#f2b8c9', colorVariance: 1.4, deciduous: true, autumn: ['#d97a3a', '#c95a2a'], barkType: 'cherry', barkColor: '#5a3c33' }) },
	{ id: 'elm', name: 'American elm', category: 'broadleaf', params: tree({ height: 20, trunkRadius: 0.45, shape: 'inverse', crownBase: 0.35, upward: 0.35, droop: 0.4, branches: [6, 6, 3], angles: [30, 45, 40], lengths: [0.65, 0.5, 0.45], leafProfile: 'elm', leafSize: 0.8, leafColor: '#4d7a2e', autumn: AUTUMN_GOLD }) },
	{ id: 'acacia', name: 'Umbrella acacia', category: 'broadleaf', params: tree({ height: 8, trunkRadius: 0.25, gnarl: 0.4, lean: 6, shape: 'umbrella', crownBase: 0.45, upward: 0.25, branches: [5, 7, 4], angles: [42, 70, 50], lengths: [0.7, 0.5, 0.45], leafProfile: 'elliptic', leafLayout: 'spray', leafCount: 10, leafSize: 0.8, leafDensity: 9, leafUp: 1.2, leafColor: '#6b8a33', deciduous: false, barkType: 'furrowed', barkColor: '#5d4a3a' }) },
	{ id: 'baobab', name: 'Baobab', category: 'broadleaf', params: tree({ height: 14, trunkRadius: 1.4, trunkTaper: 0.45, flare: 0.25, gnarl: 0.3, shape: 'umbrella', crownBase: 0.62, upward: 0.4, branches: [7, 4, 2], angles: [50, 55, 45], lengths: [0.35, 0.5, 0.45], leafProfile: 'ovate', leafLayout: 'cluster', leafCount: 5, leafSize: 0.8, leafDensity: 5, leafColor: '#5f8a33', barkType: 'smooth', barkColor: '#9a8673' }) },
	{ id: 'apple', name: 'Apple tree', category: 'broadleaf', params: tree({ height: 6, trunkRadius: 0.18, gnarl: 0.55, shape: 'spherical', crownBase: 0.35, branches: [6, 6, 4], angles: [55, 50, 45], lengths: [0.65, 0.5, 0.45], leafProfile: 'ovate', leafSize: 0.67, leafColor: '#4f7a2c', barkType: 'furrowed', barkColor: '#625142' }) },
	{ id: 'ginkgo', name: 'Ginkgo', category: 'broadleaf', params: tree({ height: 15, trunkRadius: 0.3, shape: 'flame', crownBase: 0.25, upward: 0.25, branches: [12, 4, 2], angles: [40, 45, 40], lengths: [0.4, 0.5, 0.4], leafProfile: 'ginkgo', leafLayout: 'cluster', leafCount: 6, leafSize: 0.64, leafColor: '#6a9a35', autumn: ['#f0c832', '#e8b82a'], barkType: 'furrowed', barkColor: '#5f5448' }) },
	{ id: 'snag', name: 'Dead snag', category: 'broadleaf', params: tree({ height: 10, trunkRadius: 0.3, gnarl: 0.8, shape: 'tapered', crownBase: 0.35, branches: [7, 4, 2], angles: [50, 50, 40], lengths: [0.45, 0.45, 0.4], leafLayout: 'none', barkType: 'fibrous', barkColor: '#7d746a' }) },
	// Conifers
	{ id: 'pine', name: 'Scots pine', category: 'conifer', params: conifer({ height: 18, trunkRadius: 0.3, shape: 'spherical', crownBase: 0.6, droop: 0.15, upward: 0.25, branches: [18, 6, 0], angles: [70, 45, 40], lengths: [0.3, 0.5, 0.4], leafSize: 0.55, leafColor: '#3c5f2e', barkType: 'plated', barkColor: '#8a5a3c' }) },
	{ id: 'spruce', name: 'Norway spruce', category: 'conifer', params: conifer({ height: 22, trunkRadius: 0.34, branches: [56, 7, 0], lengths: [0.26, 0.45, 0.4], droop: 0.55, leafColor: '#2a4a2c' }) },
	{ id: 'fir', name: 'Balsam fir', category: 'conifer', params: conifer({ height: 15, trunkRadius: 0.24, branches: [48, 6, 0], lengths: [0.22, 0.45, 0.4], droop: 0.2, angles: [85, 50, 40], leafColor: '#2c5534', barkType: 'smooth', barkColor: '#6e6660' }) },
	{ id: 'cypress', name: 'Italian cypress', category: 'conifer', params: conifer({ height: 14, trunkRadius: 0.2, shape: 'flame', crownBase: 0.05, upward: 0.9, droop: 0, branches: [40, 4, 0], angles: [22, 30, 30], lengths: [0.15, 0.45, 0.4], leafLayout: 'spray', leafProfile: 'elliptic', leafCount: 10, leafSize: 0.5, leafDensity: 9, leafColor: '#2b4a2a', barkType: 'fibrous', barkColor: '#6a5040' }) },
	{ id: 'cedar', name: 'Atlas cedar', category: 'conifer', params: conifer({ height: 18, trunkRadius: 0.4, shape: 'hemispherical', crownBase: 0.2, droop: 0.1, upward: 0.05, branches: [26, 7, 0], angles: [80, 60, 40], lengths: [0.38, 0.5, 0.4], leafLayout: 'needles', leafSize: 0.5, leafColor: '#3f6150', barkType: 'fibrous', barkColor: '#6b5a4c' }) },
	{ id: 'larch', name: 'European larch', category: 'conifer', params: conifer({ height: 17, trunkRadius: 0.26, branches: [36, 5, 0], droop: 0.45, leafColor: '#6e9a3e', deciduous: true, autumn: ['#d9a62a', '#c98e22'], barkType: 'plated', barkColor: '#6e4b3a' }) },
	// Palms
	{ id: 'coconut', name: 'Coconut palm', category: 'tropical', params: palm({ height: 11, lean: 14, frondLength: 4.5, fronds: 18 }) },
	{ id: 'date', name: 'Date palm', category: 'tropical', params: palm({ height: 9, trunkRadius: 0.3, trunkTaper: 0.9, lean: 2, gnarl: 0.08, frondLength: 3.8, frondRise: 1.2, frondDroop: 0.7, fronds: 22, leafColor: '#5d7f3c', barkColor: '#7d6a4d' }) },
	{ id: 'fanpalm', name: 'Fan palm', category: 'tropical', params: palm({ height: 6, trunkRadius: 0.16, lean: 4, frondLength: 1.6, frondWidth: 1.5, frondRise: 1.1, frondDroop: 0.6, fronds: 14, leafColor: '#4f7d3a' }) },
	// Shrubs
	{ id: 'boxwood', name: 'Boxwood', category: 'shrub', params: bush({ height: 1.1, stems: 9, leafColor: '#3d6a2c', leafProfile: 'elliptic', leafSize: 0.28, leafDensity: 18, deciduous: false }) },
	{ id: 'hazel', name: 'Hazel', category: 'shrub', params: bush({ height: 4, trunkRadius: 0.06, stems: 8, stemSpread: 22, upward: 0.3, leafLayout: 'twig', leafProfile: 'birch', leafCount: 6, leafSize: 0.45, leafDensity: 9, leafColor: '#5a8433', autumn: AUTUMN_GOLD, barkType: 'cherry', barkColor: '#6a5040' }) },
	{ id: 'juniper', name: 'Juniper', category: 'shrub', params: bush({ height: 1.4, stems: 10, stemSpread: 50, leafLayout: 'needles', leafSize: 0.35, leafDensity: 16, leafColor: '#3a5c45', deciduous: false, barkType: 'fibrous', barkColor: '#6e5a48' }) },
	{ id: 'rhododendron', name: 'Rhododendron', category: 'shrub', params: bush({ height: 2.2, stems: 6, leafLayout: 'cluster', leafProfile: 'lanceolate', leafCount: 8, leafSize: 0.4, leafColor: '#2f5a2c', deciduous: false }) },
	{ id: 'bramble', name: 'Bramble', category: 'shrub', params: bush({ height: 1.3, stems: 9, stemSpread: 60, droop: 0.9, gnarl: 0.5, leafLayout: 'cluster', leafProfile: 'birch', leafCount: 5, leafSize: 0.3, leafColor: '#3f6a2a', barkType: 'stem', barkColor: '#6a3a3a' }) },
	// Grasses
	{ id: 'meadow-grass', name: 'Meadow grass', category: 'grass', params: grass({}) },
	{ id: 'lawn', name: 'Lawn tuft', category: 'grass', params: grass({ height: 0.12, blades: 30, spread: 0.08, bend: 0.2, bladeWidth: 0.005, leafColor: '#3f7f2e', tipColor: '#7fb04f' }) },
	{ id: 'tall-grass', name: 'Tall grass', category: 'grass', params: grass({ height: 1.1, blades: 34, spread: 0.14, bend: 0.5, bladeWidth: 0.01, leafColor: '#6a8a3c', tipColor: '#c2c27a', grainHeads: true, headChance: 0.25, headLength: 0.12, headRadius: 0.006, headColor: '#b9a56a', flex: 1.3 }) },
	{ id: 'wheat', name: 'Wheat', category: 'grass', params: grass({ height: 0.95, blades: 18, spread: 0.07, splay: 0.4, bend: 0.12, bladeWidth: 0.008, leafColor: '#b39a4a', tipColor: '#e0c873', grainHeads: true, headChance: 0.85, headLength: 0.09, headRadius: 0.011, headColor: '#d9b860' }) },
	{ id: 'barley', name: 'Barley', category: 'grass', params: grass({ height: 0.8, blades: 20, spread: 0.07, splay: 0.5, bend: 0.3, bladeWidth: 0.008, leafColor: '#8fa04f', tipColor: '#d8cf8a', grainHeads: true, headChance: 0.8, headLength: 0.07, headRadius: 0.01, headColor: '#cdbd78' }) },
	{ id: 'reeds', name: 'Cattail reeds', category: 'grass', params: grass({ height: 1.8, blades: 16, spread: 0.12, splay: 0.3, bend: 0.15, bladeWidth: 0.018, leafColor: '#56763a', tipColor: '#9bab5c', grainHeads: true, headChance: 0.3, headLength: 0.22, headRadius: 0.018, headColor: '#5a3d26' }) },
	{ id: 'dune-grass', name: 'Dune grass', category: 'grass', params: grass({ height: 0.7, blades: 28, spread: 0.12, splay: 1.8, bend: 0.6, bladeWidth: 0.006, leafColor: '#8a9a5c', tipColor: '#d3cf9a' }) },
	// Flowers
	{ id: 'poppy', name: 'Red poppy', category: 'flower', params: flower({ height: 0.5, heads: 2, nod: 0.25, petals: 4, petalLength: 0.045, petalWidth: 0.05, cup: 0.55, petalDroop: 0.25, petalProfile: 'petal-broad', petalColor: '#d8261c', petalBase: '#2a1210', centerSize: 0.008, centerDome: 1.2, centerColor: '#2e2a20', leafProfile: 'oak' }) },
	{ id: 'daisy', name: 'Oxeye daisy', category: 'flower', params: flower({ height: 0.4, heads: 3, petals: 22, petalLength: 0.022, petalWidth: 0.006, cup: 0.05, petalDroop: 0.05, petalProfile: 'petal-ray', petalColor: '#f4f1e8', petalBase: '#f0ecd8', centerSize: 0.007, centerDome: 0.5, centerColor: '#e8b81e' }) },
	{ id: 'sunflower', name: 'Sunflower', category: 'flower', params: flower({ height: 1.8, stemRadius: 0.012, stemLeaves: 6, leafSize: 0.25, leafProfile: 'heart', nod: 0.35, petals: 24, petalLayers: 2, petalLength: 0.09, petalWidth: 0.03, cup: 0.1, petalDroop: 0.2, petalProfile: 'petal-pointed', petalColor: '#f2c21a', petalBase: '#d99c12', centerSize: 0.08, centerDome: 0.25, centerColor: '#4a2f1a' }) },
	{ id: 'tulip', name: 'Tulip', category: 'flower', params: flower({ height: 0.4, stemRadius: 0.004, stemLeaves: 2, leafSize: 0.18, leafProfile: 'lanceolate', nod: 0.05, petals: 6, petalLength: 0.06, petalWidth: 0.04, cup: 0.92, petalDroop: -0.2, petalProfile: 'petal-tulip', petalColor: '#e23a5a', petalBase: '#f2d35a', centerSize: 0 }) },
	{ id: 'lavender', name: 'Lavender', category: 'flower', params: flower({ height: 0.5, heads: 9, nod: 0.05, stemRadius: 0.0018, stemLeaves: 2, leafSize: 0.06, leafProfile: 'willow', leafColor: '#7d9a7a', form: 'spike', florets: 34, petalLength: 0.014, petalProfile: 'petal-round', petalColor: '#8c6ad1', petalBase: '#6a4aa8' }) },
	{ id: 'foxglove', name: 'Foxglove', category: 'flower', params: flower({ height: 1.2, heads: 1, stemRadius: 0.006, stemLeaves: 5, leafSize: 0.2, leafProfile: 'elliptic', form: 'spike', florets: 26, petalLength: 0.045, petalProfile: 'petal-tulip', petalColor: '#c45aa8', petalBase: '#f0d0e8' }) },
	{ id: 'cornflower', name: 'Cornflower', category: 'flower', params: flower({ height: 0.55, heads: 4, nod: 0.2, petals: 12, petalLength: 0.018, petalWidth: 0.009, cup: 0.35, petalDroop: 0.1, petalProfile: 'petal-ray', petalColor: '#3a6ad9', petalBase: '#2a3a8a', centerSize: 0.004, centerColor: '#2a2a6a' }) },
	{ id: 'buttercup', name: 'Buttercup', category: 'flower', params: flower({ height: 0.3, heads: 4, petals: 5, petalLength: 0.012, petalWidth: 0.012, cup: 0.45, petalProfile: 'petal-round', petalColor: '#f5d31e', petalBase: '#e0b510', centerSize: 0.003, centerColor: '#c6a00e', leafProfile: 'maple' }) },
	{ id: 'coneflower', name: 'Purple coneflower', category: 'flower', params: flower({ height: 0.8, heads: 2, petals: 14, petalLength: 0.04, petalWidth: 0.011, cup: 0.0, petalDroop: 0.8, petalProfile: 'petal-ray', petalColor: '#c45a9a', petalBase: '#a8407a', centerSize: 0.014, centerDome: 1.6, centerColor: '#9a4a1e' }) },
	// Ferns
	{ id: 'bracken', name: 'Bracken', category: 'fern', params: { kind: 'fern', height: 0.9, fronds: 9, frondLength: 1.2, frondWidth: 0.5, frondRise: 1.2, frondDroop: 0.8, pinnae: 18, leafProfile: 'pinna', leafColor: '#5a8a2e' } },
	{ id: 'sword-fern', name: 'Sword fern', category: 'fern', params: { kind: 'fern', height: 0.7, fronds: 18, frondLength: 0.9, frondWidth: 0.18, frondRise: 1.4, frondDroop: 1.1, pinnae: 26, leafProfile: 'lanceolate', leafColor: '#3c6a2c' } },
	{ id: 'lady-fern', name: 'Lady fern', category: 'fern', params: { kind: 'fern', height: 0.6, fronds: 14, frondLength: 0.8, frondWidth: 0.28, frondRise: 1.6, frondDroop: 1.2, pinnae: 22, leafProfile: 'pinna', leafColor: '#6a9a3a' } },
	// Fungi
	{ id: 'fly-agaric', name: 'Fly agaric', category: 'fungi', params: { kind: 'mushroom', cluster: 2, capShape: 'convex', capRadius: 0.07, capHeight: 0.04, capColor: '#c8261c', spots: 34, spotColor: '#f4efe0', gillColor: '#efe8d6', stemHeight: 0.12, stemRadius: 0.014, stemColor: '#efe9dc' } },
	{ id: 'porcini', name: 'Porcini', category: 'fungi', params: { kind: 'mushroom', cluster: 2, capShape: 'convex', capRadius: 0.07, capHeight: 0.045, capColor: '#7a4a2a', spots: 0, spotColor: '#ffffff', gillColor: '#cdbf7a', stemHeight: 0.08, stemRadius: 0.024, stemColor: '#e0d4b8' } },
	{ id: 'inkcap', name: 'Shaggy inkcap', category: 'fungi', params: { kind: 'mushroom', cluster: 4, capShape: 'bell', capRadius: 0.025, capHeight: 0.07, capColor: '#e6e1d6', spots: 12, spotColor: '#b8ab98', gillColor: '#3a3632', stemHeight: 0.1, stemRadius: 0.007, stemColor: '#f2efe8' } },
	{ id: 'chanterelle', name: 'Golden mushroom cluster', category: 'fungi', params: { kind: 'mushroom', cluster: 6, capShape: 'flat', capRadius: 0.03, capHeight: 0.02, capColor: '#e8a43a', spots: 0, spotColor: '#ffffff', gillColor: '#e0a038', stemHeight: 0.05, stemRadius: 0.008, stemColor: '#e8b05a' } },
	// Desert
	{ id: 'saguaro', name: 'Saguaro', category: 'desert', params: { kind: 'cactus', form: 'saguaro', height: 7, radius: 0.3, ribs: 14, ribDepth: 0.14, arms: 3, columns: 6, pads: 6, barkColor: '#5d7f45', bloomColor: '#f2efe0' } },
	{ id: 'organ-pipe', name: 'Organ pipe', category: 'desert', params: { kind: 'cactus', form: 'cluster', height: 3.5, radius: 0.12, ribs: 12, ribDepth: 0.16, arms: 0, columns: 9, pads: 6, barkColor: '#557a46', bloomColor: '' } },
	{ id: 'barrel', name: 'Barrel cactus', category: 'desert', params: { kind: 'cactus', form: 'barrel', height: 0.7, radius: 0.35, ribs: 20, ribDepth: 0.12, arms: 0, columns: 6, pads: 6, barkColor: '#4f7a3e', bloomColor: '#e8b13a' } },
	{ id: 'prickly-pear', name: 'Prickly pear', category: 'desert', params: { kind: 'cactus', form: 'pads', height: 1.2, radius: 0.16, ribs: 0, ribDepth: 0, arms: 0, columns: 6, pads: 9, barkColor: '#6a9248', bloomColor: '#e8c02a' } },
	{ id: 'agave', name: 'Agave', category: 'desert', params: { kind: 'succulent', leafCount: 30, leafLength: 0.9, leafWidth: 0.14, outerAngle: 0.2, innerAngle: 1.35, curl: 0.1, leafColor: '#6f9a8c', tipColor: '#9dbcae' } },
	{ id: 'aloe', name: 'Aloe', category: 'desert', params: { kind: 'succulent', leafCount: 18, leafLength: 0.45, leafWidth: 0.07, outerAngle: 0.5, innerAngle: 1.3, curl: 0.45, leafColor: '#6a8f5a', tipColor: '#a8b88a' } },
	{ id: 'echeveria', name: 'Echeveria', category: 'desert', params: { kind: 'succulent', leafCount: 46, leafLength: 0.09, leafWidth: 0.045, outerAngle: 0.15, innerAngle: 1.2, curl: -0.2, leafColor: '#86a8a0', tipColor: '#d9a0b8' } },
	// Rocks
	{ id: 'boulder', name: 'Boulder', category: 'rock', params: { kind: 'rock', height: 1.4, roughness: 0.35, stretch: 1.3, squash: 0.7, facets: 4, rockColor: '#7d7a72' } },
	{ id: 'slab', name: 'Flat slab', category: 'rock', params: { kind: 'rock', height: 1.2, roughness: 0.25, stretch: 1.8, squash: 0.3, facets: 3, rockColor: '#8a857a' } },
	{ id: 'crag', name: 'Crag', category: 'rock', params: { kind: 'rock', height: 4, roughness: 0.6, stretch: 1.1, squash: 1.1, facets: 6, rockColor: '#6e6a64' } },
	{ id: 'pebble', name: 'Pebble', category: 'rock', params: { kind: 'rock', height: 0.2, roughness: 0.15, stretch: 1.5, squash: 0.55, facets: 8, rockColor: '#9a958a' } },
]);

export function speciesById(id) {
	return SPECIES.find((sp) => sp.id === id) || null;
}

/** Reads a dotted schema key ('branches.0') from params. */
export function getParam(params, key) {
	const parts = key.split('.');
	let v = params;
	for (const p of parts) v = v == null ? undefined : v[p];
	return v;
}

/** Writes a dotted schema key, copying arrays so params stay immutable. */
export function setParam(params, key, value) {
	const parts = key.split('.');
	if (parts.length === 1) return { ...params, [key]: value };
	const [head, idx] = parts;
	const arr = Array.isArray(params[head]) ? [...params[head]] : [];
	arr[Number(idx)] = value;
	return { ...params, [head]: arr };
}

/** Deep-ish clone of a species' params, safe to edit. */
export function cloneParams(params) {
	return JSON.parse(JSON.stringify(params));
}
