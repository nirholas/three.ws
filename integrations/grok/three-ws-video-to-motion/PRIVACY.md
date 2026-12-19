# Privacy: three.ws Video to Motion

People send this service videos of people. This page says exactly what happens to that data. Every statement is
backed by the code it names, and `tests/unit/test_service.py` checks the retention rules.

## What we receive

| Data | Why | Where it lives | When it is deleted |
|---|---|---|---|
| The video file (downloaded from your link, or uploaded) | To capture the motion | `/data/inbox/<job>.video` on the server | As soon as the capture ends, whether it succeeds, fails or is cancelled (`service/jobs.py` `run_capture`; `service/worker.py` `run_one`). After an unexpected internal error or a worker crash the file is kept only for the automatic retry (at most 3 attempts) and deleted when the job ends for good. A sweep also removes any input whose job is no longer active (`store.py` `sweep`, every 30 to 60 s). |
| The video link you gave | To download the video | The job record | Removed from the job record as soon as the download finishes (`app.py` `fetch_one`), or when the job fails or is cancelled (`store.py` `set_status`, `request_cancel`). |
| An uploaded file that was never used, or an upload that broke off part-way | Waiting for you to start a job | `/data/uploads/<id>` (and `<id>.part` while it arrives) | An interrupted or refused upload is deleted at once (`app.py` `upload`); any other unused upload when its 15-minute window closes (`store.py` `sweep`, which also removes any stray file in that folder). |
| An avatar you retarget onto | To put the motion on it | `/data/inbox/<job>.avatar` | As soon as it has been read into memory at the start of the retarget job, or when that job ends for good (`jobs.py` `run_retarget`; `worker.py` `run_one`). |
| Results: animated GLBs, BVH, quality report, a stick-figure thumbnail, and a **silent, 480p, metadata-stripped preview copy of the captured part of the video** | So you can download the motion and see it next to the video | `/data/jobs/<job>/` | **24 hours after the job was created** (`V2M_RESULT_TTL_HOURS`, default 24; `store.py` `sweep`), or immediately when you call `delete_motion`. The job record is deleted at the same time. A loop or retarget made from a capture carries the capture's preview copy and is deleted **no later than that capture** (`app.py` `source_expiry`), so making loops never extends how long the video copy is kept; `delete_motion` on a capture also deletes every loop and retarget made from it (`store.py` `delete_job`). |

The thumbnail returned to your agent shows a stick figure of the solved skeleton, not frames of the video.

## What we do not do

- No accounts, no tracking, no analytics, no advertising, no cookies.
- No third-party processing: the pose models run on our own server, inside a worker container that has **no
  network access at all** (`deploy/compose.yaml` `network_mode: none`, `deploy/oracle/motion.sh --network none`).
  We specifically avoided the MediaPipe runtime because it sends usage statistics to Google (see `docs/BUILD-NOTES.md`, D2).
- The preview page loads nothing from other sites (three.js is served by us) and sets `Referrer-Policy: no-referrer`.
- Videos and motions are not used to train models.

## Logs and identifiers

- Logs are one JSON line per event: job id, job kind, status, error code, durations, and a **pseudonymous client
  tag** (an HMAC of the MCP session id, API key id or IP address with a server secret; `limits.py` `Client.tag`).
  Logs never contain video links, file names, IP addresses or any file contents. Docker rotates them at 3 × 20 MB.
- For rate limiting (and for counting how many unfinished jobs came from one network), the API process keeps IP
  addresses (IPv6 as their /64) and MCP session ids **in memory only**, for at most one
  hour after their last request, plus up to a minute until the next clean-up pass (`limits.py` `SlidingWindow.prune`,
  run every minute by the API); an IP is also kept while a job it started is still waiting or running. They are never
  written to disk.
- File and preview links are signed and expire with the job; job ids are 128-bit random values, so links cannot be
  guessed or enumerated.

## The network in between

The service is reached through Cloudflare, which terminates TLS and protects against attacks. Requests, including
uploaded files and downloads, therefore pass through Cloudflare's network on their way to and from our server, and
Cloudflare handles them under its own privacy policy. Nothing else sits between you and the service.

## Global Privacy Control

The service sells and shares no personal data and runs no analytics, ads or tracking of any kind, with or without
the signal. It also honours the opt-out preference signal (Global Privacy Control): it publishes
`/.well-known/gpc.json`, and when a browser sends `Sec-GPC: 1` its pages say "Opt-out preference signal honored".

## Your choices

- Delete any result immediately: `delete_motion(job_id)`. Only the caller that created the job (the same MCP
  session or API key) or someone holding the `delete_token` returned when it was created can do this; a person who
  only has a shared preview or download link cannot.
- Cancel a job and delete its input: `cancel_motion_job(job_id)` (same rule).
- Only send videos you have the right to use, and of people who agreed to be recorded.

## Contact

Questions or deletion requests: open an issue at the project repository, or write to three.ws through
https://three.ws.
