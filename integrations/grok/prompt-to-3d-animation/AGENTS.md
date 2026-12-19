# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository.

## What this is

Prompt to 3D Animation turns a text prompt into an animated, rigged 3D character. The app lives in
`examples/prompt-to-3d-animation/`. That folder is laid out to be copied into the xAI Grok API cookbook
unchanged, so keep everything the app needs inside it and don't make it depend on files at the repo root.

## Setup and commands

Run these from `examples/prompt-to-3d-animation/typescript/`. They need Node.js 22.13 or later.

```bash
npm install
npm run typecheck   # tsc for src/ and tsc -p public for the browser code's JSDoc types
npm test            # unit, integration and end-to-end tests against the mock API in test/mock-grok.ts
npm run web         # local app on http://localhost:3000; needs XAI_API_KEY
```

The tests need Chromium (`npx playwright-core install chromium`) and download the 30 MB pose model on first use.
`npm run test:live` calls the real API and spends money. Don't run it unless the user asks.

## Code map

- `src/animation.ts`: the Grok calls (plan, film, judge, retry decision)
- `src/schemas.ts`: validation for model output. Model output is never trusted as is.
- `src/server.ts`: local server, server-sent events, and the localhost and token checks
- `src/pipeline.ts`, `src/index.ts`, `src/capture.ts`: the terminal mode, which runs the browser code in headless Chromium
- `public/capture/`: MediaPipe pose estimation in Web Workers
- `public/motion/`: landmarks, filters, retargeting, cleanup, rig detection, mannequin, render and export

## Conventions

- TypeScript runs directly with `--experimental-strip-types`, so use only erasable syntax: no enums, no
  namespaces, no parameter properties.
- The browser code is plain JavaScript ES modules with JSDoc types and no build step.
- Keep the API key on the server. The page never sees it.
- Only follow https media URLs that don't resolve to private networks (`downloadMedia()` in `src/media.ts`).
- Add or update tests in `test/` with any behavior change, and keep `npm run typecheck` and `npm test` passing.
