# @three-ws/agent-ui

## Unreleased

- The `three` peer range is now `>=0.179.0`. The render loop uses `THREE.Timer`, which older releases do not export, so `createAgentUI()` threw on them.
- `npm install`, `npm run build` and `npm test` work from this folder alone.

## 0.2.0

Packaging and documentation release — no API or behavior changes; the public surface is identical to `0.1.0`.

- Completed npm metadata (`homepage`, `repository`, `bugs`, `keywords`, `engines`).
- Rewrote the README with a quick start and API reference.

## 0.1.0

Initial release.

- `createAgentUI()` — orthographic overlay canvas, GLB avatar, JSON clip loader, animation mixer with crossfade.
- Behaviors: `play`, `moveTo`, `lookAt`, `walkTo`, `standOn`, `fallOnto`, `runOff`, `interceptNavigation`.
- FX: dust splash, impact pulse, proximity shadow, mouse parallax.
- Caret tracking helper for input typing.
- Declarative scanner: wires `data-agent-action` attributes on elements (`stand-on`, `track-typing`, `privacy-mode`, `navigate-on-click`, `react-on-click`).
