import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl } from "@std/path";
import type { Json, RunInput } from "@shared/core";
import {
    liveSkip,
    loadFixture,
    runEndpoint,
    testBundle,
    testSealedUnit,
} from "@shared/testing";
import { directTransport, Engine } from "@monid/connector-engine";

/**
 * THE three.ws suite (fixture strategy v2). Ten chains in `fixtures/`:
 *
 *   REAL (recorded against https://three.ws on 2026-12-06, manage_token
 *   removed): `inline-done`, `job-succeeded` (captured with
 *   `deno task record`; its job handle is a stand-in because the real one
 *   encodes an internal worker address), the finished body inside
 *   `line-then-done`, `color-print-succeeded`, and the 401 body of
 *   `sign-in-required`.
 *
 *   SYNTHETIC, field-for-field from the three.ws source: `job-succeeded-high`
 *   (a high-tier model draws prepaid credits, so it was not recorded),
 *   `job-failed`, `poll-unavailable`, `submit-no-handle`, the 429 inside
 *   `line-then-done`, and `color-print-no-color`.
 *
 * The two generation endpoints share `POST /api/forge` and the same poll, so
 * every generation chain runs against both. Pricing is a literal table from
 * https://three.ws/docs/forge (2026-12-06): draft and standard are free for an
 * API-key account; high is $0.50 per finished model from prepaid credits,
 * refunded on failure. The color split is free.
 */

const HERE = fromFileUrl(new URL("./", import.meta.url));
const INPUTS = JSON.parse(
    await Deno.readTextFile(`${HERE}test-inputs.json`),
) as Record<string, Record<string, Json>>;

const GENERATION = ["threews#image-to-3d", "threews#text-to-3d"];
const COLOR = "threews#api/print/color";

/** Literal: dollars a finished high-tier model draws. */
const HIGH_TIER_USD = 0.5;

const inputFor = (id: string, extra: Record<string, Json> = {}): RunInput => {
    const body = INPUTS[id.split("#")[1]];
    assert(body !== undefined, `${id}: no test input in test-inputs.json`);
    return { body: { ...body, ...extra } };
};

const fixture = (name: string) => loadFixture(`${HERE}fixtures/${name}.json`);

const replay = async (id: string, name: string, input = inputFor(id)) =>
    runEndpoint({
        unit: await testSealedUnit(id),
        input,
        mode: "replay",
        fixture: await fixture(name),
    });

Deno.test("threews: the suite names exactly the provider's endpoints", async () => {
    const bundle = await testBundle();
    const ids = Object.keys(bundle.endpoints)
        .filter((id) => id.startsWith("threews#"))
        .sort();
    assertEquals(ids, [COLOR, ...GENERATION].sort());
});

Deno.test("threews: an inline finish settles at once, free on the draft tier", async () => {
    for (const id of GENERATION) {
        const result = await replay(id, "inline-done");
        assertEquals(result.httpStatus, 200, id);
        assertEquals(result.isProviderError, false, id);
        assertEquals(result.usage, {
            credits: {},
            evidence: { RESULT: 0 },
        }, id);
        const output = result.output as Record<string, unknown>;
        assertEquals(output.status, "done", id);
        assertEquals(output.job_id, null, id);
        assert(
            (output.glb_url as string).startsWith("https://three.ws/cdn/"),
            id,
        );
        assert(
            !("manage_token" in output),
            `${id}: no owner token in a fixture`,
        );
        assertEquals(result.timing.attempts, 0, id);
    }
});

Deno.test("threews: a real polled draft job settles free after its running polls", async () => {
    const id = "threews#image-to-3d";
    const result = await replay(id, "job-succeeded");
    assertEquals(result.httpStatus, 200);
    assertEquals(result.isProviderError, false);
    assertEquals(result.usage, {
        credits: {},
        evidence: { RESULT: 0 },
    });
    const output = result.output as Record<string, unknown>;
    assertEquals(output.status, "done");
    assertEquals(output.tier, "draft");
    assertEquals(output.durable, true);
    assert(
        (output.glb_url as string).startsWith("https://three.ws/cdn/forge/"),
    );
    assert((output.glb_url as string).endsWith(".glb"));
    // one running poll + the terminal one
    assertEquals(result.timing.attempts, 2);
});

