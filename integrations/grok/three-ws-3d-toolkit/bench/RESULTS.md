# Benchmark results

Run on 2026-12-19 08:26 UTC by `node scripts/bench.mjs`. Host: 4× Intel(R) Xeon(R) CPU @ 2.20GHz, load average 3.7 at the end, Node v26.15.0, no GPU (SwiftShader).
Models: KhronosGroup/glTF-Sample-Assets @ 6927e3f72051 (see bench/MODELS.md). Cold renderer start (first render after launch): 8.8 s.

## optimize_model

Proof renders: 6 views at 320 px, same cameras before and after; SSIM over the object's pixels (1 = identical).
⚠ = at least one view is below the preset's default `min_ssim` (0.97 web, 0.93 mobile): with the default `on_regression: "refuse"` that result is not written. The bench runs with `warn` so every number is measured.

| Model | Before | `web` after | Reduction | min SSIM | `mobile` after | Reduction | Triangles rendered (mobile) | min SSIM | Texture GPU before → mobile |
|---|---|---|---|---|---|---|---|---|---|
| ABeautifulGame | 41.0 MB | 13.2 MB | 67.7% | 0.9855 | 10.1 MB | 75.4% | 1,499,072 → 761,344 | 0.9508 | 704.0 MB → 176.0 MB |
| AntiqueCamera | 16.7 MB | 3.7 MB | 77.9% | 0.985 | 0.9 MB | 94.4% | 20,066 → 10,032 | 0.8959 ⚠ | 128.0 MB → 32.0 MB |
| Corset | 12.9 MB | 1.6 MB | 87.6% | 0.9953 | 0.5 MB | 96.3% | 18,324 → 9,162 | 0.9765 | 64.0 MB → 16.0 MB |
| BoomBox | 10.1 MB | 0.7 MB | 93.0% | 0.9808 | 0.2 MB | 98.0% | 6,036 → 3,017 | 0.9299 ⚠ | 85.3 MB → 21.3 MB |
| Lantern | 9.1 MB | 1.5 MB | 83.6% | 0.9981 | 0.4 MB | 95.8% | 5,394 → 2,697 | 0.9397 | 85.3 MB → 21.3 MB |

## Time per tool (warm renderer)

| Model | inspect_model | validate_model | check_budget | render_model (6×400 px) | generate_embed | optimize_model web | optimize_model mobile |
|---|---|---|---|---|---|---|---|
| ABeautifulGame | 3.0 s | 1.8 s | 0.2 s | 75.0 s | 0.2 s | 167.2 s | 92.6 s |
| AntiqueCamera | 0.2 s | 0.1 s | 0.0 s | 3.2 s | 0.0 s | 8.4 s | 5.5 s |
| Corset | 0.1 s | 0.1 s | 0.0 s | 2.1 s | 0.0 s | 6.1 s | 4.3 s |
| BoomBox | 0.1 s | 0.1 s | 0.0 s | 2.5 s | 0.0 s | 6.2 s | 4.3 s |
| Lantern | 0.0 s | 0.1 s | 0.0 s | 1.9 s | 0.0 s | 5.9 s | 3.8 s |

SHA-256 of the inputs:

- ABeautifulGame.glb `bd7133b4b322aae97c589b8839dae8155ad2546acb35ae32a127e722a959d007`
- AntiqueCamera.glb `ae89695479ad997f09ebea8060a5ad01312ad8fe7ffb92f73b4e895109feecd2`
- Corset.glb `9582c0dc0dee813be77f60e6ddf7213987c7e11497bf3cc66fd7b18957ae0d26`
- BoomBox.glb `f8b918445ebdd006768232205a62f5182d2208ca57f84c6ccc084943c0bc8f15`
- Lantern.glb `a79458c4b02d695187a952f23a63b8bf278e7bc3d316a3c2a314f2d6974181f1`
