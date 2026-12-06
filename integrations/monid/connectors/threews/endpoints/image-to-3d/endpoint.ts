import { defineEndpoint, Unit, UsageModelKind } from "@shared/core";
import { zImageTo3dBody } from "./schema/inputs.ts";

/**
 * POST /api/forge with image_urls: 1 to 6 photos into a textured GLB.
 *
 * The async machinery (submit, poll `GET /api/forge?job=`, settle) is
 * inherited from the provider. Public identity is declared because the image
 * endpoint shares the same native path.
 */
export default defineEndpoint({
    meta: {
        displayName: "three.ws Image-to-3D",
        summary:
            "Generate a textured 3D model (GLB) from 1 to 6 photos (async; polled to completion).",
        description:
            "Reconstruct a textured 3D model from 1 to 6 public photos of " +
            "one object; several angles give a more faithful mesh, and an " +
            "optional prompt guides the result. Pick a " +
            "tier: draft (fast, about 12k triangles), standard (2K " +
            "textures, about 30k, the default) or high (about 200k " +
            "triangles with PBR textures). Optional controls: bbox fits the " +
            "result inside an [x, y, z] box in meters, target_polycount " +
            "sets a geometry budget on poly-aware engines, texture_size " +
            "picks the bake resolution, output_format compresses the GLB, " +
            "and seed makes a result reproducible. The run completes with " +
            "glb_url (a durable, downloadable GLB), creation_id (pass it to " +
            "the three.ws color-print endpoint to get a multi-filament 3MF) " +
            "and a quality report. Typical latency is 15 s to 3 min.",
        docsUrl: "https://three.ws/docs/forge",
        categories: ["3d-generation"],
        notes: [
            "draft and standard are free for an API-key account. high " +
            "draws $0.50 from the account's prepaid three.ws credits per " +
            "finished model, and is refunded when the job fails.",
        ],
    },
    endpoint: "/image-to-3d",
    request: { method: "POST", path: "/api/forge" },
    timeouts: { runMs: 600_000 },
    input: {
        schema: { body: zImageTo3dBody },
        /** A high-tier model is paid from the account's prepaid credits:
         *  Forge needs `pay_with: "credits"` to take that lane instead of
         *  answering the $THREE hold-or-pay 402. Injected here so the
         *  caller contract stays the vendor's own fields. */
        toRequest: ({ data, utils }) => {
            const body = data.input.body ?? {};
            const tier = utils.json.optionalGet(body, "$.tier");
            return {
                ...data.input,
                body: tier === "high"
                    ? utils.json.merge(body, { pay_with: "credits" })
                    : body,
            };
        },
    },
    usage: {
        /** Only a high-tier model bills; draft and standard count zero. */
        model: {
            kind: UsageModelKind.PER_UNIT,
            unit: Unit.RESULT,
            label: "high-tier models",
            consumes: { credit: "default", amount: 0.5 },
        },
        estimate: ({ data }) => ({
            counts: { "RESULT": data.input.body.tier === "high" ? 1 : 0 },
        }),
        evidence: ({ data, utils }) => ({
            counts: {
                "RESULT": utils.json.optionalGet(
                        data.input.body ?? {},
                        "$.tier",
                    ) === "high"
                    ? 1
                    : 0,
            },
        }),
    },
});
