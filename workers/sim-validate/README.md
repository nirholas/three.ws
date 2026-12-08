# sim-validate: does the exported asset behave in a simulator?

`workers/usd-export` writes physics onto every Forge model: convex hulls, a mass,
a friction material and a class label. This worker checks that what was written
actually works when a simulator loads it. For one exported `asset.usd` it:

1. **Drops it** from 20 cm above a floor in seven orientations (the six faces
   plus one seeded tilt), in two engines that share no code:
   - **NVIDIA ovphysx** (PhysX 5 as a library, through ovstage), the primary engine;
   - **Newton** (Apache-2.0, built on NVIDIA Warp), which parses the file's
     `UsdPhysics` schemas itself and builds its own scene.

   Every drop must fall, come to rest, stay above the floor and never gain
   energy. The engines' verdicts are combined, never averaged: when they
   disagree the report says so and keeps both.
2. **Looks at it** with **NVIDIA ovrtx** (the Omniverse RTX renderer as a
   library): eight cameras on a ring, each with color, semantic segmentation,
   the semantic id map and depth. The asset's class label must come back in
   the segmentation of at least three views in four. The ground carries a
   label in both semantic schemas as a control, so a lost label is told apart
   from a renderer that only reads the older Omniverse `SemanticsAPI` form.

Static colliders (buildings, terrain, trees) and rigged characters (kinematic)
are not dropped: their physics is `not_applicable` and the sensor check still
runs. Every failure carries a cause and a plain-language fix (`checks.ADVICE`).

The result lands on the export job as its `simulation` field
(`api/_lib/sim-validate.js`), on the Forge OpenUSD panel and in the
`export_openusd` MCP tool. The export never waits for it: the files are ready
first, and the check is a separate step that can be pending, passed, failed,
unavailable or errored without touching the export.

GPU: a Cloud Run service with one NVIDIA L4, scaled to zero. ovphysx runs in its
deterministic CPU mode inside that process; ovrtx needs the RTX GPU.

## API

All routes except `/health` need `Authorization: Bearer $API_KEY`.

```
POST /check
  { usd_url, export_task_id?, seed? }
  -> 202 check record (queued or running)
     200 finished record on a cache hit

GET /checks/{check_id}
  -> { check_id, status: queued|running|done|error, stage, stages,
       simulation?: { checker, status, label, physics, sensors },
       files?: { simulation, frames: [...] }, error? }

GET /health -> { ok, service, checker, gpu, engines: { ovphysx, ovrtx, newton, warp, openusd } }
```

- `usd_url` must be an `https` URL ending in `.usd`, `.usda` or `.usdc` that
  resolves to a public address (`worker_security.assert_public_https_url`,
  vendored byte-identical from the other workers); the download is capped at
  128 MiB.
- Checks are content addressed: `check_id = sha256(checker, usd_url, seed)`.
  Posting the same asset again is a storage read, so the API asks on every
  poll. A record stuck in `queued` or `running` for 30 minutes is re-run;
  an errored check is answered from its record for 10 minutes, so polling does
  not restart a GPU run that just failed, and the next POST after that retries it.
- Stages, in order: `fetching`, `physics`, `sensors`, `uploading`.
- Results live at `gs://$GCS_BUCKET/sim/<check_id>/`: `status.json` (no-store),
  `simulation.json` (the full section with every drop trace and thresholds,
  immutable) and `frames/*.png` (color, semantic and depth per camera).

### `simulation.status`

| status | meaning |
|---|---|
| `passed` | every engine that ran passed every drop, and the label was seen |
| `failed` | at least one engine failed a drop, or the label was lost; `causes` and `advice` say why |
| `unavailable` | an engine or the renderer could not run here (for example, no NVIDIA GPU); `reason` says which |
| `not_applicable` (physics only) | a static collider or a kinematic character |

## Thresholds

Every number is in `checks.THRESHOLDS` with its unit and the reason it has that
value, and is written into each `simulation.json`. The short form:

| threshold | value | why |
|---|---|---|
| drop clearance | 0.20 m | a table-edge drop: exposes a bad hull or mass, small enough that everything well formed can rest |
| timestep | 1/240 s | a 20 cm drop lands at about 2 m/s, under 1 cm per step: thinner than any CoACD hull at the exporter's settings |
| time limit | 6 s | landing plus tipping or sliding ends within about 3 s at furniture scale; still moving at 6 s is rocking or rolling |
| rest window | 0.5 s | speeds must stay low for half a second, so the top of a bounce is not read as rest |
| rest speed | 0.05 m/s, 0.05 rad/s | under 1 mm or 0.05 degrees per 60 fps frame: no visible motion |
| floor penetration at rest | 1 cm (10% of the smallest side under 10 cm, never below 2 mm), read over the final half second | solver slop is millimeters; a body resting deeper is sunk into the floor. Read at rest, not at impact: checker v1 read the deepest instant and failed a figure that dipped 1.4 cm while toppling and rested 2 mm under |
| pass-through at any instant | a quarter of the smallest side, never below the rest limit | that deep, even for one frame, is a part going through the floor (a hull thinner than one step), whatever the solver does after |
| energy growth | 10% | a body dropped from rest can only lose energy; a gain means overlapping hulls are being pushed apart |
| sensor views | 3 of 4 cameras, 64 px minimum | one view may see only the floor past a thin edge; most views missing means the label is lost |

## Files

