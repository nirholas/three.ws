# Grok world builder launch: the thread and its follow-ups (drafts)

Launch posts for @trythreews around [/voice/grok/world](https://three.ws/voice/grok/world),
the page where you talk to Grok and it builds a 3D world around its own body.
They carry the 30-second clip from the shot list in
[2026-12-grok-talk-a-world-clip.md](2026-12-grok-talk-a-world-clip.md). Feature
doc: [docs/voice-grok-world.md](../voice-grok-world.md).

The angle for this release: the month's big model launches can see and hear.
Grok on three.ws hears you and then does something in 3D: it finds real
models, places them, changes the light, moves its own body, and leaves you a
link anyone can open. Every claim below is something the page does today and
was measured in the internal test log.

House voice, as in the earlier drafts: one link per post, no hashtags, no
emoji, no dashes, each post under 280 characters. Facts only. It is three.ws
built on Grok Voice: never "partner", never "integration with xAI", nothing
that implies xAI or SpaceXSI took part, and no tags on xAI, SpaceXSI or Grok
accounts. No token mention.

## Before posting

1. Deploy the release that carries the paste-your-key form (branch
   `grok-world-launch`), so a visitor who arrives from the post can sign in,
   paste an xAI key on the page and start talking without leaving it.
2. Record the clip with the shot list, on your own xAI key, on production.
3. Post the thread when the clip is ready. The best window is the day of a
   Grok model launch or the two days after (that is when 3D made with Grok
   gets boosted); otherwise any weekday morning US time.

## The thread

**1/ (with the clip)**

> I talked a 3D world into existence. Grok listens, finds real models, places them around its own 3D body, changes the light and dances, while the conversation keeps going. No typing, no editor, one take.
>
> three.ws/voice/grok/world

**2/**

> Seeing and hearing is the start. Here Grok acts on what it hears: "put a wooden table next to you" and a table is in the scene in under half a second, sized and set on the floor beside the avatar.

**3/**

> It keeps track of the room. "Put a lamp on it" lands the lamp on the table. "Move the chair behind you" moves it, and whatever sits on top goes with it. Ask what the weather is in Austin and it looks it up on X or the web, then lights the scene to match.

**4/**

> Every object is a real CC0 model from a free catalog, with its credit in the feed. Ask for something the catalog does not have and Grok makes it from your words, keeps talking while it is made, and tells you when it lands.

**5/**

> When you like it, Share world copies a link. Anyone who opens it gets the same objects in the same places under the same light, no account and no Grok needed, and can keep building.

**6/**

> It runs on your own xAI key, about $0.08 a minute of talk, billed by xAI. Sign in, paste the key on the page, press Start talking. Record 30 s saves the stage and both voices as a video.
>
> Try it: three.ws/voice/grok/world

## Follow-ups (later the same week)

**For developers (link: the props API)**

> The world builder is open to any page. Every three.ws avatar embed can now place models around itself: addProp, moveProp, removeProp, setLighting, performClip. Grok calls the same methods in your browser.
>
> three.ws/docs/web-component#props-around-the-avatar

**How it works (link: the write-up)**

> How the Grok world builder works: Grok Voice calls seven tools that run in your own browser (find, make, place, remove, clear, light, perform), plus search on X and the web. Your key stays on the server; the page gets a five-minute secret.
>
> three.ws/docs/voice-grok-world

**A second clip (no link, quote the first post)**

> Same page, different avatar. Ask it to dance and it does, with moves retargeted to any rig: wave, bow, backflip, samba.

## Reply to have ready

For "is this staged?":

> One take, recorded on the page itself with its Record button: the stage plus both voices, nothing cut. Every placement shows in the feed with the model it used. Open the link and try the same lines.

For "what does it cost?":

> Your own xAI key, billed by xAI at about $0.08 a minute of conversation. three.ws charges nothing for the world builder; the catalog models are free CC0.

## Sources for every claim

| Claim | Source |
|-------|--------|
| A table is in the scene in under half a second | Internal live run, [docs/ops/grok-internal-testing.md](../ops/grok-internal-testing.md) row 18: median 465 ms from Grok's tool call to the model on stage over five finds |
| Listens and answers while building | `grok-voice-latest` realtime session; row 2 measured a median 395 ms from end of speech to first reply audio on /voice/grok |
| Lamp on the table, moves carry what is on top | `place_object` with `onTopOf`, [docs/voice-grok-world.md](../voice-grok-world.md#the-tools) |
| Looks things up on X or the web, then lights the scene | `x_search` and `web_search` in the world session config, `set_lighting` |
| Real CC0 models with credits | `find_object` over `search_catalog` on `/api/mcp-studio` (Poly Haven, CC0) |
| Makes what the catalog lacks, keeps talking | `make_object` answers `making` at once; limits: 3 new models per conversation |
| Share link works with no account and no Grok | Row 18 and the 2026-12-19 production check: the link rebuilt the same five objects under night light for a visitor without Grok |
| Own xAI key, about $0.08 a minute | `GROK_VOICE_PRICE_PER_MINUTE` in `api/_lib/chat-models.js`; the broker mints on the visitor's saved key |
| Paste the key on the page | `src/voice/xai-key-form.js` on `/voice/grok/world` (branch `grok-world-launch`) |
| Record 30 s saves stage and both voices | `src/voice/world-recorder.js` |
| Seven browser tools | `WORLD_TOOL_SCHEMAS` in `src/voice/world-tools.js` |
| Moves on any rig | `perform`, 15 clips from the shared library, retargeted |
| Props API on any embed | [docs/web-component.md](../web-component.md#props-around-the-avatar) |
