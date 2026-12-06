import { defineEndpoint, UsageModelKind } from "@shared/core";
import { zColorPrintBody } from "./schema/inputs.ts";

/**
 * POST /api/print/color: a colored model into a painted multi-filament 3MF.
 *
 * SYNC + FREE: the split runs inside the request (a few seconds), so this
 * overrides the provider's async submit with a plain relay.
 */
export default defineEndpoint({
    meta: {
        displayName: "three.ws Multi-Color 3MF",
        summary:
            "Turn a colored 3D model into a print-ready multi-filament 3MF for AMS / MMU printers.",
        description:
            "Turn a colored 3D model into a print-ready multi-filament 3MF. " +
            "The model's material and texture colors are clustered into 2 " +
            "to 8 filaments (or snapped onto the spool colors you pass in " +
            "palette), every triangle is painted with its filament slot, " +
            "and the file is written so OrcaSlicer and Bambu Studio slice " +
            "it straight into AMS, MMU or tool-changer color changes. " +
            "size_mm sets the longest side; omit it to keep true scale. " +
            "Pass the creation_id a three.ws text-to-3d or image-to-3d run " +
            "returned, or glb_url for any public GLB. Returns file_url (the " +
            "3MF), one-click OrcaSlicer and Bambu Studio links, the printed " +
            "size in mm, and each filament slot with its hex color and " +
            "share of the surface.",
        docsUrl: "https://three.ws/docs/forge",
        categories: ["3d-generation"],
        notes: [
            "Pass exactly one of creation_id or glb_url, and at most one of " +
            "filaments or palette.",
            "The model must carry color (a material color or a base-color " +
            "texture); a colorless model answers 422 no_color.",
        ],
    },
    request: { method: "POST", path: "/api/print/color" },
    input: { schema: { body: zColorPrintBody } },
    lifecycle: {
        /** OVERRIDES the provider's async submit: the split answers in one
         *  call, success and error alike, relayed verbatim. */
        start: async ({ utils }) => {
            const res = await utils.request();
            return {
                kind: "COMPLETED",
                httpStatus: res.status,
                output: res.body,
            };
        },
    },
    usage: {
        /** FREE: three.ws does not charge an account for the color split. */
        model: { kind: UsageModelKind.FREE },
    },
});
