# Talk a world into existence: the 30-second clip and its post (draft)

A one-take screen recording of [/voice/grok/world](https://three.ws/voice/grok/world)
and the post that carries it, for @trythreews. Feature doc:
[docs/voice-grok-world.md](../voice-grok-world.md).

House voice, as in the Grok for Startups repost: one link per post, no
hashtags, no emoji, no dashes, and the opening fits 280 characters. Facts
only. It is three.ws built on Grok Voice: never "partner", never "integration
with xAI", nothing that implies xAI or SpaceXSI took part, and no tags on xAI,
SpaceXSI or Grok accounts. No token mention.

## Before recording

1. Production runs the world builder (live since 2026-12-19). While Grok is
   tested in house the platform key is not on production, so Grok Voice runs
   on your own xAI key: sign in, save it under Provider keys at
   `https://three.ws/dashboard/account`, and check that
   `GET https://three.ws/api/voice/grok/session`, opened in that signed-in
   browser, answers `"configured": true, "key": "own"`. The take is billed to
   that key (about $0.08 a minute of conversation).
2. Sign in on three.ws in a desktop Chrome, open
   `https://three.ws/voice/grok/world`, pick an avatar with a face (lip sync
   reads best on ARKit or VRM faces), and wait for it to stand.
3. Quiet room, a headset microphone, speakers off (the recorder takes Grok's
   voice straight from the page, so nothing needs to play out loud).
4. Optional: run one rehearsal and press End, so the catalog models are in the
   browser cache and land faster on the take.

## The shot list (30 seconds)

Press **Start talking**, then **Record 30 s** right away. The recording ends on
its own and downloads as a WebM with the stage, both voices and a small
three.ws watermark.

| Time | You say | What appears | Pause |
|------|---------|--------------|-------|
| 0:00 | "Hey Grok, put a wooden table next to you." | Grok answers in a sentence while a painted wooden table scales in beside the avatar, which glances at it. The feed shows `find · placed` with the CC0 credit. | Let Grok finish its sentence (about 2 s). |
| 0:07 | "Put a lamp on it, and a big armchair on the other side." | A lamp lands centred on the table top; an armchair appears on the far side. The camera eases out to keep everything in frame. | Wait for both to land (about 3 s). |
| 0:15 | "Now make it night and show me a dance." | The light falls to a cool night over about a second, the backdrop turns dark blue, and the avatar dances for 8 seconds. | Stay quiet until the end; the dance carries the last shot. |

What not to ask for on the take: anything the catalog does not have (a rocket,
a dragon). Those go to Forge, which takes a minute or more and depended on
free generation lanes that were down in December. The feed would honestly say
"making", which does not fit in 30 seconds.

If a line is misheard, keep going: Grok answers what it heard, and the take is
still real. Re-record rather than edit.

## Post (draft)

> I talked a 3D world into existence. Grok Voice listens, finds real models, places them around its own 3D body, changes the light and dances, all while the conversation keeps going. No typing.
>
> Try it: three.ws/voice/grok/world
>
> Built on xAI's Grok Voice realtime API with browser-side function tools. Every object comes from a free CC0 catalog, the scene is shareable as a link, and the clip above is one take recorded on the page itself.

Optional reply under it, for the curious:

> How it works: Grok calls tools in your own browser (find, make, move, remove, light, perform), and can look things up on X or the web first. Ask what the weather is in Austin and it lights the scene to match. Write-up: three.ws/docs/voice-grok-world

## Sources for every claim

| Claim | Source |
|-------|--------|
| Grok Voice listens and talks back in real time | `grok-voice-latest` realtime session, [docs/voice-grok.md](../voice-grok.md) |
| Finds real models and places them | `find_object` and `search_catalog` on `/api/mcp-studio`, [docs/voice-grok-world.md](../voice-grok-world.md#the-tools) |
| Changes the light, dances | `set_lighting` and `perform` |
| While the conversation keeps going | tool calls run off the audio path; `make_object` answers "making" at once |
| CC0 catalog | each placed object's credit line in the feed (Poly Haven, CC0) |
| Shareable as a link | Share world, [src/world/share.js](../../src/world/share.js) |
| Looks things up on X or the web | `x_search` and `web_search` server-side tools in the world session config |
| One take recorded on the page | Record 30 s, [src/voice/world-recorder.js](../../src/voice/world-recorder.js) |
