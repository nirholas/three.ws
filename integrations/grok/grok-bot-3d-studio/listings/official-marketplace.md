# Official marketplace (grok.com/marketplace): route and pitch

## What exists (checked 2026-12-18)

- **Plugins: an open form.** https://grok.com/marketplace/submit-a-plugin (x.ai/bot/marketplace/submit-a-plugin redirects there): "Distribute your plugin or MCP server to people on Grok (coming soon), Grok Bot and Cursor." It takes an MCP server URL or a public GitHub repo, a square logo on a background plate, what it does, how to test it, and a tick for "I've tested it locally and in the app". Every submission is reviewed. Submitting accepts the Publisher Terms at https://cursor.com/marketplace-publisher-terms. The plugin catalog lists 711 plugins; none is 3D.
- **Bots: no submission route.** The marketplace shows 97 bots "from the Grok Bot team and the people who use it", most by named creators. There is no bot form. The route for a bot is a public template link (Share > Create a copy > Publish), listed on grok-bot.directory, plus the plugin listing above so the bot's app is one click away.
- So the best route: (1) submit the app through the plugin form, which puts it in front of the Grok Bot team's review; (2) publish the three bots as public templates and list them on grok-bot.directory; (3) send the short pitch below through the form's "What it does" field and, once listed, to the contact the review gives back.

**Order matters:** submit after the generation lanes are back (text to 3D and photo to 3D were degraded on 2026-12-18, see the lane table in three.ws `docs/grok-bot-3d-studio.md`). A reviewer's first ask will be "make a 3D model of X", and that has to work.

## Plugin form, field by field

| Field (limit) | Value |
|---|---|
| First name, Last name, Work email | the owner's own |
| Organization | three.ws |
| Organization handle (lowercase, no spaces) | `three-ws` |
| MCP server URL or public GitHub repository | `https://github.com/nirholas/three-ws-3d-studio` (once public; carries the server and four skills). Before that: `https://three.ws/api/mcp-studio/teams?auth=oauth` |
| Logo URL (square, background plate) | `https://three.ws/brand/three-ws-app-icon-1024.png` |
| Website | `https://three.ws/docs/grok-bot-3d-studio` |
| What it does (600) | block A |
| Where should it be listed? | Grok Bot, Cursor, Grok (coming soon) |
| How to test it (600) | block B |
| Tested locally and in the app | tick only after the owner's own Grok Bot run |

**Block A, what it does** (550 characters):

```text
3D production for any team, inside the chat. Ask Grok Bot for a 3D version of a product, prop or character from words, 1 to 6 photos or a sketch, and get the files back in the Slack or Teams thread: a textured GLB with a viewer link, edits in plain words, an AR link that opens on any phone, turntable videos and posters sized for each channel, game-ready LODs for Unity, Unreal, Godot and three.js, rigged characters with 100+ motions, and a watertight printable STL. Free with a three.ws sign-in; daily allowance per team; photos deleted after use.
```

**Block B, how to test it** (489 characters):

```text
Add a custom connector: Remote HTTPS, https://three.ws/api/mcp-studio/teams?auth=oauth, no headers, Client ID empty. At sign-in choose Create one (any username, 10+ character password, no email or card). Then ask: 1) "Make a 3D model of a ceramic mug and give me an AR link" (a job; the bot checks it until done, 1 to 4 min). 2) "Make the mug red." 3) "Make a game-ready version for Unity" (seconds). 4) "Make it printable, 100 mm tall" (about 11 s). Docs: three.ws/docs/grok-bot-3d-studio
```

## The pitch (short, for the Grok Bot team)

> Subject: A 3D studio for Grok Bot teams (three.ws, community plugin)
>
> We built three.ws 3D Studio for Grok Bot: one MCP app that lets any team ask its bot for 3D work in Slack or Teams and get finished files back in the thread. Product photos or a description become a textured 3D model, then edits in plain words, an AR link that opens on iPhone and Android, turntable videos and posters sized for Instagram, X, Slack and product pages, game-ready versions with three levels of detail, rigged characters with library motions, and printable STL files.
>
> Measured on three.ws production on 2026-12-18 (5 runs per lane): game-ready optimization median 0.3 s (p90 4.9 s), a printable watertight STL median 10.8 s (p90 11.0 s), a poster render median 1.0 s (p90 1.3 s), AR and upload links 0.1 s. Text-to-3D and photo-to-3D were degraded that day (the free image step was saturated); we will send this after they are back and re-measured. Every tool is covered by automated tests, including a 20-workspace load test and an end-to-end run with the MCP TypeScript SDK client. Sign-in is OAuth 2.1 with dynamic client registration; the signed-in account is the team's workspace, with a free daily allowance; photos are deleted after the model is made.
>
> Three ready bot templates go with it: 3D Studio (any team), Product 3D and AR (e-commerce and marketing) and Game Asset Artist (game teams). We would love it considered for the official marketplace. Docs: https://three.ws/docs/grok-bot-3d-studio. Repo: https://github.com/nirholas/three-ws-3d-studio.
>
> [owner's name], three.ws

Wording rules kept: no claim of partnership, endorsement or use by xAI, X or Cursor; "community plugin" stated; no crypto.
