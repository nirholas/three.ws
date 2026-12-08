# Use it anywhere: one Forge model, every destination

Every public Forge creation has a studio at `/m/<id>/use` that turns the model into whatever format the place you want to put it needs: an embed for your website, a video or GIF for social, an AR code, wallpaper and stickers for your phone, a slide, a README block, a game-engine file or a print. Open it from the **Use it anywhere** button on any model page (`/m/<id>`), or from **More places to use it** in the Forge's embed panel right after a generation finishes.

Everything is rendered in your browser from the real GLB on a single offscreen three.js stage, so there is no server queue and no upload. The page works without an account. Only the two outputs that are a copy of the model file itself (GLB and USDZ) go through the Forge's pay-to-keep gate, exactly as **Download GLB** does on the model page.

The studio has five tabs. The tab is kept in the URL hash (`#website`, `#social`, `#phone`, `#apps`, `#games`), so you can link straight to one.

## Website

- **Live preview.** The real hosted viewer in an iframe, with switches for background (dark, light, transparent), auto-rotate, the AR button, the three.ws badge and the aspect ratio (16:9, square, 4:5). The code below updates as you change them.
- **Code for your site.** One click copies a snippet for: a plain iframe (no scripts on your page), `<model-viewer>`, the three.ws `<agent-3d>` web component, React or Next.js, Vue or Nuxt, Svelte or SvelteKit, three.js or React Three Fiber, A-Frame or WebXR, or just the link (Notion, Discord, Slack, Medium and WordPress embed it themselves through oEmbed).
- **Site builders.** Step-by-step instructions for the builders people actually use (WordPress, Webflow, Framer, Squarespace, Wix, Shopify, Notion, Ghost, Carrd, and GitHub Pages or any plain HTML).

### Hosted embed parameters

The iframe points at `https://three.ws/forge/embed`. It takes these query parameters:

- `src` (required): the absolute GLB URL.
- `title`: shown in the viewer and used as its accessible name.
- `bg`: `light` or `transparent`. Omit it for the default dark background.
- `rotate=0`: start still instead of turning slowly.
- `ar=0`: hide the "View in your room" button.
- `brand=0`: hide the small three.ws badge.

```html
<iframe src="https://three.ws/forge/embed?src=https%3A%2F%2Fthree.ws%2Fapi%2Fforge-file%2F...glb&bg=transparent&rotate=0"
  style="width:100%;aspect-ratio:16 / 9;border:0;border-radius:14px"
  allow="xr-spatial-tracking; fullscreen; web-share"
  loading="lazy" title="My model"></iframe>
```

The studio builds this for you with the right `src`; copy it from there rather than writing it by hand.

The embed never shows the site's cookie banner when it runs inside someone else's page: a framed page cannot ask for consent on the host's behalf, so analytics stay off there unless the visitor already chose on three.ws itself.
It also leaves out the site's floating language picker, so nothing of three.ws sits over the corner of your page.

### Pasting the snippets

- **`<model-viewer>`.** three.ws serves models compressed with `EXT_meshopt_compression`, and model-viewer cannot open those until it is told where the decoder is. The snippet's first lines do that, pointing at `https://three.ws/vendor/meshopt_decoder.js`. Keep them above the model-viewer script tag, once per page. Without them the model never appears and the console says `setMeshoptDecoder must be called before loading compressed files`. If your page already sets `self.ModelViewerElement`, the snippet adds to it instead of replacing it.
- **A strict Content Security Policy.** The iframe needs only `frame-src https://three.ws/;` and runs no script on your page (checked under `default-src 'self'; frame-src https://three.ws/;`). A policy without `style-src 'unsafe-inline'` also blocks the snippet's `style="..."` attributes, so the frame keeps a default border; move those few rules into your own stylesheet in that case. The `<model-viewer>` and `<agent-3d>` snippets run scripts on your page, so they need `script-src` for their CDN (`https://cdn.jsdelivr.net` and `https://three.ws` for model-viewer and its decoder, `https://three.ws` for agent-3d) plus `connect-src https://three.ws` for the model and lighting files; the model-viewer decoder lines are an inline script, so allow them by hash or put them in a file of your own. On a locked-down site the iframe is the simplest choice.
- **Transparent background.** Pick **Transparent** and your page shows through behind the model in all three viewer snippets; the iframe is told to be clear as well.

## Social

