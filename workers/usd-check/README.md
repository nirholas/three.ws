# usd-check

Validates USD and USDZ files, and reports what is inside them. It runs two validators: OpenUSD's own rules (the ones behind the `usdchecker` command) and NVIDIA's Asset Validator.

## Run it

```bash
docker build -t usd-check workers/usd-check
docker run --rm -p 8080:8080 -e API_KEY=dev usd-check

curl http://localhost:8080/validate \
  -H 'Authorization: Bearer dev' --data-binary @model.usdz
```

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `MAX_CONCURRENT` | `2` | Checks running at once |
| `CHECK_TIMEOUT_SECONDS` | `60` | Time allowed for one check |
| `CHECK_MEMORY_BYTES` | 4 GiB | Memory allowed for one check |

## API

Both endpoints take the raw file as the body, up to 64 MB. Files are deleted after each request.

| Endpoint | Returns |
|---|---|
| `POST /validate` | `passed`, `openusd`, and errors and warnings from `usdchecker` and `asset_validator` |
| `POST /inspect` | Units, up axis, size, layers, variant sets, references, payloads and counts |
| `GET /health` | The OpenUSD version |

`passed` is true when `usdchecker` finds no errors. Asset Validator is stricter, so its result is listed beside it and does not change `passed`.

The status is `400` when OpenUSD cannot open the file, `401` without the right key, `413` above 64 MB and `422` when the stage is too large or too deep to check within the limits.

Only what you upload is checked. A file that points to other files on disk is refused or reported as incomplete, so package the asset as USDZ first.

## Safety

Each check runs in its own process with limits on memory and time ([isolate.py](isolate.py)). OpenUSD can open any file that process can read, and a stage that pulls one in is refused. Run the service in its container, not on a machine with files you care about.

## Tests

```bash
pip install -r requirements.txt
python test_check.py
```

The image build runs them too.

## Licences

OpenUSD (`usd-core`) and `omniverse-asset-validator` are installed from PyPI under their own licences.
