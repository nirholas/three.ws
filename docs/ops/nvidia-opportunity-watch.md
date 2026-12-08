# NVIDIA opportunity watch (runbook)

`GET /api/cron/nvidia-opportunity-watch` reads NVIDIA's public feeds and GTC
pages twice a day and pages ops once per contest, hackathon, challenge, call for
submissions, startup pitch, pavilion application or credits program that three.ws
could enter. The decisions and outcomes live in the tracker,
[docs/nvidia-opportunities.md](../nvidia-opportunities.md).

| Piece | Where |
|---|---|
| Handler | [api/cron/nvidia-opportunity-watch.js](../../api/cron/nvidia-opportunity-watch.js) |
| Readers, classifier, dedupe, alerts | [api/_lib/nvidia-opportunities.js](../../api/_lib/nvidia-opportunities.js) |
| Tests and real-feed fixtures | [tests/nvidia-opportunity-watch.test.js](../../tests/nvidia-opportunity-watch.test.js), [tests/fixtures/nvidia-opportunities/](../../tests/fixtures/nvidia-opportunities/) |
| Schedule | `vercel.json` `crons`: `37 7,19 * * *` (07:37 and 19:37 UTC), fired by the scheduler tick |

## Turning it on

The cron is declared in `vercel.json`, so the scheduler tick picks it up with
the deploy that ships the handler: no Scheduler job is created or synced. While
production runs the `essentials` cron profile (CRON_PROFILE and CRON_EXTRA were
both unset on 2026-12-08), it also has to be named in `CRON_EXTRA`:

```bash
# Config only, pre-approved. If CRON_EXTRA already holds names, keep them:
# the value is a comma-separated list and this replaces it.
node scripts/read-service-env.mjs '^CRON_EXTRA$'
gcloud run services update three-ws-api --region us-central1 \
  --project aerial-vehicle-466722-p5 \
  --update-env-vars CRON_EXTRA=nvidia-opportunity-watch
```

## Sources

Each was fetched live on 2026-12-08 before it was relied on.

| id | URL | Format | Status on 2026-12-08 |
|---|---|---|---|
| nvidia-blog | https://blogs.nvidia.com/feed/ | RSS | 200, 18 items |
| nvidia-technical-blog | https://developer.nvidia.com/blog/feed | Atom | 200, 100 items |
| forum-announcements | forums.developer.nvidia.com `/c/community-information/announcements/84.rss` | RSS | 200, 25 items |
| forum-ai-announcements | `/c/ai-data-science/announcements/87.rss` | RSS | 200, 25 items |
| forum-robotics-announcements | `/c/robotics-edge-computing/announcements/56.rss` | RSS | 200, 25 items |
| forum-omniverse-announcements | `/c/omniverse/announcements/302.rss` | RSS | 200, 25 items |
| forum-gaming-announcements | `/c/gaming-and-visualization-technologies/announcements/490.rss` | RSS | 200, 20 items |
| forum-latest | `/latest.rss` | RSS | 200, 30 items |
| gtc-startups | https://www.nvidia.com/gtc/startups | HTML page | 200 |
| gtc-dc-startups | https://www.nvidia.com/gtc/dc/startups/ | HTML page | 200 |
| gtc-call-for-submissions | https://www.nvidia.com/gtc/call-for-submissions/ | HTML page | 200 |

Excluded: the forum's `/c/announcements/1.rss` answers 404 (the category moved
to `/c/community-information/announcements/84`). Discourse topic feeds work only
as `/t/<slug>/<id>.rss`; `/t/<id>.rss` and `search.rss` answer 404. The forum
answers 429 to bursts, so sources on one host are read one after another, while
different hosts are read in parallel.

## How a run works

1. **Read.** Each source gets a 12 s timeout and a 4 MB body cap, and sends the
   `ETag` and `Last-Modified` it saw last time, so an unchanged feed answers 304
   and costs nothing. Feeds are parsed as RSS or Atom (fast-xml-parser); pages
   keep only the readable lines inside `<main>`. The whole read phase has a 70 s
   budget. A source that fails is recorded with its reason and the run goes on;
   after two failures in a row it raises one `source-failing` alert, and a
   recovery clears it.
