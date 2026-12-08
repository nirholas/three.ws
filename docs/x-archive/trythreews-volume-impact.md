# Which @trythreews posts move $THREE trading volume

The company earns creator rewards on the $THREE pool: a share of every trade, whichever way the price moves. We do not sell supply or trade the coin, so price going up or down is not revenue. Volume is. This study asks one question: **after which X posts did more $THREE trading happen than would have happened anyway?**

- Data: `data/x-archive/analysis/trythreews-volume-impact.json`.
- Code: `api/_lib/x-content/volume-impact.js`, `scripts/x-volume-impact.mjs`.
- Rerun: `npm run x:archive:volume`. The script reads every scrape in `data/x-archive/`, and with `DATABASE_URL` set, the pipeline's stored outcomes too.

## The answer in five lines

1. **Posts move volume, for a few hours.** In the 4 hours after a post, median volume ran 34% above the usual for that hour of day. The same hour on nearby days with no post ran 14% below (log2 difference +0.63, 95% interval +0.36 to +0.87). By 24 hours the effect is gone once the trend already under way is taken out.
2. **Named partnerships are the strongest content.** Posts with the word "partner" (IBM, OpenAI, AWS, the cloud providers) had 4-hour volume about 2.4x the other posts' and were still ahead at 24 hours.
3. **Time of day matters more than almost anything.** Posts sent 15:00 to 17:59 UTC (US morning) had a median 4-hour volume 2.56x the usual for that hour. That is the only 3-hour block clearly above the rest. Posts sent 18:00 to 20:59 UTC did nothing (1.0x).
4. **Bursts beat lone posts.** Two or more posts within an hour outdrew a single post, raw and net of the trend.
5. **Hand-written posts work; automated ones did not.** Posts the team wrote by hand: median 4-hour volume 1.9x the usual. Posts the automated pipeline wrote: 0.76x, below the usual. September and October, the months the pipeline carried the account, show a median lift of zero.

**What volume is worth:** over the last 30 days the creator fee wallet took 71.57 SOL on $671,959 traded. That is **0.1065 SOL per $1,000 of volume** (about $6.32 at $59/SOL). A median post moment added about $4,350 of volume in 4 hours, roughly 0.46 SOL. The best single moment added $2.15M, about 229 SOL.

## How a post is measured

Every number comes from 15-minute $THREE/SOL candles (USD volume) from GeckoTerminal, archived in `data/x-archive/analysis/trythreews-three-candles.json` (2026-05-01 to 2026-12-08, 19,638 bars).

| Term | Meaning |
| --- | --- |
| Moment | Posts within an hour of each other count as one event. A burst of three posts is one thing for the market, and counting it three times would triple its weight. 331 posts made 190 moments; 172 had a full week of history to compare against. |
| After | Volume in the bars that start after the post. The bar the post landed in is skipped, so no trading from before the post is credited to it. |
| Usual | The median volume of the same window at the same time of day on each of the previous 7 days. Volume has a strong daily rhythm. Comparing against the hour before alone would credit every post sent at the US open. |
| Lift | log2 of after over usual (with a $50 floor so a dead hour cannot turn $3 into a "10x"). 0 means usual volume, 1 means double, -1 means half. Logs, because one whale day would otherwise decide every average. |
| Pre | The same lift for the window that ends where the post begins. The team posts more when something is already happening, so a post can land on a rally it did not cause. |
| Net | Lift minus pre: what is left once the rally already under way is taken out. |
| Placebo | Each moment moved to the same hour 2 and 3 days either side, wherever no post was within 6 hours. Same stretch of the coin's life, same hour, no post. 420 placebo moments. |

A feature (say, "has a video") is compared by the median lift of moments with it against moments without it, with a seeded bootstrap 95% interval on the difference. "Clear" means the interval does not include zero.

## Posts against no post

| Window | Posts (median) | Placebo (median) | Difference (log2) | 95% interval | Net of pre-trend |
| --- | --- | --- | --- | --- | --- |
| 1 hour | +42% | -13% | +0.70 | +0.40 to +1.27 | +0.63 (+0.37 to +1.04) |
| 4 hours | +34% | -14% | +0.63 | +0.36 to +0.87 | +0.42 (+0.11 to +0.68) |
| 24 hours | -1% | -20% | +0.29 | +0.10 to +0.48 | -0.08 (-0.30 to +0.25) |

