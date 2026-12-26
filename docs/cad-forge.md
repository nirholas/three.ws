# CAD Forge

Give it a sentence, or one to four photos of an object, and it writes an editable CAD program and builds it.

Describe a mechanical part in a sentence and get real CAD: a parametric [build123d](https://github.com/gumyr/build123d) program that the OpenCascade geometry kernel has built, with exact dimensions you can change, STEP for engineering tools, STL for printers, a GLB at true scale for the web and AR, and a drawing sheet.

- **Page:** [three.ws/cad](https://three.ws/cad), with each design at `/cad/<id>`
- **API:** `POST /api/cad` and `GET /api/cad` (below)
- **MCP:** `cad_generate` and `cad_rebuild` on the [3D Studio server](./mcp-3d-studio.md)
- **Builder:** [workers/cad-forge](../workers/cad-forge/README.md)

## Why it is different from text to 3D

[Text to 3D](./forge.md) makes a mesh that looks like the thing you described, which suits characters, props and scenery. A functional part needs something else. A phone mount has to fit the phone, the screw holes have to clear an M4 screw, and the wall has to be thick enough to print. CAD Forge produces a boundary-representation solid built from real operations (extrusions, holes, fillets, booleans), so every size in it is exact and editable.

| | Text to 3D | CAD Forge |
| --- | --- | --- |
| Output | Textured mesh (GLB) | B-rep solid (STEP) plus STL, GLB, SVG drawing |
| Dimensions | Approximate, normalised scale | Exact millimetres, true scale |
| Editable | Retexture, remesh | Every key dimension is a slider; refine in words |
| Source | None | The Python program, yours to run anywhere |
| Best for | Characters, props, decoration | Brackets, enclosures, mounts, gears, knobs, adapters |

## How a design is made

1. **Write.** A coding model writes a build123d program for the request, declaring the key dimensions as annotated constants (see [Parameters](#parameters)).
2. **Build.** The [cad-forge worker](../workers/cad-forge/README.md) runs the program on the OpenCascade kernel in a sandbox and exports the files. It runs in one of two places (see [Builders](#builders)).
3. **Repair.** If the kernel rejects the program, the real error (kind, message, failing line) goes back to the model, which rewrites it. This repeats up to three times. If a part builds as several disconnected solids, which almost always means a feature was left floating, the model gets one extra round to connect them; the first build is kept if that round fails.
4. **Save.** The program, its parameters, the kernel's measurements and the files are stored. The design gets a permanent page.

The page shows each of these stages live, including the kernel's actual error text during a repair. Nothing is shown to you until the kernel has accepted it.

The writer is a model ladder in [`api/_lib/cad/writer.js`](../api/_lib/cad/writer.js): Qwen4 35B on NVIDIA NIM first, then MiniMax M3.1 Flash, then Nemotron 3.5 Super VL, then gpt-oss-120b on Groq, then a keyless free route, then the platform's general LLM chain. The order came from a bake-off against the real kernel on 2026-12-16; the numbers are in the file.

### Kernel adjustments

The worker shrinks a fillet or chamfer the kernel refuses, first to half and then to a quarter of its size, and leaves the edge sharp if no size works. Every adjustment is listed on the design page under **Kernel adjustments** and returned in the API's `adjustments` array, so you always know when the part differs from what the program asked for.

### Standard parts

Programs can use [bd_warehouse](https://github.com/gumyr/bd_warehouse) for parts that should never be modeled by hand: involute spur gears, ISO threads, ISO 4032 nuts, ISO 4762 cap screws, washers and deep-groove ball bearings. Ask for "a 20-tooth module 1.5 gear with a 5 mm bore" and you get a correct involute profile.

## Photos

Add one to four photos of the same object, with or without words.

1. **Read.** A vision model describes the object: its parts, their shapes, sizes, positions and colors ([`photos.js`](../api/_lib/cad/photos.js)). The page shows what it saw, so you can tell a wrong reading from a wrong build.
2. **Write and build.** The description goes to the same writer and kernel as a sentence does.

One whole object on a plain background works best. Give the real size in words if you know it; otherwise the model uses the usual size of such a thing. People and animals are refused, and so are photos with no single object. Photos are scaled to 1024 px and re-encoded without their EXIF data before a model sees them, and three.ws does not store them. The model that reads them runs at the platform's vision provider (NVIDIA first; the chain is in [`vision.js`](../api/_lib/vision.js)).

## Parts and objects

| | Part | Object |
| --- | --- | --- |
| For | Brackets, enclosures, gears, knobs | Lamps, chairs, teapots, toys |
| Result | One solid | 2 to 24 named, colored pieces that touch |
| Default for | Words | Photos |

The form is written in the program as `# form: object`. Without that line a program is a part.

The kernel only knows whether geometry is valid: it accepts a chair with its legs on top of the seat. So an object goes through two more checks.

- **Nothing floats.** The worker measures the distance between pieces and names any that touch nothing.
- **It looks right.** The object is drawn from four sides with the platform's CPU renderer, and a vision model compares it with your photo or request ([`review.js`](../api/_lib/cad/review.js)). What is wrong goes back to the writer with each piece's measured position. This happens up to three times, and the best version is kept. Callers that do not stream (plain JSON and MCP) get 90 seconds in all, so they see fewer rounds. When no vision model answers, the build stands as it is.

Expect simple, clean shapes: the right pieces in the right places, not fine surface detail. Color is per piece; there are no image textures.

## Editing the program

**Edit** on the design page opens the program. **Build** runs your version exactly as written, with no model involved, and saves it as a new design linked to the original. If the kernel refuses it, the message and the failing line are shown and nothing is saved. Programs may import `build123d`, `bd_warehouse`, `math`, `itertools` and `functools`, and must assign the finished shape to `result`. Edited designs are left out of the "Recently forged" list; anyone with the link can open them.

## Parameters

Each design declares its tunable dimensions as plain top-level constants with a label and a range:

```python
# title: Wall-mounted phone holder
# summary: A cradle that screws to the wall and holds a phone upright.
from build123d import *
import math

WIDTH = 80  # Overall width [40..160 mm]
WALL = 2.4  # Wall thickness [1.2..6 mm]
SLOTS = 6  # Slot count [2..12 count]
```

The format is `NAME = number  # Label [min..max unit]`. The page turns each line into a slider and a number field. Moving one rebuilds the same program with only that value changed, on the kernel, with no model involved, so the result is exact and repeatable. Each set of values is cached and gets its own link (`/cad/<id>?v=<key>`), and the downloads, measurements and drawing follow the configuration you are looking at.

Because the parameters are ordinary Python, the downloaded program runs unchanged anywhere build123d is installed:

```bash
pip install build123d bd_warehouse
python wall-mounted-phone-holder.py
```

That includes [text-to-cad](https://github.com/earthtojake/text-to-cad), which uses the same kernel, so a design can move into a local agent workflow without conversion.

## The design page

- **3D view** with real-millimetre grid, edge lines and dimension callouts that read the kernel's exact extents. Orbit, zoom, reframe.
- **Drawing** tab: front, right, top and isometric hidden-line views on one sheet.
- **Dimensions:** the sliders. **Reset** returns to the original values.
- **Measurements:** size, volume, surface area, topology, the kernel's validity check, and the mass if made solid in PLA, PETG, nylon, aluminium, steel or brass. Picking a material also changes the 3D finish.
- **Files:** STEP, STL, GLB, the drawing SVG and the Python program.
- **View in your space** opens the GLB in AR at true scale through [`/api/ar`](./ar.md). **Print it** hands the GLB to [Materialize](./materialize.md) for a printability check and a quote. **Open in Scene Studio** loads it into the scene editor.
- **Refine:** describe a change ("add a cable slot in the back, make the walls 3 mm"). The current program, at the values you have set, is rewritten and rebuilt as a new design linked to this one, so every part keeps its history.

## HTTP API

### Generate a design

`POST /api/cad`

```json
{ "action": "generate", "prompt": "L bracket, 90 degrees, 3 mm thick, four M4 holes", "stream": false }
```

| Field | Type | Notes |
| --- | --- | --- |
| `prompt` | string, 3-600 chars | The part, or the change when refining. Name key sizes in mm. Optional with `images`. |
| `images` | array, optional | 1 to 4 photos of one object: base64 data URIs (JPEG, PNG, WebP) or public https URLs. The whole request may be up to 8 MB. |
| `form` | `part` or `object`, optional | Default `part`, or `object` with `images`. A refinement keeps its parent's form. |
| `parentId` | uuid, optional | Refine this design instead of starting fresh. |
| `values` | object, optional | With `parentId`: start from these parameter values. |
| `stream` | boolean | `true` answers `text/event-stream` with `stage` events, then `done` or `error`. |

Response `201`:

```json
{
  "design": {
    "id": "d71c75cc-b878-4ea7-bf29-b44638a1eea6",
    "title": "Wall-Mounted Phone Holder",
    "summary": "A wall-mounted phone holder with a cradle base and two countersunk screw holes for secure attachment.",
    "prompt": "Wall-mounted phone holder with two countersunk screw holes",
    "code": "# title: Wall-Mounted Phone Holder\n...",
    "params": [{ "name": "WIDTH", "label": "Overall width", "value": 80, "min": 60, "max": 120, "step": 1, "unit": "mm", "line": 6 }],
    "metrics": { "size_mm": [80, 100, 27], "volume_mm3": 24488.2485, "area_mm2": 17691.5323, "solids": 2, "faces": 32, "edges": 82, "valid": true },
    "files": { "step": "https://...", "stl": "https://...", "glb": "https://...", "thumb_svg": "https://...", "drawing_svg": "https://..." },
    "adjustments": [],
    "url": "https://three.ws/cad/d71c75cc-b878-4ea7-bf29-b44638a1eea6"
  },
  "attempts": 1
}
```

Streamed stages are `reading` and `read` (photos only, with the `subject` and `parts` seen), `writing`, `building`, `reviewing` (objects only), `repairing` (with `error: { kind, message, line }`; `kind` is `review` when it built but looked wrong), `built` and `saving`.

For a design of several pieces, `metrics` also has `pieces` (`name`, `size_mm`, `min_mm`, `color`) and `floating`, the names of pieces that touch nothing. With `images` the response carries `reading`, what was seen in the photos.

Errors: `400 prompt_required`, `400 invalid_image`, `422 unsuitable_image` (no single object, or a person or animal), `503 vision_unavailable`, `404 parent_not_found`, `422 design_failed` (with `lastError`, the kernel's final complaint), `429` rate limited (12 designs per 10 minutes per IP), `503 cad_unavailable` or `writer_unavailable`.

```bash
curl -s https://three.ws/api/cad -H 'content-type: application/json' \
  -d '{"action":"generate","prompt":"Knob for a 6 mm D-shaft with grip ridges, 25 mm across"}' | jq '.design.url, .design.files.step'
```

### Rebuild at new values

`POST /api/cad`

```json
{ "action": "rebuild", "id": "<design id>", "values": { "WIDTH": 120 } }
```

Returns `{ "ok": true, "variant": { "key", "values", "metrics", "files", "adjustments", "url" }, "cached": false }`. Values are clamped to each parameter's range and snapped to its step. A value set that has been built before returns instantly with `cached: true`. When the kernel cannot build those values the answer is still `200`, as `{ "ok": false, "error": "rebuild_failed", "message", "buildError": { "kind", "message", "line" } }`.

### Build an edited program

`POST /api/cad`

```json
{ "action": "build", "code": "# title: My bracket\nfrom build123d import *\n...", "parentId": "<design id, optional>" }
```

Returns `201 { "ok": true, "design": { ... } }`. When the program does not build the answer is `200` with `{ "ok": false, "error": "build_failed", "message", "buildError": { "kind", "message", "line" } }`. Rate limit: shared with rebuilds, 90 per 10 minutes per IP.

### Read

| Request | Returns |
| --- | --- |
| `GET /api/cad?id=<uuid>` | `{ design, lineage: { parent, children }, variant: null }` |
| `GET /api/cad?id=<uuid>&v=<key>` | The same plus the cached `variant` |
| `GET /api/cad?id=<uuid>&format=py[&v=<key>]` | The program as a `.py` download, at the variant's values if given |
| `GET /api/cad?list=recent[&q=][&limit=]` | `{ designs: [card], available }`, newest first; cards carry `thumb` and `sizeMm` |

## MCP

`cad_generate(prompt?, image_urls?, form?, parent_id?, values?)` and `cad_rebuild(id, values? | code?)` on `https://three.ws/api/mcp-3d` run the same pipeline and return the files, measurements, parameters and the program. `cad_generate` is synchronous and usually takes 20 to 90 seconds; raise your client's per-call timeout if it is shorter. Pricing and access follow the rest of the [3D Studio server](./mcp-3d-studio.md#access--pricing): free with a three.ws sign-in, or $0.05 and $0.01 per call over x402.

## Builders

The same worker image runs in two places, and the API can use either:

| Builder | What runs the program | Configured by |
| --- | --- | --- |
| `cloudrun` | A cad-forge container shared by every build. The name is historical: it can run anywhere the API can reach. In production it belongs next to the site, started by [`deploy/oracle/cad-forge.sh`](../deploy/oracle/README.md) | `GCP_CAD_FORGE_URL` and `CAD_FORGE_KEY` |
| `e2b` | A fresh [E2B](https://e2b.dev) Firecracker microVM for this one build, killed afterwards | `E2B_API_KEY` |

[`buildProgram`](../api/_lib/cad/forge.js) tries the configured builders in `CAD_FORGE_BUILDERS` order (default `cloudrun,e2b`). It moves to the next one only when a builder could not run the build at all: unreachable, refused, busy or missing its template. A verdict is never retried elsewhere. A program the kernel rejected goes to the repair loop, wherever it was built.

The E2B template is the worker Dockerfile with its server start replaced. The worker starts on loopback inside the VM, its warm pool fills (every parked child has build123d and OpenCascade imported), and E2B snapshots the VM at that moment. Every build therefore resumes a VM whose kernel is already loaded. The API writes the program into the VM, runs [`e2b_build.py`](../workers/cad-forge/e2b_build.py) there, reads the verdict back and kills the VM. The VM has no outbound network and no reachable ports. Its bearer key is generated inside the template and never leaves it.

The `built` progress event carries `builder` and `builder_ms`, and the design page names where the part was built ("built in its own E2B microVM, 1.4 s").

Build the template and prove it with a real part (needs the team key):

```bash
E2B_API_KEY=... npm run cad:e2b:template            # build, then smoke-test
E2B_API_KEY=... npm run cad:e2b:template -- --smoke # smoke-test an existing template
```

The smoke test builds a 40 x 20 x 5 mm plate with a hole through the real builder code. It checks the size, a valid solid, every file and seccomp loaded inside the VM.

## Safety

The program is written by a model from a request anyone can send, so the builder treats it as hostile. It runs in a one-use process with no network, no exec, no fork, an unprivileged user, hard resource limits and a static policy on what the code may touch. The worker holds no cloud credentials. On the Oracle server its container also has no route to the internet and a read-only filesystem, and only the site's container can reach it. On the `e2b` builder, a single-use microVM with no egress wraps all of that as a fifth layer. Details: [workers/cad-forge](../workers/cad-forge/README.md#isolation).

## Configuration

| Variable | Where | Purpose |
| --- | --- | --- |
| `GCP_CAD_FORGE_URL` | three-ws-api | Base URL of the cad-forge container (`http://cad-forge:8080` on the Oracle server) |
| `CAD_FORGE_KEY` | three-ws-api | Bearer secret for the worker (`cad-forge-key` in Secret Manager). Falls back to `GCP_RECONSTRUCTION_KEY` when unset, for a worker deployed with the shared key. |
| `E2B_API_KEY` | three-ws-api | E2B team key. Its presence enables the `e2b` builder (it is shared with the [agent sandbox](./agent-sandbox.md)). |
| `CAD_FORGE_BUILDERS` | three-ws-api, optional | Builder order, comma-separated (default `cloudrun,e2b`). Builders that are not configured are skipped. |
| `CAD_FORGE_E2B` | three-ws-api, optional | `0` keeps CAD builds off E2B while the key stays set for the sandbox |
| `CAD_FORGE_E2B_TEMPLATE` | three-ws-api, optional | E2B template name (default `three-ws-cad-forge`) |
| `CAD_WRITER_MODEL` | three-ws-api, optional | Override the leading NIM writer model |
| `CAD_FORGE_GLOBAL_HOURLY` | three-ws-api, optional | Global hourly design ceiling (default 400) |

Without any configured builder, or without a database and object storage, `/api/cad` answers `503 cad_unavailable` and `GET ?list=recent` reports `available: false`. The page then says new parts cannot be built, links to [Forge](./forge.md) with the prompt already typed, offers **Check again**, and moves recent parts up. Those still open with their measurements and Python program. On any design page, a stored file that answers `404` is shown as not available instead of as a download link.

## Related

- [Text to 3D](./forge.md) for organic and decorative models
- [Machine Atlas](../src/assembly/README.md): machines generated from code in the browser
- [Materialize](./materialize.md): print any model
- [AR & WebXR](./ar.md): true-scale placement
