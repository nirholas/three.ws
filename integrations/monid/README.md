# three.ws in the Monid connector directory

A connector that lists three.ws in [Monid](https://monid.ai), the pay-per-call API directory that agents use through Claude and other MCP clients. Monid builds its catalog from the open-source framework at [monid-ai/monid](https://github.com/monid-ai/monid) (MIT). A provider gets listed when a pull request adds `connectors/<name>/` there and Monid reviews it by hand.

With this connector a Monid user can do the whole "photo or sentence to a multi-color print" flow on three.ws, in plain HTTP calls billed through Monid:

1. `threews#text-to-3d` or `threews#image-to-3d` makes a textured GLB.
2. `threews#api/print/color` turns that model into a painted multi-filament 3MF that OrcaSlicer and Bambu Studio slice straight into AMS, MMU or tool-changer color changes.

```
connectors/threews/
├── provider.ts                    # auth (Bearer API key), base URL, the async Forge lifecycle, error digest
├── schema/                        # zod fragments shared by both generation endpoints
├── endpoints/
│   ├── text-to-3d/                # POST /api/forge with a prompt
│   ├── image-to-3d/               # POST /api/forge with 1 to 6 photo URLs
│   └── color-print/               # POST /api/print/color (id threews#api/print/color)
├── fixtures/*.json                # replay chains, trimmed, no owner tokens
├── test-inputs.json               # one request body per endpoint
└── lifecycle.test.ts              # 13 replay tests + 3 live tests gated on a key
```

## Endpoints and pricing

Prices come from <https://three.ws/docs/forge> and are drawn from the calling three.ws account's prepaid credits.

- `threews#text-to-3d`: free on the `draft` and `standard` tiers. `high` is $0.50 per finished model, refunded if the job fails. The connector sends `pay_with: "credits"` for `high`, so the charge needs no browser.
- `threews#image-to-3d`: same tiers and prices.
- `threews#api/print/color`: free. Needs an account, because a `glb_url` conversion writes a new file to three.ws storage.

## How the lifecycle maps onto Forge

`POST /api/forge` answers one of three ways, and the provider handles each:

- **Finished in the request** (fast lanes and cache hits): `status: "done"` with a `glb_url`. The run settles at once.
- **A job to poll:** a `job_id` (an `f1.` handle). The run polls `GET /api/forge?job=<handle>` until `done` or `failed`. A failed job settles as a synthesized 500 that carries the job's own error code (for example `all_lanes_failed`) and is never billed.
- **A waiting line** (`429 forge_queued`): every engine for the tier is busy and no job exists yet. The run parks and re-submits after the line's `check_again_seconds`.

A failed status poll throws (retriable) instead of settling, so a network blip never abandons a high-tier model the caller is paying for. A 2xx submit with neither a `glb_url` nor a `job_id` throws rather than billing an empty success.

## Fixtures

Five chains are real responses recorded against <https://three.ws> on 2026-12-06: `inline-done`, `job-succeeded` (captured with Monid's own `deno task record`, a draft photo-to-3D job with six running polls cut to one), `color-print-succeeded`, the 401 body in `sign-in-required` and the finished body in `line-then-done`. Two edits only: `manage_token` removed everywhere, and the recorded job handle swapped for a stand-in because the real one encodes an internal worker address.

The rest are built field for field from the three.ws source because they cannot be recorded on demand: `job-succeeded-high` (a high-tier model costs real credits), `job-failed`, `poll-unavailable`, `submit-no-handle`, the 429 inside `line-then-done`, and `color-print-no-color`.

## Verify

```bash
npm run check:integrations -- monid
```

Clones monid-ai/monid into `~/.cache/three-ws/monid`, copies this connector in, adds the three ids to `connectors/ids.lock.json`, and runs `deno fmt --check`, `deno lint`, `deno check` and the replay suite. Needs [Deno](https://deno.com) 2 (`curl -fsSL https://deno.land/install.sh | sh`). No network after the clone and no key.

The live tests run the real API when a key is present:

```bash
cd ~/.cache/three-ws/monid
THREEWS_CREDENTIALS_API_KEY=<a three.ws API key> \
  deno test --allow-read --allow-env --allow-write --allow-net connectors/threews/
```

Results on 2026-12-06: text-to-3d passed (16 s) and image-to-3d passed (2 min 25 s) against production. The color live test answers 404 until the `POST /api/print/color` endpoint is deployed.

Create a key at <https://three.ws/dashboard/api-keys>.

Submitting: [SUBMITTING.md](./SUBMITTING.md).
