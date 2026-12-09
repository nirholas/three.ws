# Which @trythreews posts move $THREE trading volume

Price is a noisy measure of whether anyone noticed a post; trading activity is a direct one. This study asks one question: **after which X posts did more $THREE trading happen than would have happened anyway?**

- Page: [/oracle/x-impact](https://three.ws/oracle/x-impact). Every post and reply is pinned on the $THREE price and volume chart, coloured by its verdict. The page also has a ranked table, the trait comparison and the hour-of-day chart.
- Data: `data/x-archive/analysis/trythreews-volume-impact.json` (full analysis, links only, no post copy) and `public/data/trythreews-volume-impact.json` (what the page draws: hourly bars, every measured moment, short excerpts).
- Code: the measurement is `api/_lib/x-content/volume-impact.js`. The post merge, verdicts, excerpts and rank correlation are in `api/_lib/x-content/volume-study.js`. `scripts/x-volume-impact.mjs` runs both. The page is `pages/oracle-x-impact.html` and `src/x-impact.js`.
- Tests: `tests/x-volume-impact.test.js`, `tests/x-volume-study.test.js`.
- Rerun: `npm run x:archive:volume`. It reads the X API catalog (`data/x-research/trythreews.json`, refreshed by `scripts/x-user-timeline.mjs`), every timeline scrape in `data/x-archive/`, and the pipeline's stored outcomes when `DATABASE_URL` is set.

Numbers below are from the run of 2026-12-09.

## The answer in six lines

1. **Timeline posts move volume, for a few hours.** In the 4 hours after a post, median volume ran 30% above the usual for those hours. The same hours on nearby days with no post ran 15% below (log2 difference +0.62, 95% interval +0.38 to +0.79). Net of any rise already under way it is still +0.49 (+0.26 to +0.73). By 24 hours the net effect is gone.
2. **Replies on their own do not move volume.** 300 reply moments with no timeline post within an hour either side: 4-hour volume 14% below usual, against 19% below for the same hours with nothing sent. The interval spans zero. The exception is a run of two or more replies inside an hour, which is clearly positive (+0.43, interval +0.07 to +0.86).
3. **Hand-written posts work.** Posts the team wrote by hand drew 4-hour volume 1.9x what pipeline-written posts drew, net of the trend (+0.92, interval +0.22 to +2.06). Bursts of two or more posts within an hour also clearly beat lone posts (+0.66, +0.15 to +1.25).
4. **Naming $THREE helps.** Posts that name the coin drew clearly more raw volume at 4 hours (+0.74) and at 24 hours (+0.85). Posts that carry a link do worse: net of trend at 24 hours, clearly negative (-0.41).
5. **Hour of day matters.** Posts sent 15:00 to 17:59 UTC ran +66% at 4 hours, 21:00 to 23:59 UTC +48% (net +59%), and 00:00 to 05:59 UTC about +35%. 06:00 to 14:59 UTC is weak. Weekend posts drew clearly less raw volume.
6. **Reach barely predicts it.** The rank correlation between a post's views and its 4-hour lift is 0.18; likes 0.14. A post seen by many people is not much more likely to bring trading than one seen by few.

## Which posts moved it

At the 4-hour window, 36 of 238 measured post moments **moved** volume (out-traded 90% of ordinary hours, with volume not already climbing in), 10 **rode** a climb already under way, 115 were **flat** and 77 were **quiet** (below the median ordinary hour). Replies: 23 moved out of 300, about what chance gives.

The biggest movers by extra dollars traded in the 4 hours after:

| When (UTC) | Post | Extra volume, 4h | Vs usual |
| --- | --- | --- | --- |
| 2026-06-04 00:09 | Two MCP servers live in Anthropic's official MCP Registry | +$884k | 43x |
| 2026-06-01 19:02 | Onboarding the next millions of developers (IBM partnership) | +$855k | 52x |
| 2026-06-02 07:34 | Animations & Poses Studio launch | +$568k | 42x |
| 2026-06-01 23:43 | Early concept of agents reacting with custom animations | +$391k | 56x |
| 2026-07-28 22:11 | Named an OpenAI Partner | +$355k | 26x |
| 2026-06-22 06:56 | Drop-in payment modal for any x402 paid endpoint (burst of 4) | +$316k | 5x |
| 2026-08-07 13:48 | The IBM blog post for the meetup (burst of 3) | +$255k | 10x |

Over 24 hours the late May to early June launch week dominates (the IBM showcase on 2026-05-31: +$7.4M, 78x). The Hugging Face #1 trending article on 2026-07-13 is the largest 24-hour mover outside it: +$2.67M, 8x. The full ranked list is on the page.

What the movers share: a named partner or platform (IBM, Anthropic, OpenAI, Hugging Face), a shipped product you can try, written by hand, often in a burst.

## How a post is measured

Every number comes from 15-minute $THREE/SOL candles (USD volume) from GeckoTerminal, archived in `data/x-archive/analysis/trythreews-three-candles.json` (19,763 bars from 2026-05-01). The page shows them rolled up to hourly bars.

| Term | Meaning |
| --- | --- |
| Sends | Everything the account sent: 1,687 across the X API catalog (1,615) and older scrapes. 342 timeline posts (66 deleted since, kept because the market saw them) and 1,345 replies. |
| Moment | Posts within an hour of each other count as one event, so a burst of three is not weighted three times. 342 posts made 258 moments; 238 had a full week of history to compare against. Replies are measured only when no timeline post is within an hour (873 replies, 302 moments). |
| After | Volume in the bars that start after the post. The bar the post landed in is skipped. |
| Usual | The median volume of the same window at the same time of day on each of the previous 7 days. |
| Lift | log2 of after over usual, with a $50 floor so a dead hour cannot turn $3 into a "10x". 0 is usual, 1 is double, -1 is half. |
| Pre | The same lift for the window that ends where the post begins. The team posts more when something is already happening. |
| Net | Lift minus pre: what is left once the rise already under way is taken out. |
| Placebo | Each moment moved to the same hour 2 and 3 days either side, wherever nothing was sent within 3 hours. 414 placebo moments for posts, 466 for replies. |
| Ordinary hours | 1,394 moments on the hour grid with nothing sent within 3 hours. A moment's percentile is the share of these it out-traded at the same window. |
| Verdict | moved: at or above the 90th percentile with positive net. rode: at or above the 90th percentile but net zero or negative. flat: 50th to 90th. quiet: below the 50th. |

A trait (say, "has a video") is compared by the median lift of moments with it against moments without it, with a seeded bootstrap 95% interval on the difference. "Clear" means the interval does not include zero. Three hours of clearance gives the same conclusions as six hours with almost twice the placebo rows (414 against 227).

## Posts and replies against nothing sent

| Window | Posts | Placebo | Difference (log2) | Net of pre-trend |
| --- | --- | --- | --- | --- |
| 1 hour | +42% | -13% | +0.70 (+0.36 to +1.10) | +0.71 (+0.43 to +1.04) |
| 4 hours | +30% | -15% | +0.62 (+0.38 to +0.79) | +0.49 (+0.26 to +0.73) |
| 24 hours | -3% | -17% | +0.23 (+0.06 to +0.40) | -0.04 (-0.21 to +0.26) |

| Window | Replies alone | Placebo | Difference (log2) | Net of pre-trend |
| --- | --- | --- | --- | --- |
| 1 hour | -17% | -11% | -0.11 (-0.46 to +0.23) | -0.03 (-0.38 to +0.27) |
| 4 hours | -14% | -19% | +0.07 (-0.15 to +0.34) | -0.05 (-0.26 to +0.20) |
| 24 hours | -17% | -21% | +0.08 (-0.06 to +0.25) | -0.10 (-0.24 to +0.11) |

## Hour of day (posts, 4-hour window)

| UTC | Posts | Net | Moments | Ordinary hours |
| --- | --- | --- | --- | --- |
| 00:00-02:59 | +36% | +34% | 26 | -23% |
| 03:00-05:59 | +34% | +32% | 30 | -21% |
| 06:00-08:59 | -10% | +22% | 27 | -13% |
| 09:00-11:59 | +7% | +8% | 20 | -13% |
| 12:00-14:59 | +6% | -2% | 31 | -13% |
| 15:00-17:59 | +66% | +36% | 38 | -14% |
| 18:00-20:59 | +26% | +29% | 36 | -22% |
| 21:00-23:59 | +48% | +59% | 30 | -20% |

## What to do with it

- Post on the timeline; do not count on replies to move the market. Replies are for the conversation.
- Write the announcement by hand, name the partner or platform, and name $THREE.
- Send the launch as a burst of two or three posts inside an hour rather than one.
- Aim for 15:00 to 18:00 UTC or 21:00 to 00:00 UTC.
- Leave the link for a reply under the post instead of in the post itself.
- Do not judge a post by its views; judge it by the verdict on the page.

## Limits

- This is correlation in time, controlled for time of day, the coin's stretch of life and the trend already under way. It cannot rule out news that broke at the same hour from somewhere else.
- The launch week (late May to early June) is a large share of the biggest movers. The effect at 4 hours holds across the whole period, but the dollar sizes do not.
- Excerpts that name another coin's ticker or carry a token address other than $THREE's are withheld on the page; those posts are linked only.
