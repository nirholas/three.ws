# Home configurator

A floor plan becomes a walkable, furnished house with priced options. A buyer opens `/homes/<plan>`, walks the rooms, switches finishes, ceiling height, roof and facade, and sees the price and the rules update live. Every number is re-derived on the server, so a price on screen is a price the builder can honor.

The sample home is `/homes/two-bed-apartment`.

## What a buyer can do

- Three views: Exterior (orbit, with roof and cladding), Dollhouse (roof and ceilings off so every room shows) and Walk inside (first person, collision checked, keyboard, touch pad or drag to look).
- Pick options. Choices a rule blocks are disabled with the reason ("needs the 9 ft ceilings", "not available with the flat roof").
- Copy a link that holds the exact configuration (`?c=group~option.group~option`).
- Download an itemized PDF summary, built in the browser.
- View the live configured house in AR (WebXR on Android, Quick Look on iPhone).
- Ask a question. Answers come from the options file only, so the assistant never invents a price or a feature.
- Ask the builder to call, or reserve a lot. This sends the signed configuration to the builder. No payment happens.

## How the plan becomes a house

The plan comes from the existing floor plan pipeline (`src/floorplan/`): the same vectorizer, plan model and 3D builder as [Floor Plan to 3D](floor-plan-to-3d.md). Nothing new traces images. The house layer (`src/homes/house.js`) adds ceilings, a roof (flat with parapet, hip or gable), exterior cladding cut around openings, and the material targets that options change. The floor plan page also accepts a PDF plan now: page 1 is rasterized with pdf.js and then traced like any image.

Furniture is laid out per room by `src/homes/layout.js` (pure geometry: wall, headboard, in front of, beside and centered placement, door clearance, no overlaps). Models come from the catalog first, with the free Forge lane filling any role the catalog lacks. Kitchen runs and taps are procedural so they carry the cabinet, counter and fixture options.

## Options file

Options are groups of `material`, `structural` or `package` kind. Each option has an integer price in cents, optional `requires`, `excludes`, `only_with` and plan applicability, and effects:

- `material`: target, color, roughness, metalness
- `ceiling_height`: metres
- `roof`: style `gable`, `hip` or `flat`, and pitch
- `facade`: `modern`, `traditional` or `craftsman`
- `flag`: a named marker for the builder's order system

`src/homes/rules.js` is isomorphic: the buyer page and `api/homes.js` run the same code. See `data/homes/two-bed-apartment/options.json` for a complete example.

## Builder workflow (local CLI, no admin page)

```
npm run homes -- trace plan.png --name "Larkspur" --labels labels.json --out plan.json
npm run homes -- publish larkspur --plan plan.json --options options.csv --builder "Acme Homes" \
  --lead-url https://crm.example/hook --lead-secret <secret> --new-ingest-token --prod-env
npm run homes -- furnish larkspur --forge --prod-env
npm run homes -- slim larkspur --prod-env
npm run homes -- ingest larkspur export.csv --prod-env
npm run homes -- show larkspur --prod-env
```

`--prod-env` reads its settings from the `three-ws-api` Cloud Run service. Production moved off Google Cloud on 2026-12-12 ([ops/oracle-production.md](ops/oracle-production.md)), so until that loader reads the new server, set the `S3_*` variables and `WALLET_ENCRYPTION_KEY` in the shell instead of passing the flag.

`--local` writes the record under `data/homes/<slug>/` in the repo instead of object storage, and refuses `--lead-url` and `--lead-secret` because the repo is public. `--new-ingest-token` prints a token once and stores only its hash.

