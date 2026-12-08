# Brand replies and partnership announcements against $THREE volume

The company earns creator rewards on every $THREE trade, so the number that matters after a post is trading volume. The main study ([trythreews-volume-impact.md](trythreews-volume-impact.md)) found partnership posts were the strongest content. This study looks closer at two things: **a brand replying to us**, and **our own partnership announcements** (IBM, OpenAI, Microsoft, NVIDIA, Google Cloud, AWS, Anthropic and the rest).

- Data: `data/x-archive/analysis/trythreews-brand-moments.json` (results), `data/x-archive/analysis/trythreews-brand-interactions.json` (the brand posts found and the times of the quotes they drew).
- Accounts searched: `data/x-brand-accounts.json`, 106 handles (partners, other large brands and outlets, a few founders).
- Code: `scripts/x-brand-moments.mjs`, with the volume method from `api/_lib/x-content/volume-impact.js`.
- Rerun: `npm run x:archive:brands` (offline, from the stored files). `npm run x:archive:brands -- --pull` searches X again first; it counts matches before reading and stops if the read would cost more than `--budget` posts (default 1,000, $5).

## The answer

1. **One brand reply outdrew every partnership announcement we have posted, combined.** IBM's reply to our partnership post on 1 June ("We're super excited about this") was followed by $5.43M more volume in 4 hours than usual for that time of day: 602 times the usual, about **578 SOL** in creator rewards. IBM's second reply that afternoon (a handshake) added $999k more (about 106 SOL). Our 42 partnership announcements together drew $2.91M of excess volume in their 4-hour windows (about 310 SOL).
2. **It happened twice in seven months.** Of 106 brand and notable accounts, IBM is the only one that has replied to, quoted, reposted or posted about @trythreews since 25 April. Both times were 1 June.
3. **Our partnership announcements reliably move volume.** A partnership moment's median 4-hour volume was 3.37x the usual, against 1.09x for every other post moment and 0.8x for the same hour on nearby days with no post. 73% of partnership moments at least doubled volume; 21% of other moments did.
4. **Most of that is the post itself, but not all.** In the first hour, partnership moments beat other moments even after removing volume that was already rising (net log2 +0.59, interval +0.05 to +1.43). Over 4 hours the raw gap is large and firm (+1.63, interval +1.13 to +2.65); net of the pre-trend it is smaller and not clear of zero (+0.28, interval -0.03 to +1.06). Partnership news tends to land when the coin is already active.
5. **The Microsoft listing had the biggest multiple of any partner.** "three.ws is now live on the Microsoft Marketplace" (28 October) drew 46x the usual 4-hour volume; Microsoft's three posts had a median of 28x. Dollar totals were small only because October's baseline volume was low.

## How IBM's reply moved volume

IBM replied at 12:03 UTC to our announcement from the night before (23:07 UTC on 31 May). Our announcement had drawn 10.8x the usual 4-hour volume, about $77k extra. IBM's reply reached 435k impressions, three times our post's 146k, and drew 94 quotes.

Volume in each 15-minute bar after IBM's reply, beside the number of quotes of the reply (and reposts of those quotes) posted in that bar:

| UTC | Volume | Quotes |
| --- | --- | --- |
| 11:45 | $4,067 | 0 |
| 12:00 (IBM replies at 12:03) | $4,723 | 0 |
| 12:15 | $4,288 | 0 |
| 12:30 | $5,243 | 0 |
| 12:45 | $4,145 | 0 |
| 13:00 | $4,515 | 0 |
| 13:15 | $4,436 | 1 |
| 13:30 | $121,468 | 5 |
| **13:45** | **$2,914,125** | **12** |
| 14:00 | $1,126,341 | 1 |
| 14:15 | $272,339 | 3 |
| 14:30 | $188,933 | 3 |
| 14:45 | $113,062 | 5 |
| 15:00 | $88,488 | 0 |
| 15:15 | $259,402 | 3 |

What this shows:

- **Nothing happened for 85 minutes.** The reply sat at ordinary volume until traders found it. The first quote landed at 13:29:59, and volume jumped in the same bar: $121k, then $2.9M in the next 15 minutes.
- **Quotes and volume rose together.** 17 quotes in the 30 minutes from 13:30, mostly from accounts with a few hundred to a few thousand followers, then larger accounts through the afternoon (the largest, 393k followers). 15-minute bars cannot say which came first; they say the reply spread by being quoted, and the trading came with the spread.
- **Our reply drew a second one.** We replied to IBM at 14:12 ("Right back at you!"). IBM answered with a handshake at 16:43, which drew another $1M above the usual in 4 hours (82x), on top of a coin that was by then already moving.

## Our partnership announcements

### By partner

Excess volume in the 4 hours after each partner's announcements, against the usual for that time of day. Where two announcements' windows overlap (three IBM meetup posts on one day), the shared hours are counted once.

| Partner | Posts | Median 4h multiple | 4h excess | Rewards |
| --- | --- | --- | --- | --- |
| Anthropic | 3 | 3.4x | +$905k | 96 SOL |
| IBM | 16 | 4.9x | +$865k | 92 SOL |
| OpenAI | 4 | 3.4x | +$545k | 58 SOL |
| NVIDIA | 3 | 1.5x | +$243k | 26 SOL |
| Microsoft | 3 | **28.4x** | +$219k | 23 SOL |
| Google Cloud | 2 | 3.2x | +$183k | 20 SOL |
| AWS | 5 | 2.5x | +$51k | 5 SOL |
| USC | 1 | 3.3x | +$32k | 3 SOL |
| xAI | 1 | 8.8x | +$21k | 2 SOL |
| Alibaba Cloud | 4 | 2.5x | -$156k | 0 SOL |

