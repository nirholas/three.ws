import type { BufferGeometry, Object3D } from 'three';
import type { RefineSpec } from './presets.js';

export * from './presets.js';

export interface MeshStats {
	vertices: number;
	triangles: number;
}

export function geometryStats(geometry: BufferGeometry): MeshStats;
export function sceneStats(root: Object3D): MeshStats;
export function weldGeometry(
	geometry: BufferGeometry,
	tolerance?: number,
	options?: { keepNormals?: boolean },
): BufferGeometry;
/** Changes the geometry it is given and returns it. */
export function recomputeSmoothNormals(geometry: BufferGeometry, tolerance?: number): BufferGeometry;
export function laplacianSmooth(
	geometry: BufferGeometry,
	options?: { iterations?: number; lambda?: number; tolerance?: number },
): BufferGeometry;
export function subdivideGeometry(
	geometry: BufferGeometry,
	options?: { iterations?: number; maxTriangles?: number; tolerance?: number },
): BufferGeometry;
export function decimateGeometry(
	geometry: BufferGeometry,
	options?: { keep?: number; tolerance?: number },
): Promise<BufferGeometry>;
export function refineGeometry(geometry: BufferGeometry, spec?: RefineSpec): Promise<BufferGeometry>;
export function refineScene(root: Object3D, spec?: RefineSpec): Promise<{ before: MeshStats; after: MeshStats }>;
