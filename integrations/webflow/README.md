# three.ws Agent (Webflow Code Component)

A Webflow [Code Component](https://developers.webflow.com/designer/docs/code-components) that
embeds [`<agent-3d>`](https://three.ws/docs/web-component): a live, animated 3D AI agent in one script
tag.

## Layout

| File | Role |
|---|---|
| [`webflow.json`](webflow.json) | The devlink library manifest (`library.id`, `library.name`, `library.description`). Components are auto-discovered by the CLI's default glob (`**/*.webflow.tsx`); no explicit file list needed. |
| [`src/pinned-release.ts`](src/pinned-release.ts) | The `<agent-3d>` version, CDN URL and SRI hash this component ships against. |
| [`src/Agent3DView.tsx`](src/Agent3DView.tsx) | The actual rendering logic: loads the pinned CDN script once per page, mounts `<agent-3d>`, and drives its attributes from props. Deliberately has no `"@webflow/react"` import, so it can be rendered and tested with plain React outside Webflow's runtime. |
| [`src/Agent3D.webflow.tsx`](src/Agent3D.webflow.tsx) | The Webflow-specific wrapper: `declareComponent()` over `Agent3DView`, with `props.Text`/`props.Variant`/`props.Image`/`props.Boolean` for On-chain URI, Agent ID, Chain ID, Model URL, Background, Framing, Poster and Autoplay. |

## Why split the component in two

`@webflow/react`'s `declareComponent` and `@webflow/data-types`'s `props` only resolve inside
Webflow's own devlink bundler/runtime. Splitting the real rendering logic into
`Agent3DView.tsx` (no Webflow import) means that logic can be typechecked and rendered in a real
browser outside Webflow, while `Agent3D.webflow.tsx` stays a thin wrapper that only Webflow's
bundler ever has to resolve.

## SRI pin

`src/pinned-release.ts` pins one immutable `<agent-3d>` release: its version, URL and Subresource Integrity
hash. The browser refuses a file that does not match the hash. To move to a newer release, change all three
values together.

## Testing

No Webflow account is needed to verify this component locally. `devlink bundle` is the real,
official Webflow CLI command for compiling a Code Components library for local development; it
reads `webflow.json`, discovers `src/Agent3D.webflow.tsx`, and bundles it with the real
`@webflow/react`/`@webflow/data-types` packages:

```bash
cd integrations/webflow
npm install
npm run typecheck
npm run bundle      # webflow devlink bundle, writes dist/
npm run harness     # opens the component at http://localhost:3172/harness/index.html
```

The harness mounts the real `Agent3DView` with plain `ReactDOM`. It loads the pinned release from three.ws and
a real avatar GLB.

## Using it in Webflow

1. Run `npx webflow auth login` from
   `integrations/webflow/`, then `npx webflow devlink import` to publish this library into a
   Webflow Workspace.
2. In the Webflow Designer, drag the "three.ws Agent" component from the Components panel onto
   the canvas. Set an On-chain URI (`agent://base/42`), an Agent ID, or a Model URL.
3. Pick a Background and Framing, and optionally a Poster image and Autoplay.

No three.ws account or API key is required to render a public agent or a bare model URL.
