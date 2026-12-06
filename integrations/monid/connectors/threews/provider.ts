import { defineProvider, presets } from "@shared/core";

/**
 * three.ws (three.ws): text and photos into textured 3D models, and colored
 * models into print-ready multi-filament 3MF files.
 *
 * MIXED MODE, the suzanne pattern (design D3): the provider states the async
 * generation default and the one sync utility (`api/print/color`) overrides
 * `start`.
 *
 *   - `start` (here) = the Forge submit, `POST /api/forge`. Two success
 *     shapes: a lane that finishes inside the request (and every cache hit)
 *     answers `status: "done"` with a `glb_url` and a null `job_id`, so the run
 *     settles at once; a slower lane answers a `job_id` to poll. A 2xx with
 *     neither is a contract violation and THROWS: never a billed success on an
 *     empty answer.
 *   - A busy tier answers `429 forge_queued`: the caller holds a place in a
 *     waiting line and no job exists yet. `start` parks the run in stage
 *     `line` and `poll` re-submits after the line's `check_again_seconds`.
 *   - `poll` (here)  = `GET /api/forge?job=<job_id>`. queued | running stays
 *     RUNNING; done is the finished job; failed is a synthesized 500 carrying
 *     the job's own error.
 *
 * Errors come in two envelopes: Forge's `{error: <code>, message}` and the
 * shared HTTP helper's `{error: <code>, error_description}`. `fromError`
 * digests both, plus the flat `{code, message}` poll synthesizes.
 */
