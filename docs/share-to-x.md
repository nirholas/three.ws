# Share to X and Ask @grok

Every 3D model, avatar and anatomy cutaway on three.ws has two X actions in its share UI:

- **Share on X** posts the page's link with a short line about it.
- **Ask @grok about it** posts the link with one sentence about the thing and a question addressed to @grok. Grok answers in the replies, and the large image card under the post shows the actual model, avatar or machine.

This page covers where the buttons are, how the post text is built, how a click is counted, which card X unfurls, and how to check the whole path. For Teams, LinkedIn and the general link preview rules, see [sharing.md](sharing.md).

## Where the buttons are

| Page | How to reach the two actions | Code |
|---|---|---|
| Model, `/m/:id` | The **Share** button opens the share panel | `src/model-page.js`, `modelShareEntity()` in `src/model-lib.js` |
| Forge result card | **Share** on a finished generation opens the same panel | `src/shared/share.js` (`showSharePanel`) |
| Avatar, `/avatars/:id` | **Share on X** and **Ask @grok** sit in the top action bar | `src/avatar-page.js`, `pages/avatar-page.html` |
| Anatomy, `/anatomy/:id` | The **Share** button opens the share panel | `src/anatomy/page.js` (`openShare`) |

While something is still generating or has not been saved, it has no permalink to unfurl and nothing to ask about. Ask @grok (and the anatomy Share button) then stays visible and focusable but is marked `aria-disabled="true"`, with the reason as its tooltip, for example "Still generating. Ask @grok unlocks once it has a title and a permanent link." A disabled action does nothing when clicked and is not counted.

Both actions are real links (`<a href="https://x.com/intent/post?...">`), so they work from the keyboard (Tab, then Enter). A plain click opens a sized popup and falls back to a new tab if the popup is blocked. Ctrl, Cmd, Shift and middle clicks are left to the browser. Each action has a hover, active, focus-visible and disabled style and an accessible label.

On a browser that cannot start WebGL, the anatomy page shows the machine as a still isometric line drawing, with a note explaining why. Share still works there (`src/anatomy/still.js`).

## Building an X intent: `xIntentUrl`

Every X intent in the app is built by one function, `xIntentUrl()` in `src/shared/share-targets.js`:

```js
import { xIntentUrl, withShareUtm } from './shared/share-targets.js';

const href = xIntentUrl({
	text: 'How a Honda CD70 carburetor works, as an interactive 3D cutaway on three.ws',
	url: withShareUtm('https://three.ws/anatomy/dfebfc22-f9d8-4928-8216-c97d074113ec', 'grok-share'),
	via: 'trythreews',
});
// https://x.com/intent/post?text=How+a+Honda...&url=https%3A%2F%2Fthree.ws%2Fanatomy%2F...&via=trythreews
```

X does not count a post's length in plain characters. It uses the twitter-text v3 weighted length:

- Characters in the four "light" Unicode ranges (Latin, most punctuation, a few general punctuation blocks) count 1.
- Every other code point counts 2. That covers CJK, most emoji (a whole emoji sequence counts 2) and many scripts.
- Every URL counts 23, however long it is.
- The limit is 280.

A 200-character Japanese prompt is therefore over the limit, and X would refuse the post. `xIntentUrl` measures the text with `xWeightedLength()`, subtracts the budget the `url` and `via` take (`xTextBudget()`), and trims the text to fit with `fitXText()`. It cuts on a grapheme boundary, prefers a word boundary and ends with an ellipsis. **It never truncates the URL.** Those helpers are exported, and `tests/x-intent.test.js` pins them.

### The guard

`tests/x-intent.test.js` also scans every JS and HTML file under `src/`, `pages/`, `api/`, `server/`, `scripts/` and `public/`. Any line that contains `x.com/intent/` or `twitter.com/intent/` outside `share-targets.js` fails the test. To add a new X share link, import `xIntentUrl`. Don't concatenate a URL by hand.

The exceptions are code that cannot import a Vite-bundled module:

- `public/forever.js` and `public/changelog/entry/index.html` are raw publicDir copies, served byte for byte.
- `apps/hq` has its own TypeScript build.
- `infra/lambda` has its own deploy.

