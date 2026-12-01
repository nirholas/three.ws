# three.ws on the RapidAPI Hub

RapidAPI (rapidapi.com, Domain Rating 83) is the largest public API marketplace. A
public listing gets three.ws two things: discovery by developers who search the
Hub, and a followed link from each listing's "Product Website" field to
https://three.ws.

We list two free APIs as two separate Hub projects, so each gets its own page,
category and link:

| Hub project | Category | Import file | Auth |
|---|---|---|---|
| three.ws 3D API | Artificial Intelligence/Machine Learning | [three-ws-3d.openapi.json](three-ws-3d.openapi.json) | Keyless, except text-to-3D, which needs a free three.ws key as `Authorization: Bearer` |
| three.ws Crypto Data API | Finance | [three-ws-crypto.openapi.json](three-ws-crypto.openapi.json) | Keyless |

We do not sell through RapidAPI. Each project gets one free $0 BASIC plan. RapidAPI
only proxies the calls; consumers who want generation bring their own three.ws key.
The same endpoints keep answering directly at https://three.ws.

## Do not edit the JSON by hand

The files are generated from the catalogs that serve `/api/3d/openapi.json` and
`/api/crypto/openapi.json`, so the Hub listing cannot drift from the live API:

```bash
npm run build:rapidapi    # regenerate after a catalog change
npm run check:rapidapi    # fail when the committed files are stale (also run by tests/rapidapi-distribution.test.js)
npm run probe:rapidapi    # regenerate, then call every keyless GET on production with its prefilled example
```

What the generator ([scripts/build-rapidapi.mjs](../../scripts/build-rapidapi.mjs)) adds on top of the catalog output:

- **OpenAPI 3.0.3.** RapidAPI's import documents 3.0.x only, so the 3.1 catalog
  output is converted: type arrays become `nullable`, numeric exclusive bounds use
  the boolean form, `const` becomes `enum`, and `$schema` keys are dropped.
- **Hub listing fields in `info`:** `x-category`, `x-long-description` (a markdown
  overview with a quick start), `x-website`, `x-thumbnail` (the 512 px app icon),
  `termsOfService`, and `x-public: false`. The listing starts private and is made
  public in the UI as the last step.
- **Playground examples.** Every required input is prefilled from the example the
  catalog already documents, so "Test Endpoint" works on the first click. The probe
  proves each prefilled call answers 2xx.
- **The poll half of text-to-3D.** `GET /api/3d/generate?job=` is not a catalog
  entry. Without it a Hub consumer would get a job token and no way to redeem it.
- **A required `Authorization` header** on `POST /api/3d/generate`.

## The gateway and our rate limits

RapidAPI calls https://three.ws from its own egress IPs. The consumer's IP arrives
in `X-Forwarded-For`, and each request carries a per-project
`X-RapidAPI-Proxy-Secret`. When that secret matches `RAPIDAPI_PROXY_SECRET` on the
server, `clientIp()` ([api/_lib/rate-limit.js](../../api/_lib/rate-limit.js)) skips
the gateway hop and keys per-IP limits on the consumer. Without a match, every Hub
consumer shares one bucket on RapidAPI's egress IP, and one busy consumer
rate-limits all the others. Unsigned or wrongly signed requests keep the default
key, so sending the header gains a caller nothing
([tests/client-ip-rapidapi.test.js](../../tests/client-ip-rapidapi.test.js)).

Gateway limits that shape the design: requests time out after 180 seconds and request
bodies are capped at 50 MB. Text-to-3D is submit-then-poll, so it never holds a request
open. The slowest keyless call is a cold `/api/crypto/due-diligence` (34 seconds in one
measured run, over 60 in another, 0.1 seconds once cached for 5 minutes), which is why
the probe allows 170 seconds per call.

## Listing steps (owner, about 20 minutes)

Do these once per project, starting with the 3D API.

1. Sign in at https://rapidapi.com, open **Studio** and click **Add API Project**.
   Pick the personal workspace, not a team: personal projects go public with the
   visibility switch, and team projects wait for an organization admin's approval.
2. Choose **Import from OpenAPI** and upload the import file from the table above.
   The name, description, category, website, logo and long description are filled
   in from the file. RapidAPI builds the endpoint list and playground from it.
3. **Hub Listing > General.** Check the logo, the category and the website
   (`https://three.ws`). Under **Base URL** enter `https://three.ws`.
4. **Hub Listing > Definitions > Endpoints.** Open `POST /api/3d/generate` and confirm
   the **Header** tab lists `Authorization` as required, with the example
   `Bearer sk_live_your_three_ws_key`. Add it there by hand if the importer dropped it
   (OpenAPI tooling may ignore header parameters named `Authorization`). Crypto
   project: nothing to add.
5. **Hub Listing > Gateway > Firewall Settings.** Copy the **X-RapidAPI-Proxy-Secret**.
   Leave request schema validation off or set to log: set to block, it rejects
   headers the spec does not define.
6. **Monetize.** Keep the automatic BASIC plan at $0. Set a rate limit of 60 requests
   per minute, which matches our per-IP limits, so consumers see the limit on
   RapidAPI before they hit a 429 from us.
7. **Hub Listing > General.** Tick the terms checkbox and switch visibility from
   Private to Public.

After both projects exist, put both proxy secrets on the production service in one
command. This is a config-only update, which is pre-approved. The `^@^` prefix makes
`@` the separator so the comma stays inside the value:

```bash
gcloud run services update three-ws-api --region us-central1 --project three-ws \
  --account nich@three.ws \
  --update-env-vars "^@^RAPIDAPI_PROXY_SECRET=<3d secret>,<crypto secret>"
```

Use `--update-env-vars`, never `--set-env-vars`, which replaces the whole env set.

## Verify the live listing

1. In the 3D project's playground, run `GET /api/3d/inspect` with the prefilled URL.
   Expect 200 with a `validation` block.
2. Run `POST /api/3d/generate` with a real three.ws key in `Authorization`. Expect
   `status: "pending"` with a `job` token, or `"done"` with a `glbUrl`. A 401 means
   the gateway did not forward the header: re-check step 4.
3. Run `GET /api/3d/generate` with that `job` until it answers `done`.
4. In the Crypto project, run `GET /api/crypto/token` with the prefilled $THREE mint.
   Expect 200.
5. Open each public listing logged out and confirm the Product Website link points to
   https://three.ws. Then record the listing URLs in `data/listings.json` (entry
   `rapidapi-hub`) with status `live` and run `npm run listings:build`.