export default defineProvider({
    name: "threews",
    meta: {
        displayName: "three.ws",
        summary:
            "Text or photos into textured 3D models, and colored models into multi-color 3MF prints.",
        description:
            "Generate textured 3D models (GLB) from a text prompt or from 1 " +
            "to 6 photos, at three quality tiers: draft (fast, low-poly), " +
            "standard (2K textures) and high (200k triangles, PBR). Then turn " +
            "any colored model into a print-ready multi-filament 3MF: every " +
            "triangle is painted with a filament slot, so OrcaSlicer and " +
            "Bambu Studio slice it straight into AMS, MMU or tool-changer " +
            "color changes, at true scale or a size you name. Generation is " +
            "asynchronous: the job is polled internally and the run " +
            "completes with the finished model; typical latency is 15 s to " +
            "3 min depending on tier.",
        homepageUrl: "https://three.ws",
        docsUrl: "https://three.ws/docs/forge",
        categories: ["3d-generation"],
    },
    auth: { inject: presets.auth.bearer() },
    request: { baseUrl: "https://three.ws" },
    // The provider default is the SYNC budget (the color split); the two
    // generation endpoints override runMs. A Forge submit can hold the
    // request while an in-request lane finishes, hence the long requestMs.
    timeouts: { requestMs: 120_000, runMs: 120_000, pollMs: 5_000 },
    lifecycle: {
        start: async ({ data, utils, logger }) => {
            const res = await utils.request();
            if (
                res.status === 429 &&
                utils.json.optionalGet(res.body, "$.error") === "forge_queued"
            ) {
                // Every engine for this tier is busy and the caller holds a
                // place in the waiting line: no job exists yet. Park, and let
                // poll re-submit once the line says to check again.
                const wait = utils.json.optionalGet(
                    res.body,
                    "$.check_again_seconds",
                );
                return {
                    kind: "RUNNING",
                    state: { stage: "line" },
                    pollAfterMs: typeof wait === "number" && wait > 0
                        ? Math.min(Math.round(wait * 1000), 60_000)
                        : 15_000,
                };
            }
            if (res.status < 200 || res.status >= 300) {
                // a rejected submit never started a job: terminal
                // error-as-data, zero-billed by the engine
                logger.warn("three.ws forge submit non-2xx", {
                    url: data.request.url,
                    status: res.status,
                });
                return {
                    kind: "COMPLETED",
                    httpStatus: res.status,
                    output: res.body,
                };
            }
            const status = utils.json.optionalGet(res.body, "$.status");
            const glbUrl = utils.json.optionalGet(res.body, "$.glb_url");
            if (
                status === "done" && typeof glbUrl === "string" && glbUrl !== ""
            ) {
                // finished inside the request (or a cache hit): no job to poll
                return {
                    kind: "COMPLETED",
                    httpStatus: 200,
                    output: res.body,
                };
            }
            const jobId = utils.json.optionalGet(res.body, "$.job_id");
            if (typeof jobId !== "string" || jobId === "") {
                throw new Error(
                    "three.ws forge submit returned neither a glb_url nor a job_id",
                );
            }
            return {
                kind: "RUNNING",
                state: { externalRunId: jobId, stage: "job" },
            };
        },
        poll: async ({ data, utils, logger }) => {
            if (data.lifecycle.state.stage === "line") {
                // Still in the waiting line: re-submit the same request.
                // Hooks are closed terms (no shared helpers), so this repeats
                // start's submit handling on purpose.
                const sub = await utils.request();
                if (
                    sub.status === 429 &&
                    utils.json.optionalGet(sub.body, "$.error") ===
                        "forge_queued"
                ) {
                    const wait = utils.json.optionalGet(
                        sub.body,
                        "$.check_again_seconds",
                    );
                    return {
                        kind: "RUNNING",
                        pollAfterMs: typeof wait === "number" && wait > 0
                            ? Math.min(Math.round(wait * 1000), 60_000)
                            : 15_000,
                    };
                }
                if (sub.status < 200 || sub.status >= 300) {
                    return {
                        kind: "COMPLETED",
                        httpStatus: sub.status,
                        output: sub.body,
                    };
                }
                const subStatus = utils.json.optionalGet(sub.body, "$.status");
                const subGlb = utils.json.optionalGet(sub.body, "$.glb_url");
                if (
                    subStatus === "done" && typeof subGlb === "string" &&
                    subGlb !== ""
                ) {
                    return {
                        kind: "COMPLETED",
                        httpStatus: 200,
                        output: sub.body,
                    };
                }
                const subJob = utils.json.optionalGet(sub.body, "$.job_id");
                if (typeof subJob !== "string" || subJob === "") {
                    throw new Error(
                        "three.ws forge submit returned neither a glb_url nor a job_id",
                    );
                }
                return {
                    kind: "RUNNING",
                    state: { externalRunId: subJob, stage: "job" },
                };
            }
            const jobId = data.lifecycle.state.externalRunId;
            if (jobId === undefined) {
                throw Object.assign(
                    new Error("three.ws poll without externalRunId in state"),
                    { retriable: false },
                );
            }
            const res = await utils.http({
                method: "GET",
                path: "/api/forge",
                queryParams: { job: jobId },
            });
            if (res.status === 429) {
                // the status endpoint's own per-IP limiter: the job is fine,
                // ask again later
                return { kind: "RUNNING", pollAfterMs: 15_000 };
            }
            if (res.status === 400) {
                // `invalid_job`: the handle three.ws itself issued no longer
                // decodes, i.e. corrupted thread state. Deterministic.
                throw Object.assign(
                    new Error(
                        "three.ws rejected the job handle it issued: " +
                            String(
                                utils.json.optionalGet(res.body, "$.message"),
                            ),
                    ),
                    { retriable: false },
                );
            }
            if (res.status < 200 || res.status >= 300) {
                // design D7: OUR status GET failed while the job is very likely
                // still generating (and, on the high tier, already paid for).
                // Throw (retriable) rather than settle, so a transient blip
                // does not abandon a model the caller is paying for.
                throw new Error(
                    "three.ws job status returned " + String(res.status),
                );
            }
            const status = utils.json.optionalGet(res.body, "$.status");
            if (status === "queued" || status === "running") {
                return { kind: "RUNNING" };
            }
            if (status === "done") {
                return {
                    kind: "COMPLETED",
                    httpStatus: 200,
                    output: res.body,
                };
            }
            // failed: the JOB failed, the poll exchange did not (design D12)
            const message = utils.json.optionalGet(res.body, "$.error");
            const code = utils.json.optionalGet(res.body, "$.error_code") ??
                utils.json.optionalGet(res.body, "$.reason");
            logger.warn("three.ws job did not succeed", {
                jobId,
                status: typeof status === "string" ? status : null,
            });
            return {
                kind: "COMPLETED",
                httpStatus: 500,
                providerHttpStatus: 200,
                output: {
                    message: typeof message === "string" && message !== ""
                        ? message
                        : "three.ws generation failed",
                    ...(typeof code === "string" ? { code } : {}),
                    job: res.body,
                },
            };
        },
    },
    output: {
        fromError: ({ data, utils }) => {
            const errorField = utils.json.optionalGet(data.output, "$.error");
            const message = utils.json.optionalGet(data.output, "$.message");
            const description = utils.json.optionalGet(
                data.output,
                "$.error_description",
            );
            const flatCode = utils.json.optionalGet(data.output, "$.code");
            const code = typeof errorField === "string"
                ? errorField
                : typeof flatCode === "string"
                ? flatCode
                : undefined;
            const text = typeof message === "string"
                ? message
                : typeof description === "string"
                ? description
                : "three.ws API error";
            return {
                message: text,
                ...(code !== undefined ? { code } : {}),
                raw: data.output,
            };
        },
    },
    usage: {
        /** One pool: three.ws prices in US dollars, drawn from the calling
         *  account's prepaid credits. */
        credits: { default: { label: "US dollars" } },
    },
});
