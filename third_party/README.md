# third_party/

Until 2026-12-18 this folder held three complete upstream repositories, kept byte-identical as
reading material: 1,468 files and 217 MB, about 12% of the repository. Nothing in `api/`,
`src/`, `server/`, a worker, the build or the shipped site used them, so they were taken out
of the tree. Read them upstream at the pinned commit, or as they were here at commit
[`3bfca68ed`](https://github.com/nirholas/three.ws/tree/3bfca68ed4e21460c3cf5b6b7c11d20acbae9986/third_party).

| Was | Upstream | Pinned commit | Licence |
|---|---|---|---|
| `third_party/threeui/` | [MengTo/threeui](https://github.com/MengTo/threeui) | `68802d5428071ada5c20db8094b1649e6bb770ed` (2026-09-01) | MIT, (c) 2026 Meng To |
| `third_party/designcode-agent-skills/` | [MengTo/Skills](https://github.com/MengTo/Skills) | `321c769739b823de5eb94eb3a52aa1974fe783a2` (2026-08-29) | MIT, (c) 2026 Meng To |
| `third_party/image-blaster/` | [neilsonnn/image-blaster](https://github.com/neilsonnn/image-blaster) | `4acb43ba126a12358f71838d1b1a05e856b10eaf` (2026-05-14) | MIT, (c) 2026 Neilson Koerner-Safrata |

To work with one locally, clone it outside this repository:

```sh
git clone https://github.com/MengTo/threeui ~/threeui && git -C ~/threeui checkout 68802d5428071ada5c20db8094b1649e6bb770ed
```

What each tree is good for, with entry points and worked examples, is in
[docs/vendored-design-libraries.md](../docs/vendored-design-libraries.md).

Rules that still apply:

1. Never import third-party source at runtime from a path outside the surface that ships it.
   Copy what you need into that surface with its upstream attribution and licence.
2. A tree vendored here again lands with its licence and a row in the table above.

The Blender test suite still uses image-blaster's `app/public/hdri.jpg`. It now downloads it
from the pinned upstream commit and checks its SHA-256 (see
[integrations/blender/tests/run_blender_tests.sh](../integrations/blender/tests/run_blender_tests.sh)).
