# X post archive

Every post the platform's own X accounts have published, kept as raw snapshot
files so the corpus survives a database reset, an account lockout, or X changing
its API terms again.

## What is in here

| File | What it is |
|---|---|
| `<handle>-<YYYY-MM-DD>.json` | A timeline scrape: the whole profile as rendered on the web, including reposts of other accounts. |
| `<handle>-api-<YYYY-MM-DD>.json` | A metrics refresh written by `npm run x:archive:refresh`: the same shape, with exact counters from the X API v2. Carries `"source": "x-api-v2"`. |
| `<handle>-articles-<YYYY-MM-DD>.json` | Every X Article the account has published, written by `npm run x:articles:pull`: title, preview, full plain text, exact metrics, and the replies and quote posts readers left under each one. Carries `"source": "x-api-v2"`. |
| `analysis/<handle>-engagement.json` | The computed analysis behind the readable report in [docs/x-archive/](../../docs/x-archive/). Generated, not hand-edited. (Named `analysis/`, not `reports/`, because the repo's `.gitignore` drops any directory called `reports/`.) |
| `analysis/<handle>-volume-impact.json` | Which posts moved $THREE trading volume, written by `npm run x:archive:volume`: each post moment's 1h/4h/24h volume against the same hour on the previous week, net of the trend before it, against a same-hour placebo, plus feature and hour-of-day comparisons, the measured weight of every changelog X lane pattern, and the creator-rewards rate. No post text. Readable report: [docs/x-archive/trythreews-volume-impact.md](../../docs/x-archive/trythreews-volume-impact.md). |
| `analysis/<handle>-brand-interactions.json` | Every post from the accounts in `data/x-brand-accounts.json` that replied to, quoted, reposted, mentioned or linked the account, found by `npm run x:archive:brands -- --pull` (X API full-archive search), with the time and follower count of each quote it drew (and each repost of those quotes). No quoter handles or text. |
| `analysis/<handle>-brand-moments.json` | Those brand posts and the account's partnership announcements measured against $THREE volume by `npm run x:archive:brands`: 1h/4h/24h lift and excess, a 15-minute volume and quote cascade around each brand post, partnership against other moments with intervals, per-partner totals and creator rewards. Readable report: [docs/x-archive/trythreews-brand-moments.md](../../docs/x-archive/trythreews-brand-moments.md). |
| `analysis/<handle>-three-candles.json` | Every 15-minute $THREE/SOL candle `npm run x:archive:price` has read, as `[t, o, h, l, c, v]` rows with the pool they came from. Merged on every run, never truncated: GeckoTerminal's keyless tier only serves the last 180 days, so this file is the only place older bars survive. |

Snapshots are additive. Never overwrite an old one to "update" a post: the
whole point of keeping them separate is that engagement is a time series, so a
post measured at 40 likes on day one and 187 on day three is two facts, not one
correction.

## The three commands

```bash
npm run x:archive:import     # every new snapshot file -> Postgres (idempotent)
npm run x:archive:refresh    # pull exact metrics from the X API into a new snapshot
npm run x:archive:analyze    # rebuild docs/x-archive/<handle>-engagement.md
```

A price command joins the archive to the coin:

```bash
npm run x:archive:price     # $THREE price at each post and its +1h/+4h/+24h returns
```

It pages the $THREE/SOL pool's 15-minute candles from GeckoTerminal, prices each
own post (no reposts, no replies) at the close of the last bar that had finished
when it went out, and measures the return at each horizon. A return with no
price behind it (the post predates the pool, or nothing traded for over an hour
around either end) is `null`, never interpolated. Each horizon also carries the
same return measured at arbitrary moments (the baseline), because a coin that
drifts down every day makes every post look bad. The result is
`public/data/trythreews-post-impact.json`, which the **Posts** view on the
$THREE chart at `/oracle/coin/FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump`
reads: bubbles sized by engagement, coloured by the +4h return, each linking to
the post.

Because GeckoTerminal's keyless tier refuses candles older than 180 days, the
command keeps every bar it reads in `analysis/<handle>-three-candles.json` and
merges each new read into it, reading only the bars since the archive's last
one. Paging back into that history window ends the read at what was already
fetched instead of failing the run. A post older than even the archive keeps
the returns an earlier run measured for it (copied wholesale from the previous
output, only when it is the same mint and pool), and the output's `carried`
field counts those posts. A pool change restarts the archive, since a different
pool is a different price series. The content pipeline stamps its own outcome rows the same way, so
`learnLifts` reports a `priceLifts` section (the +24h return after posts with
each attribute, shrunk by sample size) and `learnedScore` adds at most 4 ranking
points for it once 20 matured posts carry a measured return.

A volume command answers the question the company earns on. Creator rewards are a
share of every $THREE trade whichever way the price moves, so this one measures
volume, not price:

```bash
npm run x:archive:volume              # writes analysis/<handle>-volume-impact.json
npm run x:archive:volume -- --stdout  # prints only, including post excerpts for reading
```

It reads every scrape here and, with `DATABASE_URL` set, the content pipeline's
stored outcomes (exact impressions, and whether a post was hand-written or the
pipeline's). Method and findings: [docs/x-archive/trythreews-volume-impact.md](../../docs/x-archive/trythreews-volume-impact.md).
It also measures every pattern in `data/changelog-x-priority.json` and prints the
weight each has earned, so the changelog X lane's ranking is always a rerun of
this command.

The brand command measures the two kinds of post that moved the most volume: a
brand replying to us, and our own partnership announcements.

```bash
npm run x:archive:brands                  # offline: measure the stored brand posts and partnership announcements
npm run x:archive:brands -- --pull        # search X for posts from data/x-brand-accounts.json about us first (paid)
npm run x:archive:brands -- --budget 400  # refuse a pull that would read more than 400 posts
```

It reads the account's API timeline (`data/x-research/<handle>.json`) and the
candle archive. A pull counts matches before reading anything and stops if the
read would pass the budget. Method and findings:
[docs/x-archive/trythreews-brand-moments.md](../../docs/x-archive/trythreews-brand-moments.md).

Another command pulls the long-form side of the account:

```bash
npm run x:articles:pull                     # every Article, its full text, its replies and quotes
npm run x:articles:pull -- --no-replies     # Articles and metrics only (no search calls)
npm run x:articles:pull -- --since 2026-08-01
```

A scrape renders an Article as a title card. The API returns the whole body when
a post is read with the `article` field, and full-archive search returns the
reply thread, so the snapshot holds both what the account wrote and what readers
asked for in response. It reads the posting account's OAuth credentials from the
environment or, failing that, from the Cloud Run service. Search is rate limited
to a small budget per 15 minutes, and the script waits out each limit instead of
failing, so a full run can take several minutes.

Reader replies are other people's words and often name other tokens. Under the
commit gate in CLAUDE.md, a snapshot that references another crypto project
needs owner approval before it is committed.

`import` hashes each file and records it in `x_account_imports`, so running it
twice is a no-op. `analyze` reads the database when `DATABASE_URL` is set and
falls back to these files when it is not, which is what makes the archive the
durable copy rather than the cache.

## Two things the scraper gets wrong, and how the tooling handles them

1. **A profile scrape returns the whole timeline, reposts included.** Those
   arrive with the original author's permalink and the original author's
   engagement, and the scraper's own `isRetweet` flag was `false` on all 145 of
   them in the first archive. Authorship is therefore read from the permalink
   (`authorOf` in [scripts/x-archive-lib.mjs](../../scripts/x-archive-lib.mjs)),
   and only self-authored posts are measured.
2. **Like counts render late, so real posts get captured at "0 likes."** 56 of
   the first 214 own posts came back that way, one of them with 172K views and
   92 replies. Those rows are archived and named in the report, but excluded
   from every median, because treating them as real zeros would understate the
   account's best work. `npm run x:archive:refresh` replaces them with exact
   API counters and the exclusions disappear.

View counts past 999 are abbreviated by X itself (`6.3K`), so a scraped view
number carries two significant figures. The raw label is stored next to the
parsed integer and `views_exact` records which is which.

## Adding a new account

Drop its scrape file in here as `<handle>-<date>.json` with the same shape
(`profile`, `scrapedAt`, `tweets[]`) and run the three commands. Nothing is
hardcoded to a single handle.

Schema: [api/_lib/migrations/20260814120000_x_account_archive.sql](../../api/_lib/migrations/20260814120000_x_account_archive.sql).
Docs: [docs/x-archive.md](../../docs/x-archive.md).
