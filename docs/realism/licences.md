# Realism licence register

The models, libraries and datasets that the avatar realism work depends on, with the licence read from the upstream file itself. Verified 2026-12-05.

The public catalog at [/avatar-engines](https://three.ws/avatar-engines) links here for the engines in this register.

## Allowed

### MHR, Momentum Human Rig

- Upstream: https://github.com/facebookresearch/MHR (pip `mhr`, 1.2.2 on PyPI as of this date)
- Licence: Apache-2.0
- Read from: [`LICENSE`](https://github.com/facebookresearch/MHR/blob/main/LICENSE) in the repo, and `assets/LICENSE.txt` inside the v1.2.2 release `assets.zip` (198,943,157 bytes, the weights and meshes), which is also the Apache License 2.0 text. Verified 2026-12-05.
- Used for: the MHR avatar template and shape fitting in the avatar reconstruction service.
- Attribution: carry the Apache-2.0 text and a NOTICE with the template: "Contains the Momentum Human Rig (MHR) by Meta Platforms, Inc., licensed under the Apache License 2.0."
- Excluded: the MHR to SMPL converter in the `mhr` package. Its output is SMPL topology, which is banned below. It is never called.

### SAM 3D Body

- Upstream: https://github.com/facebookresearch/sam-3d-body (checkpoints `facebook/sam-3d-body-dinov3` and `facebook/sam-3d-body-vith` on Hugging Face, gated)
- Licence: SAM License, "Last Updated: November 19, 2025". Worldwide, royalty-free, commercial use allowed, no user-count threshold. Conditions: pass the Agreement on with any redistribution, acknowledge use in published research, comply with Trade Control Laws (no ITAR or military, nuclear, espionage or weapons end uses), no reverse engineering.
- Read from: [`LICENSE`](https://github.com/facebookresearch/sam-3d-body/blob/main/LICENSE) in the repo. Verified 2026-12-05. The Hugging Face checkpoints need the licence accepted on each model page by an account owner before download.
- Used for: the photo to MHR parameters worker and identity shape fit.
- Attribution: "Built with SAM 3D Body (Meta, SAM License)." Ship a copy of the SAM License with any worker image or weights bundle that carries the checkpoints.
- Excluded: nothing. This licence covers SAM 3D Body only. It does not cover MHR, which is Apache-2.0.

### ViTDet-H, detectron2, MoGe-2 and DINOv3 code (SAM 3D Body pipeline dependencies)

- Upstream: detectron2 https://github.com/facebookresearch/detectron2 (ViTDet-H cascade Mask R-CNN person detector, `model_final_f05665.pkl` from the detectron2 model zoo), MoGe https://github.com/microsoft/MoGe (`Ruicheng/moge-2-vitl-normal`), DINOv3 code https://github.com/facebookresearch/dinov3.
- Licence: detectron2 and the ViTDet weights Apache-2.0; MoGe-2 MIT; the DINOv3 repository code under the DINOv3 License (code only, no DINOv3 weights are loaded because the SAM 3D Body checkpoint carries its own backbone).
- Read from: each repository `LICENSE` at the pinned commits (detectron2 `a1ce2f9`, MoGe `74fbce0`, dinov3 `6876159`). Verified 2026-12-05.
- Used for: the person detector, camera field of view and backbone code inside the SAM 3D Body worker.
- Attribution: ship the detectron2 and MoGe licence texts beside the weights.
- Excluded: none of these pull in SMPL-family code.

### Anny

- Upstream: https://github.com/naver/anny
- Licence: Apache-2.0 for the code. The MakeHuman assets it relies on (`data/mpfb2`, `data/faceunits01`) are CC0 1.0, and the `soma` topology adapted from NVlabs SOMA-X is Apache-2.0.
- Read from: [`LICENSE`](https://github.com/naver/anny/blob/main/LICENSE) and the License section of its README. Verified 2026-12-05.
- Used for: the owned CC0 `parametric` reconstruction template.
- Attribution: credit NAVER Corp. (Apache-2.0) and the MakeHuman community assets (CC0).
- Excluded: the `smplx` topology, which Anny offers as a separate non-commercial download (`noncommercial.zip`). It is never downloaded.

### ICT-FaceKit

- Upstream: https://github.com/ICT-VGL/ICT-FaceKit
- Licence: MIT. Read from the upstream `LICENSE`.
- Used for: the 52 ARKit shapes and visemes in the `parametric` template and `workers/rig/build_arkit_template.py`.
- Attribution: keep the MIT notice with the template.
- Verified 2026-12-05 (GitHub licence API reports MIT). Re-read the upstream file before relying on a new release.

### gaussian-vrm

- Upstream: https://github.com/naruya/gaussian-vrm
- Licence: MIT for the source code.
- Read from: [`LICENSE.txt`](https://github.com/naruya/gaussian-vrm/blob/main/LICENSE.txt) and the License section of its README. Verified 2026-12-05.
- Used for: porting the splat to skeleton binding logic. The code is ported, not vendored as a dependency.
- Attribution: "Binding approach from gaussian-vrm by naruya (MIT)."
- Excluded: the `assets/` and `examples/assets/` directories (including `sotai.vrm`, the `.gvrm` and `.ply` scans and the FBX clips). The README says they are not covered by the MIT licence, are research-only, and may not be used, modified or redistributed without permission. The Google Drive sample avatars are separately MIT. Nothing from those directories ships, and no FBX clip is copied.

### Spark

- Upstream: https://github.com/sparkjsdev/spark (`@sparkjsdev/spark`)
- Licence: MIT. Used as the only Gaussian-splat renderer. Dependency version is pinned in `package.json`.

### MediaPipe Tasks Vision

- Upstream: https://github.com/google-ai-edge/mediapipe (`@mediapipe/tasks-vision`)
- Licence: Apache-2.0. Used for pose landmarks in the splat scan to avatar page.

### Skin micro-detail map

- Source: generated by three.ws code (seeded periodic Worley noise and fBm, no external texture or photograph). There is no third-party licence to carry, and the output is part of the three.ws codebase.
- Output: [`skin-micro-detail.webp`](https://three.ws/realism/skin-micro-detail.webp).

## Banned

Non-commercial or registration-gated. Never vendor, download, call or depend on these, or on any model whose weights inherit them.

- FLAME: Max Planck non-commercial licence, registration required.
- BFM (Basel Face Model): registration and a non-commercial licence.
- SMPL: Max Planck non-commercial licence, registration required, commercial use needs a paid licence.
- SMPL-X and SMPL-H: same Max Planck terms as SMPL.
- MANO: Max Planck non-commercial licence, registration required.
- STAR: Max Planck non-commercial licence.

If an upstream repository pulls one of these in, find the MHR path or the ICT-FaceKit path instead.

## How to add a model

1. Read the `LICENSE` inside the release artifact you will actually ship (the zip, wheel or checkpoint bundle), not only the repository file. They can differ.
2. Check the weights separately from the code. A repository can be MIT while its weights are research-only.
3. Check every transitive model download the code makes at run time (face detectors, segmenters, body models, converters). One banned dependency makes the whole path banned.
4. Check the directories that sit beside the code (`assets/`, `examples/`, sample data). They often carry a different licence.
5. Record the project here with the upstream URL, licence, the exact file read, the date, what three.ws uses it for, the attribution text and anything excluded.
