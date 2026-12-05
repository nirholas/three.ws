# Realism campaign progress

One dated line per finished order, appended by the order that ran.

- 2026-12-05 895 sam3d-body worker: built and tested on CPU (59 pytest + 15 vitest), staging script and Cloud Build config complete; NOT live. Owner steps remain: accept SAM License on HF, `HF_TOKEN=... npm run stage:sam3d-body -- --accept-sam-license`, `gcloud builds submit --config workers/model-sam3d-body/cloudbuild.yaml --substitutions=SHORT_SHA=manual$(date +%s) .`; then GPU proof of /v1/body.
- 2026-12-05 887-realism-01-licence-record-and-engine-catalog.md 488ddd70a1: October note corrected (MHR is Apache-2.0), docs/realism/licences.md register with banned list, and MHR, SAM 3D Body, gaussian-vrm (under evaluation) plus Anny added to /avatar-engines with tests.