Deno.test("threews: a polled high-tier job bills one model at $0.50", async () => {
    for (const id of GENERATION) {
        const result = await replay(
            id,
            "job-succeeded-high",
            inputFor(id, { tier: "high" }),
        );
        assertEquals(result.httpStatus, 200, id);
        assertEquals(result.isProviderError, false, id);
        assertEquals(result.usage, {
            credits: { default: HIGH_TIER_USD },
            evidence: { RESULT: 1 },
        }, id);
        const output = result.output as Record<string, unknown>;
        assertEquals(output.status, "done", id);
        assertEquals(output.durable, true, id);
        assert((output.glb_url as string).endsWith(".glb"), id);
        assertEquals(result.timing.attempts, 2, id);
    }
});

Deno.test("threews: the same polled job on the standard tier is free", async () => {
    const id = "threews#text-to-3d";
    const result = await replay(
        id,
        "job-succeeded-high",
        inputFor(id, { tier: "standard" }),
    );
    assertEquals(result.httpStatus, 200);
    assertEquals(result.usage, {
        credits: {},
        evidence: { RESULT: 0 },
    });
});

Deno.test("threews: a busy tier parks in the line, re-submits, then finishes", async () => {
    for (const id of GENERATION) {
        const result = await replay(id, "line-then-done");
        assertEquals(result.httpStatus, 200, id);
        assertEquals(result.isProviderError, false, id);
        const output = result.output as Record<string, unknown>;
        assertEquals(output.status, "done", id);
        assertEquals(output.tier, "standard", id);
        // the re-submit is the one poll
        assertEquals(result.timing.attempts, 1, id);
    }
});

Deno.test("threews: a failed job is a synthesized 500, zero-billed, with the job as data", async () => {
    for (const id of GENERATION) {
        const result = await replay(
            id,
            "job-failed",
            inputFor(id, { tier: "high" }),
        );
        assertEquals(result.isProviderError, true, id);
        assertEquals(result.httpStatus, 500, id); // OURS: the job failed
        assertEquals(result.providerHttpStatus, 200, id); // THEIRS: the GET was fine
        // a high-tier charge is refunded on failure, so nothing bills
        assertEquals(result.usage, { credits: {}, evidence: {} }, id);
        const output = result.output as Record<string, unknown>;
        assertEquals(output.code, "all_lanes_failed", id);
        assert((output.message as string).startsWith("Every 3D engine"), id);
        // fromError keeps the synthesized body, the job's own answer inside
        const raw = output.raw as Record<string, Record<string, unknown>>;
        assertEquals(raw.job.status, "failed", id);
        assertEquals(raw.job.reason, "all_lanes_failed", id);
    }
});

Deno.test("threews: a failing status GET THROWS rather than abandoning a paid job", async () => {
    for (const id of GENERATION) {
        const unit = await testSealedUnit(id);
        const chain = await fixture("poll-unavailable");
        await assertRejects(
            () =>
                runEndpoint({
                    unit,
                    input: inputFor(id, { tier: "high" }),
                    mode: "replay",
                    fixture: chain,
                }),
            Error,
            "503",
        );
    }
});

Deno.test("threews: a 2xx submit with no glb_url and no job_id THROWS", async () => {
    for (const id of GENERATION) {
        const unit = await testSealedUnit(id);
        const chain = await fixture("submit-no-handle");
        await assertRejects(
            () =>
                runEndpoint({
                    unit,
                    input: inputFor(id),
                    mode: "replay",
                    fixture: chain,
                }),
            Error,
            "neither a glb_url nor a job_id",
        );
    }
});

Deno.test("threews: no API key is a 401 as data, zero-billed, on every endpoint", async () => {
    for (const id of [...GENERATION, COLOR]) {
        const result = await replay(id, "sign-in-required");
        assertEquals(result.isProviderError, true, id);
        assertEquals(result.httpStatus, 401, id);
        assertEquals(result.usage, { credits: {}, evidence: {} }, id);
        const output = result.output as Record<string, unknown>;
        assertEquals(output.code, "sign_in_required", id);
        assertEquals(
            output.message,
            "Sign in to make a 3D model. A three.ws account is free.",
            id,
        );
        const raw = output.raw as Record<string, unknown>;
        assertEquals(raw.api_keys_url, "/dashboard/api-keys", id);
    }
});