2. **Classify (rules only).** An item is an opportunity when its title names one
   (call for submissions, call for speakers or posters, cookoff, hackathon,
   contest, challenge, startup pitch, pavilion application, grant or credits),
   or names a prize, or when its opening paragraph combines a call to action
   with a named event and a prize. Retrospectives, participant entries,
   sponsorship requests and questions are excluded first. Every rule is tested
   on real titles, including the Cosmos Cookoff and the G-Assist hackathon as
   positives and ordinary product news as negatives.
3. **Group.** Cross-posts and reminders about the same event (the Golden Ticket
   contest posted in two forums, a "last chance" post) share one key, built from
   the capitalised event name, so they alert once. The latest stated deadline
   wins.
4. **Decide.** A deadline is pulled from the text (YYYY-MM-DD). An opportunity
   alerts when its deadline is today or later, or when it has no deadline and
   was published in the last 30 days (or carries no date at all). Older ones are recorded as `closed` or
   `stale` and never alert.
5. **Summarise.** For at most 6 new opportunities per run, the LLM chain writes a
   two-sentence summary and a relevance note. It never decides whether to
   alert; when it is unavailable the alert carries a rule-based relevance note.
6. **Alert.** One `sendOpsAlert` per opportunity, titled
   `NVIDIA opportunity: <title>`, signature
   `nvidia:opportunity-watch:<16 hex of the key>`, six lines: What, Deadline,
   Link, Relevance, Source, Next (which points at the tracker). All feed text is
   treated as data: it is decoded, stripped of markup and control characters,
   length-capped, and a link must parse as an `http:` or `https:` URL before it reaches the alert.
7. **GTC pages.** The first read of a page seeds its line hashes silently. Later
   runs alert once per meaningful change (an added line that carries an
   opportunity word such as deadline, apply, pitch or submission, or a date);
   other edits are recorded as `minor_change` and stay quiet. Signature
   `nvidia:opportunity-watch:page:<id>:<hash>`.

## State

One cache key, `nvidia-opportunity-watch:state` (Upstash in production, kept
400 days), holds the alerted keys, the page hashes, the validators and the
failure counts. Losing it costs at most one repeat alert per open opportunity:
the GTC pages re-seed silently and closed or stale items never alert. The run
report (`json` body and one Cloud Run log line, `[nvidia-opportunity-watch] ...`)
lists every source with its status, the candidates with their decision, the
page results and what alerted.

## Run it by hand

```bash
# Production, after the deploy that ships it:
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://three-ws-api-lp642k3kpa-uc.a.run.app/api/cron/nvidia-opportunity-watch

# Tests (68, no network):
npx vitest run tests/nvidia-opportunity-watch.test.js
```

## Measured on 2026-12-08

The handler was run twice in one process against the live sources, with state
in memory and alerts captured instead of sent:

| Run | Sources read | Items | Opportunities found | Alerts |
|---|---|---|---|---|
| 1 | 11 of 11 (all 200) | 268 | 3 | 0 |
| 2 | 11 of 11 (5 answered 304) | 150 | 3 | 0 |

The three were the GTC Berlin Golden Ticket contest (deadline 2026-09-10,
`closed`), the V2D Challenge (published 2026-09-23, `stale`) and the Physical AI
Sprint Hackathon at Actuate 26 (published 2026-08-07, `stale`). None is open,
so none alerted, which is correct; each cross-post merged into one entry. The
three GTC pages seeded on run 1 and were `unchanged` on run 2. Across all 268
live items there were no false positives. The fixtures prove the two missed
contests would have alerted while open: the Cosmos Cookoff posts merge into one
opportunity with deadline 2026-03-05, the G-Assist posts into one with deadline
2025-07-20.

## When something goes wrong

- **`source-failing` alert.** Open the URL. A moved forum category gets a new
  numeric id; update `SOURCES` in the library and the fixture-backed tests.
- **A false alarm.** Add its real title to the negative cases in the test file
  first, then tighten the rule until it passes.
- **A missed opportunity.** Add its real title (and a trimmed copy of its feed
  item as a fixture) to the positive cases, then widen the rule.