The 1-hour and 4-hour effects survive both checks. The 24-hour one does not survive the pre-trend check: a post's effect lasts hours, not a day. That is why the lane is tuned on the 4-hour window.

## What kind of post

4-hour window, moments with the feature against moments without. `*` marks an interval clear of zero. Rows defined by words (partner, payments, agents, avatars, $THREE, shipped, listing words) are the exact patterns in `data/changelog-x-priority.json`, measured on the 158 moments whose text is archived; the rest use all 172.

| Feature | Moments | Lift difference | Net difference | 24h lift difference |
| --- | --- | --- | --- | --- |
| Written by hand (vs the pipeline) | 34 / 32 | +1.33 * | +0.92 * | +0.75 * |
| The word "partner" | 15 | +1.28 * | +1.45 | +0.86 * |
| Sent 15:00 to 17:59 UTC | 24 | +1.07 * | +0.91 | +0.34 |
| Top quarter by likes | 43 | +0.82 * | +0.73 * | +0.50 * |
| Tags another account | 67 | +0.78 * | +0.73 | +0.54 * |
| Two or more posts within the hour | 50 | +0.60 * | +0.61 * | +0.26 |
| Payments (x402, USDC, payments, wallet) | 22 | +0.33 | +1.31 * | +0.13 |
| Agents, MCP, skills | 70 | +0.44 | +0.32 | +0.21 |
| Avatars and 3D | 73 | +0.15 | +0.18 | +0.22 |
| Names $THREE | 12 | +0.75 | -0.14 | +0.88 |
| Carries a link | 90 | +0.25 | +0.39 | +0.25 |
| Has a video | 44 | -0.17 | 0.00 | +0.26 |
| Shipped / changelog style ("shipped", "live now", "released") | 21 | -0.05 | -0.35 | +0.08 |
| Listing words without a partnership ("now on", "verified on", "integrates", "listed") | 15 | -0.04 | -0.14 | +0.19 |
| Sent 18:00 to 20:59 UTC | 25 | -0.51 * | -0.30 | -0.36 |
| Sent on a weekend (UTC) | 45 | -0.61 * | -0.09 | -0.44 * |

What this says, plainly:

- **Partnership news is the content that moves volume.** The biggest single event was not our post at all: IBM replying to our partnership post on 1 June ([trythreews-brand-moments.md](trythreews-brand-moments.md)). The big partner posts: the exchange with IBM on 1 June, thanks to the cloud partners on 4 June, OpenAI Partner on 28 July, the IBM blog on 7 August. Being listed or verified somewhere without a named partner did nothing measurable. That includes the crypto launchpad $THREE trades on and a blockchain-infrastructure startup program.
- **Naming $THREE does not help on its own.** Lift with it is positive, but it reverses once the trend before the post is removed. Too few posts named it to tell more.
- **Changelog-style "we shipped X" posts show no effect.** This matters for the automated changelog lane: its posts are exactly this style.
- **Engagement goes with volume.** The posts people liked most were also the ones followed by trading, which is consistent with the post itself doing the work.

## When to post

Median 4-hour lift of posts sent in each 3-hour UTC block, beside an ordinary no-post moment in the same block:

| UTC | Posts | Net of pre-trend | Ordinary moment |
| --- | --- | --- | --- |
| 00:00-02:59 | +67% (12) | +25% | -26% |
| 03:00-05:59 | +41% (23) | +49% | -20% |
| 06:00-08:59 | -10% (25) | +24% | -18% |
| 09:00-11:59 | +12% (16) | -17% | -18% |
| 12:00-14:59 | +6% (27) | -2% | -16% |
| **15:00-17:59** | **+156% (24)** | **+117%** | -12% |
| 18:00-20:59 | 0% (25) | -1% | -13% |
| 21:00-23:59 | +58% (20) | +2% | -18% |

15:00 to 17:59 UTC is 10 am to 1 pm US Eastern. Posts there more than doubled the usual volume, and five in eight of them did at least that.

