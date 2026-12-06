## Add the three.ws connector (3 endpoints)

[three.ws](https://three.ws) turns text or photos into textured 3D models, and colored models into print-ready multi-filament 3MF files. API docs: <https://three.ws/docs/forge>.

### Endpoints

- `threews#text-to-3d`: `POST /api/forge` with a prompt. Async (polled), or settles inline when a fast lane or the cache answers.
- `threews#image-to-3d`: `POST /api/forge` with 1 to 6 photo URLs. Same lifecycle.
- `threews#api/print/color`: `POST /api/print/color`. Sync. Splits a colored model into 2 to 8 filament slots and returns a painted 3MF plus OrcaSlicer and Bambu Studio deep links.

### Lifecycle (mixed mode, the suzanne pattern)

The provider states the async Forge default and the sync color endpoint overrides `start`. The submit has three answers: done inline (settles at once), a `job_id` to poll, or `429 forge_queued`, a waiting line in which no job exists yet. For the line, the run parks in stage `line` and `poll` re-submits after `check_again_seconds`. A failed job is a synthesized 500 with the job body as data. A failed status GET throws instead of settling, so a blip never abandons a paid job.

### Pricing

One credit pool in US dollars. `draft` and `standard` are free; `high` is $0.50 per finished model (PER_UNIT on `RESULT`), refunded by three.ws on failure. The color split is free.

### Tests

`deno task check && deno task test` pass offline: 13 replay tests, plus 3 live tests gated on `THREEWS_CREDENTIALS_API_KEY`. Five fixture chains are real recordings (one through `deno task record`) with owner tokens removed. Six are built from the provider's source for states that cannot be recorded on demand (a paid high-tier job, a failed job, a 503 poll, a no-handle submit, the busy line and a colorless model). The fixture descriptions and the suite header say which is which.

`connectors/ids.lock.json` gains the three `threews#` ids only.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
