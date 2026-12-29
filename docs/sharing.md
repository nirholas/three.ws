# Sharing: Teams, LinkedIn and link previews

Every creation, agent and avatar can be shared to Microsoft Teams and LinkedIn from the share menu, and the page behind the link has to unfurl correctly in both. For embedding an agent on a site, see [share-and-embed.md](share-and-embed.md). For Share on X and Ask @grok, see [share-to-x.md](share-to-x.md).

## Where the buttons are

- The share menu used by the Forge result, agent detail and fork flows has "Share to Teams" and "Share on LinkedIn".
- The avatar and agent profile action bar has the same two targets beside "Share on X".
- Both open a sized popup and fall back to a new tab when the popup is blocked. The click is counted in aggregate, without identifying anyone.

| Target | URL |
|---|---|
| Teams | `https://teams.microsoft.com/share?href=<url>&msgText=<text>&preview=true` |
| LinkedIn | `https://www.linkedin.com/sharing/share-offsite/?url=<url>` |

LinkedIn ignores any text parameter. Both networks build the card from the page's Open Graph tags, so the page head is the source of truth.

## Preview rules

Every shared page has to meet these:

- `og:title` present, at most 120 characters. `og:description` present, at most 300.
- `og:type`, `og:url` and `link[rel=canonical]` present, absolute https.
- `og:image` absolute https, PNG, JPEG or GIF (LinkedIn does not render SVG, WebP is unreliable), at most 5 MB, at least 1200x627, ratio near 1.91:1.
- `og:image:width` and `og:image:height` declared and equal to the real image size.
- `twitter:card` is `summary_large_image`.

## Refreshing a stale LinkedIn preview

LinkedIn caches a link's preview for about a week. After fixing tags, open the URL in the [Post Inspector](https://www.linkedin.com/post-inspector/), press Inspect, and the cache is re-scraped. Teams re-reads on each new share.
