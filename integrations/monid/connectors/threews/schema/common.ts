import { z } from "zod";

/**
 * Provider-shared zod fragments: the faithful mirror of the three.ws Forge
 * request body (design D25), optionality only, no `.default()`. Every bound
 * here is the one `POST /api/forge` itself enforces (api/_lib/forge-options.js
 * and api/forge.js in github.com/nirholas/three.ws), so a value this schema
 * accepts is a value the API accepts.
 */

/**
 * Quality tier. Draft and Standard are free for an API-key account; High
 * (200k polygons, PBR textures) draws $0.50 from the account's prepaid
 * credits. The server default, when omitted, is standard.
 */
export const zTier = z.enum(["draft", "standard", "high"]).describe(
    "draft: fast, low-poly (about 12k triangles). standard: balanced " +
        "detail with 2K textures (about 30k), the server default. high: " +
        "about 200k triangles with PBR textures, billed $0.50 per model.",
);

/** The optional, additive generation controls (docs/forge.md, Generation controls). */
export const zGenerationControls = {
    target_polycount: z.number().int().min(100).max(500000).describe(
        "Explicit geometry budget. Honored by poly-aware engines only; " +
            "others ignore it and the response says so.",
    ).optional(),
    bbox: z.tuple([
        z.number().min(0.01).max(50),
        z.number().min(0.01).max(50),
        z.number().min(0.01).max(50),
    ]).describe(
        "[x, y, z] in meters. The finished mesh is uniformly rescaled to " +
            "fit inside this box (aspect kept), centered on X/Z and floored " +
            "at Y=0. Honored by every engine.",
    ).optional(),
    output_format: z.enum(["glb", "glb-meshopt", "glb-draco"]).describe(
        "Compress the delivered GLB with meshopt or Draco. Default glb.",
    ).optional(),
    texture_size: z.union([
        z.literal(512),
        z.literal(1024),
        z.literal(2048),
        z.literal(4096),
    ]).describe(
        "Bake textures at this resolution instead of the tier default.",
    ).optional(),
    seed: z.number().int().min(0).max(4294967295).describe(
        "Reproducibility: the same seed, prompt and settings reproduce the " +
            "same mesh on engines that support seeding.",
    ).optional(),
};
