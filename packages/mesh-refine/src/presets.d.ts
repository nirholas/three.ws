export interface RefineSpec {
	/** Join duplicate vertices. Default true. */
	weld?: boolean;
	/** Largest distance at which vertices count as one, in every pass. Default 1e-4, less for models smaller than one unit. */
	weldTolerance?: number;
	/** Fraction of the mesh to keep, 0.05 to 0.95. */
	decimate?: number;
	/** Subdivision passes, 1 to 3. Each gives four times the triangles. */
	subdivide?: number;
	/** Subdivision stops before it would pass this many triangles. refineScene counts all geometries together. Default 2,000,000. */
	maxTriangles?: number;
	/** Smoothing passes, at most 100. */
	smooth?: number;
	/** Strength of a smoothing pass, 0 to 1. Default 0.5. */
	lambda?: number;
	/** Replace the normals with smooth ones. Default true. */
	normals?: boolean;
}

export interface RefinePreset {
	key: string;
	name: string;
	icon: string;
	blurb: string;
	spec: RefineSpec;
	slider: {
		min: number;
		max: number;
		def: number;
		label: string;
		unit?: string;
		map(value: number): RefineSpec;
	} | null;
}

export const REFINE_PRESETS: RefinePreset[];
export const REFINE_PRESET_BY_KEY: Record<string, RefinePreset>;
export function specForPreset(key: string, sliderValue?: number | string | null): RefineSpec | null;
