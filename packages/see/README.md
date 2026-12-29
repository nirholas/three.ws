# @three-ws/see

@three-ws/see is a zero-dependency JavaScript client that renders a 3D model (GLB) from several angles through three.ws, so an AI agent or developer can look at the pictures and judge the model.

**Give an AI agent eyes for 3D.**

Text-to-3D APIs typically answer with a URL to a binary file. A human can click it, but a language model cannot read a `.glb`, so the agent that generated an asset has no direct way to check its own work.

This package closes the loop in one call. Hand it a GLB URL and get back frames of the model rendered from several angles, ready to put in front of any multimodal model, plus the geometry facts and a plain reading of what they mean.

```
npm install @three-ws/see
```

Requires Node 22.20+ (or 24.5+). The service is free, but rendering needs a free three.ws account: send a three.ws API key as a Bearer token (see "Authenticate" below).

## Authenticate

`POST /api/3d/look` answers `401 sign_in_required` to an anonymous caller, so `see()` needs credentials. Create an API key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) and pass a `fetch` that adds it as a Bearer token:

```js
import { see } from '@three-ws/see';

const authedFetch = (url, init = {}) =>
  fetch(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${process.env.THREE_WS_API_KEY}` } });

const look = await see('https://example.com/robot.glb', { fetch: authedFetch });
```

The `fetch` option is used for the render call only. Renders are metered per account.

## Look at a model

```js
import { see } from '@three-ws/see';

const look = await see('https://example.com/robot.glb', { fetch: authedFetch });

look.views;
// [ { view: 'three-quarter', theta: 35, phi: 78, imageUrl: 'https://…/a.png' },
//   { view: 'front', … }, { view: 'side', … }, { view: 'back', … } ]

look.notes;
// [ '12,400 triangles, a normal real-time budget for a hero prop or character.' ]

look.stats;      // { vertices, triangles, materials, textures, animations, … }
look.viewerUrl;  // spin it in a browser
look.arUrl;      // place it in a real room from a phone
```

## Close the loop: generate, look, judge, fix

The reason this exists. An agent that can see its own output stops guessing.

```js
import Anthropic from '@anthropic-ai/sdk';
import { see, toMessageContent } from '@three-ws/see';

const anthropic = new Anthropic();

async function critique(glbUrl, intent) {
  const look = await see(glbUrl, { fetch: authedFetch });
  const message = await anthropic.messages.create({
    model: 'claude-sonnet-5',
    max_tokens: 512,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: `This model was meant to be: ${intent}. Judge it. Is the subject complete and recognisable, is the far side finished, is anything melted or fused? If it needs work, say exactly what to change.` },
        ...(await toMessageContent(look)),
      ],
    }],
  });
  return message.content[0].text;
}
```

`toMessageContent` shapes a look into multimodal chat content: one labelled text block per angle followed by the image itself. It passes image URLs by default; `{ fetchImages: true }` inlines base64 for APIs that will not fetch a URL themselves.

## Pick your angles

```js
await see(glbUrl, { views: ['back', 'top'], size: 768, fetch: authedFetch });
```

| View | What it catches |
| --- | --- |
| `three-quarter` | Form and depth, the way a product shot reads (default first) |
| `front` | Facing, symmetry, the subject's identity |
| `side` | Profile, depth collapse, flattened geometry |
| `back` | The half a single-view generator most often leaves unfinished |
| `top` | Footprint, layout, whether it is hollow |
| `bottom` | Missing caps, inverted normals, floating geometry |

Up to six views per call, `size` from 128 to 1024 pixels (default 512). Unknown angle names are ignored rather than failing the call, so a guess still returns something useful.

## Errors are typed

```js
import { see, SeeError } from '@three-ws/see';

try {
  await see(url, { fetch: authedFetch });
} catch (err) {
  if (err instanceof SeeError && err.code === 'rate_limited') {
    await new Promise((r) => setTimeout(r, err.retryAfter * 1000));
  }
}
```

`invalid_url`, `render_failed`, `rate_limited`, `timeout`, `unreachable`. A partially-rendered turntable is **not** an error: you get the frames that worked plus `look.missingViews` naming the angles that did not, because three good views beat a failure.

A call with no credentials fails with `SeeError` code `sign_in_required` (HTTP 401). `see()` also throws `invalid_url` before any request when the URL is not `https://`.

## Options

| Option | Default | Notes |
| --- | --- | --- |
| `views` | `['three-quarter','front','side','back']` | Up to 6, from the table above |
| `size` | `512` | Square pixels, 128 to 1024 |
| `stats` | `true` | Set false to skip the geometry pass |
| `baseUrl` | `https://three.ws` | Point at another deployment |
| `timeoutMs` | `120000` | Rendering holds a browser for seconds |
| `fetch` | global `fetch` | Inject for tests, proxies, tracing |

## Using MCP instead?

The same capability is an MCP tool, `look_at_model`, on `https://three.ws/api/mcp-studio`. There (a signed-in three.ws account is required here too) the frames come back as MCP **image content blocks**, so a multimodal client renders them straight into the conversation and the model sees the model with no glue code at all.

## FAQ

### Do I need an API key or an account to use @three-ws/see?
Yes, a free three.ws account. The render endpoint returns `401 sign_in_required` to anonymous calls, and `see()` sends no credentials by itself. Create a key at three.ws/dashboard/api-keys and pass a `fetch` that adds `Authorization: Bearer <key>`, as shown in the Authenticate section.

### How do I let Claude or another multimodal model look at a GLB?
Call `see(glbUrl)`, then pass the result to `toMessageContent(look)` and put the returned blocks in a message. You get one text label and one image per angle, plus a geometry note. With `{ fetchImages: true }` the images are inlined as base64 for APIs that will not fetch a URL.

### Which camera angles can it render?
Six: `three-quarter`, `front`, `side`, `back`, `top` and `bottom`, up to six per call. The default is `three-quarter`, `front`, `side` and `back`. Unknown names are ignored rather than rejected, and `size` runs from 128 to 1024 pixels.

### What kind of GLB URL does it accept?
A public `https://` URL to a `.glb` file. The renderer fetches it, so a local path, an `http://` URL or a private address fails with `invalid_url` or `render_failed`.

### What does it do when some angles fail to render?
It still returns the frames that worked, and `look.missingViews` lists the angles that did not. A partial turntable is not an error, so check `missingViews` before judging the model.

### How do I handle a rate limit?
Catch `SeeError` and check `err.code === 'rate_limited'`. Wait `err.retryAfter` seconds, then retry. Renders are metered per account.

### Is there an MCP version, and how is it different?
Yes: the `look_at_model` tool on `https://three.ws/api/mcp-studio` returns the same frames as MCP image content blocks, so a multimodal client shows them in the conversation with no code. It also needs a signed-in three.ws account. Use `@three-ws/see` when you are writing code, and the MCP tool when an assistant calls it directly.

## Related

- [three.ws/docs/3d-vision](https://three.ws/docs/3d-vision): the full surface, REST and MCP
- [`POST /api/3d/look`](https://three.ws/api/3d/look): the endpoint underneath (GET it for a discovery doc)
- [`@three-ws/retarget`](https://www.npmjs.com/package/@three-ws/retarget): retarget animation onto any humanoid GLB

Apache-2.0.
