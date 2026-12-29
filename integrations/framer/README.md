# three.ws Agent (Framer code component)

A Framer code component that embeds [`<agent-3d>`](https://three.ws/docs/web-component): a live, animated
3D AI agent in one script tag. No build step beyond Framer's own canvas bundler.

## Layout

| File | Role |
|---|---|
| [`src/pinned-release.ts`](src/pinned-release.ts) | The `<agent-3d>` version, CDN URL and SRI hash this component ships against. |
| [`src/Agent3DView.tsx`](src/Agent3DView.tsx) | The actual rendering logic: loads the pinned CDN script once per page, mounts `<agent-3d>`, and drives its attributes from props. Deliberately has no `"framer"` import, so it can be rendered and tested with plain React outside Framer's canvas. |
| [`src/Agent3D.tsx`](src/Agent3D.tsx) | The Framer-specific wrapper: `addPropertyControls()` over `Agent3DView`, exposing On-chain URI, Agent ID, Chain ID, Model URL, Background, Framing, Poster and Autoplay in the Properties panel. |

## Why split the component in two

The `framer` npm package (the one that exports `addPropertyControls`/`ControlType`) ships types
only; its import only resolves inside Framer's own canvas bundler, never in Node, Vite, or
Playwright. Splitting the real rendering logic into `Agent3DView.tsx` (no `"framer"` import) means
that logic can be typechecked and rendered in a real browser outside Framer, while `Agent3D.tsx`
stays a thin wrapper that only Framer ever has to resolve.

## SRI pin

`src/pinned-release.ts` pins one immutable `<agent-3d>` release: its version, URL and Subresource Integrity
hash. The browser refuses a file that does not match the hash. To move to a newer release, change all three
values together.

## Testing

```bash
cd integrations/framer
npm install
npm run typecheck   # tsc against the real "framer" types
npm run harness     # opens the component at http://localhost:3171/harness/index.html
```

The harness mounts the real `Agent3DView` with plain `ReactDOM`. It loads the pinned release from three.ws and
a real avatar GLB.

## Using it in Framer

1. Open a Framer project, open the code file panel (or a Code Component file), and paste in
   `src/pinned-release.ts`, `src/Agent3DView.tsx`, and `src/Agent3D.tsx` (in that order, as three
   files of those names).
2. Drag the "three.ws Agent" component onto the canvas. Set an On-chain URI (`agent://base/42`),
   an Agent ID, or a Model URL in the Properties panel.
3. Pick a Background and Framing, and optionally a Poster image and Autoplay.

No three.ws account or API key is required to render a public agent or a bare model URL.
