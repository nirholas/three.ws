# CLAUDE_ARTIFACT — contract spec

`/api/artifact` returns a single self-contained HTML document suitable for rendering as a Claude.ai artifact.

The document is fully inlined — three.js, GLTFLoader, the viewer code, and the GLB itself are all in the response body. No external script, no fetch. This is mandatory: Claude.ai applies its own Content-Security-Policy to artifact iframes that forbids fetch to any host except `cdn.jsdelivr.net/pyodide/`, and only permits scripts from `claudeusercontent.com`, `cdnjs.cloudflare.com`, and `cdn.jsdelivr.net/pyodide/`. Loading scripts or agent metadata from `three.ws` does not work inside Claude; it fails silently.

## URL shape

```
GET https://three.ws/api/artifact
```

### Parameters

| Param   | Required | Pattern                            | Notes                                     |
| ------- | -------- | ---------------------------------- | ----------------------------------------- |
| `agent` | one of   | UUID                               | Agent ID; a non-UUID value is rejected as `invalid_request` |
| `model` | one of   | `https://` URL, whitelisted origin | GLB URL; viewer-only, no persona          |
| `theme` | no       | `dark` \| `light`                  | Default `dark`                            |
| `idle`  | no       | string ≤64 chars                   | Animation clip name to play while idle    |
| `bg`    | no       | hex string, no `#`, exactly 6 hex  | Background colour                         |

Exactly one of `agent` or `model` must be supplied; both, or neither, → 400.

## Whitelisted model origins

The endpoint server-side fetches the GLB and inlines it as base64. The fetch
is restricted to known-good CDNs to prevent SSRF / arbitrary URL fetch:

- `*.r2.cloudflarestorage.com`
- `*.amazonaws.com`
- `*.cloudfront.net`
- `storage.googleapis.com`
- `*.blob.core.windows.net`
- `three.ws`

Any other origin, or non-`https:` scheme → 400.

## Size limits

- Maximum GLB size: **6 MB raw** (≈ 8 MB base64). Larger → 413.
- Server-side fetch timeout: 8 s.
- Viewer bundle adds a flat **565 KB** to every response.

The 6 MB cap exists because Claude's artifact panel begins to misbehave on
very large inlined documents (multi-MB paste latency, rendering hangs).
There is no way to stream — Claude doesn't fetch artifacts; it inlines the
HTML you give it.

## Response

- **Status:** `200 OK`
- **Content-Type:** `text/html; charset=utf-8`
- **Cache:** `public, max-age=60, s-maxage=60, stale-while-revalidate=3600`

### Content-Security-Policy

The response carries this CSP:

```
default-src 'none';
script-src 'unsafe-inline';
style-src 'unsafe-inline';
img-src data: blob:;
connect-src 'self';
font-src data:;
base-uri 'none';
form-action 'none';
object-src 'none';
frame-ancestors *;
```

This is intentionally tighter than what Claude's sandbox enforces. The benefit:
behaviour matches between the live preview at `/artifact/` (which renders the
response directly in a sandboxed iframe) and Claude's artifact panel — anything
that would silently break inside Claude also breaks in our preview.

`frame-ancestors *` is loosened so embedders other than Claude can iframe the
response too.

### Claude.ai sandbox CSP (for reference)

The CSP Claude actually applies to artifact iframes, scraped at
[`github.com/simonw/scrape-claude-artifacts`](https://github.com/simonw/scrape-claude-artifacts)
and served at [`three.ws/claude-artifact-csp.txt`](https://three.ws/claude-artifact-csp.txt), which is what the builder page at
[`/artifact`](https://three.ws/artifact) displays:

```
default-src https://www.claudeusercontent.com;
script-src 'unsafe-eval' 'unsafe-inline' https://www.claudeusercontent.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/pyodide/;
connect-src https://cdn.jsdelivr.net/pyodide/;
worker-src https://www.claudeusercontent.com blob:;
style-src 'unsafe-inline' https://www.claudeusercontent.com https://cdnjs.cloudflare.com https://fonts.googleapis.com;
img-src blob: data: https://www.claudeusercontent.com;
font-src data: https://www.claudeusercontent.com;
object-src 'none';
base-uri https://www.claudeusercontent.com;
form-action https://www.claudeusercontent.com;
frame-ancestors https://www.claudeusercontent.com https://claude.ai https://preview.claude.ai https://claude.site https://feedback.anthropic.com;
upgrade-insecure-requests;
block-all-mixed-content
```

Every URL referenced in the generated HTML is checked against this policy.

## Error responses

All errors are `application/json` in the standard `{ error, error_description }` envelope:

| Status | Code                 | Cause                                                       |
| ------ | -------------------- | ----------------------------------------------------------- |
| 400    | `invalid_request`    | Bad agent ID pattern, bad model URL, or wrong arity         |
| 404    | `not_found`          | Agent ID not found or deleted                               |
| 405    | `method_not_allowed` | Non-GET/HEAD request                                        |
| 413    | `too_large`          | GLB exceeds 6 MB limit                                      |
| 422    | `no_avatar`          | Agent has no avatar attached yet                            |
| 429    | `rate_limited`       | Exceeded `widgetRead` preset (600/min per IP)               |
| 502    | `upstream_error`     | `?model=` fetch failed or timed out                         |

## Viewer bundle

The prebuilt viewer that is inlined into each document is public at
[`three.ws/artifact-viewer.bundle.js`](https://three.ws/artifact-viewer.bundle.js).

## Authoring notes

- HTML attribute and inline JSON values are escaped via `escAttr()` / JSON-string sanitisation to prevent XSS from user-supplied agent names, animation names, or model URLs.
- The viewer's GLB ingestion uses `GLTFLoader.parse(arrayBuffer)`, never `loader.load(url)`. The arrayBuffer comes from `atob()` of the inline base64 — no fetch, no CSP gate.
