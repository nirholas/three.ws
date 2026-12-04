# What good 3D product design looks like, December 2026: notes for three.ws

Research date: 2026-12-04. Seven commercial 3D products were studied: five AI generators, one model library and one browser modeling tool. Their public home pages were opened in a real browser at 1440 by 900 and measured from the rendered page (computed font, size, weight, colour, radius, region boxes). Two of the generators keep their signed-in workspace behind a bot check, which was not worked around; for those the layout comes from their own public help centre, changelog and blog, plus one third-party walkthrough. Commercial vendors are placeholders (Product A to G) by the owner's standing directive for research documents. Nothing here copies a name, an asset or a look: these are conventions of the category, and section 5 is where we do better than the convention.

Companions: [3d-landscape-2026-10.md](3d-landscape-2026-10.md) (capabilities, not design), [../hub.md](../hub.md) (the workspace these notes were applied to), [../DESIGN-TOKENS.md](../DESIGN-TOKENS.md) (our tokens).

## Bottom line

1. **The renders are the design.** Every strong product in the category keeps its chrome neutral (black, charcoal or plain white, one typeface, hairline strokes) and lets finished models supply all of the colour. Where a page looks rich, the richness is real output shown large, not gradients or illustration.
2. **The input is in the first screen.** Five of the seven put the actual generator input, or a working miniature of it, inside the hero. The visitor types before they read.
3. **One accent, one job.** Each product has exactly one loud colour or one filled pill, and it appears only on the primary action. Everything else is ink on a neutral ground.
4. **A workspace has three zones and a short pipeline.** Modes and settings on the left, the model in the centre, history and assets on the right. Post-processing is a short ordered strip, not a menu tree.
5. **Our gap was imagery, not structure.** The Hub already had the three zones, tabs and one search. Its home was text-only link cards under a tinted glow. That is the part these notes changed (section 6).

## 1. Method and limits

- Captured and measured from the rendered page: Products A, C, D (generators), E (model library), F (production service), G (browser modeling).
- Layout taken from the vendor's own public documentation because the app is behind a bot check: Product A's workspace, all of Product B.
- Not captured: three more generators whose pages never finished loading on the research machine. They are not cited below.
- Every number in this document is a computed style or a bounding box read from the live page on the research date. Vendor marketing claims are left out.

## 2. What the best products share

### Chrome and colour

- Neutral ground. Product A is pure black; Product C is charcoal with one soft radial glow behind the hero; Product D runs full-bleed footage under white type; Products E and G are plain light grey and white. None uses a tinted brand colour as a background.
- One accent. Product A: a warm yellow, only on the start button. Product C: a peach gradient pill, only on generate. Product D: one white pill. Product E: one blue for sign-up and one orange for upload, the two actions it wants.
- Secondary text is the primary ink at 60 to 70 percent opacity, not a second grey hue (A: white at 60 percent, weight 300; D: white at 70 percent).

### Type

- One family, two at most. Display and body are the same face at different weights in A, C, D and G.
- Headlines are short (four to eight words), set at 40 to 66px on a 1440 viewport, weight 500 to 900, with tight tracking where the face is large (D: 52px, weight 500, tracking -2.08px; G: 64px, weight 600, tracking -1.6px; C: 66px, weight 600; A: 40px, weight 900).
- Body copy under the headline is one or two lines at 16 to 24px. No product puts a paragraph in the hero.

### Shape

- Large radii on anything that holds a render: 28 to 32px on Product C's tool cards, 16 to 20px on G's template cards, full pills (999px) on every primary button in A, C and D.
- Navigation is a floating bar, not a full-width strip: Product A's bar is 48px tall and inset 12px from every edge.

### The hero