The two `public/` files are listed in the test with that reason. `apps/` and `infra/` are outside the scanned roots.

## The Ask @grok post

`src/shared/grok-ask.js` writes the text: a one-sentence description, a blank line, and one question that ends with `@grok`.

```
"A paladin in polished plate armour with a tabard...", a 3D model made on three.ws.

What backstory would fit a character that looks like this? @grok
```

- **Questions** come from `GROK_ASK_TEMPLATES`. Models have a set per category (vehicle, creature, scene, avatar, accessory, item, other). Avatars and anatomy have one set each. Anatomy questions name the machine ("How does a Honda CD70 carburetor actually work, step by step?"). The question is picked by a stable hash of the entity id, so the same page always asks the same question, and different pages ask different ones.
- **Fitting:** only the description is shortened to fit X's limit. The question and its closing `@grok` always survive.
- **Token-free:** the text never names a coin. Cashtags (`$XYZ`) are stripped from titles and prompts before anything is composed. That rule is pinned in `tests/grok-ask.test.js`.
- **Readiness:** `grokAskState(entity)` returns `{ ready, reason }`. It is ready only with an id and a prompt, caption or title to ask about. `reason` is the disabled tooltip.

### What Grok reads when it answers

xAI publishes the @grok bot's system prompt in [xai-org/grok-prompts](https://github.com/xai-org/grok-prompts). As read on 2026-11-27 (commit `a7c186f`), it tells the bot to keep a reply under 550 characters with no markdown, to look at the images in the thread, and to browse a linked page when it needs to check something. Two things follow for this feature:

- **One question per post.** A 550 character reply has room for one clear answer, so every template asks one thing. Do not add a second question to a template.
- **The page has to hold the answer without running a script.** `server/anatomy-head.mjs` writes the design's guided tour and named parts into the HTML of `/anatomy/:id` twice: in the `LearningResource` node (`abstract`, `hasPart` for the tour steps, `about` for the parts) and in one `<noscript>` outline at the top of `<main>`. A reader that runs no JavaScript gets the same explanation a visitor gets in 3D. Before this, the page gave such a reader only the part and step counts. The outline is capped at 24 steps and 60 parts and is pinned in `tests/share-cards.test.js`.

Check what a script-free reader gets from a live page:

```bash
curl -s https://three.ws/anatomy/<id> | grep -c 'class="anp-outline"'
```

It prints 1 when the outline is in the page and 0 when the page served the generic shell (an unknown id, or a lookup that timed out).

## Attribution: UTM

The link in each post is tagged by `withShareUtm(url, campaign)`, so a visit from X is attributable in analytics:

| Action | Query string added to the page link |
|---|---|
| Share on X | `utm_source=x&utm_medium=share&utm_campaign=grok-share` |
| Ask @grok about it | `utm_source=x&utm_medium=share&utm_campaign=grok-ask` |

Existing query parameters are kept.

## Counting clicks

A click on either action sends one beacon through the existing share funnel: `src/shared/share-beacon.js` posts to `POST /api/share-funnel`, which increments an aggregate daily counter. No user, page or entity identifier is stored: just the day, a surface and a kind.

| Surface | Counted when |
|---|---|
| `x_share_model`, `x_share_avatar`, `x_share_anatomy` | Share on X is clicked on that kind of page |
| `grok_ask_model`, `grok_ask_avatar`, `grok_ask_anatomy` | Ask @grok about it is clicked on that kind of page |

The kind is always `action`. The surfaces were added by migration `api/_lib/migrations/20261120203000_share_funnel_x_surfaces.sql`.

Read the numbers with the funnel report, which prints X share and Ask @grok clicks per kind for the window:

```bash
node scripts/forge-funnel-report.mjs --days 7
```

Or query the table directly:

```sql
select surface, sum(count) as clicks
from share_funnel_daily
where kind = 'action'
  and (surface like 'x_share_%' or surface like 'grok_ask_%')
  and day >= current_date - 7
group by surface
order by surface;
```

## The card X unfurls

Each page's server-rendered head carries `twitter:card=summary_large_image` and a 1200x630 image of the entity itself, never a stock site image:

