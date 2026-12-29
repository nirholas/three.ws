// Refine presets as plain data. Free of three.js, so a page can draw a preset
// picker without loading the geometry code.
//
// Each preset has the spec it applies and an optional slider. The slider's
// `map(value)` returns spec overrides, so one control can mean "smoothing
// passes" under Smooth and "kept detail" under Game-ready.
export const REFINE_PRESETS = [
	{
		key: 'clean',
		name: 'Clean',
		icon: '✦',
		blurb: 'Weld duplicate vertices and replace faceted shading with smooth shading. Same shape, same triangles.',
		spec: { weld: true, normals: true },
		slider: null,
	},
	{
		key: 'smooth',
		name: 'Smooth',
		icon: '◠',
		blurb: 'Relax surface noise and stair-stepping. More passes also soften detail and shrink the shape slightly.',
		spec: { weld: true, smooth: 3, lambda: 0.5, normals: true },
		slider: {
			min: 1,
			max: 8,
			def: 3,
			label: 'Smoothing passes',
			map: (v) => ({ smooth: v }),
		},
	},
	{
		key: 'gameready',
		name: 'Game-ready',
		icon: '◆',
		blurb: 'Reduce the triangle count for real-time use while keeping the silhouette and UVs as close as possible.',
		spec: { weld: true, decimate: 0.5, normals: true },
		slider: {
			min: 10,
			max: 90,
			def: 50,
			label: 'Kept detail',
			unit: '%',
			map: (v) => ({ decimate: v / 100 }),
		},
	},
	{
		key: 'hero',
		name: 'Hero',
		icon: '❖',
		blurb: 'Subdivide and relax for a dense, smooth surface. Best for close-ups.',
		spec: { weld: true, subdivide: 1, smooth: 2, lambda: 0.4, normals: true },
		slider: {
			min: 1,
			max: 3,
			def: 1,
			label: 'Subdivision',
			map: (v) => ({ subdivide: v }),
		},
	},
];

export const REFINE_PRESET_BY_KEY = Object.fromEntries(REFINE_PRESETS.map((p) => [p.key, p]));

/**
 * Resolve a preset and slider value into the spec to run. The value is limited
 * to the slider's range; one that is not a number gives the default.
 */
export function specForPreset(key, sliderValue) {
	if (!Object.hasOwn(REFINE_PRESET_BY_KEY, key)) return null;
	const { spec, slider } = REFINE_PRESET_BY_KEY[key];
	if (!slider || sliderValue == null) return { ...spec };
	const value = Number(sliderValue);
	const inRange = Number.isNaN(value) ? slider.def : Math.min(slider.max, Math.max(slider.min, value));
	return { ...spec, ...slider.map(inRange) };
}
