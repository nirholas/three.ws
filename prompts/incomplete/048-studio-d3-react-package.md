# `@three-ws/react`: declarative React components and hooks for three.ws agents, models and scenes, built, tested and packed for the owner to publish

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/048-studio-d3-react-package.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/048-studio-d3-react-package.md`.

**Priority:** P2 (Next) · **Area:** developer building blocks, npm packages · **Dev port:** 5048 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row D3 ("Declarative React components and hooks", Partial, M, Next)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/048-studio-d3-react-package` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/048-studio-d3-react-package`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5048 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/048-studio-d3-react-package.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

Publishing to npm is owner-gated. This order builds, tests and packs the package and ends with the exact publish command as an owner step. It never runs `npm publish`.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "D3 " docs/3d-studio-roadmap.md

# The package as it is
cat packages/react/package.json
ls -R packages/react/src packages/react/test
cat packages/react/src/index.js
npm view @three-ws/react version dist-tags --cache /tmp/npm-cache

# The asset catalog React emitter
grep -n "react\|componentName\|AGENT_3D_SRC" api/_lib/asset-snippets.js | head -20

# The element releases the components load
curl -s https://three.ws/agent-3d/versions.json | head -c 400; echo

# Does <three-scene> exist (scene components wrap it when it does)?
ls src/three-scene/ 2>&1
curl -s -o /dev/null -w "%{http_code}\n" https://three.ws/three-scene

# Publish tooling flags
sed -n 1,40p scripts/publish-packages.mjs
```

## What is known (re-verify)

- **`packages/react` exists** as `@three-ws/react` 1.1.0 in the repo, while npm's `latest` is 1.0.3 (checked 2026-12-18). It exports `Agent3D` and its alias `WalkEmbed` (`src/Agent3D.jsx`): a cross-origin iframe to `https://three.ws/walk-embed` with props (`agentId`, `avatarId`, `baseUrl`, `controls`, `background`, `environment`, `autoplay`, `ground`, `orbit`, `speed`, `width`, `height`, `onLoad`, `onError`) and an imperative ref (`setMotion`, `setAvatar`, `setSpeed`, `narrate`, `setEnvironment`, `resetPose`). Build with esbuild (`build.mjs`) to `dist/index.mjs`, `dist/index.cjs`, `dist/index.d.ts` (types from `src/index.d.ts`); tests `node --test test/*.test.mjs` (`agent3d.test.mjs`, `exports.test.mjs`, `helpers.mjs`); peer deps React 17+; a Claude plugin skill under `plugins/three-ws-react/skills/embed-agent-in-react/SKILL.md`; README with the props table.
- **It is iframe-only.** There is no component for the `<agent-3d>` custom element (voice, brain, skills, `say`, `lookAt`, `play`, `playClip`, see `docs/web-component.md`), none for plain models, no hooks, and no scene components.
- **The asset catalog emits React by hand:** `api/_lib/asset-snippets.js` `modelSnippets` and `clipSnippets` write a component that injects the `<agent-3d>` script (`https://three.ws/agent-3d/<version>/agent-3d.js`, version and SRI from `agentElementRelease()`) and renders `<agent-3d body=...>`. Once the package has a real component, the emitted snippet should import it instead of carrying its own loader.
- **Publishing:** `npm run publish:packages` (`scripts/publish-packages.mjs`) supports `--dry-run`, `--only <key>`, `--new`, `--stale`; packages publish with `npm publish --access public`. Owner-gated.

## Tasks

