# Listing three.ws in Linear's integration directory

Everything the [Linear integration submission](https://docs.google.com/forms/d/e/1FAIpQLSdYKtml_JsVv-sXuP4_eiT-l-8K6IaoEQrxdAP_7w-mb1-hSQ/viewform)
form asks for, ready to paste, plus the email that carries the assets. The
listing appears at [linear.app/integrations](https://linear.app/integrations).
Linear's guide is [linear.app/developers/integration-directory](https://linear.app/developers/integration-directory).

Linear reviews for apps that are "useful to the community and are built by
formal companies". It turns away scripts and hobby projects. Submit only once
the agent answers in a real workspace, because the form asks reviewers to
confirm that it does.

## Before submitting (owner)

1. Create the OAuth app in a dedicated `three.ws` Linear workspace and make
   it public. Steps are in [README.md](README.md#1-create-the-oauth-app-in-linear).
2. Put the three Linear secrets on `three-ws-api` and apply the
   `linear_installs` migration (README steps 2 and 3).
3. Deploy (`npm run deploy:gcp:full`). Confirm that
   `https://three.ws/integrations/linear` loads and that
   `https://three.ws/api/linear/status` returns `"available":true`.
4. Install the agent from the page and mention
   `@three.ws a low-poly lighthouse on a rocky island` on an issue. Record the
   session from the mention to the finished model (about two minutes; a screen
   recording is enough). The form asks for this clip, and Linear uses it only
   for review.
5. Also try a delegation, a reply such as `make the roof blue`, `help`, and
   Stop, so the clip or your notes can show that the agent "responds to
   mentions and assignments in an appropriate way".

## Form answers

**Email:** the owner's company address. Linear replies to it.

**Integration name:** three.ws

**Integration category:** Agents

**Short description:**

> Make 3D models from Linear issues. Mention @three.ws or delegate an issue and get a GLB, 3D viewer and AR link back in the thread.

**Install link:** https://three.ws/integrations/linear

**[Sidebar] Built by:** three.ws

**[Sidebar] Website:** https://three.ws

**[Sidebar] Documentation or additional links:** https://three.ws/forge

**[Sidebar] Contact email or twitter:** support@three.ws

**Overview:**

> three.ws turns a sentence into a textured 3D model. With the three.ws agent in Linear, designers, game teams and product engineers can ask for a 3D asset right on the issue that needs it. The finished model comes back in the thread and is attached to the issue, so the work and the asset stay together.

**How it works:**

> Mention @three.ws in an issue comment with a description, such as "@three.ws a low-poly lighthouse on a rocky island", or delegate an issue to three.ws and it models what the issue describes. The agent replies in its session straight away with what it is making. A couple of minutes later it posts the finished model: a preview image, a link to an interactive 3D viewer, a link to view it in augmented reality on a phone, and the GLB file. The same links are added to the agent session and the model is attached to the issue.
>
> To change the model, reply in the agent's thread, for example "make the roof blue" or "add a small boat". The agent makes a new version from the original description plus your change. Add --draft for the fastest result or --high for the most detail, ask "@three.ws help" for usage, or use Stop to cancel a model in progress.
>
> Models are generated on three.ws servers at no cost and saved, unlisted, to the three.ws account that added the agent, where they can be opened, downloaded or deleted. GLB files work in Blender, Unity, Unreal, Three.js and any glTF viewer. The agent only reads the comments and issues it is mentioned in or delegated, and its Linear tokens are encrypted and erased when the app is removed.

**Configure:**

> You need a free three.ws account and a Linear workspace admin. Open the three.ws for Linear page and choose Add to Linear, sign in or create a three.ws account if asked, then pick your workspace and approve access. One install covers every team in the workspace. To remove the agent, use the Remove button on the same page or remove three.ws under Settings, Applications in Linear.

Link "three.ws for Linear page" to https://three.ws/integrations/linear.

**Agents: confirm functionality:** check all three boxes.

- Your agent uses the actor=app parameter. `linearAuthorizeUrl` in `api/_lib/linear-installs.js` sends `actor=app`.
- Your agent can be mentioned or assigned in Linear. It requests the scopes `app:mentionable` and `app:assignable`.
- Your agent responds to mentions and assignments in an appropriate way. It posts a thought within Linear's 10 seconds, then an action and a response, with help, elicitation, stop and error replies.

**Video clip:** a link to the recording from step 4 above.

**MCP: Endpoint:** N/A

**MCP: Details:** N/A

This is an agent app, not an MCP connector, so the MCP section is answered
N/A. The three.ws MCP studio server is a separate product and is not part of
this listing.

**Upload logo and image assets:** Email assets/link separately to integrations@linear.app

## Assets

All five files are in [assets/](assets/). They were rendered by
`node scripts/linear-listing-assets.mjs` to the sizes Linear specifies:

- `icon-color.png`: color icon, 320 x 320
- `icon-white.png`: monochrome (white) icon, 320 x 320, transparent background
- `showcase-1.png`, `showcase-2.png`, `showcase-3.png`: showcase images, 1600 x 1000

The showcases are composed designs rather than screenshots, as Linear asks.
The model shown is a real Forge output, rendered by the production renderer.

Linear asks for a caption with each showcase image:

1. `showcase-1.png`: Mention @three.ws on any issue to get a 3D model back in the thread.
2. `showcase-2.png`: The agent shows each step in Linear, and a reply refines the model.
3. `showcase-3.png`: Open the model in 3D, view it in AR or download the GLB, right from the issue.

## Email to integrations@linear.app

Send it from the same address used in the form, with the five PNGs attached.

> **Subject:** Integration submission assets: three.ws
>
> Hi Linear team,
>
> We just submitted three.ws through the integration form, and the assets are attached:
>
> - icon-color.png (color icon, 320 x 320)
> - icon-white.png (white monochrome icon, 320 x 320)
> - showcase-1.png, showcase-2.png, showcase-3.png (1600 x 1000)
>
> Captions for the showcase images:
>
> 1. Mention @three.ws on any issue to get a 3D model back in the thread.
> 2. The agent shows each step in Linear, and a reply refines the model.
> 3. Open the model in 3D, view it in AR or download the GLB, right from the issue.
>
> three.ws is an agent app. It installs with actor=app, can be mentioned and delegated issues, and posts the finished model into its agent session and as an issue attachment. The install and setup page is https://three.ws/integrations/linear.
>
> Thanks,
> The three.ws team

## After it is listed

To change the copy or images, or to delist, email integrations@linear.app.
When the showcase model or the app's look changes, rebuild the images with
`node scripts/linear-listing-assets.mjs --glb <url> --prompt "<text>"`.
