<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/avatar-mcp</h1>

<p align="center"><strong>An MCP server that drops a live, rotatable 3D avatar into any chat — interactive in the conversation, embeddable anywhere. Free, no API key.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/avatar-mcp"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/avatar-mcp?logo=npm&color=cb3837"></a>
  <a href="https://www.npmjs.com/package/@three-ws/avatar-mcp"><img alt="downloads" src="https://img.shields.io/npm/dm/@three-ws/avatar-mcp?color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/avatar-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/avatar-mcp?color=339933&logo=node.js">
  <a href="https://modelcontextprotocol.io"><img alt="mcp" src="https://img.shields.io/badge/Model%20Context%20Protocol-✓-9945FF"></a>
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas%2Fthreews--avatar-blue"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#setup">Setup</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#tools">Tools</a> ·
  <a href="#requirements">Requirements</a> ·
  <a href="https://three.ws">three.ws</a>
</p>

---

`@three-ws/avatar-mcp` is a Model Context Protocol (MCP) server that lets an AI client render a three.ws 3D avatar inline, hand back an embeddable iframe, or look up avatar metadata. It is for developers and users of Claude Desktop, Claude Code, Cursor and other MCP hosts who want a live avatar in a conversation or on a web page.

> A thin, zero-config, **read-only** [Model Context Protocol](https://modelcontextprotocol.io) server that brings three.ws 3D avatars into any MCP client — Claude Desktop, Claude Code, Cursor, or any other host. Render a live, rotatable avatar inline, get a paste-anywhere embed iframe, or fetch avatar metadata. Every tool reads live from the real three.ws endpoints — no mock data. Public and unlisted avatars need **no API key**. Registry name: `io.github.nirholas/threews-avatar`. Built by [three.ws](https://three.ws).

Need wallets, voice, generation, or pump.fun powers? See the sibling package [`@three-ws/avatar-agent`](https://www.npmjs.com/package/@three-ws/avatar-agent), a full 3D AI agent in a box.

## Install

```bash
npm install @three-ws/avatar-mcp
```

Run it directly with `npx` (no install needed) or install globally for the `avatar-mcp` CLI:

```bash
npx -y @three-ws/avatar-mcp           # MCP stdio server
npm install -g @three-ws/avatar-mcp   # exposes `avatar-mcp`
```

## Setup

**Claude Code**, one line:

```bash
claude mcp add threews-avatar -- npx -y @three-ws/avatar-mcp
```

**Claude Desktop / Cursor** (JSON config):

```json
{
	"mcpServers": {
		"threews-avatar": {
			"command": "npx",
			"args": ["-y", "@three-ws/avatar-mcp"]
		}
	}
}
```

No environment variables are required. To read avatars from a different host (e.g. a preview deployment), set `THREEWS_BASE_URL`. Restart your client after editing the config.

Inspect the tool surface in a GUI:

```bash
npx -y @modelcontextprotocol/inspector npx -y @three-ws/avatar-mcp
```

## Quick start

Once connected, ask your client in plain language:

> Render avatar bf58f7fc-64b3-4a92-8c27-dd472fc04b58 in the chat, dark background, auto-rotating.

(That UUID is a real public avatar. Any avatar's id is the last path segment of
its three.ws URL, and `GET https://three.ws/api/avatars/public` lists more. A
`@handle` works too, for any three.ws user who has published a public avatar.)

`render_avatar` returns three things so it looks great in every client:

1. a **preview image** that renders inline everywhere,
2. an **interactive `text/html` resource** — a real `<model-viewer>` you can orbit and zoom, for hosts that render HTML resources, and
3. the **embed URL + iframe** to drop the live avatar into any page.

## Tools

All three tools are free, read-only, and annotated (`readOnlyHint`, `idempotentHint`, `openWorldHint`) so hosts can run them without confirmation prompts. There is no x402 charge. Identify an avatar by **`id`** (UUID), **`handle`** (a three.ws username, with or without the `@`, that has a public avatar), or a raw **`model`** GLB URL.

| Tool                | Selectors                 | What it does                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `render_avatar`     | `id` · `handle` · `model` | Renders the avatar inline. On [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview)-capable hosts it shows a **live, rotatable 3D model right in the chat**; other clients get a preview image + embed URL. Params: `background` (`transparent`/`dark`/`light`), `scene` (`portrait`/`headshot`/`upper-body`/`full-body`), `auto_rotate`, `height` (160–1080). |
| `avatar_embed_code` | `id` · `handle` · `model` | Returns a ready-to-paste `<iframe>` that embeds the live avatar anywhere — as easy as a YouTube embed. Params: `background`, `width` (CSS), `height` (160–1080), `idle` (loop the idle animation), `overlay` (chrome-free mode for OBS/overlays).                                                                                                                             |
| `get_avatar`        | `id` · `handle`           | Fetches avatar metadata: `name`, GLB `model_url`, owner, visibility.                                                                                                                                                                                                                                                                                                          |

### Interactive 3D in the chat — the differentiator

`render_avatar` is an [MCP App](https://modelcontextprotocol.io/extensions/apps/overview) (SEP-1865): it declares a `ui://` resource that supporting hosts render in a sandboxed iframe — a real, orbit-and-zoom `<model-viewer>`, not a static image. The avatar is live in the conversation: rotate it, zoom it, watch it idle, without leaving the chat. Hosts without MCP Apps support still get a rendered preview image and a one-tap live embed, so the tool degrades gracefully everywhere.

### Example calls

```jsonc
// render_avatar — live, rotatable avatar in chat
{ "id": "bf58f7fc-64b3-4a92-8c27-dd472fc04b58", "background": "dark", "auto_rotate": true }

// avatar_embed_code — paste into any website
{ "id": "bf58f7fc-64b3-4a92-8c27-dd472fc04b58", "height": 560 }

// get_avatar: metadata, by @handle instead of id
{ "handle": "@your-handle" }
```

`get_avatar` on that id returns, live:

```json
{
	"id": "bf58f7fc-64b3-4a92-8c27-dd472fc04b58",
	"name": "Jade",
	"slug": "jade-fe1a51",
	"model_url": "https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/u/299bdfa7-d848-4865-bdb1-0db23fc3b431/jade-fe1a51.glb",
	"thumbnail": null,
	"visibility": "public"
}
```

Every tool also advertises an `outputSchema` describing its `structuredContent`, so typed clients can consume results without re-parsing the text blocks.

## Prompts

| Prompt            | Arguments                       | What it does                                                                                                                                              |
| ----------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `showcase-avatar` | `avatar` — id (UUID) or @handle | One-step showcase: renders the live, rotatable avatar inline **and** produces the embed iframe, ending with a copy-paste summary (name, viewer URL, embed URL, `<iframe>` snippet). |

## How it works

Each selector maps to a real three.ws endpoint. Raw `model` URLs must be `https://` (or `http://localhost` for dev); other schemes are rejected.

| Selector / asset | Endpoint                                            |
| ---------------- | --------------------------------------------------- |
| `id`             | `GET https://three.ws/api/avatars/:id`              |
| `handle`         | `GET https://three.ws/api/users/:handle/avatar`     |
| preview image    | `GET https://three.ws/api/avatar/render?avatar=:id` |
| live embed       | `https://three.ws/avatar-embed.html?...`            |
| viewer           | `https://three.ws/viewer?src=:glb`                  |

## Requirements

- **Node** `^22.20.0 || >=24.5.0` (the `engines` field in `package.json`).
- **No credentials.** Public and unlisted avatars need no API key.

| Variable             | Required | Notes                                                       |
| -------------------- | -------- | ----------------------------------------------------------- |
| `THREEWS_BASE_URL`   | Optional | three.ws host to read from. Defaults to `https://three.ws`. |
| `THREEWS_TIMEOUT_MS` | Optional | Per-request network timeout. Defaults to `30000`.           |

## FAQ

### How do I add the avatar MCP server to Claude Code, Claude Desktop or Cursor?

For Claude Code run `claude mcp add threews-avatar -- npx -y @three-ws/avatar-mcp`. For Claude Desktop or Cursor add a `threews-avatar` entry to `mcpServers` with `command: "npx"` and `args: ["-y", "@three-ws/avatar-mcp"]`, then restart the client. The server speaks MCP over stdio and needs no environment variables.

### Does it need an API key or a three.ws account?

No. Public and unlisted avatars are read from three.ws endpoints without credentials, and none of the three tools charge anything. A private avatar returns an error saying it has no public model.

### How do I show an avatar by id, by @handle or from my own GLB file?

Pass exactly one selector to `render_avatar` or `avatar_embed_code`: `id` (the avatar UUID), `handle` (a username that has a public avatar, with or without the `@`), or `model` (a direct `https://` GLB URL, or `http://localhost` for development). `get_avatar` accepts only `id` or `handle`. Any other URL scheme is rejected.

### Will the avatar be interactive in my client, or only an image?

`render_avatar` is an MCP App, so hosts that support MCP Apps show a live model you can orbit and zoom inside the chat. Other hosts receive a preview image plus the embed URL and iframe. The preview image needs an avatar `id` or `handle`, because the server-side render works from the avatar record, so a raw `model` URL returns the interactive view and embed but no PNG.

### How do I put the avatar on my own website?

Call `avatar_embed_code` and paste the returned `<iframe>`, which points at the three.ws `avatar-embed.html` page. You can set `background`, `width`, `height`, `idle` (loop the idle animation) and `overlay` (chrome-free mode for streaming overlays).

### How is this different from `@three-ws/avatar-agent`?

This package is read-only and only displays avatars: three tools and one prompt (`showcase-avatar`), no key and no spending. The sibling `@three-ws/avatar-agent` is the full 3D AI agent with a wallet and voice.

### Can I point it at a preview or self-hosted three.ws deployment?

Yes. Set `THREEWS_BASE_URL` to the host to read from (the default is `https://three.ws`). `THREEWS_TIMEOUT_MS` changes the per-request timeout from the default of 30000 milliseconds.

## Links

- Homepage: https://three.ws
- Sibling package: [`@three-ws/avatar-agent`](https://www.npmjs.com/package/@three-ws/avatar-agent) — full 3D AI agent (wallet, voice, pump.fun)
- Changelog: https://three.ws/changelog
- Issues: https://github.com/nirholas/three.ws/issues
- License: Apache-2.0, see [LICENSE](./LICENSE)

---

<p align="center">
  <sub>
    Part of the <a href="https://three.ws">three.ws</a> SDK suite — 3D AI agents, on-chain identity, and agent payments.<br/>
    <a href="https://three.ws">Website</a> · <a href="https://three.ws/changelog">Changelog</a> · <a href="https://github.com/nirholas/three.ws">GitHub</a>
  </sub>
</p>
