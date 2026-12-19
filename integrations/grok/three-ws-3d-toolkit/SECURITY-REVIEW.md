# Security review — three.ws 3D Toolkit

Date: 2026-12-18, updated 2026-12-19 after the review passes (section 12). Scope: the MCP server (`src/`), the browser-side renderer and probe (`renderer/`), the Docker image and the Oracle deploy script (`deploy/`). Every control below names the test that exercises it.

## 1. Threat model

### Assets and trust boundaries

| Asset | Where |
|---|---|
| Files on the developer's machine | local mode: anything outside the workspace root must stay unreadable and unwritable |
| The developer's local network and cloud metadata | local and remote: the server must not become a proxy into private addresses |
| The hosted server's host, network and other users | remote mode |
| The agent's context | tool output must not carry instructions the agent would follow |

### Local mode (stdio or HTTP on a developer machine)

The server runs with the user's privileges. **Untrusted inputs:** tool arguments chosen by the agent (which may itself be steered by a prompt injection in a file or web page), the contents of model files (downloaded models are attacker-controlled), and the pages `screenshot_scene` opens.

Attacks considered: reading `~/.ssh` or `/etc` through a model path or a URI inside a glTF; writing outside the workspace through an output path or a symlink; SSRF to `169.254.169.254` or LAN services through a model URL or a URI in a downloaded glTF; a malicious model that exhausts memory or CPU; a drive-by web page talking to a local HTTP server (DNS rebinding, CSRF); a page that steers the headless browser elsewhere.

### Remote mode (hosted, `--remote`, Streamable HTTP)

Anyone on the internet can call it. **Untrusted inputs:** every request and every byte fetched. There is no file access at all (no workspace), so the attacks are SSRF, resource exhaustion, abuse of the renderer, and cross-request leaks.

## 2. Path traversal and symlink escape

`src/security/paths.ts` (`Workspace`):

- Every path is resolved against the real path of the root. Both the lexical path and the real path (after following symlinks) must be inside the root.
- URLs, `file:` and NUL bytes are rejected as paths.
- Reads open the resolved real path with `O_NOFOLLOW`, and cap the size before reading.
- Outputs: the nearest existing ancestor of the output directory is resolved and checked before any directory is created; an existing output that is a symlink is refused; nothing is overwritten unless `overwrite: true`; writes go to a temp file in the same directory and are renamed into place.
- `audit_models` walks folders with `lstat` semantics and never follows symlinks.
- URIs inside a glTF/OBJ resolve relative to the model's own folder, then go through the same checks. `../` that stays inside the root is allowed (legitimate project layouts); `../` that leaves it, absolute paths, drive letters and every scheme except relative, `https:` and size-checked `data:` are refused.

