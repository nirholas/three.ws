# PopSign ASL v1.0: data and pipeline

The word model is trained on **PopSign ASL v1.0** (Starner et al., NeurIPS 2023
Datasets and Benchmarks; Georgia Tech, RIT and the Deaf Professional Arts
Network): 250 isolated signs from the MacArthur-Bates Communicative Development
Inventory, recorded by Deaf and hard-of-hearing signers on phones.

- Source: https://signdata.cc.gatech.edu/data/popsign_v1_0/ (public, no
  account or token). Only the `game/` recordings are used; PopSign files the
  other takes under `non-game/` because they show a different sign than the
  label.
- Licence: CC BY 4.0. Wherever the model's guesses are shown, credit it as:
  `Word signs: model trained by three.ws on PopSign ASL v1.0 (Starner et al., Georgia Tech, RIT and DPAN), CC BY 4.0.`
  (`SIGN_ATTRIBUTION` in `src/sign-guesses.js`).
- Splits: the release's own `train/`, `val/` and `test/` folders, which are
  disjoint by signer. `train_islr.py` refuses to start if a signer appears in
  two splits, and `eval_islr.py` re-checks the test signers against the
  training run's `splits.json`, so the test score always measures people the
  model never saw.

## Layout in GCS (`gs://three-ws-datasets/popsign_v1_0/`)

| Prefix | What |
|---|---|
| `raw/game/<split>/<sign>.tar` | Untouched archive mirror (Coldline), so a re-extraction never depends on the host. |
| `landmarks/<split>/<sign>.npz` | `frames` (float16, all clips concatenated, 390 columns), `lengths`, `signers`, `files`, `fps`. |
| `manifest/<split>/<sign>.json` | Archive URL, `archive_sha256`, byte and video counts, every signer id, MediaPipe version and `holistic_landmarker.task` sha256, extraction stats. |
| `code/<run>/` | The exact code a job ran, staged before submission. |
| `runs/<run>/` | Training outputs: `signs.tflite`, `signs_labels.json`, `metrics.json`, `history.csv`, `splits.json`, and `eval/report.{json,md}`. |

One archive is published damaged: `game/test/into.tar` (348,962,816 bytes,
sha256 `152a48ca...0a56`) stops inside its 90th clip. `prepare_popsign.py`
keeps the 89 complete clips and records `"truncated_source": true` in that
manifest; a download that ends short of its `Content-Length` is a dropped
connection instead and is retried.

Every manifest records the SHA-256 of the archive it was extracted from. Once
all 750 manifests exist, collect them into `archives.sha256` beside this file
(`sha256sum` format, paths relative to the release root), so a later download
can be checked against the one the model was trained on with
`sha256sum -c archives.sha256`:

```sh
gcloud storage cp -r gs://three-ws-datasets/popsign_v1_0/manifest . && python3 -c "import json,glob; [print(f\"{m['archive_sha256']}  game/{p.split('/')[-2]}/{p.split('/')[-1][:-5]}.tar\") for p in sorted(glob.glob('manifest/*/*.json')) for m in [json.load(open(p))]]" > archives.sha256
```

## Landmarks match the browser exactly

`prepare_popsign.py` runs each video through MediaPipe HolisticLandmarker with
the same `holistic_landmarker.task` (sha256
`e2dab61191e2dcd0a15f943d8e3ed1dce13c82dfa597b9dd39f562975a50c3f8`) and
tasks-vision release `src/sign-input.js` loads, and keeps the 390 columns
`GET /schema?mode=signs` serves (130 landmarks: 76 face points, 21 per hand
and 12 pose points; the x block, then y, then z, see `columns.py`). Missing hands are NaN, as in the browser. Frames are downscaled
to a 960-pixel long side before detection.

## Running it

1. **Extract** (Cloud Run job, one task per archive, 750 tasks, us-east1):
   ```sh
   python prepare_popsign.py --print-plan --out . > plan.json   # once; order test, val, train
   gcloud storage cp columns.py prepare_popsign.py prepare_job.sh requirements-prepare.txt plan.json \
     ../inference_args.json gs://three-ws-datasets/popsign_v1_0/code/prepare-v4/
   gcloud run jobs replace prepare-job.yaml --region us-east1 --project aerial-vehicle-466722-p5
   gcloud run jobs execute popsign-prepare --region us-east1 --project aerial-vehicle-466722-p5
   ```
   A task whose manifest exists is skipped, so re-executing only redoes the
   archives that failed. Parallelism stays at 24: the Georgia Tech host is one
   server, and more concurrent downloads make it refuse everyone.
2. **Train and evaluate** (one NVIDIA L4): stage the code as the header of
   `train-job.yaml` shows, then submit it as a Vertex AI custom job
   (`train-job.yaml`) or as the Cloud Run job in `train-job-cloudrun.yaml`
   (europe-west4, away from the regions the Forge GPU lanes serve from). `train_job.sh` trains on
   `train` with `val` for checkpoint selection, exports a builtins-only TFLite,
   checks TFLite/Keras parity, then runs `eval_islr.py` on `test` and uploads
   the report. The job exits non-zero when top-1 is below 0.80; the report is
   uploaded either way.
3. **Install** a model that met the bar: copy `signs.tflite` and
   `signs_labels.json` from the run to `gs://three-ws-model-weights/popsign-250/`.
   `cloudbuild.yaml` stages that prefix into `signs-weights/` and the
   Dockerfile bakes it into the image. With the prefix empty the worker serves
   fingerspelling only and `/recognize-signs` answers 503.

The run's `eval/report.md` is the record of the shipped model's score, per
sign and overall; the worker image is built only from a run whose report
clears the bar.

Local tests: `python -m pytest training/` (columns, prepare, the loss, the eval signer check) and
`python -m pytest test_signs_decode.py test_model_smoke.py` from the worker
directory (the smoke test skips without weights).