Read the dollar column with the month in mind. The same multiple is worth far more in June, when daily volume was high, than in October. Anthropic's total is almost all one post on 4 June, in the middle of the IBM week; net of the trend already running it was slightly negative. Alibaba Cloud's total is negative because its June post came right after the IBM week, against a baseline that week had inflated.

### The announcements that moved the most

| When (UTC) | Partner | What | 4h multiple | 4h excess | Rewards |
| --- | --- | --- | --- | --- | --- |
| 2026-06-04 00:09 | Anthropic | Two new MCP servers in Anthropic's official registry (IBM week) | 43x | +$884k | 94 SOL |
| 2026-07-28 22:11 | OpenAI | three.ws named an OpenAI Partner | 26x | +$355k | 38 SOL |
| 2026-08-07 13:48 | IBM | IBM's blog post on the first in-world meetup | 10x | +$255k | 27 SOL |
| 2026-07-10 02:14 | NVIDIA | Accepted into the NVIDIA Developer Program | 9x | +$247k | 26 SOL |
| 2026-08-07 14:59 | IBM | The IBM User Group meetup starts now | 7x | +$223k | 24 SOL |
| 2026-08-04 18:15 | Google Cloud | Joining forces with Google Cloud | 7x | +$180k | 19 SOL |
| 2026-07-15 01:00 | OpenAI | Joined the OpenAI Partner Network | 4x | +$179k | 19 SOL |
| 2026-08-07 11:09 | IBM | Today: the first meetup of the User Group hosted by IBM | 7x | +$132k | 14 SOL |
| 2026-10-28 21:01 | Microsoft | Live on the Microsoft Marketplace | 46x | +$115k | 12 SOL |
| 2026-11-05 23:35 | IBM | Tomorrow: User Group Meetup #3 with IBM | 9x | +$85k | 9 SOL |
| 2026-05-31 23:07 | IBM | Our partnership with IBM (the post IBM replied to) | 11x | +$77k | 8 SOL |
| 2026-10-29 20:04 | Microsoft | three.ws and Microsoft announce partnership | 26x | +$77k | 8 SOL |

Per-post excess in this table is each post's own 4-hour window, so neighbouring posts on 7 August share some hours. The partner totals above count those hours once.

## What to do with this

1. **Ask partners to reply.** IBM's reply was worth about 170 times the median partnership moment ($31,890). Before posting partnership news, send the post to the partner's social team and ask for a reply or a quote from their main account. Tag the partner's main handle in the post so a reply lands under it.
2. **Answer a brand reply at once.** Our reply to IBM drew a second IBM reply, worth $1M of volume on its own.
3. **Keep the recurring partner events.** The IBM User Group meetups gave us repeatable partner news: the first meetup day (7 August) had three posts at 7x to 10x, and Meetup #3's announcement drew 9x. Each one is a reason for the partner's community account to post too.
4. **Post partnership news in the US morning.** The main study's best window, 15:00 to 18:00 UTC, applies here too. IBM's reply took off at 13:30 UTC, as the US trading day began.
5. **Watch for brand replies.** `npm run x:archive:brands -- --pull` finds any of the 106 accounts replying to, quoting, reposting or linking us. Add a handle to `data/x-brand-accounts.json` to start watching it.

## Method

- **Brand posts:** X API full-archive search since 2026-04-25 for posts from each account in `data/x-brand-accounts.json` that reply to @trythreews, mention it, quote or repost it, or link three.ws. The quotes of each brand post are pulled with the quote endpoint, which also returns reposts of those quotes (577 entries for IBM's reply, against a quote count of 94). Only each quote's time and the quoting account's follower count are kept: the quoters are private individuals.
- **Partnership announcement:** a head post (original or quote; replies excluded) whose first 160 characters name a partner and say what the relationship is (partner, marketplace, program, official, member of, meetup, hosted by and similar). The partner named first is the one credited. Posts that open by addressing an account (`@someone ...`) or congratulating someone are excluded: they are replies in all but name, or about someone else's news. 42 measured posts qualify, from 6 May on; earlier announcements (29 April to 5 May) predate a full week of volume history and are left out.
- **Volume:** 15-minute $THREE/SOL candles from GeckoTerminal (`data/x-archive/analysis/trythreews-three-candles.json`). Each post is measured by `volumeAt`: volume in the bars that start after it, against the median of the same window on the previous 7 days (lift, log2), and net of the same measure for the window before it. Posts within an hour form one moment. The comparison of partnership against other moments uses a seeded bootstrap 95% interval on the difference of medians.
- **Rewards:** excess USD at 0.1065 SOL per $1,000, the creator fee wallet's last-30-day rate from the main study.

## Limits

- **Two brand events is a sample of one day.** The IBM result is the largest effect in all our data, but it happened once. It shows how big a brand reply can be, not how big the next one will be.
- **Observational.** The 1 June jump came with IBM's reply spreading, but other news reached traders the same morning, and the coin had a strong week. The pre-trend check cannot separate those.
- **The timeline holds 1,612 posts from 2026-04-29 to 2026-12-05** (`data/x-research/trythreews.json`, pulled from the X API). Posts deleted before the pull are missing.