| file | role |
|---|---|
| `main.py` | FastAPI service: auth, validation, cache, GCS layout, background checks |
| `simulate.py` | runs every check on one asset; also a CLI (`python simulate.py asset.usd --out dir --engines newton`) |
| `checks.py` | thresholds, drop orientations, per-drop analysis, engine combination, sensor verdict, advice (pure numpy) |
| `stage_io.py` | reads the asset with OpenUSD and authors the physics and sensor scenes |
| `engine_ovphysx.py` | the ovphysx drop, in a child process (ovstage carries its own USD) |
| `engine_newton.py` | the Newton drop (XPBD, Warp deterministic mode, CUDA or CPU) |
| `sensor_ovrtx.py` | the ovrtx camera ring, in a child process |
| `eval_exports.py` | runs the check over many real exports and writes the per-class evaluation |
| `fixtures.py` | synthetic assets in the exporter's exact layout, for the tests |
| `worker_security.py` | vendored SSRF guard and error scrubbing (`npm run check:vendored`) |

## Test

```
cd workers/sim-validate
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python -m pytest -q test_checks.py test_main.py test_eval_exports.py
SIM_VALIDATE_NEWTON=1 python -m pytest -q test_checks.py -k newton   # a real Newton drop (about 20 s on CPU)
```

The same suite is the Docker build gate. ovphysx and ovrtx need an NVIDIA GPU
and are covered on the deployed service by the smoke check below.

## Deploy

The Artifact Registry repository is created once:

```
gcloud artifacts repositories create sim-validate --repository-format=docker \
  --location=us-central1 --project=aerial-vehicle-466722-p5
gcloud builds submit --config workers/sim-validate/cloudbuild.yaml \
  --substitutions=SHORT_SHA=manual$(date +%s) .
```

Then point the API at it (config only):

```
URL=$(gcloud run services describe sim-validate --region europe-west4 --format='value(status.url)')
gcloud run services update three-ws-api --region us-central1 --update-env-vars GCP_SIM_VALIDATE_URL=$URL
```

Smoke check (a real export, every engine and the renderer):

```
KEY=$(node scripts/read-service-env.mjs '^GCP_RECONSTRUCTION_KEY$' --raw)
curl -s -X POST "$URL/check" -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"usd_url":"https://storage.googleapis.com/three-ws-avatar-reconstructions/usd/<task>/asset.usd"}'
curl -s "$URL/checks/<check_id>" -H "authorization: Bearer $KEY"
```

## Licenses

Pinned versions are in `requirements.txt`; the Dockerfile installs exactly
those from PyPI, so the image is reproducible from this directory.
ovphysx and ovstage are wheels on PyPI. ovrtx 0.7.0 is published on PyPI as an
sdist only, a `wheel-stub` package whose build step downloads the matching
wheel from NVIDIA's own index (`https://pypi.nvidia.com/`); `pip install -r
requirements.txt` handles that with no extra flag, but the build host needs
outbound access to pypi.nvidia.com as well as pypi.org.

- **Newton 1.8.0** and **Warp 1.20.0**: Apache-2.0.
- **OpenUSD (usd-core 26.8)**: Tomorrow Open Source Technology License (Apache-2.0 based).
- **ovphysx 0.8.1, ovstage 0.4.0, ovrtx 0.7.0**: proprietary NVIDIA, free of
  charge from PyPI. The ovphysx wheel's LICENSE: "ovphysx Python wheel
  distributions are governed by the following NVIDIA Agreements: ... NVIDIA
  Software License Agreement ... and ... Product Specific Terms for Omniverse".
  ovrtx ships the NVIDIA Software License Agreement (last modified October 30,
  2025). The clauses this service depends on:
  - Running it as part of a service on our own infrastructure (Product
    Specific Terms, B.1, 1.1.2.1): "offer as a service the Software,
    Derivative Samples and Derivative Models as part of a Customer Product on
    infrastructure Customer owns or leases". The service returns check results
    and frames; it does not distribute the binaries.
  - Where it may run (Product Specific Terms, D.2, new section 8.15): "The
    following proprietary Software components are licensed solely to run on
    systems with NVIDIA Platforms: (a) NVIDIA software development kits ...,
    (b) NVIDIA drivers, and (c) NVIDIA Omniverse." So both run only on the L4
    service, never on CPU-only hosts; elsewhere the check reports them
    `unavailable`.
  - Use reporting (B.1, 1.7.2): "Customer must report upon NVIDIA's email
    request, no more than monthly, the Software in use".
  - Telemetry (Omniverse data collection): "Omniverse releases that collect
    data, collect it for the following purposes: (a) to properly configure and
    optimize products for use with the Software, and (b) to improve NVIDIA
    products and services." The image sets
    `NVIDIA_OMNIVERSE_PRODUCT_TELEMETRY_DISABLED=1`.
  - Pre-release (SLA section 3): "Pre-Release versions may not be fully
    functional ... not intended for use in business-critical systems ... NVIDIA
    may choose to abandon development and terminate the availability of a
    Pre-Release version at any time". The check never blocks an export for
    this reason, and Newton keeps giving a verdict if ovphysx goes away.
  - **Benchmarks (SLA section 8, item 9): "Customer may not distribute or
    disclose to third parties the results of benchmarking, competitive
    analysis, regression or performance data relating to the Software without
    the prior written permission from NVIDIA".** No ovphysx or ovrtx timing is
    published anywhere: not in docs, the changelog, the UI or a post. Pass
    rates and causes are check results, not performance data. Everything under
    `sim/` in the bucket is publicly readable, so `main.public_section` strips
    every timing that includes ovphysx or ovrtx run time (`seconds`,
    `wall_s_internal`) before `simulation.json` and `status.json` are written;
    the wall time goes to the service log only, and `api/_lib/sim-validate.js`
    never passes a wall time on to a visitor.
