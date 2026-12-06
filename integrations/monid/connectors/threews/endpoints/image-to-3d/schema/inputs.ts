import { z } from "zod";
import { zGenerationControls, zTier } from "../../../schema/common.ts";

/** `POST /api/forge` image body: the faithful mirror (design D25). */
export const zImageTo3dBody = z.object({
    image_urls: z.array(z.url({ protocol: /^https$/ })).min(1).max(6)
        .describe(
            "1 to 6 public https photos of the same object. More angles " +
                "(front, side, back) give a more faithful mesh.",
        ),
    prompt: z.string().max(1000).describe(
        "Optional guidance for the reconstruction, up to 1000 characters.",
    ).optional(),
    tier: zTier.optional(),
    ...zGenerationControls,
});
