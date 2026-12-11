## Text to CAD with a kernel repair loop

This example turns a plain-English description of a mechanical part into a STEP file (for CAD tools) and an STL (for printing).

- Claude writes a [build123d](https://github.com/gumyr/build123d) program.
- The OpenCascade kernel builds it inside an E2B sandbox, with outbound traffic denied.
- When the kernel rejects a program, the real failure goes back to Claude: what kind it was, the failing line of the program, and the kernel's message. Claude then repairs that feature. It makes up to 4 attempts.

**Why it fits the cookbook:** generated CAD code is untrusted code that can hang or crash the kernel. The template bakes in build123d and imports it at build time, so every sandbox starts warm. The runner always returns a JSON verdict and never crashes, which makes the repair loop reliable.

**What's in it:**
- `src/template.ts`: Python 3.11, the GL/X libraries OpenCascade needs, `build123d==0.13.0`, and the runner. A kernel smoke test runs at build time.
- `src/run_cad.py`: runs the program, checks for a valid solid, and exports STEP and STL. It prints one verdict line.
- `src/index.ts`: the Claude loop (`claude-opus-5-5`, effort high, server-side refusal fallback). It handles timeouts and kernel crashes as repairable failures.

The example comes from [CAD Forge](https://three.ws/cad) on three.ws, which runs the same loop in production with extra isolation and renders.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