## The biggest moments

Excess volume in the 4 hours after, against the usual for that hour, and the creator rewards that excess carries at today's rate:

| When (UTC) | What | 4h excess | Multiple | Rewards |
| --- | --- | --- | --- | --- |
| 2026-06-01 14:12 | Our reply to IBM: "we cannot wait to show everyone what we have been working on" (sent after the jump; see below) | +$2.15M | 170x | 229 SOL |
| 2026-06-04 00:35 | Thanks to the cloud partners | +$1.24M | 56x | 132 SOL |
| 2026-06-03 22:29 | (text not archived) | +$737k | 44x | 79 SOL |
| 2026-06-02 07:34 | The Animations & Poses Studio is live, with video | +$568k | 42x | 60 SOL |
| 2026-06-01 23:43 | Agents reacting with custom animations, with video | +$391k | 56x | 42 SOL |
| 2026-07-28 22:11 | three.ws named an OpenAI Partner | +$355k | 26x | 38 SOL |
| 2026-06-22 06:56 | Drop-in payment modal for paid endpoints, with video | +$316k | 5x | 34 SOL |
| 2026-08-07 13:48 | The IBM blog post on the meetup | +$255k | 10x | 27 SOL |
| 2026-06-25 00:59 | "three.ws is live on IBM" | +$204k | 2x | 22 SOL |

The top row needs a correction. The volume on 1 June followed IBM's own reply to our partnership post, at 12:03 UTC, two hours before ours: in the 4 hours after IBM's reply volume ran 602x the usual, $5.43M above it (about 578 SOL). Our reply landed after the jump had started. The full account, and every other brand reply and partnership post, is in [trythreews-brand-moments.md](trythreews-brand-moments.md).

1 to 4 June dominates the dollar totals. Medians are used everywhere above so that one week cannot decide every result, but treat the dollar figures as "what happened after", not "what the post alone caused".

## By month

Median 4-hour lift per moment: May +0.92, June +0.24, July +0.38, August +0.76, **September +0.00, October -0.01**, November (7 moments, to the 14th) +1.69. September and October are when the automated pipeline carried the account.

## What changed because of this

The changelog X lane (`api/_lib/changelog-push.js`) used to rank entries by guessed keywords: $THREE named, holder perks, trading tools. The study found no effect for most of those. `data/changelog-x-priority.json` now holds:

- **Weights the study earned.** "partner" scores 128 and payments 33. Each is 100 x the smaller of the 4-hour raw and net differences, and only where the pattern showed up in 10 or more moments, both differences were positive, and one interval was clear of zero. $THREE, token, agents, avatars, shipped-style and listing words score 0, and are listed under `measuredNoEffect` so they are not re-added as guesses. `npm run x:archive:volume` measures every pattern in that file on each run and prints the weight it has earned.
- **A posting window, 15:00 to 18:00 UTC.** Both the live and the backfill share now post only inside it. A live entry shipped at 02:00 UTC waits for the window.
- **Bursts.** Backfill posts go out one per tick, at least 20 minutes apart, and the window gets the whole day's backfill, so they land together.

## Limits

- **Posts after 2026-11-14 are not in this study yet.** The pipeline's stored outcomes stop there, and the local scrapes stop earlier. The X API timeline store (`data/x-research/trythreews.json`, 1,612 posts through 2026-12-05) covers them and is what the brand study uses; folding it into this study is a rerun away once `scripts/x-volume-impact.mjs` reads that store.
- **Observational, not an experiment.** The placebo and the pre-trend check remove the two biggest biases (time of day, posting into a rally). They cannot remove news the market heard elsewhere at the same time, such as a partner announcing on its own channels.
- **Samples are small.** 172 moments overall; most features have 15 to 70. The intervals are reported so a reader can see which results are firm (hand-written, the 15:00 window, partnership, bursts) and which are suggestive (payments, tagging accounts).
- **The changelog lane is automated, and automated posts showed no lift.** The new ranking and window give its posts the best odds the data supports. The lever the data points to is still a hand-written partnership post in the US morning, ideally as a short burst.