The lead URL and HMAC secret are never stored in the clear. The object-storage bucket serves every key at its public domain, so both live only inside `builder.lead_sealed`, one secret-box ciphertext (`api/_lib/secret-box.js`) that `api/homes.js` opens in memory. A write that carries lead settings therefore needs the production secret-box key, which `--prod-env` loads from Cloud Run into the CLI process only. Records written before sealing still load, and the next write seals them. If this process cannot open a sealed blob, the blob is kept (a later write does not erase the builder's settings) and leads stay off until the right key is back.

### Furniture models sized for phones

A house draws a dozen furniture models at once, and a Forge model arrives at 5 to 13 MB with 2048 or 4096 px PNG textures. `furnish` therefore slims every model it picks, and `slim` does the same for a home that is already furnished: each model is brought inside 25,000 triangles and 1024 px textures re-encoded as WebP, with dedup, weld and prune (`scripts/lib/slim-furniture.mjs`, gltf-transform with meshoptimizer and sharp). The meshoptimizer error bound is loosened step by step until the triangle budget holds, and stops at 5% of the model's size so a piece never collapses. The output stays standard glTF 2.0 plus `EXT_texture_webp`, which GLTFLoader reads without extra decoders. Each slimmed model is stored at `homes/<slug>/furniture/<role>-<sha256 prefix>.glb` and the home points at its `/cdn/` URL. Models already inside the budget keep their URL, and a model that fails to download or slim keeps its original URL, with the failure printed.

The models always go to object storage, so `slim --local` (which rewrites `data/homes/<slug>/home.json`) still needs `--prod-env`. While the R2 credential is rejected, writes land in the fallback bucket when `STORAGE_FALLBACK_BUCKET` names one; a Google Cloud bucket is signed with your gcloud operator identity (`scripts/lib/operator-gcp-token.mjs`, which refreshes the token on runs longer than its lifetime; set `CLOUDSDK_CORE_ACCOUNT` to choose the account).

Measured on the sample home on 2026-12-02, the twelve models went from 55.4 MB to 11.0 MB. For example, the bed went from 13.43 MB (50,466 triangles, 4096 px) to 1.08 MB (25,000 triangles, 1024 px), and the sink from 5.62 MB to 0.80 MB. Side-by-side renders of each model before and after look the same. On phone emulation (390x844 at DPR 2) the buyer page loaded in 11.8 s instead of 25 s, and on /floor-plan-to-3d the furniture finished 2.2 s after the 3D view instead of 6.6 s.

### ERP price feed

`POST /api/homes?action=ingest&plan=<slug>` with `Authorization: Bearer <ingest token>` and a CSV body replaces the plan's options and prices. The CSV columns are mapped by `src/homes/options-csv.js`. Prices are integer cents internally; the version hash changes whenever an option or price changes, so a buyer holding an old quote gets `409 stale_options`.

## API

- `GET /api/homes?plan=<slug>`: the home. Never includes the builder's lead URL, secret or ingest token hash.
- `POST /api/homes?action=quote`: `{ plan, selection, total?, version? }` returns an itemized quote. `422 invalid_selection` lists the broken rules, `409 price_mismatch` and `409 stale_options` protect a stale screen.
- `POST /api/homes?action=lead`: re-verifies the quote and POSTs it, HMAC-SHA256 signed in `x-three-ws-signature`, to the builder's endpoint. `503 lead_not_configured` when none is set.
- `POST /api/homes?action=ask`: `{ plan, question, selection? }`.
- `POST /api/homes?action=ingest`: see above.

Quote and lead calls are rate limited per IP.

## AR variants (glTF)

"View in AR" exports the house as a GLB and adds `KHR_materials_variants` (`src/homes/khr-export.js`, test `tests/homes-khr-export.test.js`): every single-select material group (flooring, cabinets, counters, fixtures) becomes a set of variants on the surfaces it targets, and the buyer selection is the default material. Viewers that support the extension can switch finishes without a rebuild; iOS Quick Look uses the USDZ built from the plain house.

## OpenUSD export

"Download USD" on the buyer page writes a `.usda` stage from `src/homes/usd.js`: wall pieces cut around every door and window, a floor mesh per room, and one variant set per option group (a multi-choice group becomes one on/off set per option). The stage opens in the `/usd` viewer, which loads it through `src/usd/usd-loader.js`, and switching a variant there changes the house. A ceiling height variant rebuilds the wall pieces over each opening at that height; a floor or wall material variant sets the display colour of the surfaces it targets. Each variant carries `home:priceCents`, and the root carries `home:totalCents` and the options version. Facade, roof and furniture-only options carry their effect as `home:*` custom data, since the stage models the shell and floors only. Everything a variant must change is authored only inside variants, because a plain opinion in the layer is stronger than every variant and would pin the value.

Proof: `tests/homes-usd.test.js`, plus an OpenUSD run in which the exported stage opened, listed every group as a variant set, and moved the tallest wall top from 2.75 m to 2.45 m and 3.05 m as the ceiling variant switched.

## Tests and proof

- `tests/homes-rules.test.js`, `tests/homes-layout.test.js`, `tests/homes-api.test.js`, `tests/homes-usd.test.js`, `tests/homes-slim-furniture.test.js`
- Browser proof: `node scripts/homes-browser-check.mjs [baseUrl] [--phone]` drives the real page, switches options, blocked picks, modes and walking, and reports console problems, option switch time and horizontal overflow.
