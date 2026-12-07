// Refine presets: the data the Refine panel renders on first paint. Kept free
// of three.js so a page can draw its preset gallery without downloading the
// geometry engine. shared/mesh-refine.js (the passes, which need three)
// re-exports these, and shared/refine-engine.js loads the passes on demand.

// Intent-driven presets. Each carries the spec it applies plus an optional
// slider descriptor whose `map(value)` returns spec overrides, so one slider
// means "smoothing passes" under Smooth and "kept detail %" under Game-ready.
export const REFINE_PRESETS = [
	{
		key: 'clean',
		name: 'Clean',
		icon: '✦',
		blurb: 'Weld duplicate vertices and fix faceted shading. Smaller file, smoother look, same geometry.',
		spec: { weld: true, normals: true },
		slider: null,
	},
	{
		key: 'smooth',
		name: 'Smooth',
		icon: '◠',
		blurb: 'Relax the surface noise and stair-stepping that generated meshes carry, without losing the shape.',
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
		blurb: 'Decimate to a real-time triangle budget while preserving silhouette and UVs. Lower poly, clean shading.',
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
		blurb: 'Subdivide and relax for a high-density, render-quality surface. Best for close-up hero shots.',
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

/** Resolve a preset + slider value into the concrete spec to run. */
export function specForPreset(key, sliderValue) {
	const preset = REFINE_PRESET_BY_KEY[key];
	if (!preset) return null;
	if (!preset.slider || sliderValue == null) return { ...preset.spec };
	return { ...preset.spec, ...preset.slider.map(Number(sliderValue)) };
}
