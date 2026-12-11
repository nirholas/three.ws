# E2B cookbook contribution: text to CAD

`text-to-cad-js/` is a community example written to the [e2b-dev/e2b-cookbook](https://github.com/e2b-dev/e2b-cookbook) layout (`examples/<name>-js/` with `src/template.ts`, `src/build.dev.ts`, `src/build.prod.ts`, `src/index.ts`). It is the core of CAD Forge, cut down to one runnable file: Claude writes build123d, OpenCascade builds it in an E2B sandbox, and the kernel's own errors drive the repairs.

Nothing on the platform depends on this directory. It exists to be submitted upstream and to back the case study in [e2b-case-study.md](../e2b-case-study.md).

## What was verified (2026-12-11)

- `tsc --noEmit` passes against `@anthropic-ai/sdk` 1.20.0, `e2b` 2.67.1, `dotenv` 18.0.10 and TypeScript 7.0.2.
- `src/run_cad.py` was run on build123d 0.13.0 / Python 3.11 against seven programs. All seven gave the intended verdict:
  - a plate with two holes and filleted corners: ok, 60 x 30 x 6 mm, 10518.027 mm3;
  - a list of two solids: ok, 2 solids;
  - a syntax error: `syntax`, line 2;
  - an oversized fillet: `runtime`, line 3, with OpenCascade's message;
  - a program that calls `sys.exit`: `runtime`, line 3;
  - no `result`: `result`;
  - a flat sketch: `result`.

  The STEP export opens with an `ISO-10303-21` header.
- Not yet run: one full loop with live E2B and Claude credentials. Run it once with `npm run e2b:build:dev && npm start` before opening the PR, and paste the real transcript into the PR description.

## Submitting it (owner approval needed: this posts to an external repository)

```bash
gh repo fork e2b-dev/e2b-cookbook --clone && cd e2b-cookbook
git checkout -b text-to-cad-js
cp -r ../three.ws/docs/partners/e2b-cookbook/text-to-cad-js examples/
# add a row for the example to the README's examples table, then:
git add examples/text-to-cad-js README.md
git commit -m "Add text-to-CAD example with a kernel repair loop"
gh pr create --repo e2b-dev/e2b-cookbook --title "Add text-to-CAD example: Claude + build123d with a kernel repair loop" --body-file ../three.ws/docs/partners/e2b-cookbook/PR.md
```
