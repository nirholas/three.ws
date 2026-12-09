# /oracle/x-impact X post (draft, 2026-12-09)

A hand-written post for the [/oracle/x-impact](../../pages/oracle-x-impact.html) study. Not posted, and not in the X content queue.

## Status: draft, owner decision needed

- **The automatic changelog lane will not post this page.** Its changelog entry, "Which @trythreews posts moved $THREE volume", is blocked by `data/changelog-x-filter.json` ("Posts about our own posting machinery"). Run `node --input-type=module -e` over `xFilterReason` in [api/_lib/changelog-push.js](../../api/_lib/changelog-push.js) to re-check it. This draft only goes out if the owner posts it by hand.
- **Framing.** On 2026-12-08 the owner ruled out public copy that frames posts as driving $THREE volume. This draft leads with the finding that cuts the other way (views barely predict what follows), says "trading after each one" rather than "volume we drove", and carries no dollar figures, no SOL and no creator rewards. The page and its share card still use the "move $THREE volume" title.
- **The frame shows the whole price history.** That includes the fall from the June high to today's price. Whether to show that is the owner's call.

House voice: one link per post, no hashtags, no emoji, no dashes. The opening paragraph fits 280 characters on its own (167), and the link goes in the reply because media with no link in the head measured better ([docs/announce-voice.md](../announce-voice.md)). The copy passes `constructionProblems` ([voice.js](../../api/_lib/x-content/voice.js)) and `languageProblems` ([editorial.js](../../api/_lib/x-content/editorial.js)) with no findings.

## The post

**1/ (media: [`public/x-media/oracle-x-impact/chart.png`](../../public/x-media/oracle-x-impact/chart.png))**

> We pinned all 1,687 posts and replies @trythreews has sent onto the $THREE chart, then compared the trading after each one with the same hours on days we sent nothing.
>
> Views barely predict it. Across 238 measured post moments, the rank correlation between a post's views and what followed is 0.18.
>
> The clearest difference was who wrote it. Of the 66 posts where we know, the 34 written by hand did better than the 32 our own pipeline drafted, and the gap clears its 95% interval. Replies with no post nearby sat within noise.
>
> A post that went out into a rise already under way is marked as riding it, not moving it. Every moment is on the page with the post, its views and its verdict, so you can check each call.

**2/ (reply, no media)**

> The study, and exactly how it is measured: https://three.ws/oracle/x-impact

## Where every number comes from

All from [public/data/trythreews-volume-impact.json](../../public/data/trythreews-volume-impact.json) as generated 2026-12-09T17:40Z by `node scripts/x-volume-impact.mjs`.

| Claim | Field |
|---|---|
| 1,687 posts and replies | `counts.sends` |
| 238 measured post moments | `counts.measured`, and `reach.posts.impressions_h4.n` |
| Rank correlation 0.18 | `reach.posts.impressions_h4.rho` = 0.183 (views against the 4 hour lift) |
| 66 posts with known authorship, 34 by hand, 32 by the pipeline | `features.posts[key=hand]`: `with` 34, `without` 32 |
| Gap clears its 95% interval | same row: `ci95` [0.216, 2.062], `clear: true`; the largest clear gap in `features.posts` |
| Replies within noise | page tile "After a reply": -14% against -19% for the same hours with nothing sent |
| Riding vs moving | `method.verdicts` ("rode: beat 90% but the climb began before the post") |

Rerun the script before posting; the numbers move as new posts and trading land.

## The frame

[`public/x-media/oracle-x-impact/chart.png`](../../public/x-media/oracle-x-impact/chart.png), 1880x1212, is the page's own chart card (Timeline posts, 4 hour window, all time) captured from `/oracle/x-impact` at 2x with Playwright, with the fixed-position site chrome hidden. It is a frame of the real page, not a drawn graphic. Two flaws belong to the page rather than the capture: the top price label is cut off at the chart edge, and the first month label renders as "2". Fix those on the page and recapture before posting.