Tests: `test/unit/paths.test.ts` (traversal, absolute paths, symlinked file and directory pointing outside, symlinks inside, output symlink, output directory symlinked outside, no directory created outside), `test/unit/inspect.test.ts` and `test/unit/pipeline.test.ts` (`escape-dotdot.gltf`, `escape-file-uri.gltf`, `escape-absolute.gltf`; the Khronos validator's external reads use the same resolver).

**Choice of root.** `--root` / `THREE_WS_3D_ROOT` when given. Otherwise the first `file://` root the client reports through MCP `roots/list`, then the directory the host started the server in. An implicit root that is the home directory or the filesystem root is refused with an explanation (it would expose everything), so a host that starts servers in `$HOME` does not silently widen the sandbox. Tests: `test/unit/hardening.test.ts` ("workspace root guard", "workspace from MCP roots").

Residual: a TOCTOU race where another local process swaps a path component between the check and the open. `O_NOFOLLOW` covers the final component; a full fix needs `openat2(RESOLVE_BENEATH)`, which Node does not expose. In local mode an attacker who can already create symlinks in your workspace can read your files directly anyway.

## 3. SSRF, including DNS rebinding

`src/security/ssrf.ts` (`guardedFetch`), used for model URLs, every resource a remote model references, and every request a page makes in remote-mode `screenshot_scene`:

- **https only** (http only for operator-allowlisted hosts in screenshot mode); URLs with credentials refused.
- **DNS answer checked and pinned.** The socket's `lookup` resolves the name, refuses the request if *any* answer is non-public, and hands the socket the address it checked. There is no second resolution an attacker could rebind between check and connect.
- **Literal IPs checked** (Node skips `lookup` for literals): loopback, RFC 1918, link-local (including `169.254.169.254`), CGNAT (`100.100.100.200`), `0.0.0.0/8`, multicast, reserved, documentation ranges, IPv6 loopback/ULA (`fd00:ec2::254`)/link-local/site-local/multicast, and IPv4 embedded in IPv6 (`::ffff:`, SIIT `::ffff:0:`, deprecated IPv4-compatible `::a.b.c.d`, NAT64 `64:ff9b::`, 6to4 `2002::`).
- **Redirects** capped (5) and every hop re-checked. In remote `screenshot_scene` redirects are not followed in Node at all: the 3xx goes back to Chromium, so every hop returns through the route handler and the navigation allowlist (an open redirect on an allowed host cannot lead elsewhere).
- **Cancellation:** the tool call's abort signal (timeout, client cancel, HTTP client gone) destroys the socket mid-download.
- **Size cap** from `Content-Length` and again while streaming; **total deadline**; `Accept-Encoding: identity` and compressed bodies refused (no gzip bombs).
- The renderer and probe pages never reach the network themselves: every request goes through a Playwright route handler.

Tests: `test/unit/ssrf.test.ts` (address table, rebinding with mixed public/private answers, literal IPs, redirect to the metadata IP, redirect loop, size caps, gzip refusal, timeout), `test/unit/http.test.ts` (remote server refuses a metadata URL).

## 4. Decompression bombs and huge declarations

All checked by `preflightData` in `src/io/gltf.ts` **before** any decoder runs:

| Vector | Control |
|---|---|
| Draco (`KHR_draco_mesh_compression`) | The decoded size declared by accessors (`count × element size`) counts against `maxDecodedBytes` (1 GB local, 512 MB remote). Then Draco is decoded **in a separate, short-lived child process** (`workers/draco-decode.mjs`) with a time limit; the real decoded size is checked again there and the result goes through the same preflight. A Draco stream that lies about its size can only exhaust that process, which is killed afterwards (and on cancel). |
| meshopt (`EXT_meshopt_compression`) | `count × byteStride` of every compressed bufferView counts against the same budget, checked before the accessors (glTF-Transform decodes every meshopt bufferView, referenced or not); the compressed range must lie inside its buffer. The meshopt decoder writes into a buffer of exactly that size, so it cannot exceed it. |
| KTX2 | Width/height read from the KTX2 header; per-texture (16384²) and total pixel caps. KTX2 is never transcoded in Node. |
| PNG / JPEG / WebP / AVIF | Dimensions read from the header only; same caps. An image whose format is not one of these, or whose size cannot be read from the header, is refused rather than handed to a decoder. OBJ `map_Kd` textures get the same check. sharp also enforces its own `limitInputPixels`. |
| `data:` URIs | Decoded size estimated from the base64 length and refused before decoding. |
| Object counts | nodes, meshes, accessors, materials, animations, channels, primitives each ≤ 200,000. |
| HTTP bodies | identity encoding only; streaming byte cap. |

Tests: `test/unit/bombs.test.ts` (Draco, meshopt, PNG, KTX2, many textures, `data:` URI, node count, overread, oversize bufferView), `test/unit/inspect.test.ts` (50 MB texture, invalid accessor).

Tests for the Draco child process and the meshopt-without-accessors case: `test/unit/hardening.test.ts`.

Residual: `validate_model` runs the Khronos validator (compiled Dart) in the server process. Inputs are capped (100 MB remote), but a large file keeps the event loop busy while it is validated, delaying other requests (and `/health`) in HTTP mode for that time. Moving the validator to a worker needs its resource callbacks bridged across threads; not done in 0.1.0.

## 5. Very large accessors and buffers

Every accessor's last byte (`byteOffset + (count − 1) × stride + elementSize`) must lie inside its bufferView, every bufferView inside its buffer, sparse counts inside their accessor, and component types/types/counts must be valid, before glTF-Transform reads anything. A truncated `.bin` or a lying accessor gives a clear error pointing at `validate_model` instead of a crash or an out-of-bounds read. Tests: `bombs.test.ts`, `inspect.test.ts` (`invalid-accessor.glb`).

## 6. Malicious glTF URIs

| URI | Result |
|---|---|
| `../../etc/passwd` (leaving the root) | refused: "outside the workspace root" |
| `/etc/hostname`, `C:\...` | refused: absolute paths |
| `file:///etc/hostname` | refused: scheme not allowed |
| `http://...` inside a remote model | refused: https only |
| `https://169.254.169.254/...` | refused by the SSRF guard |
| huge `data:` URI | refused by the size estimate |
| too many resources | refused (512 per model) |
| a missing texture | reported and replaced by a 1×1 placeholder (never fatal); `optimize_model`/`convert_model` refuse to bake it in |

## 7. Browser sandboxing

**Renderer (`render_model`, `compare_models`, `optimize_model`):**
- Our own page on the virtual origin `http://toolkit.invalid` (`.invalid` never resolves). Every request is answered by Node: three.js files from the package, model bytes from the sandboxed resolver. Anything else is aborted.
- Service workers blocked, downloads disabled, popups closed.
- Warm pages are reused for up to 50 jobs to avoid a 2–50 s cold start. Between jobs every model is disposed and the error log cleared; a page that errors or times out is closed, never reused. A later job cannot reach an earlier job's model through any API, but freed memory is not zeroed. Operators who need strict per-request isolation can set the pool size to one use by editing `MAX_USES` in `src/render/session.ts`.

**`screenshot_scene`:**
- Local mode: only loopback hosts (`localhost`, `*.localhost`, `127.0.0.0/8`, `::1`, `0.0.0.0`) unless the operator starts the server with `--allow-host`. The agent cannot widen the allowlist through tool arguments.
- Every main-frame navigation (redirects and `location.href` included) is checked against the same rule; disallowed ones are aborted and reported (`test/render/screenshot.test.ts`, "cannot navigate the browser to a host that is not allowed").
- Subresources of a local dev page load normally: it is the developer's own code, often pulling from CDNs.
- Remote mode: off unless the operator sets `THREE_WS_3D_ALLOW_HOSTS`. When on, every request the page makes is fetched by Node through the SSRF guard (GET/HEAD only), WebSockets are closed, and navigation is limited to the allowlist.
- A fresh browser context per call (no shared cookies, storage or cache).
- The probe script observes the page and forces `preserveDrawingBuffer`; it does not execute anything the agent supplies. There is no "evaluate arbitrary JS" tool.

**Chromium sandbox:** used when the host supports it (Linux user namespaces, macOS, Windows). If not, the toolkit logs a warning and runs without it. In Docker it is off by design (`THREE_WS_3D_NO_SANDBOX=1`) and the container is the boundary: non-root user, read-only root filesystem, `--cap-drop ALL`, `no-new-privileges`, memory/CPU/PID limits, tmpfs `/tmp`. Because a renderer exploit would bypass the Node SSRF guard, the deploy script puts the container on its own Docker network (not the site's) and installs `DOCKER-USER` rules that drop new connections from it to private, loopback, link-local (metadata) and CGNAT ranges (`deploy/oracle/3d-toolkit.sh`, `egress_rules`; checked by `up`).

## 8. The HTTP transport

- Stateless Streamable HTTP: a fresh server and transport per request; nothing about a client persists.
- **DNS-rebinding and CSRF protection in local mode:** the `Host` header must be a loopback name with the bound port (421 otherwise), and a browser `Origin` must be a loopback origin (403 otherwise), so a web page cannot drive a local server. No CORS headers in local mode. Tests: `test/unit/http.test.ts`.
- Remote mode: CORS `*` (no cookies or credentials are used), and an optional `--public-host` allowlist for the `Host` header.
- Request body cap 1 MB (413), JSON parse errors 400, GET/DELETE 405.
- Local HTTP mode refuses to bind to anything but a loopback address: it gives workspace file access without authentication.
- Rate limits: a per-IP ceiling (1,200 points/min, burst 300) applies to every request; render-type calls cost 10 points, others 2. Requests that carry an `Authorization` header or an `Mcp-Session-Id` are also limited per key (120 points/min). Be clear about what that is worth: the server is stateless and issues no session IDs, and the key is whatever the client sends, so a client that rotates it only meets the per-IP ceiling. The per-key bucket exists to keep one busy agent on a shared platform IP from starving the others, not as an abuse control; the IP ceiling and the in-flight cap are the abuse controls.
- At most 16 requests in flight (503 beyond), and tool work is counted until it actually stops: a client that disconnects cancels its call (downloads, Draco decoding, the audit loop and renders stop on the abort signal), and the slot is held until the work has unwound. `Retry-After` on 429/503.
- Per-call time cap (`requestTimeoutMs`), per-download deadline, server `requestTimeout`/`headersTimeout`.

## 9. Resource limits

| Limit | Local | Remote |
|---|---|---|
| Model file / download | 200 MB | 100 MB |
| Model + all resources | 400 MB | 150 MB |
| Decoded geometry/animation | 1 GB | 512 MB |
| One texture | 16384² px | 16384² px |
| All textures | 1 Gpx | 256 Mpx |
| Resources per model | 512 | 512 |
| Objects per array | 200,000 | 200,000 |
| Tool call | 180 s | 120 s |
| One fetch | 60 s | 30 s |
| Redirects | 5 | 5 |
| Render size / views / turntable frames | 2048 px / 12 / 72 | 1024 px / 8 / 36 |
| Concurrent renders | 1 | 2 |
| Tool text output | 18 KB (rest in `structuredContent`) | same |

**Temporary files:** none are written. Models, renders and optimized outputs live in memory; remote `optimize_model`/`convert_model` return the GLB inline as an embedded resource. Chromium keeps its profile in its own temporary directory (in Docker: the tmpfs).

## 10. Prompt-injection surface

Tool descriptions, skills and commands contain no coercive instructions (checked by `test/unit/manifests.test.ts`). Text from models (names, `asset.copyright`) and pages (console messages) is returned as data inside clearly labelled sections and truncated. An agent can still be misled by text a hostile page prints to its console. That is inherent to showing console output, and the reason the toolkit never executes anything based on page content.

## 11. Dependencies

- `npm audit` (all dependencies, dev included) on 2026-12-18: **0 vulnerabilities** (0 low, 0 moderate, 0 high, 0 critical). CI runs `npm audit --audit-level=high`.
- License audit (`node scripts/license-audit.mjs --md docs/LICENSES.md`): 117 runtime packages, all MIT, ISC, Apache-2.0 or BSD except `@img/sharp-libvips-<platform>` (LGPL-3.0-or-later, a dynamically loaded, replaceable shared library used by sharp; see `docs/LICENSES.md`). No GPL, AGPL, SSPL or non-commercial license anywhere, dev dependencies included.
- No `preinstall`/`install`/`postinstall` scripts. Chromium is downloaded only when the user runs `three-ws-3d-toolkit install-browser`.
- No telemetry. The only network requests are the ones a user asks for (model URLs, pages to screenshot).

## 12. Review findings and fixes

Findings from the hardening pass, the independent review, the code review, the benchmark and the live agent run are recorded in [docs/BUILD-NOTES.md](docs/BUILD-NOTES.md#review-summary) ("Review summary"), with the fix for each.
