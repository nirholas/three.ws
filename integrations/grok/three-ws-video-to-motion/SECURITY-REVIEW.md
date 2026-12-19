# Security review: three.ws Video to Motion

Scope: the API/MCP process, the capture worker, the preview page, the container images and the deploy script.
Date: 2026-12-18. Evidence is a test, a command, or a file; results are recorded in `LEDGER.md`.

## 1. Threat model

**Assets.** The three.ws host that runs this next to the main site (CPU, memory, disk, its private network and
cloud metadata endpoint); users' videos and avatars (people's likeness); results; the URL-signing secret and API
keys; the service's availability.

**Actors.**
1. Anonymous callers of the public MCP endpoint and of upload/download links (the free tier needs no account).
2. Agent platforms that relay many users from shared IP addresses.
3. Anyone who controls a URL we are asked to fetch, or its DNS.
4. Anyone who can make us parse a hostile file: a video, an avatar GLB/VRM.
5. A person who obtains or guesses another user's link.

**Trust boundaries.** Internet → Cloudflare → tunnel → `motion-api` (network) → shared volume → `motion-worker`
(**no network**). Only the API ever talks to the internet, and only to fetch the URLs callers give it.

## 2. Findings and mitigations

| # | Threat | Mitigation | Evidence |
|---|---|---|---|
| T1 | SSRF through `video_url` / `avatar_url`: private ranges, loopback, link-local, cloud metadata (169.254.169.254, fd00:ec2::254), CGNAT, IPv4-mapped/6to4/NAT64 forms | https and port 443 only, no credentials; DNS resolved once and **every** address must be public; connection pinned to the vetted IP (SNI and certificate check still use the name); each redirect re-vetted; 3-redirect cap | `service/ssrf.py`; `tests/unit/test_service.py` (19 address cases, mixed answers, redirect to metadata, redirect cap) |
| T2 | DNS rebinding (public answer at check time, private at connect time) | the request is sent to the IP that was checked, never re-resolved | `test_dns_rebinding_cannot_redirect_the_connection` |
| T3 | Huge or endless downloads | `Content-Length` precheck, byte cap enforced while streaming (200 MB video, 64 MB avatar), total time limit 120 s, magic-byte sniff in the first 64 bytes | `test_size_cap_while_streaming`, `test_non_video_content_refused` |
| T4 | Hostile video files (malformed containers, decoder exploits, huge dimensions, very long durations) | magic-byte sniff; `ffprobe`/`ffmpeg` with argument arrays (no shell), `-protocol_whitelist file,pipe`, `-format_whitelist mov,matroska…`, codec allow-list; dimensions ≤ 4096; only 30 s processed; every ffmpeg child gets `RLIMIT_AS`, `RLIMIT_CPU`, `RLIMIT_FSIZE`, `RLIMIT_NOFILE`, no core dumps and a wall-clock timeout; ffmpeg is a **pinned, minimal LGPL build** (only the needed demuxers/decoders/filters compiled in); the worker runs each job in a child process with an address-space limit and kills it at the job timeout; the worker container has no network, a read-only root, no capabilities, 1 CPU and 2.5 GB | `media.py`; `deploy/worker.Dockerfile`; `tests/integration/test_media.py` (12 cases: garbage with MP4 magic, truncation, non-video, audio-only, 4224 px width, memory limit, duration/fps limits) |
| T5 | Hostile avatar GLB/VRM | strict GLB parser: 64 MB and 4096-node caps, JSON chunk ≤ 8 MB, external/data-URI buffers and external images refused (no fetches), every bufferView and accessor bounds-checked, node graph must be a tree (cycles and multiple parents refused); humanoid check before use | `io/gltf.py`; `test_glb_parser_rejects_hostile_files`, `test_mapping_rejects_non_humanoid` |
| T6 | Path traversal through job ids, upload ids or file names | ids are validated (`job_dir`, `upload_path`); downloads are restricted to a fixed allow-list of file names; samples to a strict id pattern | `test_ids_are_unguessable_and_paths_safe` |
| T7 | Enumerating or guessing other users' results | ids carry 128 random bits; every file, preview and upload link is HMAC-SHA256 signed with an expiry; the upload a job consumes must belong to the same client tag | `limits.py` `sign/verify`; `test_signed_urls` |
| T8 | Resource exhaustion by job flooding | per-MCP-session limit (free tier), generous per-IP backstop (shared agent IPs), per-key limits for API keys, global hourly cap, queue cap with a "busy, retry in N s" answer, one worker by default, priorities so short jobs aren't starved | `limits.py`; `test_limits_keyed_on_session_not_ip`, `test_ip_backstop_and_api_keys`; load test in `LEDGER.md` |
| T9 | Crash or hang of a worker losing jobs | durable SQLite queue, leases renewed every 3 s, expired leases re-queued with exponential backoff, at most 3 attempts, idempotency keys | `test_claim_lease_and_recovery`, `test_retries_exhaust_to_failed`, `test_idempotency_per_client` |
| T10 | XSS or data exfiltration from the preview page | strict CSP (`default-src 'none'`, scripts only from self, no inline script), the job config is embedded as JSON with `</` escaped, all report text is written with `textContent`; no third-party assets (three.js is vendored); `Referrer-Policy: no-referrer` | `service/app.py` `_preview_page`; `static/preview.js` |
| T11 | DNS rebinding against the MCP endpoint itself | MCP transport security with `V2M_ALLOWED_HOSTS` (Host and Origin checked) in production | `service/app.py` `asgi`; `deploy/oracle/motion.sh` env |
| T12 | Secret exposure | signing key generated on first start (mode 600, never logged); API keys stored only as SHA-256 hashes and compared in constant time; no secrets in the repo or images | `config.py`, `limits.py identify`; `docs/RUNBOOK.md` §5 |
| T13 | Personal data retention beyond what is stated | inputs deleted when the job ends; URLs dropped from job records once downloaded or when a job ends without a result; results and records deleted at 24 h; logs carry no URLs, IPs or contents | `PRIVACY.md`; `test_retention_sweep`, `test_url_forgotten_when_job_ends_without_result`, `test_cancel_queued_and_running` |
| T14 | Telemetry / third-party data flows | MediaPipe runtime rejected because it contacts `play.googleapis.com`; LiteRT verified with strace to open no sockets; worker container has no network in production | `LEDGER.md` D2 |
| T15 | Supply chain | exact pins for the full dependency closure; model files SHA-256 pinned; ffmpeg tarball SHA-256 pinned; three.js tarball sha512 verified; `pip-audit` clean; builds fail if an import or a required codec is missing | `requirements/*.txt`, `scripts/fetch_models.py`, `deploy/worker.Dockerfile`, `static/vendor/three/VENDOR.txt` |
| T16 | Container escape / lateral movement to three.ws | both containers non-root (uid 10001), read-only root, `cap_drop ALL`, `no-new-privileges`, pid limits, CPU/memory caps; the worker has no network; the deploy script touches only `motion-api` and `motion-worker` | `deploy/compose.yaml`, `deploy/oracle/motion.sh` |
| T17 | Decompression bombs in downloads (e.g. doubly gzip-encoded bodies inflated before any size check) | `Accept-Encoding: identity`, raw body reads, any `Content-Encoding` refused | `test_compressed_bodies_are_refused_not_inflated` |
| T18 | Exhausting MCP session slots with anonymous `initialize` calls | new sessions limited per IP (60/min), at most 2,000 open sessions, 10-minute idle timeout | `test_new_mcp_sessions_limited_per_ip` |
| T19 | One caller filling the shared queue or disk (new sessions bypass per-session limits; slow-drip URLs; uploads) | at most 3 unfinished jobs per session and 10 per IP (IPv6 per /64); slow-drip timeouts not retried; upload URLs rate-limited and capped; free disk checked before uploads and downloads | `test_active_jobs_capped_per_client`, `test_ipv6_clients_grouped_by_64`, `test_upload_urls_rate_limited` |
| T20 | Someone holding a shared preview link deleting or cancelling a job, or keeping a copy of the video alive through loops | cancel/delete only for the creating session or API key, or with the private `delete_token`; derived jobs expire with, and are deleted with, their source | e2e `test_delete_motion_needs_owner_or_token`; `test_delete_cascades_to_derived_jobs`, `test_derived_job_expires_with_its_source` |
| T21 | Hostile glTF accessors reading outside their buffer | `byteStride`, `count` and offsets validated; plain slicing instead of `as_strided` | `test_accessor_rejects_bad_stride_and_count` |

