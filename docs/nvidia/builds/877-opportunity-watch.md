# Design: a watch for NVIDIA contests, calls and events

**Status (2026-12-08):** built, tested and run against the live sources; it starts with the next deploy, which is owner-gated. Commits 028498f12f (library, cron, `vercel.json` entry, 68 tests on real-feed fixtures) and 7b1a0a6b58 (the [tracker](../../nvidia-opportunities.md), the [runbook](../../ops/nvidia-opportunity-watch.md), the ops note). Work order [877](../../../prompts/awaiting-owner/877-nvidia-27-nvidia-contest-and-event-watch.md) waits on the owner for push, deploy and `CRON_EXTRA`. Written 2026-11-26. Part of the [NVIDIA build plan](README.md).

## Where it stands, and what the design got wrong

Measured on 2026-12-08, two runs of the real handler in one process against the
live sources, state in memory, alerts captured:

| Run | Sources read | Items | Opportunities found | Alerts |
|---|---|---|---|---|
| 1 | 11 of 11 | 268 | 3 | 0 |
| 2 | 11 of 11 (5 answered 304) | 150 | 3 | 0 |

The three were real (the GTC Berlin Golden Ticket contest, the V2D Challenge and
the Physical AI Sprint Hackathon at Actuate 26), all closed or stale, so nothing
alerted, which is right. No false positives across the 268 items. On saved
copies of the real posts, the Cosmos Cookoff and G-Assist hackathon each merge
into one opportunity with the right deadline (2026-03-05 and 2025-07-20).

What the design got wrong:

- **"A dated row in docs/nvidia-opportunities.md" cannot come from the cron.**
  Production cannot commit to the repo. The alert links to the tracker, and a
  person adds the row with the decision to enter, which is the part that matters.
- **"One alert per item" would have paged several times per contest.** NVIDIA
  cross-posts one contest to two forums and posts reminders and deadline
  extensions. The watch groups posts by the event's capitalised name and keeps
  the latest deadline, so one contest is one alert.
- **Title rules alone missed the G-Assist hackathon post.** The blog feed's
  description is the article's first paragraph, not a summary, and the title
  did not say "hackathon". Two rules were added: a prize named in the title, and
  an opening paragraph that pairs a call to action with a named event and a prize.
- **"A new cron starts with the next deploy" is only half true.** Production runs
  the `essentials` cron profile, so the cron also has to be named in `CRON_EXTRA`.
- **The forum is not one feed.** `/c/announcements/1.rss` is gone (404); the
  live announcement categories are 84, 87, 56, 302 and 490. The forum answers
  429 to bursts, so sources on one host are read one at a time.
- **GTC Washington, D.C. had passed before the watch was built.** It is in the
  tracker as a past row; the watch now alerts when the GTC startup or
  call-for-submissions page changes, which is how GTC 2027's slots will show up.

## What it is

A small scheduled job that reads NVIDIA's public feeds twice a day and tells us
when something opens that we could enter: a contest, a hackathon, a call for
speakers or posters, a startup pitch, a pavilion application, a credits
program. One alert per opportunity, with the deadline when the text states one.

## Why build it

- Contests are the one NVIDIA surface that promises in advance to feature the
  winners. The Cosmos Cookoff (early 2026, more than 1,600 participants) gave
  winners a livestream and a LinkedIn article. The 2025 G-Assist Plug-in
  Hackathon put its top three on NVIDIA's social accounts
  ([research, how NVIDIA tells startup stories](../../nvidia-showcase-research.md)).
- We entered neither, because nobody saw them open.
- It is cheap: no GPU, no new vendor, a few feed requests a day.

## What exists today

| Piece | Where | What it does |
|---|---|---|
| The pattern to copy | [api/cron/free-model-audit.js](../../../api/cron/free-model-audit.js) | A scheduled handler that checks an outside source, remembers what it has seen, and sends one alert per new item |
| Alerts | [api/_lib/alerts.js](../../../api/_lib/alerts.js) | `sendOpsAlert`, the channel the team already reads |
| Scheduling | [api/_lib/cron-tick.js](../../../api/_lib/cron-tick.js), [docs/ops/gcp-production.md](../../ops/gcp-production.md) | One Cloud Scheduler job ticks every minute and fires whatever is due from our cron list. A new cron is one entry in that list and starts with the next API deploy. No scheduler job is created by hand. |
| The LLM chain | [api/_lib/llm.js](../../../api/_lib/llm.js) | For the one-line summary of each opportunity |

## Design

```
twice a day
    |
source readers  -- NVIDIA blog feed, developer blog feed, developer forum feeds, GTC startup pages
    |              (each with a timeout and size cap; one failing source never fails the run)
classifier      -- explicit, unit-tested rules decide "is this an opportunity?" and pull out a deadline
    |              an LLM writes the one-line summary only
seen set        -- one alert per opportunity, ever
    |
alert  +  a dated row in docs/nvidia-opportunities.md
```

- **Rules decide, the model only summarizes.** Whether something is an
  opportunity is decided by explicit rules tested on real titles, including the
  two contests we missed as positive cases and ordinary product news as negative
  ones. That keeps it predictable.
- **Sources are verified by fetching them** before they are relied on, and a
  source that moves or dies is reported in the run, not silently dropped.
- **A place to look.** `docs/nvidia-opportunities.md` holds open and past
  opportunities with their sources. It is seeded with what is known today: GTC
  Washington, D.C. (2026-12-01 to 12-03), GTC 2027 (2027-03-15 to 03-18), and
  the two past contests and what their winners received.

## Phases

| Phase | Exit condition |
|---|---|
| 1. Sources | Each feed fetched and recorded with status, type and a sample item |
| 2. Readers and classifier | Parser tests on saved real feed samples; classifier tests on real titles |
| 3. The cron | One entry in the cron list; the tick's own due-check proves the schedule in a test |
| 4. Dedupe | A second run alerts nothing |
| 5. Real run | The handler run once locally against the live feeds, output in the report |
| 6. Docs | The opportunities doc and an ops note beside the other crons |

## The numbers it leaves behind

Sources watched, opportunities found on the first real run with their
deadlines, and zero duplicate alerts on the second run.

## Cost

A few HTTP requests and one small LLM call per new item, twice a day.

## Risks and fallbacks

| Risk | What we do |
|---|---|
| A feed changes shape or disappears | That source is marked failing in the run and alerted once; the others carry on |
| Too many false alarms | The rules are tightened with the false positive added as a test case |
| It only starts after a deploy | True for every cron. Until then the handler can be run by hand. |

## Owner steps

Push, deploy, and add `nvidia-opportunity-watch` to `CRON_EXTRA` on
`three-ws-api` (the command is in the [runbook](../../ops/nvidia-opportunity-watch.md#turning-it-on)).
After that it runs by itself. When an alert arrives, decide
whether to enter.

## What we can say, and when

Nothing public. This build exists so we are in the next contest.
