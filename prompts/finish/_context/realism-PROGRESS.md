# Realism campaign progress

One dated line per finished order, appended by the order that ran.

- 2026-12-05 895 sam3d-body worker: built and tested on CPU (59 pytest + 15 vitest), staging script and Cloud Build config complete; NOT live. Owner steps remain: accept SAM License on HF, `HF_TOKEN=... npm run stage:sam3d-body -- --accept-sam-license`, `gcloud builds submit --config workers/model-sam3d-body/cloudbuild.yaml --substitutions=SHORT_SHA=manual$(date +%s) .`; then GPU proof of /v1/body.
- 2026-12-05 887-realism-01-licence-record-and-engine-catalog.md 488ddd70a1: October note corrected (MHR is Apache-2.0), docs/realism/licences.md register with banned list, and MHR, SAM 3D Body, gaussian-vrm (under evaluation) plus Anny added to /avatar-engines with tests.
- 2026-12-05 888-realism-02-skin-sss-webgl2.md 27b56c10a6 486cdcd462 31ae27bcde: screen-space skin SSS, `realism` option and shared material-hook plumbing shipped on WebGL2 with 53 tests and screenshots; NOT closed, the 8% GPU frame-time budget is unmeasured (headless SwiftShader only), so the order file stays with a Status paragraph.
- 2026-12-05 893-realism-07-mhr-template-glb.md aab40ba8a4 1c61ca7f3e 618c11cc61: mhr.glb (52 bones, Head mesh, ARKit-52 + 15 visemes, extras.reconstruction) with shape sidecar under 0.5 mm, fetch/build scripts, tests and viewer proof; order kept with a Status paragraph for the remaining items.
- 2026-12-05 891-realism-05-eye-shading.md a2d237ee39 a20ea754d7: eye shading (iris parallax, limbal ring, blink lid occlusion, wet line, detector + table) on WebGL2 with 23 tests; WebGPU TSL twin written, live render, parametric shots and hardware bench still open.
- 2026-12-05 890-realism-04-skin-micro-detail.md d7e35f80a3 5b84dac4d8 7e74f98370: skinDetail (pore normal, cavity, specular occlusion) on WebGL2 with a WebGPU TSL twin, 20 tests, close-up shots with 0 background pixels changed; order kept with a Status paragraph, hardware frame-time bench and live WebGPU render still open.