## 3. Residual risks (accepted, documented)

- **Decoder bugs.** ffmpeg parses attacker-chosen bytes. The blast radius is a no-network, unprivileged, resource-
  limited container whose only writable place is the data volume. Keep the ffmpeg pin current.
- **Free-tier abuse from many IPs** can still fill the queue; the global cap and the queue cap bound the cost, at
  the price of "busy" answers for everyone. Lower the free tier if that happens (`RUNBOOK.md` §6).
- **Result links are bearer links.** Anyone with a link can download until it expires (24 h). `delete_motion`
  ends that early.
- **Uploaded GLBs are re-served** inside `avatar.glb` (with our animation added). The parser rejects external
  references, but the file can still contain arbitrary embedded images; it is served as `model/gltf-binary` with
  `nosniff` and as a download.

## 4. Dependency and license audit

`pip-audit -r requirements/api.txt --no-deps --disable-pip` and the same for `requirements/worker.txt`:
**no known vulnerabilities** (2026-12-18, re-run 2026-12-19). Pillow was raised from 12.0.0 to 13.0.0 because 12.0.0 had 8 known
CVEs.

Licenses (from package metadata):

| License | Packages |
|---|---|
| MIT / MIT-0 / MIT-CMU | annotated-types, anyio, attrs, backports.strenum, cffi, h11, jsonschema, jsonschema-specifications, mcp, mcp-types, pydantic, pydantic-core, PyJWT, referencing, rpds-py, truststore, typing-inspection, pillow (MIT-CMU) |
| BSD-3-Clause | click, httpcore, httpcore2, httpx, httpx2, idna, protobuf, pycparser, sse-starlette, starlette, uvicorn |
| Apache-2.0 | ai-edge-litert, flatbuffers, ml_dtypes, opentelemetry-api, python-multipart; cryptography (Apache-2.0 OR BSD-3-Clause) |
| Mixed permissive | numpy (BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0), typing_extensions (PSF-2.0) |
| MPL-2.0 (file-level, unmodified) | certifi; tqdm (MPL-2.0 AND MIT) |