| Page | `og:image` / `twitter:image` | Rendered by |
|---|---|---|
| `/m/:id` | `/api/render/glb?glbUrl=<model>&width=1200&height=630`, a render of the GLB | `server/creation-head.mjs` |
| `/forge/share/:id` | `/api/forge-og?id=<id>`, a small 1200x630 JPEG render of the model that falls back to its reference image, then to a designed text card, and never answers an error | `api/forge-share.js`, `api/forge-og.js` |
| `/avatars/:id` | `/api/avatars/:id/og` | `api/avatar-detail-og.js`, which `vercel.json` serves to link-preview crawlers |
| `/anatomy/:id` | `/api/anatomy-og?id=<id>`, the machine's isometric line drawing on a branded card | `server/anatomy-head.mjs`, `api/anatomy-og.js` |

The heads cache each lookup, misses included, for five minutes. A design saved a moment ago can show the generic head until that entry expires.

### Playable cards

An X **player** card plays the avatar, agent or model inside the post. It is built for every page below and switched off: with the switch off, each uses `summary_large_image`.

| Shared link | What plays |
|---|---|
| `/avatars/:id` | the avatar: Wave, Dance, Make yours |
| `/agents/:id`, `/agents/:id/share` | the agent's public body, same buttons |
| `/m/:id` | the model: it turns, or plays its own animation |
| `/viewer?src=<glb>` (what the Grok, Claude and ChatGPT tools return) | the same |
| `/a/:chain/:id` | the on-chain agent's body, when it is a GLB on a host we trust |
| `/forge/share/:id` | the older `/forge/embed` viewer |

- **One link at a time:** add `?card=player` to a link and only that link asks for a player card. Use this to try a real post. X remembers a card per URL, so change the link (`?card=player&v=2`) after changing the tags.
- **Everywhere:** set `X_PLAYER_CARD_APPROVED=1` in the server environment. Do this only after a real test post has played: X has documented player cards as needing approval, and a refused card may show nothing.

All but the last play `/embed/card` (`api/x-card.js`, `src/x-card.js`). The tags come from `api/_lib/player-card.js`.

- **No chat.** An agent's chat can run on our account, and a post has an audience nobody signed in for. The name in the corner opens the agent's own page, where chat works as usual.
- **Private stays private.** Only public avatars, and public agents whose body is also public, get a player card.
- **Owners decide.** An agent whose owner never set an embed policy is allowed. An allowlist without `x.com`, a denylist with it, or iframes switched off all keep the still picture (`xCardAllowed` in `api/_lib/embed-policy.js`). Only X's own domains may frame an agent's card.
- **X's frame.** X may sandbox the frame without `allow-same-origin`. The frame then has the origin `null`, storage throws, and our own scripts need `access-control-allow-origin`. `/assets/*` sends it, and responses the CDN cached before that change need a purge after the first deploy.

## Checking

Unit tests (intent building, the guard, the Ask @grok text, the cards):

```bash
npx vitest run tests/x-intent.test.js tests/grok-ask.test.js tests/share-cards.test.js tests/x-playable-card.test.js tests/model-page-share.test.js tests/anatomy-still.test.js
```

Live head and card checks against a running server. These fetch real pages and images and assert `summary_large_image` with an entity image for all three page types:

```bash
SHARE_CARDS_BASE=http://localhost:3284 npx vitest run tests/share-cards.test.js
```

Browser check of both actions on a real model, avatar and anatomy design. It replaces `window.open` before any page script runs, so nothing reaches X, and it answers the funnel beacon locally, so no production counter moves. It records each intent URL, checks the link, the UTM campaign and the `@grok` ending, confirms both beacons, and writes one screenshot per page with the share UI open, plus `results.json`:

```bash
node scripts/verify-share-to-x-browser.mjs --base http://localhost:3284 --no-webgl
```

Pass `--model`, `--avatar` or `--anatomy` with an id to check other entities, and `--out <dir>` to choose where the screenshots go (the default is the OS temp directory). `--no-webgl` runs Chromium without WebGL. On a loaded machine the software WebGL renderer can starve the compositor so badly that screenshots time out, and the share UI is plain DOM either way.