1. **Element loader** `packages/react/src/load-element.js`: `ensureAgentElement({ baseUrl, version })` resolves the exact version and SRI from `<baseUrl>/agent-3d/versions.json` (memoized, one script tag per page, `crossorigin="anonymous"`, `integrity` set), falls back to the major channel only when the manifest is unreachable, and is a no-op on the server (no `window` access at import time, so Next.js and Remix server rendering work).
2. **`<AgentElement>`** (wraps `<agent-3d>`): every documented attribute as a typed prop (kebab-case attributes from camelCase props), every documented event as an `on*` prop attached with `addEventListener` (React 18 does not wire custom-element events), and a ref exposing the element's methods (`say`, `ask`, `lookAt`, `play`, `playClip`, `speak`, `setMode`, `pause`, `destroy`, and the rest of the documented list). Keep `Agent3D` (iframe) exactly as it is; existing users must not break.
3. **`<Model>`**: a plain model viewer over the same element with `body` (or `src`), `environment`, `autoRotate`, `cameraOrbit`, sized like `Agent3D`.
4. **Hooks:** `useAgent(ref)` returning `{ ready, error, element }` driven by `agent:ready` and `agent:error`; `useAgentEvent(ref, name, handler)` with stable handler semantics; `useSpeak(ref)` returning a `speak(text)` that waits for `ready`.
5. **Scene components (conditional):** if Step 0 finds `<three-scene>` on main (`src/three-scene/`) and a lib build of it, add `<Scene>` and `<Entity>` that render `<three-scene>` and `<three-entity>` with props mapped to attributes (`physics={{ body: 'dynamic' }}` becomes `physics="body: dynamic"`), loading its script the same way as task 1. If it does not exist, do not build a second scene engine here: ship tasks 1 to 4 and 6 to 8, and log in the progress file that `<Scene>` and `<Entity>` wait on `<three-scene>` existing.
6. **Types:** extend `src/index.d.ts` for every new export, props and ref method; a `tsc --noEmit` check over a small typed usage file in `test/types/` (TypeScript from `/tmp` if it is not installed).
7. **Asset catalog:** add a package-based branch to the `react` snippets in `api/_lib/asset-snippets.js` (`import { AgentElement, Model } from "@three-ws/react"`, version pinned through a prop) behind one exported constant `REACT_PACKAGE_RELEASED = false`, with tests for both branches. A snippet must never import a package version that is not on npm, so the constant stays `false` in this order; flipping it after the owner publishes is one line, listed in the owner message.
8. **Tests, version, pack:** node tests with `react-dom/server` (renders on the server without touching `window`) and jsdom (attributes set, events delivered to `on*` props, ref methods forwarded, one script tag after mounting three components); bump to 1.2.0; update README (new components, hooks, SSR note) and the plugin skill; then `cd packages/react && npm run build && npm test && npm pack --dry-run --cache /tmp/npm-cache` and `node scripts/publish-packages.mjs --dry-run --only react`.
9. **Docs:** update `docs/sdk.md` or `docs/embedding.md` (wherever React embedding is documented today) to show both the iframe and element components. Changelog entry.

## Definition of done

- [ ] `cd packages/react && npm test` passes (build plus every test file), including the server-render test.
- [ ] `npm pack --dry-run` lists only `dist/`, `README.md`, `LICENSE`, `package.json`; its output is pasted in the report.
- [ ] `node scripts/publish-packages.mjs --dry-run --only react` reports 1.2.0 as the version it would publish.
- [ ] A Playwright run on a test page under `http://localhost:5048/` that mounts `<AgentElement body=...>` through the built `dist/index.mjs` shows the model rendered and `useAgent().ready` true. Screenshot under `prompts/finish/_context/studio-shots/d3/`.
- [ ] `npx vitest run` on the asset-snippets tests passes with the gated switch.
- [ ] Changelog and docs updated. Roadmap row D3 is ticked only after the owner publishes; until then add `**Status (2026-12-18 or the date you stop):** built and packed, owner publish pending` under this order's title and leave it in `prompts/incomplete/`.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Owner step (put it in the final batched message, never run it)

```bash
cd <three.ws checkout> && node scripts/publish-packages.mjs --only react
# then set REACT_PACKAGE_RELEASED = true in api/_lib/asset-snippets.js (one line) and deploy
```

## Never blocked

| Blocker | Answer |
|---|---|
| `versions.json` unreachable in tests | Serve a real copy captured from production (with its date) from the test's local server; do not hardcode a hash in product code. |
| React 19 vs 17 differences for custom elements | Always set attributes and listeners imperatively in an effect; never rely on React's custom-element prop handling. Test with the installed React and note the peer range. |
| `<three-scene>` not on main | Task 5 says what to do. That is not a blocker. |
| npm registry rate-limit on `npm view` | Retry after a pause; the dry run reads the registry the same way. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/048-studio-d3-react-package main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5048` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/048-studio-d3-react-package`, log the state in the progress file, delete the ref later once the work is on main. |
| You want to see it in production | Owner step. Put the deploy command (`deploy/oracle/up.sh` per `docs/ops/oracle-production.md`) in the owner message; never run it. |

## Report

End the session with exactly this, nothing else:

1. **Step 0 output:** the measured starting state in a few lines (what already existed, what was missing).
2. **Commits pushed:** each hash with its subject, and `git log threews/main --oneline -5`.
3. **Tests:** the commands you ran and their pass/fail summary; screenshots or recordings with their paths.
4. **Live vs main:** what is only on main (everything, until the owner deploys) and what `curl -s https://three.ws/api/version` reported.
5. **Owner steps (one batched list):** deploys, publishes or anything else gated, each with its exact command.
6. **Judgment calls:** one line each.
7. **Found, not fixed:** bugs outside this order's scope, with file paths.
