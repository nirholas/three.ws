# usd-check

OpenUSD validation service behind the Validate panel of the `/usd` viewer. It takes a USD or USDZ stage and returns the report from two engines: OpenUSD's own `UsdValidation` framework (the rules the `usdchecker` command runs) and NVIDIA's Asset Validator.

The stage passes when `usdchecker` reports zero errors. The Asset Validator report is returned beside it and keeps its own error and warning lists.

## API

`POST /validate` with the raw stage bytes as the body and `Authorization: Bearer <API_KEY>`. Response:

```json
{ "passed": true, "openusd": "26.8", "usdchecker": { "errors": [], "warnings": [] }, "asset_validator": { "errors": [], "warnings": [] } }
```

`400` when OpenUSD cannot open the bytes, `401` without the key, `413` above 64 MB. `GET /health` reports the OpenUSD version. The service is stateless: the stage is written to a temp directory, validated and deleted.

The API proxy is `api/usd/validate.js` (env `GCP_USD_CHECK_URL`, `GCP_RECONSTRUCTION_KEY`).

## Build and deploy

The image build runs `test_check.py` (a passing layered stage, a defective stage, a USDZ package, garbage input), so a regression fails the build.

```
gcloud builds submit --config workers/usd-check/cloudbuild.yaml --project aerial-vehicle-466722-p5 .
```

Scale to zero, 2 vCPU, 2 GiB. `worker_security.py` is vendored byte-identical (`npm run check:vendored`).

OpenUSD is Pixar's, under the TOST 1.0 license; the Asset Validator is Apache-2.0.
