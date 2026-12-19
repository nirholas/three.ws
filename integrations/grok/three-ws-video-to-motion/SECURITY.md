# Security policy

## Reporting a vulnerability

Please don't report security problems in public issues. Report them privately through GitHub's
[private vulnerability reporting](https://github.com/nirholas/three-ws-video-to-motion/security/advisories/new).
Include the steps to reproduce the problem and its impact.

## Scope

The service accepts video links, uploaded videos and avatar files from anyone, without an account. Problems that
are in scope include:

- server-side request forgery: making the download fetcher reach private, loopback, link-local or metadata
  addresses, through DNS rebinding, redirects or anything else (`src/v2m/service/ssrf.py`)
- malicious media or avatar files that crash, hang or escape the limits of ffmpeg, the GLB/VRM parser or the
  worker (`src/v2m/media.py`, `src/v2m/io/gltf.py`, `src/v2m/service/worker.py`)
- the capture worker reaching the network
- forging or reusing signed download, preview or upload links, or guessing job ids
- cancelling, deleting or reading another caller's job without its session, API key or `delete_token`
- bypassing rate limits, queue caps, upload caps or disk checks in a way that denies service to others
  (`src/v2m/service/limits.py`, `src/v2m/service/store.py`)
- input videos, previews or results kept longer than [PRIVACY.md](PRIVACY.md) says, or personal data (IP
  addresses, video links) written to logs
- cross-site scripting or content injection in the preview page

Out of scope: the quality of the captured motion, and denial of service that needs more traffic than the
documented rate limits allow.

## Supported versions

Only the latest commit on `main` is supported.
