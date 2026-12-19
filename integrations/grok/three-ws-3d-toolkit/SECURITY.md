# Security policy

## Reporting a vulnerability

Please don't report security problems in public issues. Report them privately through GitHub's
[private vulnerability reporting](https://github.com/nirholas/three-ws-3d-toolkit/security/advisories/new).
Include the steps to reproduce the problem, the mode you ran (stdio, `--http` or `--remote`) and its impact.

## Scope

The toolkit reads files from your workspace, fetches models and pages from URLs it is given, decodes untrusted 3D
files and images, runs headless Chromium, and in `--http` and `--remote` modes serves MCP over HTTP. Problems in
scope include:

- reading or writing files outside the workspace root, including through symlinks, `../` or absolute resource URIs
  inside a `.gltf`, or overwriting a file without `overwrite: true`
- requests that reach private, loopback, link-local or cloud-metadata addresses (SSRF), including through DNS
  rebinding, redirects, or page subresources in `screenshot_scene`
- `screenshot_scene` opening hosts that are not allowed (localhost only unless `--allow-host` is set)
- model or image files that exhaust memory or CPU past the configured limits (Draco, meshopt or texture bombs)
- the renderer's browser reaching the network directly
- local HTTP mode answering foreign `Host` headers or browser origins (DNS rebinding, CSRF), or binding to a
  non-loopback address
- getting around the rate limits or the in-flight cap in `--remote` mode
- script injection through generated embed code (model names, clip names or copyright strings)
- anything other than MCP messages reaching stdout in stdio mode, which is the protocol channel

Known residuals, documented in [docs/BUILD-NOTES.md](docs/BUILD-NOTES.md#known-limits): `validate_model` runs in
the server process and can block it on large (capped) inputs, and check-then-use races in the workspace sandbox
need `openat2`, which Node does not expose. Chromium's own sandbox is off inside the Docker image; the container
(non-root, read-only root filesystem, no capabilities) is the boundary.

Out of scope: problems in three.js, glTF-Transform, the Khronos glTF-Validator, Chromium or other dependencies
that don't depend on how this toolkit uses them (report those upstream), and the content of models you choose to
open.

## Supported versions

Only the latest release and the latest commit on `main` are supported.
