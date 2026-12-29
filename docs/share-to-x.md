# Share to X and Ask @grok

Every 3D model, avatar and anatomy cutaway on three.ws has two X actions in its share UI:

- **Share on X** posts the page's link with a short line about it.
- **Ask @grok about it** posts the link with one sentence about the thing and a question addressed to @grok. Grok answers in the replies, and the large image card under the post shows the actual model, avatar or machine.

This page covers where the buttons are, how the post text is built, how a click is counted, and which card X unfurls. For Teams, LinkedIn and the general link preview rules, see [sharing.md](sharing.md).

## Where the buttons are

| Page | How to reach the two actions |
|---|---|
| Model, `/m/:id` | The **Share** button opens the share panel |
| Forge result card | **Share** on a finished generation opens the same panel |
| Avatar, `/avatars/:id` | **Share on X** and **Ask @grok** sit in the top action bar |
| Anatomy, `/anatomy/:id` | The **Share** button opens the share panel |

While something is still generating or has not been saved, it has no permalink to unfurl and nothing to ask about. Ask @grok (and the anatomy Share button) then stays visible and focusable but is marked `aria-disabled="true"`, with the reason as its tooltip, for example "Still generating. Ask @grok unlocks once it has a title and a permanent link." A disabled action does nothing when clicked and is not counted.

Both actions are real links (`<a href="https://x.com/intent/post?...">`), so they work from the keyboard (Tab, then Enter). A plain click opens a sized popup and falls back to a new tab if the popup is blocked. Ctrl, Cmd, Shift and middle clicks are left to the browser. Each action has a hover, active, focus-visible and disabled style and an accessible label.

On a browser that cannot start WebGL, the anatomy page shows the machine as a still isometric line drawing, with a note explaining why. Share still works there.

## Fitting the post to X's limit

X does not count a post's length in plain characters. It uses the twitter-text v3 weighted length:

- Characters in the four "light" Unicode ranges (Latin, most punctuation, a few general punctuation blocks) count 1.
- Every other code point counts 2. That covers CJK, most emoji (a whole emoji sequence counts 2) and many scripts.
- Every URL counts 23, however long it is.
- The limit is 280.

A 200-character Japanese prompt is therefore over the limit, and X would refuse the post. The share button measures the text this way, subtracts what the link takes, and trims the text to fit. It cuts on a grapheme boundary, prefers a word boundary and ends with an ellipsis. **It never truncates the URL.**

## The Ask @grok post

The text is a one-sentence description, a blank line, and one question that ends with `@grok`.

```
"A paladin in polished plate armour with a tabard...", a 3D model made on three.ws.

What backstory would fit a character that looks like this? @grok
```

- **Questions** come from a fixed set. Models have a set per category (vehicle, creature, scene, avatar, accessory, item, other). Avatars and anatomy have one set each. Anatomy questions name the machine ("How does a Honda CD70 carburetor actually work, step by step?"). The question is picked by a stable hash of the entity id, so the same page always asks the same question, and different pages ask different ones.
- **Fitting:** only the description is shortened to fit X's limit. The question and its closing `@grok` always survive.
- **Token-free:** cashtags (`$XYZ`) are stripped from titles and prompts before anything is composed.
- **Readiness:** it is ready only with an id and a prompt, caption or title to ask about.
- **One question per post**, so a short reply has room for one clear answer.

The `/anatomy/:id` page carries the design's guided tour and named parts in its HTML, so a reader that runs no JavaScript gets the same explanation a visitor gets in 3D.

## Attribution: UTM

The link in each post is tagged, so a visit from X is attributable in analytics:

| Action | Query string added to the page link |
|---|---|
| Share on X | `utm_source=x&utm_medium=share&utm_campaign=grok-share` |
| Ask @grok about it | `utm_source=x&utm_medium=share&utm_campaign=grok-ask` |

Existing query parameters are kept.

## Counting clicks

A click on either action adds one to a daily total. No user, page or entity identifier is stored: just the day, which button and the kind of page.

## The card X unfurls

Each page's server-rendered head carries `twitter:card=summary_large_image` and a 1200x630 image of the entity itself, never a stock site image:

| Page | `og:image` / `twitter:image` |
|---|---|
| `/m/:id` | `/api/render/glb?glbUrl=<model>&width=1200&height=630`, a render of the GLB |
| `/forge/share/:id` | `/api/forge-og?id=<id>`, a render of the model that falls back to its reference image, then to a designed text card |
| `/avatars/:id` | `/api/avatars/:id/og` |
| `/anatomy/:id` | `/api/anatomy-og?id=<id>`, the machine's isometric line drawing on a branded card |

Lookups are cached for five minutes, so a design saved a moment ago can show a generic card until then.
