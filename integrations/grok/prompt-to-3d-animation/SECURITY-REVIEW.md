# Security review: Prompt to 3D Animation

Scope: everything under `examples/prompt-to-3d-animation/` at the commit this file was last updated in.
Reviewed 2026-12-18. Each control below names the code that implements it and the test that checks it.

## What the app is

- A Node server (`src/server.ts`) bound to `127.0.0.1`, which holds the API key and calls the Grok API.
- A page (`public/`) that runs pose estimation, retargeting, and export in the browser, and talks only to that server.
- A terminal mode (`src/index.ts`) that runs the same steps, with the browser code in headless Chromium (`src/capture.ts`), also bound to `127.0.0.1` on a random port for the length of one run.

## Assets

1. The API key, and the money it can spend (every video is billed per second).
2. The user's files: output folders, and anything else on disk the server could be tricked into reading or writing.
3. The user's machine and network: anything the server could be made to fetch.
4. The user's content: their prompts, uploaded videos, and characters.

## Threat model

| # | Threat | Who | Control | Where | Test |
| --- | --- | --- | --- | --- | --- |
| T1 | The key leaks to the browser | any page script | The key is only read by the SDK in the Node process (`new Grok()` in `src/animation.ts`, made on first use). No endpoint returns environment values, errors are passed on as their message only. The page never sees a request header the server sends upstream. | `src/animation.ts`, `src/server.ts` `message()` | e2e: the page works with the key only in the server's environment |
| T2 | Another website starts paid runs on the local server (cross-site request, drive-by `<img src="http://localhost:3000/api/run?...">`) | a malicious site open in the same browser | `/api/*` requires a random token the server generates at start and writes into the page it serves (a cross-site page can't read it), and also refuses requests whose `Sec-Fetch-Site` is anything but `same-origin` or `none`. The token covers browsers that don't send Fetch Metadata. | `src/server.ts` `TOKEN`, `sendPage()` | e2e "other sites can't start a paid run" |
| T3 | DNS rebinding: a domain that resolves to 127.0.0.1 reads or calls the server as same-origin | a malicious site | Every request must carry `Host: localhost:<port>`, `127.0.0.1:<port>`, or `[::1]:<port>`; others get 421. | `src/server.ts` `allowedHost()` | e2e, same test |
| T4 | Unbounded spend from the app itself | a bug, or a page that keeps asking | One run films at most two clips: `LIMITS.maxRetries = 1`, counted on the server per run, not trusted from the page, and only after a low score (a capture fault doesn't pay for a new video). One check per take, also counted on the server. Clip length 5–8 s, 720p, one video at a time per run (`busy`). Every cost is reported the moment it's incurred, so a step that fails later can't hide money already spent. | `src/animation.ts` `LIMITS`, `src/server.ts` `retry()` | integration "never more than one retry"; live test caps total spend at $15 |
| T5 | SSRF through the video URL the API returns | a compromised or spoofed API response | `downloadMedia()` accepts https only, no credentials in the URL, rejects `localhost`, `*.localhost`, `*.internal`, and any host whose DNS answers include a loopback, private, link-local, CGNAT, or multicast address, checks every redirect hop the same way (at most 3), checks the address again in the connection's own DNS lookup so a name can't rebind between the check and the connect, caps the size at 200 MB, and requires an MP4 or WebM body. The only other fetch is the pose model, from a fixed URL, checked against a pinned SHA-256. | `src/media.ts`, `src/model.ts` | unit `media.test.ts` |
| T6 | Path traversal through the move name, plan name, or a URL | user input, model output, any request | Output folders are `output/<slug>`, where the slug is only `[a-z0-9-]`, and the resolved path must stay inside `output/`. The server serves only files it saved, from a map of URL to path. Static files come from a whitelist of folders and name patterns; any `..`, backslash, or NUL is refused before resolving, and the resolved path must stay inside its folder. | `src/files.ts`, `src/static.ts`, `src/server.ts` `files` | unit `files.test.ts`; e2e "serves only its own files" |
| T7 | Model output used unsafely | a confused or manipulated model | Plans and verdicts are structured output, then checked by `checkPlan()`/`checkVerdict()` through the SDK's `toJson(schema)`: wrong types are rejected, enums enforced, numbers clamped, text capped. Nothing is `eval`ed. The page inserts model text with `textContent` or after HTML-escaping, and only enum values go into class names. The retry prompt is capped at 2,000 characters. | `src/schemas.ts`, `public/app.js` `escape()` | unit `schemas.test.ts`; integration "bad-plan" |
| T8b | Two runs writing over each other's files | two tabs, or two runs of the same move | Each run claims its own folder by creating it: `output/<slug>/`, then `<slug>-2/` and so on. | `src/files.ts` `outputDir()` | unit "two runs of the same move get separate folders" |
| T8 | Oversized or hostile uploads | the user, or a page script | Video upload: `Content-Length` required and ≤ 100 MB, body must start like MP4 or WebM. Contact sheet: ≤ 8 MB, must be a PNG. Saved GLB ≤ 80 MB and must start with `glTF`; BVH must start with `HIERARCHY`; report must parse as JSON. Measured numbers must be finite and in range. Characters (GLB/VRM) never leave the browser; the loader checks the `glTF` magic and a 60 MB cap first. | `src/server.ts`, `public/motion/process.js` `loadCharacter()` | e2e "refuses bad input" |
| T9 | Prompt injection | text in the move, or text in the video | The move is only ever data in the plan request; the plan prompt can't reach anything but the video model. The judge sees images and numbers and can only answer in the verdict schema; its retry prompt goes only to the video model, once. No tools are enabled on any request. | `src/animation.ts` | n/a (design) |
| T10 | Memory exhaustion on the server | many runs | At most 50 runs are kept; the oldest are forgotten. Uploads are capped as in T8. | `src/server.ts` `newRun()` | n/a |
| T11 | Third-party code at runtime | a CDN or package compromise | The page loads three.js and MediaPipe from `node_modules` (locked versions), not a CDN. A Content-Security-Policy limits scripts, workers, images, media, and connections to the page's own origin (`'wasm-unsafe-eval'` for the pose model; the inline import map is allowed by its SHA-256 hash, so no `'unsafe-inline'` for scripts). | `src/static.ts`, `src/server.ts` `CSP` | e2e full run passes under the CSP |
| T12 | Secrets or user content in logs | anyone with the logs | The server logs one line, its URL. Errors sent to the page are messages only, never stacks, bodies, or headers. The terminal prints the plan and the verdict because they are the program's output, on the user's own terminal. `report.json` stores the prompts by design, in the user's own output folder. | `src/server.ts`, `src/index.ts` | n/a |

## Dependencies and assets

`npm audit` (all dependencies, dev included): **0 vulnerabilities** (2026-12-18).

| Package | Version | License | Used at |
| --- | --- | --- | --- |
| @grok/sdk | 0.2.17 | Apache-2.0 | runtime |
| three | 0.187.0 | MIT | runtime (browser) |
| @mediapipe/tasks-vision | 1.5.0 | Apache-2.0 | runtime (browser) |
| playwright-core | 1.66.1 | Apache-2.0 | terminal mode, tests |
| typescript | 5.9.3 | Apache-2.0 | dev |
| @types/node, @types/three, @types/stats.js, @types/webxr, undici-types | | MIT | dev |
| fflate, meshoptimizer, @tweenjs/tween.js | | MIT | dev (pulled in by @types/three) |
| @dimforge/rapier3d-compat | 0.12.0 | Apache-2.0 | dev (pulled in by @types/three) |

| Asset | License | Source |
| --- | --- | --- |
| Pose Landmarker (heavy) model | Apache-2.0 | Google, model card at huggingface.co/litert-community/MediaPipe-PoseLandmarker-Heavy |
| Mannequin character | this example's license | built in code, `public/motion/mannequin.js` |
| Test clips `jumping-jacks*.mp4`, `reference.jpg` | CC BY-SA 4.0 | "Jumping jacks and burpees" by Taco fleur, Wikimedia Commons |
| Test clip `no-person.mp4` | CC0 | "Jumping jack slow motion" by Earthperp, Wikimedia Commons |

Nothing is GPL, and nothing has a non-commercial clause. The ffmpeg build used to cut the test clips was a local tool and is not a dependency.

## Residual risks

- **Local processes.** Any process on the same machine can fetch the page, read the token, and call the API steps. The server binds to 127.0.0.1 only, which is the cookbook's pattern for local examples.
- **A started video can't be cancelled.** Stop ends the waiting, not the billing; the page and the terminal both say so.
- **`'unsafe-inline'` for styles** in the CSP, for the page's `<style>` block and a few `style` attributes. Styles can't run code.

## Review findings

See `LEDGER.md`, "Phase 7", for every finding from the code review and the independent review and how each was fixed. The security-relevant ones: a missing Fetch Metadata header let some browsers' cross-site requests through (fixed with the page token); DNS could rebind between the URL check and the download (fixed with the connection-time lookup); IPv4-in-IPv6 forms (`::7f00:1`, `64:ff9b::/96`, `2002::/16`) weren't blocked (now blocked and tested); an unhandled rejection on a failed reference-image write could stop the server (now caught); checks weren't counted (now one per take). The `/security-review` skill couldn't run in this session: it needs the session's working folder to be a git repository, and this session's isn't. Running it from a checkout is an owner action.