- The generator is in it. Product A: an image drop zone and a start button. Product C: a working miniature of the whole generator (mode icons, image tile, prompt, quality selector, generate pill). Product D: a prompt box rising from the bottom edge. Product G: a 623 by 72px prompt at 404px from the top, followed by "or start from a template".
- Real output frames the input. Product A fans real renders on tilted rounded cards, each labelled with a use (printing, game character, film). Product C lets renders overflow their card edges.
- Proof sits directly under the hero: a row of customer marks (A, F) or a wall of community work (B's home has tabs: recommended, printing, game development, templates).

### Galleries

- Product E, the reference for model libraries: a three-column grid of 16:10 thumbnails on a flat ground, one line under each image (author mark, title, three small counts), filters as a single row of plain dropdowns above the grid. The card has no border and no shadow until hover. The image is roughly 85 percent of the card.
- Titles are overlaid on the render or sit in one line beneath it. No description text on gallery cards anywhere.

### The workspace

- Three zones (Product B's help centre states it outright): left sidebar for modes and generation settings, centre for preview and editing, right sidebar for history and assets. Its modes, in order: agent, image, model, print, animate, assets.
- A short ordered strip for what happens after generation. Product A arranges its workspace as the production pipeline (generate, segment, fill parts, retopology, texture, edit, upscale, PBR, animate). Product B's centre toolbar is edit, texture, retry, retexture, remesh, unwrap.
- Generation returns several candidates at once (four is the norm) and every result is saved to the asset panel automatically.
- Cost is shown where the choice is made. Product B added the credit cost beside each model at selection, and its agent asks before spending credits, with approve each, allow all or an allowlist.
- Home is a chat box. Product B's home is a central box where you describe a model or attach a reference image and an agent starts generating from there.

### Motion and state

- Motion is sparse: one hero animation (a slow fan or a looping render), and hover responses on cards. No scroll-triggered entrances on any of the measured pages.
- Loading is a skeleton in the shape of the thing that is coming.

## 3. Product by product

- **Product A (generator).** Black page, one sans, h1 40px at weight 900, body 16px at weight 300 and 60 percent white. Floating 48px nav inset 12px. Yellow reserved for the start button. Hero is the drop zone surrounded by real renders on tilted cards labelled by use. Page is about 9,700px tall, mostly proof. Workspace is laid out as a production checklist. A reviewer notes the workspace and the main site feel like two different products.
- **Product B (generator).** Home is a chat box above community tabs. Workspace is three zones. A 2024 redesign was justified as "generate, texture, and optimize in any order". 2026 changes: creations save to the asset panel automatically, per-model cost at selection, the agent asks before spending, workspaces switch from anywhere.
- **Product C (generator).** Charcoal with a soft plum glow, geometric sans, h1 66px at weight 600 over two lines. The hero contains a miniature of the generator. Peach gradient pill for generate. Tool cards at 28 to 32px radius with the tool name over a render. Header shows a balance counter.
- **Product D (creative suite).** Full-bleed footage, centred 52px headline at weight 500 with -2.08px tracking, one white pill, small nav, a prompt box at the bottom edge of the first screen.
- **Product E (model library).** Light grey ground, 61px nav with search in the middle (627px wide), filters as one row of dropdowns, three-column 16:10 grid, one line of meta per card.
- **Product F (production service).** Warm brown palette, 64px headline at weight 500, long page (about 21,700px). Shows that a non-black palette can carry 3D, but the page is a sales document, not a tool.
- **Product G (browser modeling).** White page, 64px headline at weight 600, a prompt in the hero and templates straight after it.

## 4. Where they are weak

- **Two products in one.** Marketing site and workspace look and navigate differently (noted by reviewers of Product A; true of B and C as well). The visitor learns one layout and is dropped into another.
- **Lag in the workspace.** Reported by reviewers of Product A. A heavy viewport that is always mounted makes every other panel slower.
- **Single purpose.** Every one of them stops at the asset. None carries the model on to an agent, a wallet, a market or a launch. Their navigation is short because their product is narrow.
- **Credits are opaque until late.** Cost at the point of choice arrived at Product B only in August 2026; elsewhere it still lives on a pricing page.
- **Galleries are dead ends.** A card opens a detail page. Reusing the prompt, or making a variation, takes several more steps.

## 5. How three.ws is better

These are our rules. They apply to the Hub now and to every page that is redesigned from here on.

1. **One shell, not two.** The Hub is both the front of the product and the workspace. A tool opens in a tab inside the same frame the visitor already learned, with the same rail, search and assistant. No separate "studio" site.
2. **Real output is the only decoration.** No gradient washes, no tinted glows, no illustration. If a surface needs to look rich, it shows real creations from the public gallery feed. If there are none, it shows a designed empty state that tells the visitor how to make the first one.
3. **The prompt is the hero, and it does three jobs.** One box: ask the assistant, make it in 3D, or search every tool. The category gives the visitor one verb; we give them the whole platform from the same box.
4. **The accent is for the primary action only.** In our token set that is the filled `--accent` button. The per-domain hue only reports state: where you are on the rail, what is selected, what is pinned, where focus is. It never decorates.
5. **Every gallery card has a second action.** Open the model in a tab, or put its prompt in the box to make a variation. A gallery is a starting point.
6. **Short on the surface, complete underneath.** Nine domains on the rail, a typographic index of each on Home, and search that covers every page. The category keeps navigation short by having little to navigate; we keep it short by ranking.
7. **Radii follow content.** 20px and up on anything that holds a render or the prompt, 10 to 14px on controls, hairlines for structure. One radius for everything is the tell of a kit.
8. **Type: one display face, one body face, already in the tokens.** Headlines four to eight words, 30 to 52px, tight tracking. Sentence case everywhere. No uppercase eyebrow above a heading.
9. **Light frames, heavy only when visible.** At most four live tool frames; the rest are restored on demand. The workspace must stay fast with a 3D tool open.
10. **Cost before commitment.** Any action that spends credits or moves money states the amount first. Money-moving actions always stop for an explicit yes.

## 6. Applied to the Hub on 2026-12-04

- The uppercase kicker and the violet glow behind the hero were removed, and the hue was taken off button hovers and the assistant button at rest. The ground is neutral.
- The headline was enlarged to the category range (30 to 52px, tracking -0.03em) and the prompt box given a 22px radius.
- A wall of real creations now sits directly under the prompt, fed by `GET /api/forge-gallery?scope=community`. Nine tiles, the first at double size. Each opens its model page in a Hub tab; each carries "Use this prompt", which puts the prompt in the box. Skeleton, empty and error states are designed.
- The nine domain cards became a quiet typographic index under the wall: no tinted icon tiles, no boxed cards.
- The Hub is excluded from the site-wide link interceptor and command palette, which had been replacing the workspace with the clicked tool.

## 7. Open

- The Hub's wall shows 3D work only. Agents, markets and launches have live data but no imagery yet; the right version shows a live agent portrait and a live chart thumbnail in the same wall.
- The standalone tool pages (Forge first) still carry their own page chrome when opened outside the Hub. Rule 1 says they should converge on the Hub's three zones.
- The three generators that did not load should be captured on a quieter machine and folded into section 3.
