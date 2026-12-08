# Provenance: word-level sign model

| Part | Source | Licence |
| --- | --- | --- |
| Architecture reference | Kaggle "Google - Isolated Sign Language Recognition" 1st-place solution | MIT (verified against the upstream LICENSE file) |
| Training corpus | PopSign ASL v1.0 game recordings, 250 signs, from https://signdata.cc.gatech.edu/data/popsign_v1_0/ (archive hashes in each manifest under `gs://three-ws-datasets/popsign_v1_0/manifest/`) | CC BY 4.0, attribution required |
| Landmark extractor | MediaPipe HolisticLandmarker, `holistic_landmarker.task` sha256 `e2dab61191e2dcd0a15f943d8e3ed1dce13c82dfa597b9dd39f562975a50c3f8` (the file the browser loads) | Apache-2.0 |
| Our code | `training/` in this directory | repository licence |

Weights are trained by us from the corpus above; no third-party weights are
shipped. Credit PopSign ASL (Starner et al., Georgia Tech / RIT) wherever the
word-level mode is shown (`SIGN_ATTRIBUTION` in `src/sign-guesses.js`, shown
under the guesses). Weights are never committed: a model that clears the 80%
signer-disjoint bar in `training/eval_islr.py` is copied to
`gs://three-ws-model-weights/popsign-250/` and baked into the worker image by
`cloudbuild.yaml`. The run that produced it keeps its splits, metrics and
evaluation report under `gs://three-ws-datasets/popsign_v1_0/runs/<run>/`, and
the exact code it ran under `code/<run>/` in the same bucket.