- **Video.** A seamless six-second 360° turntable encoded as MP4 with WebCodecs ([mediabunny](https://github.com/Vanilagy/mediabunny)), at 1080×1920 for TikTok, Reels, Shorts and Stories, 1080×1080 for feed posts, or 1920×1080 for YouTube and decks. Pick a backdrop and whether to add a small watermark. Browsers with no H.264 encoder are told so and offered the GIF instead.
- **GIF.** A seamless loop encoded with [gifenc](https://github.com/mattdesl/gifenc), at 320, 480 or 640 pixels, on a backdrop or transparent (which works as an animated sticker).
- **Post it.** Share links for X, Reddit, Bluesky, Threads, LinkedIn, Facebook, WhatsApp, Telegram, Microsoft Teams and email, plus a copyable link. Each link opens the live 3D model page, whose preview card is a real render of the model. On a phone, **Share** hands the rendered video or GIF file itself to the native share sheet (Web Share Level 2), so it posts as media rather than as a link.

## Phone

- **Scan to see it in your room.** A QR code that opens the model in AR (Scene Viewer on Android, Quick Look on iPhone) with no app, or opens the model page instead. Download it as SVG for print.
- **Wallpaper.** A PNG at the exact resolution of iPhone Pro Max, iPhone Pro, iPhone, Pixel, Galaxy S, a 4K desktop or a 1440p desktop. Phone wallpapers leave the top third clear for the lock-screen clock. The model is framed by its real projected bounding box, so tall and wide models both fill the frame properly.
- **Sticker pack.** Four transparent 512×512 stickers from four angles, as WebP under 100 KB each (PNG where the browser cannot encode WebP), sized for WhatsApp and Telegram. Download them one at a time or as a zip.
- **iPhone and iPad file (USDZ).** Opens in Quick Look from Files, Messages, Mail and Notes, and drops into Keynote and Reality Composer Pro. Pay-to-keep gated.

## Apps and docs

- **PowerPoint.** A `.pptx` slide with the model as a real 3D object you can drag to rotate in PowerPoint and Keynote.
- **GitHub README.** Copies an STL code block that GitHub renders as an interactive 3D viewer in READMEs, issues and pull requests.
- **Notion, Medium, Slack.** Paste the model link and it unfurls as a live viewer through oEmbed.
- **Markdown card.** The rendered image linking to the live model, for docs sites, Discord, Reddit and any Markdown.
- **Email and newsletters.** Email runs no scripts, so the model travels as its image and opens in 3D on click (Gmail, Outlook, Substack, Mailchimp).

## Games and print

- **The model file.** The GLB with its PBR textures (pay-to-keep gated), plus a **Minecraft: Bedrock** export.
- **Engine guides.** Import steps for Unity (and VRChat through it), Unreal Engine 5, Godot 4, Blender, Roblox Studio, Snapchat Lens Studio, and Keynote or Reality Composer Pro.
- **3D print it.** Print-ready STL or 3MF, Z-up and in millimetres, or sent straight to your slicer.

## For developers

- Page: [pages/model-use.html](../pages/model-use.html), routed from `/m/:id/use` in [vercel.json](../vercel.json) and the Vite dev middleware.
- UI: [src/model-use/page.js](../src/model-use/page.js) and [src/model-use/model-use.css](../src/model-use/model-use.css).
- Pure helpers (snippets, share targets, presets, file names): [src/model-use/lib.js](../src/model-use/lib.js), covered by [tests/model-use.test.js](../tests/model-use.test.js).
- Renderers (GIF, MP4, wallpaper, stickers, USDZ): [src/model-use/media.js](../src/model-use/media.js), loaded only when a render starts.
- Shared stage, camera track and framing: [src/shared/model-stage.js](../src/shared/model-stage.js), also used by the Forge reel.

### Verify it in a real browser

With the dev server running (`npm run dev`), this drives every tab against the newest public community creation (or `--model <uuid>`), checks each rendered file's magic bytes, and fails on any console error or failed same-origin request. Nothing is posted anywhere: popups are stubbed and the share beacon is answered locally.

```bash
node scripts/verify-model-use-browser.mjs --base http://localhost:3000
```

Add `--skip-video` on machines where software MP4 encoding is too slow. Screenshots and `results.json` land in the OS temp directory unless you pass `--out <dir>`.

## Related

- [Share and embed an agent](./share-and-embed.md) for embedding a whole three.ws agent rather than a model.
- [Embedding](./embedding.md) for the `<agent-3d>` web component in depth.
- [How the Forge works](./how-forge-works.md) for where the model comes from.