Non-Python components: FFmpeg 7.1.6 built **without** GPL or nonfree parts (LGPL-2.1+; the build fails if
`--enable-gpl` or `--enable-nonfree` appears), libvpx (BSD-3), dav1d (BSD-2), three.js 0.187.0 (MIT).

Models: BlazePose GHUM 3D lite/full/heavy, Google. The model card states **"LICENSED UNDER Apache License,
Version 2.0"** with intended use "3D full body pose estimation for single-person videos". No research-only or
non-commercial weights are used. (Lifters trained on Human3.6M, which is research-only, were rejected; see LEDGER D2.)

Assets: the bundled characters and the skeleton are generated by our code (CC0). Sample motions are captured from
CC0 or public-domain videos (sources in each `sample.json`). Benchmark clips are CC BY / CC BY-SA / CC0 and are not
redistributed (`tests/clips.json`).

**Result: no GPL code in the service, no non-commercial weights.**

## 5. Reviews

Four independent reviews ran on 2026-12-19 (a fresh spec-versus-build reviewer, the `code-review` skill at high
effort, a security-focused reviewer on every change since `6c7af78`, and a fact check of the engine skill). Every
finding, its fix and its test are listed in `LEDGER.md` ("Reviews"). The `security-review` skill itself could not
run in this session (it needs the agent's working directory to be the git repository); the security-focused
review replaced it. Residual items from it: the API shares the `three-ws` Docker network with the site
(owner action: a dedicated network), and users sharing one API key share a client identity (issue one key per
integrator).
