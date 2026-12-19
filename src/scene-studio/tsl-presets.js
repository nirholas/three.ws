// Starter material graphs for the Nodes tab's empty state, and the worked
// example the material-by-prompt model is shown. Plain graph documents
// (tsl-graph-schema.js, version 2), validated by tests/tsl-graph-schema.test.js
// and compiled in the browser by tests/e2e/scene-studio-node-canvas.spec.js.

const node = (id, kind, inputs = {}, params = {}) => ({ id, kind, inputs, params });

export const PRESETS = Object.freeze([
	{
		key: 'brushed-metal',
		name: 'Brushed metal',
		description: 'Fine streaks stretched along one axis drive colour and roughness.',
		swatch: 'linear-gradient(90deg, #8d9199, #c9ccd2 40%, #9a9ea6 60%, #d2d5da)',
		graph: {
			version: 2,
			nodes: [
				node('uv', 'uv'),
				node('stretch', 'vec2', {}, { x: 3, y: 160 }),
				node('streakUv', 'mul', { a: 'uv', b: 'stretch' }),
				node('streaks', 'noise', { p: 'streakUv' }, { scale: 1 }),
				node('dark', 'color', {}, { hex: '#8d9199' }),
				node('light', 'color', {}, { hex: '#c9ccd2' }),
				node('base', 'mix', { a: 'dark', b: 'light', t: 'streaks' }),
				node('roughAmount', 'float', {}, { value: 0.25 }),
				node('roughVar', 'mul', { a: 'streaks', b: 'roughAmount' }),
				node('roughFloor', 'float', {}, { value: 0.18 }),
				node('rough', 'add', { a: 'roughVar', b: 'roughFloor' }),
				node('metal', 'float', {}, { value: 1 }),
			],
			outputs: { colorNode: 'base', emissiveNode: null, roughnessNode: 'rough', metalnessNode: 'metal', opacityNode: null },
		},
	},
	{
		key: 'glowing-stripes',
		name: 'Glowing stripes',
		description: 'Bands of light scroll up the surface over time.',
		swatch: 'repeating-linear-gradient(0deg, #0b1220 0 10px, #22d3ee 10px 14px)',
		graph: {
			version: 2,
			nodes: [
				node('uv', 'uv'),
				node('v', 'channel', { a: 'uv' }, { component: 'y' }),
				node('bands', 'float', {}, { value: 12 }),
				node('scaled', 'mul', { a: 'v', b: 'bands' }),
				node('time', 'time'),
				node('speed', 'float', {}, { value: 0.6 }),
				node('scroll', 'mul', { a: 'time', b: 'speed' }),
				node('moving', 'add', { a: 'scaled', b: 'scroll' }),
				node('repeat', 'fract', { a: 'moving' }),
				node('mask', 'smoothstep', { a: 'repeat' }, { edge0: 0.6, edge1: 0.85 }),
				node('glowColor', 'color', {}, { hex: '#22d3ee' }),
				node('glow', 'mul', { a: 'glowColor', b: 'mask' }),
				node('intensity', 'float', {}, { value: 2.5 }),
				node('emissive', 'mul', { a: 'glow', b: 'intensity' }),
				node('base', 'color', {}, { hex: '#0b1220' }),
				node('rough', 'float', {}, { value: 0.35 }),
				node('metal', 'float', {}, { value: 0.2 }),
			],
			outputs: { colorNode: 'base', emissiveNode: 'emissive', roughnessNode: 'rough', metalnessNode: 'metal', opacityNode: null },
		},
	},
	{
		key: 'triplanar-ground',
		name: 'Triplanar ground',
		description: 'Grass and dirt patches projected from three axes, so any mesh works without UVs.',
		swatch: 'radial-gradient(circle at 30% 40%, #4f6b3a 0 22%, transparent 23%), radial-gradient(circle at 70% 70%, #4f6b3a 0 18%, #5b4636 19%)',
		graph: {
			version: 2,
			nodes: [
				node('large', 'triplanarNoise', {}, { scale: 0.6, sharpness: 4 }),
				node('detail', 'triplanarNoise', {}, { scale: 4, sharpness: 4 }),
				node('largeWeight', 'float', {}, { value: 0.7 }),
				node('detailWeight', 'float', {}, { value: 0.3 }),
				node('largePart', 'mul', { a: 'large', b: 'largeWeight' }),
				node('detailPart', 'mul', { a: 'detail', b: 'detailWeight' }),
				node('combined', 'add', { a: 'largePart', b: 'detailPart' }),
				node('patches', 'smoothstep', { a: 'combined' }, { edge0: 0.4, edge1: 0.6 }),
				node('dirt', 'color', {}, { hex: '#5b4636' }),
				node('grass', 'color', {}, { hex: '#4f6b3a' }),
				node('ground', 'mix', { a: 'dirt', b: 'grass', t: 'patches' }),
				node('roughVar', 'mul', { a: 'detail', b: 'detailWeight' }),
				node('roughFloor', 'float', {}, { value: 0.72 }),
				node('rough', 'add', { a: 'roughVar', b: 'roughFloor' }),
				node('metal', 'float', {}, { value: 0 }),
			],
			outputs: { colorNode: 'ground', emissiveNode: null, roughnessNode: 'rough', metalnessNode: 'metal', opacityNode: null },
		},
	},
]);

/** A deep copy of a preset's graph, safe to edit. */
export function presetGraph(key) {
	const preset = PRESETS.find((p) => p.key === key);
	if (!preset) throw new Error(`Unknown preset "${key}".`);
	return JSON.parse(JSON.stringify(preset.graph));
}
