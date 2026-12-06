import { z } from "zod";

/** `POST /api/print/color` body: the faithful mirror (design D25). */
export const zColorPrintBody = z.object({
    creation_id: z.uuid().describe(
        "A finished three.ws model: the creation_id a text-to-3d or " +
            "image-to-3d run returns. Pass this or glb_url, not both.",
    ).optional(),
    glb_url: z.url({ protocol: /^https$/ }).max(2048).describe(
        "Any public https GLB to convert. Pass this or creation_id, not both.",
    ).optional(),
    filaments: z.number().int().min(2).max(8).describe(
        "How many filaments to split the model's colors into. Server " +
            "default 4. Pass this or palette, not both.",
    ).optional(),
    palette: z.array(z.string().regex(/^#?[0-9a-fA-F]{6}$/)).min(2).max(8)
        .describe(
            "The spool colors loaded in the printer, in slot order; every " +
                "surface snaps to the nearest one.",
        )
        .meta({ examples: [["#1b2a6b", "#c0392b", "#f5f5f5"]] })
        .optional(),
    size_mm: z.number().int().min(5).max(500).describe(
        "Longest side of the print in millimetres. Omit to keep the " +
            "model's true scale.",
    ).optional(),
});
