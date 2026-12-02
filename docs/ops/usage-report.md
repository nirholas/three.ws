# Usage report: what people actually use

`npm run usage:report` ranks every product surface, API family, MCP tool and Forge path by real use, and lists what to fix, speed up or grow next. It is a local operator CLI (no admin page, no endpoint). It reads two sources:

- **Request logs.** Every request Cloud Run served for `three-ws-api`, queried in BigQuery through the Log Analytics linked dataset `aerial-vehicle-466722-p5.three_ws_request_logs._AllLogs`.
- **Product events.** The production database: `usage_events` (MCP tool calls, API products, event kinds), `forge_creations`, sign-ups and agents created.

```bash
CLOUDSDK_CORE_ACCOUNT=nich@sperax.io npm run usage:report -- --prod-env
```

## Flags

- `--days <n>`: the window, 1 to 45 (default 30). Every number is compared with the window before it, so the query reads twice that much history.
- `--prod-env`: read `DATABASE_URL` from the Cloud Run service. Without it the local `.env` is used.
- `--skip-db`: request logs only.
- `--top <n>`: rows per ranked list (default 20).
- `--json`: the whole report as JSON, for piping or saving.
- `--max-gb <n>`: refuse any single BigQuery query that would bill more than this (default 200).
- `--project`, `--dataset`, `--account`, `--service`: override the defaults above.

Exit codes: 0 report printed, 1 bad arguments, 2 BigQuery unreachable.

## What counts as a person

Most page loads are not people. A page view counts as human only when all three hold:

1. **Not a declared bot.** The user agent does not match `BOT_UA_PATTERN` (crawlers, link unfurlers, monitors, HTTP libraries, headless browsers).
2. **The page's JavaScript ran.** The same visitor also fetched an `/api/` route or an HTML partial (`nav.html`, `footer.html`). Every page does that on load, so a scraper that only downloads documents behind a browser user agent is excluded.
3. **Not a crawler fleet.** On one day, one exact user agent loaded pages from 50 or more addresses and 100 or more times, and either 85% of those loads had no referrer or 90% of them were distinct URLs. People on the same browser version arrive from links and repeat popular pages; residential-proxy crawlers that run JavaScript do neither. Thresholds live in `FLEET` in `scripts/lib/usage-report-core.mjs`.

Each excluded layer is counted and printed in the headline, so the split between people and automation is visible, never silently dropped. API families show a machine share (calls that were not human by the same rules) instead of hiding those calls.

A visitor is the fingerprint of IP and user agent, computed and counted inside BigQuery. The report never outputs an IP, a user agent or any per-visitor row: only aggregate counts per surface.

## How paths become surfaces

Raw paths are collapsed so ids do not split one page into thousands of rows: UUIDs become `:id`, Solana and EVM addresses `:address`, long hex `:hash`, numbers `:n`, news stories `:month/:story`. The collapsed path is then resolved through the same phase-1 route table in `vercel.json` that the server uses, so `/m/<id>/use` and `/m/<id>` land on the page each actually serves, and the label comes from `data/pages.json`. When a registered page serves many paths (for example `/u/:handle` served by the creator portfolio), visitors are counted once per surface rather than summed across paths.

## What it recommends

- **Fix first:** a surface with 1% or more server errors over at least 50 views, or an API family with 2% or more 5xx over at least 50 calls.
- **Speed up:** a page whose p95 response is 1.5 s or more, or an API family whose p95 is 3 s or more and whose traffic is mostly human.
- **Broken links:** a path people reach that returns 404 five or more times.
- **Growing and declining:** surfaces whose visitors moved 25% or more with at least 25 visitors, only when the previous window has data.
- **Unvisited pages:** registered pages with no human visit, only once the dataset covers the whole window.

The MCP tools section separates real failures (`status = 'error'`) from sign-in walls (`sign_in_required`, `insufficient_scope`), because a high sign-in-wall rate is an onboarding problem, not a bug. The Forge section reports the failure rate per input path (text, image), the download rate and the public share of finished models, excluding platform-generated (`internal`) rows.

## History and cost

Log Analytics was enabled on the `_Default` bucket on 2026-12-02. The linked dataset fills forward from then and backfills older logs over several days, so for the first days the report prints how much history it has and trends wait until two full windows exist. Product events from the database always cover the full window.

Queries bill by bytes scanned: a 30-day report bills well under 1 GB today and grows with history. The billed total is printed at the end of every run.

## For developers

- CLI: [scripts/usage-report.mjs](../../scripts/usage-report.mjs).
- Pure logic (classification, path collapse, route resolution, SQL builders, ranking): [scripts/lib/usage-report-core.mjs](../../scripts/lib/usage-report-core.mjs).
- Tests: [tests/usage-report.test.js](../../tests/usage-report.test.js).
- Related boards: [forge-funnel.md](forge-funnel.md) (does anyone keep what Forge makes), [mcp-clients.md](mcp-clients.md) (which AI clients call the MCP servers).
