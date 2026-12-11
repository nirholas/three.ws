# Text to CAD with a kernel repair loop

Describe a mechanical part in plain English and get back a STEP file you can open in any CAD tool, plus an STL you can print.

Claude writes a [build123d](https://github.com/gumyr/build123d) program. The OpenCascade kernel builds it inside an E2B sandbox. If the kernel rejects the program, the real error goes back to Claude (what kind of failure it was, which line failed, and the kernel's message), and Claude repairs that feature. A part reaches your disk only after the kernel has accepted it as a valid solid.

Each attempt prints one line. A rejected attempt carries the kernel's own words, which is what makes the repair work. Here is OpenCascade turning down a fillet that is too large for its edges:

```
attempt 1: kernel rejected it (runtime at line 3): ValueError: Failed creating a fillet with radius of 20, try a smaller value or use max_fillet() to find the largest valid fillet radius
```

## Why a sandbox

Generated CAD code is still generated code: it can loop forever, fill the disk, or try to reach the network. Here it runs in a throwaway E2B microVM with outbound traffic denied and no ports exposed, and the VM is killed when the run ends. The template also bakes in the CAD kernel, so each sandbox starts with build123d already imported and nothing to install.

## How it works

| File | What it does |
|---|---|
| `src/template.ts` | The E2B template: Python 3.11, the GL/X libraries OpenCascade links against, `build123d==0.13.0`, and the runner. At build time it imports the kernel and makes one box, so a broken wheel fails the template build rather than your first design. |
| `src/run_cad.py` | Runs inside the sandbox. It executes the program, finds `result`, checks that the kernel calls it a valid solid, exports STEP (mm) and STL, and prints one JSON verdict as the last line of output. It always exits 0, so failures arrive as data instead of crashes. |
| `src/index.ts` | The loop. It asks Claude for a program, builds it in the sandbox, reads the verdict, and either downloads the files or sends the failure back for a repair. It makes up to 4 attempts. |

Verdicts look like this:

```json
{"ok": true, "size_mm": [60.0, 30.0, 6.0], "volume_mm3": 10518.027, "solids": 1, "files": ["part.step", "part.stl"]}
{"ok": false, "kind": "runtime", "message": "ValueError: Failed creating a fillet with radius of 20, ...", "line": 3}
```

| `kind` | Meaning |
|---|---|
| `syntax` | The program does not parse. `line` points at the problem. |
| `runtime` | The program raised an error. `line` is the failing line of the program itself, not of build123d's internals. |
| `result` | There is no `result`, or it has no solid volume (a sketch or a surface). |
| `invalid` | The kernel built a shape, but it is not a valid solid. |
| `timeout` / `crash` | The build ran past 120 s, or the kernel process died. These are reported by `index.ts`. |

The model is `claude-opus-5-5` with `effort: "high"`. The request opts into the server-side fallback (`server-side-fallback-2026-07-01`), so if a safety classifier declines a request, the API retries it on a fallback model instead of failing the run. Each assistant turn is kept whole, thinking blocks included, so Claude can see its earlier reasoning when it repairs.

## Run it

1. Install the dependencies:

   ```bash
   npm install
   ```

2. Add your credentials:

   ```bash
   cp .env.example .env    # set E2B_API_KEY
   ant auth login          # or set ANTHROPIC_API_KEY in .env
   ```

3. Build the template once (it takes a few minutes, mostly the OpenCascade wheel):

   ```bash
   npm run e2b:build:dev
   ```

4. Describe a part:

   ```bash
   npm start -- "A 40 mm cable clip that snaps onto a 6 mm desk edge"
   ```

   The program, the STEP file and the STL land in `./out/`. Open the STEP in FreeCAD, Fusion or Onshape, or slice the STL for a printer.

For production, build with `npm run e2b:build:prod` and set `E2B_TEMPLATE=text-to-cad`.

## Where this comes from

This example is the core of [CAD Forge](https://three.ws/cad) on three.ws, cut down to a single file. The production version adds a static import policy, seccomp, and drawings, GLB and thumbnail renders. It also streams each attempt to the browser, and can build every part in its own warm E2B microVM, failing over to and from Cloud Run. See the [CAD Forge docs](https://github.com/nirholas/three.ws/blob/main/docs/cad-forge.md).
