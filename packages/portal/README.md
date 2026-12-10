<div align="center">

# @three-ws/portal

**Turn any website into a walkable 3D world.**

Paste an address; get a place. Every section becomes a building sized by what it
says, every link becomes a door you can step through, every image becomes a
billboard, every code block becomes a monolith. Walk it in the browser, download
it as a `.glb`, embed it in your own page, or hand it to an agent over MCP.

[Quick start](#quick-start) · [How a page becomes a place](#how-a-page-becomes-a-place) · [API](#api) · [CLI](#cli) · [MCP](#mcp) · [Manners](#manners)

</div>

---

`@three-ws/portal` is a JavaScript package, command line tool and MCP server that turns any public web page into a walkable 3D world. It is for developers who want to embed a site as a place, export it as a `.glb`, or give an AI agent a spatial summary of a page instead of a wall of text.

## Why

Every tool that "visualizes a website" draws a node graph. A graph tells you a
site has 40 pages; it does not tell you which section carries the weight, where
the dead ends are, or what it feels like to arrive. A **place** does, because
size, distance and direction are things people read without being taught.

Portal turns the page you already have into that place, deterministically, with
no model in the loop: the same URL always builds the same city, so a link you
share opens the world you walked.

## Quick start

```bash
npm install @three-ws/portal
```

The CLI and the MCP server need Node `^22.20.0 || >=24.5.0` (the `engines` field in `package.json`). The client functions only need a global `fetch`, so they also run in a browser.

```js
import { fetchWorld, describeWorld } from '@three-ws/portal';

const { world } = await fetchWorld('example.com');
console.log(describeWorld(world));
// { host: 'example.com', sections: 2, doors: 1, tallest: { name: 'Example Domain', … } }
```

Put a live, walkable world on your own page:

```js
import { mountPortal } from '@three-ws/portal';

mountPortal(document.querySelector('#stage'), { url: 'example.com', height: 560 });
```

Or without any JavaScript at all:

```html
<iframe
	src="https://three.ws/portal?url=example.com&embed=1"
	width="100%" height="520" style="border:0;border-radius:14px"
	loading="lazy" title="Walk example.com in 3D"></iframe>
```

No key, no account, no wallet. `fetchWorld` reads the public three.ws Portal API,
which fetches the page once and caches the result for an hour.

## How a page becomes a place

The mapping is fixed, documented, and testable, which is what makes a world
predictable enough to share:

| On the page | In the world |
| --- | --- |
| The page itself | A plaza with an obelisk carrying the title |
| Each `h1`/`h2`/`h3` section | A district with one building |
| How many words a section has | The building's height, on a log scale |
| How many blocks it holds | The building's footprint |
| Each link | A door on the building's wall. Same-site doors rebuild the world where they point; outside links open the page |
| Each image | A billboard beside the building, showing the real image |
| Each code block | A monolith: a tall, dark, emissive slab |
| `theme-color`, or the host name | The palette, so a site looks like itself |

Layout is a pure function with a seeded PRNG. Call it yourself on any outline:

```js
import { buildWorld, collidersFor } from '@three-ws/portal/layout';

const world = buildWorld(outline);       // no network, no DOM, no three.js
const solids = collidersFor(world);      // circles, for your own player controller
```

## API

| Export | What it does |
| --- | --- |
| `fetchWorld(url, opts?)` | Build (or read from cache) `{ world, outline, cached, stale }` |
| `fetchOutline(url, opts?)` | The structural read only: headings, weights, links, images |
| `fetchWorldGlb(url, opts?)` | The world as a glTF binary (`ArrayBuffer`) |
| `mountPortal(el, { url, height? })` | Mount a live walkable world into an element |
| `embedSnippet(url, opts?)` | The same thing as an HTML string |
| `describeWorld(world)` | A compact summary: districts, doors, tallest section |
| `buildWorld(outline, opts?)` | The pure layout function |
| `collidersFor(world)` | Collision circles for the solids in a world |
| `paletteFor(outline)` | The deterministic palette for a site |
| `PortalError` | Every failure, carrying the API's own `code` |

`opts` accepts `endpoint` (default `https://three.ws/api/portal`), `fetch` (bring
your own), and `signal`.

Errors are typed rather than thrown as strings:

```js
import { fetchWorld, PortalError } from '@three-ws/portal';

try {
	await fetchWorld('example.com/private');
} catch (err) {
	if (err instanceof PortalError && err.code === 'robots_disallowed') {
		console.log('That site asks crawlers to stay out, so Portal does.');
	}
}
```

Codes you can branch on: `invalid_url`, `robots_disallowed`, `blocked_host`,
`not_html`, `no_structure`, `too_large`, `unreachable`, `upstream_status`,
`rate_limited`, and `build_failed` (HTTP 502, returned when the build fails for a reason that is not one of the above).

## CLI

```bash
npx @three-ws/portal three.ws                    # the world, summarized
npx @three-ws/portal three.ws --glb site.glb     # save it as a 3D file
npx @three-ws/portal three.ws --json world.json  # save the world document
npx @three-ws/portal three.ws --open             # print the walkable link
```

```
  three.ws
  24 districts · 1563 words · 42 doors (38 internal) · 2 billboards · 0 code monoliths

  ███████████···········    109w  Your 3D agent. In your room.
  █████████·············     66w  Your agents don't just talk. They trade.
  █████·················     20w  One tag. Any site.
```

Pass `--endpoint <url>` to use another Portal API (the default is `https://three.ws/api/portal`). The CLI exits with status 2 and prints `code: message` when the API returns a `PortalError`.

## MCP

An agent that fetches a page gets a wall of text. Over MCP it can ask for the
page's *shape* instead.

```bash
claude mcp add portal -- npx -y @three-ws/portal portal-mcp
```

| Tool | Returns |
| --- | --- |
| `walk_site` | The world: districts, doors (with targets), billboards, plus a walkable link and a GLB URL |
| `site_shape` | The heading spine with the weight of each section. The cheap read |

Both accept any public URL and honour the same manners as the API. Set `PORTAL_API` (and optionally `PORTAL_PAGE`) in the server's environment to point it at another deployment instead of `https://three.ws/api/portal`.

## Manners

Portal is a crawler that runs on a person's request, and behaves like one:

- **It identifies itself** as `ThreeWSPortalBot/1.0 (+https://three.ws/portal)`.
- **It reads robots.txt first** and honours a `Disallow` for that token with a
  clean `robots_disallowed` error. Rules are matched per RFC 9309: most specific
  user-agent group, longest matching rule, `Allow` wins a tie.
- **It reads a page once.** Worlds are cached for an hour fleet-wide, so a link
  shared with a thousand people is one request to the origin.
- **It is bounded**: 3 MB of HTML, a 12 second deadline, and an SSRF guard that
  re-resolves the host, refuses private address ranges, and pins the socket to
  the address it validated.

## FAQ

### Does it need an API key, an account or a wallet?

No. `fetchWorld` and the other client functions call the public three.ws Portal API, which is open to cross-origin requests and takes no credentials. The layout function in `@three-ws/portal/layout` does not touch the network at all.

### Which websites can it read?

Any public `http` or `https` page that returns HTML with headings or text and whose `robots.txt` does not disallow the `ThreeWSPortalBot` token. A site that forbids it returns `robots_disallowed`, a host that resolves to a private address returns `blocked_host`, and a page that is not HTML or has no structure returns `not_html` or `no_structure`. Pages over 3 MB of HTML or slower than 12 seconds fail with `too_large` or `unreachable`.

### Does the same URL always give the same world?

Yes. The layout is a pure function of the page outline with a seeded random generator, with no model involved. The API also caches each world for an hour, and `cached` and `stale` in the result tell you whether you received a cached copy.

### How do I get the world as a 3D file?

Call `fetchWorldGlb(url)` to get a glTF binary as an `ArrayBuffer`, or run `npx @three-ws/portal example.com --glb site.glb`. The file can be opened in any glTF viewer or 3D tool.

### How do I add it to Claude Code or another MCP client?

Run `claude mcp add portal -- npx -y @three-ws/portal portal-mcp`. Other clients need the same command in their `mcpServers` config. The server exposes two tools, `walk_site` (the full world plus a walkable link and a GLB URL) and `site_shape` (only the heading outline with section weights).

### What does `mountPortal` actually load?

It adds an iframe that points at the hosted three.ws Portal page with `embed=1`, rather than bundling a renderer. That keeps the viewer current, but it means the embedded page loads from three.ws and not from your own origin. `embedSnippet(url)` returns the same iframe as an HTML string.

### What is the difference between `walk_site` and `site_shape`?

`walk_site` builds the whole world: districts, doors with their targets, billboards and monoliths, a walkable link and a GLB download URL. `site_shape` returns only the heading outline with the word, paragraph, code block, link and image counts of each section, and is the cheaper call when you only want to compare or skim pages.

## License

Apache-2.0. Built by [three.ws](https://three.ws).