Deno.test("threews: the color split answers in one call, free, with the slots", async () => {
    const result = await replay(COLOR, "color-print-succeeded");
    assertEquals(result.httpStatus, 200);
    assertEquals(result.isProviderError, false);
    assertEquals(result.timing.attempts, 0);
    const output = result.output as Record<string, unknown>;
    assertEquals(
        output.file_url,
        "https://three.ws/api/slicer/a4b7fc9c-b41c-4862-b875-a746528a0d65/80mm/4color/model.3mf",
    );
    assertEquals(output.format, "3mf");
    // the real 4-way split of the owl, darkest body tone first
    assertEquals(output.filaments, [
        { slot: 1, hex: "#2B3B3C", share: 0.4571 },
        { slot: 2, hex: "#111919", share: 0.2238 },
        { slot: 3, hex: "#4A7B7F", share: 0.1948 },
        { slot: 4, hex: "#765E48", share: 0.1242 },
    ]);
    assertEquals(output.size_mm, [78.6, 66.3, 80]);
    const links = output.slicer_links as Record<string, string>;
    assert(links.orcaslicer.startsWith("orcaslicer://open?file="));
    assert(links.bambu_studio.startsWith("bambustudio://open?file="));
});

Deno.test("threews: a colorless model is a 422 no_color as data, never billed", async () => {
    const result = await replay(COLOR, "color-print-no-color");
    assertEquals(result.isProviderError, true);
    assertEquals(result.httpStatus, 422);
    assertEquals(result.usage, { credits: {}, evidence: {} });
    const output = result.output as Record<string, unknown>;
    assertEquals(output.code, "no_color");
    assertEquals(
        output.message,
        "this model carries no color to split into filaments.",
    );
});

/** Estimates are PURE: a transport that rejects proves no IO happens. */
async function estimateFor(id: string, body: Json) {
    const engine = new Engine({
        transport: directTransport({
            params: () => Promise.resolve({ apiKey: "test-key" }),
            fetch: () => Promise.reject(new Error("estimate must not do IO")),
        }),
    });
    const loaded = await engine.load(await testSealedUnit(id));
    return loaded.estimate({ body });
}

Deno.test("threews: estimates hold $0.50 for high and nothing for the free tiers", async () => {
    for (const id of GENERATION) {
        const base = inputFor(id).body as Record<string, Json>;
        assertEquals(
            await estimateFor(id, { ...base, tier: "high" }),
            { credits: { default: HIGH_TIER_USD }, evidence: { RESULT: 1 } },
            id,
        );
        for (const tier of ["draft", "standard"]) {
            assertEquals(
                await estimateFor(id, { ...base, tier }),
                { credits: {}, evidence: { RESULT: 0 } },
                `${id} ${tier}`,
            );
        }
        // no tier: three.ws defaults to standard, which is free
        const { tier: _omit, ...noTier } = base;
        assertEquals(
            await estimateFor(id, noTier),
            { credits: {}, evidence: { RESULT: 0 } },
            `${id} default tier`,
        );
    }
});

Deno.test({
    name: "threews#text-to-3d live: a draft model is generated and free",
    ignore: liveSkip("threews"),
    fn: async () => {
        const id = "threews#text-to-3d";
        const result = await runEndpoint({
            unit: await testSealedUnit(id),
            input: inputFor(id),
            mode: "live",
        });
        assertEquals(result.httpStatus, 200);
        const output = result.output as Record<string, unknown>;
        assertEquals(output.status, "done");
        assert((output.glb_url as string).startsWith("https://"));
        assertEquals(result.usage, { credits: {}, evidence: { RESULT: 0 } });
    },
});

Deno.test({
    name: "threews#image-to-3d live: one real photo becomes a free draft model",
    ignore: liveSkip("threews"),
    fn: async () => {
        const id = "threews#image-to-3d";
        const result = await runEndpoint({
            unit: await testSealedUnit(id),
            input: inputFor(id),
            mode: "live",
        });
        assertEquals(result.httpStatus, 200);
        const output = result.output as Record<string, unknown>;
        assertEquals(output.status, "done");
        assert((output.glb_url as string).startsWith("https://"));
        assertEquals(result.usage, { credits: {}, evidence: { RESULT: 0 } });
    },
});

Deno.test({
    name:
        "threews#api/print/color live: a real creation splits into 4 filaments",
    ignore: liveSkip("threews"),
    fn: async () => {
        const result = await runEndpoint({
            unit: await testSealedUnit(COLOR),
            input: inputFor(COLOR),
            mode: "live",
        });
        assertEquals(result.httpStatus, 200);
        const output = result.output as Record<string, unknown>;
        assert((output.file_url as string).endsWith("/model.3mf"));
        assertEquals((output.filaments as unknown[]).length, 4);
    },
});
