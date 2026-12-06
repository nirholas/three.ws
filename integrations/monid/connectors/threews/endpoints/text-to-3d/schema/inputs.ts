import { z } from "zod";
import { zGenerationControls, zTier } from "../../../schema/common.ts";

/** `POST /api/forge` text body: the faithful mirror (design D25). */
export const zTextTo3dBody = z.object({
    prompt: z.string().min(3).max(1000)
        .describe("Describe the object to make. 3 to 1000 characters.")
        .meta({ examples: ["a red and white toy rocket with blue fins"] }),
    tier: zTier.optional(),
    ...zGenerationControls,
});
