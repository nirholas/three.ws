// Parameters
export { SPECIES, SCHEMAS, KINDS, CATEGORIES, BARK_TYPES, speciesById } from './species.js';
export { BUILDING_PRESETS, BUILDING_SCHEMA } from './building.js';
export { LEAF_PROFILES } from './leaf-shapes.js';
export { getParam, setParam, cloneParams, applySchema } from './schema.js';
export { STRENGTHS, mutateParams, variationsOf } from './mutate.js';

// Building assets
export { buildParts, buildTransientParts, partsToGroup, measureParts, countTriangles, isGroundCover, disposeParts, disposeTransient, disposeMaterial, trimCache } from './plant.js';
export { ENV, updateSunView } from './materials.js';

// Geometry without materials (no canvas needed)
export { MAX_VERTICES } from './geometry.js';
export { buildTree } from './grow-tree.js';
export { buildGrass, buildFlower, buildFern, buildMushroom, buildCactus, buildSucculent, buildRock } from './grow-herb.js';
export { buildBuilding } from './building.js';

// Tileable materials
export { MATERIAL_FAMILIES, materialSampler, generatePbr, seamlessFromPixels, pbrMaterial, disposePbrMaterial, mapToPng } from './pbr.js';
export { paintFoliageCard, paintFrondCard, paintBark, paintSpotCard } from './textures.js';

// Terrain, billboards and scattering
export { Heightfield, TerrainMesh, TERRAIN_DEFAULTS, TERRAIN_COLORS, terrainMaterial } from './terrain.js';
export { IMPOSTOR_FRAMES, IMPOSTOR_LIGHT, bakeImpostor, impostorMaterial, impostorQuad, crossedQuadsGroup, renderThumbnail } from './impostor.js';
export { Scatter, DEFAULT_BRUSH, DEFAULT_RANGES } from './scatter.js';

// Export and mesh tools
export { exportPlantGlb, exportWorldGlb } from './export.js';
export { toUsdz, toObjZip, toStl } from './formats.js';
export { simplifyGeometry, simplifyParts, convexHull } from './modelops.js';

// Seeded randomness and noise
export { createRng, hashSeed } from './rng.js';
export { createNoise3, fbm3, createTileNoise, tileFbm } from './noise.js';
