# Architecture Overview

three.ws is the platform you see at [three.ws](https://three.ws): 3D avatars with AI brains that you can chat with, embed on any site, and register on-chain. This page is the engineering map of how that is built. If you just want to use the product, start with [How three.ws works](./how-it-works.md) instead.

This document describes how three.ws is put together, how data moves through it, and where the seams are if you want to extend it or integrate it with another stack. It assumes familiarity with modern JavaScript, WebGL/three.js at a high level, and the basics of EVM blockchains and content-addressed storage.

three.ws is simultaneously a glTF viewer, an LLM-driven character runtime, an on-chain identity layer, and a distributable web component. These concerns are split into four layers that communicate through a single event bus rather than direct method calls. Most of the interesting design decisions live at the seams.

Module names below are relative to [`packages/agent-3d/src`](../packages/agent-3d/src). `agent-identity.js`, `agent-skills.js`, `auth/`, `wallet/` and `widget-types.js` belong to the three.ws website and are not in this repository.

---

## 1. The four-layer architecture

Picture four horizontal strata. Each layer can run on its own — the viewer is a useful glTF inspector with no agent, the agent runtime works against any three.js scene, identity is an optional opt-in, and the embed layer wraps everything so it can be dropped onto any page.

### Layer 1 — Viewer (rendering)

The bottom layer is pure three.js. It knows nothing about agents, manifests, or wallets.

- **WebGLRenderer** with antialiasing, configured for the host's `devicePixelRatio`. Rendering is invalidated on demand (`viewer.invalidate()`) rather than via an unconditional rAF loop, so idle agents don't burn battery.
- **GLTFLoader** with **DRACOLoader**, **KTX2Loader**, and **MeshoptDecoder** wired in. Decoders load from the origin that serves the bundle, and fall back to `unpkg.com/three@<rev>/examples/jsm/libs/...`, version-pinned to the bundled three.js.
- **OrbitControls**, automatically disabled when an embedded glTF camera is selected.
- **AnimationMixer** for clip playback, with a per-clip action-state map for the GUI.
- **dat.gui** panel for material/texture inspection, environments, exposure, tone mapping, morph targets, animations, and embedded cameras. Folders for animations, morph targets, and cameras are rebuilt on every load.
- **Stats panel**, helpers (grid, axes, wireframe, skeleton), screenshot capture.
- **Multi-file resolution** via `LoadingManager.setURLModifier()` that intercepts every relative URL inside a glTF and serves matching dropped files as blob URLs — drag-and-drop `scene.gltf + scene.bin + textures/...` resolves locally with no server round-trip.

Extension points the agent layer hooks into: `viewer._afterAnimateHooks` (per-frame callbacks for emotion decay and tweens), `viewer.invalidate()`, `viewer.content` / `scene` / `mixer`, and `viewer.animationManager` for external clip lazy-loading.

### Layer 2 — Agent runtime

This is the layer that turns a static GLB into a presence. It's structured as a handful of cooperating modules that communicate through one event bus.

- **`agent-protocol.js`** — the central `EventTarget` bus. Every action is a `CustomEvent`. Keeps a 200-action ring buffer for debugging (`protocol.history`).
- **`agent-avatar.js`** — the **Empathy Layer**. Translates bus events into a continuous emotion blend (neutral, concern, celebration, patience, curiosity, empathy). Each emotion has its own decay rate (celebration half-life ~4s, patience ~20s) and drives morph targets, head tilt, and gaze.
- **`runtime/index.js`** — the **LLM tool-loop engine**. Holds conversation history, builds the system prompt from manifest instructions + memory + skill descriptions, calls the provider, dispatches tool calls, feeds results back. Capped at `MAX_TOOL_ITERATIONS = 8`.
- **`runtime/scene.js`** — the **SceneController**. The single bridge between agent intent and three.js reality: `playClipByName`, `playAnimationByHint`, `lookAt`, `setExpression`, `loadGLB`, `loadClip`, `moveTo`. `<agent-stage>` can scope operations to a sub-group via `setGroup()`.
- **`runtime/tools.js`**: built-in tool defs (`wave`, `lookAt`, `play_clip`, `gesture`, `setExpression`, `speak`, `remember`, `see_screen`) and stage-scoped tools (`observe_agents`, `say_to_agent`). Each is a JSON schema + an async handler `(args, ctx)`. On an `<agent-stage>`, every agent's `speak` goes through a per-stage speaking queue (`stage-speech-queue.js`: user lines beat broadcast cues beat ambient chatter) so agents take turns instead of talking over each other.
- **`runtime/speech.js`** — TTS (Web Speech API or ElevenLabs) and STT (browser `SpeechRecognition`). STT silently no-ops where unavailable.
- **`agent-skills.js`** + **`skills/`** — the skill registry. Skills are dynamically loaded bundles (`SKILL.md`, `tools.json`, `handlers.js`). Trust modes (`any` / `owned-only` / `whitelist`) gate installation.
- **`agent-memory.js`** + **`memory/`** — a four-type store (`user`, `feedback`, `project`, `reference`). The file-based variant writes frontmatter `.md` files, an auto-generated `MEMORY.md` index, and an append-only `timeline.jsonl`.

### Layer 3 — Identity & persistence

This layer is what keeps an agent's existence durable across sessions, devices, and embed hosts.

- **`agent-identity.js`** — the **passport + diary**. Stores the agent's stable id, owner address, and an action history. Backed by `localStorage` for the local cache and `/api/agents/:id` for the canonical record. Listens on the protocol bus for `speak`, `remember`, `sign`, `skill-done`, `validate`, `load-end` and POSTs them to the backend fire-and-forget.
- **`memory/`**: five built-in modes: `local` (browser `localStorage`), `remote` (synced to `/api/agent-memory`), `ipfs` (loaded from a pinned bundle), `encrypted-ipfs` (AES-GCM-256 with a wallet-derived key, pinned via `/api/agents/:id/memory/pin`), or `none` (stateless). Custom backends can also be registered. Mode is declared on the manifest.
- **`erc8004/`** — the **on-chain identity** layer. Contains:
  - `IdentityRegistry` — mints an agent token whose `tokenURI` points at the manifest CID
  - `ReputationRegistry` — accepts signed feedback per agent
  - `ValidationRegistry` — stores hashes of validation reports (so anyone can verify a glTF was validated)
  - ABIs and per-chain deployment addresses live in `erc8004/abi.js`. Connection helpers, `registerAgent()`, and `pinToIPFS()` live alongside.
- **`auth/` + `wallet/`** — wallet auth via SIWE, Privy OAuth, and session cookies. SIWE proves wallet ownership without passwords; Privy provides email/social → embedded wallet onboarding.

### Layer 4 — Embed & distribution

The top layer is what lets an agent live somewhere other than the canonical app.

- **`element.js`** — the `<agent-3d>` custom web component. Lazy-boots via `IntersectionObserver` (unless `eager`), enforces an origin allowlist for embeds, and exposes attributes for body, brain, agent-id, manifest URL, mode (`inline` / `floating` / `section` / `fullscreen`), and more.
- **`widget-types.js`**: ten widget variants (Turntable Showcase, Animation Gallery, Talking Agent, ERC-8004 Passport, Hotspot Tour, Pump.fun Live Feed, Smart Money Feed, Live Trades Canvas, Bonding Curve, Walking Avatar) that share the underlying element but ship as separate ergonomic wrappers.
- **`lib.js`** — the CDN entry. Imports the element, registers it, and re-exports the public surface.

---

## 2. The event bus (`agent-protocol.js`)

Every meaningful action in the agent runtime is a `CustomEvent` dispatched on a singleton `protocol` instance. This is the load-bearing design choice in the codebase.

The full vocabulary is small and stable:

| Type            | Payload                                                        | Notes                                |
| --------------- | -------------------------------------------------------------- | ------------------------------------ |
| `speak`         | `{ text, sentiment }` (-1..1)                                  | spoken output                        |
| `think`         | `{ thought }`                                                  | internal monologue                   |
| `gesture`       | `{ name, duration }`                                           | named one-shot body gesture          |
| `emote`         | `{ trigger, weight }`                                          | direct emotion injection             |
| `look-at`       | `{ target: 'user' \| 'camera' \| 'center' }`                   | gaze target                          |
| `perform-skill` | `{ skill, args, animationHint }`                               | a skill is starting                  |
| `skill-done`    | `{ skill, result: { success, output, sentiment, data } }`      | a skill finished                     |
| `skill-error`   | `{ skill, error }`                                             | a skill threw                        |
| `remember`      | `{ type, content, ... }`                                       | a memory was stored                  |
| `sign`          | `{ message, address }`                                         | wallet signature                     |
| `load-start` / `load-end` | `{ uri, error? }`                                    | model/asset lifecycle                |
| `validate`      | `{ errors, warnings }`                                         | validator outcome                    |
| `presence`      | `{ state }`                                                    | online/idle                          |

Listeners subscribe via `protocol.on(type, handler)` or `protocol.on('*', handler)` to monitor everything. The avatar listens for `speak`, `skill-done`, `skill-error`, `validate`, and `load-*` to pick the right emotion to blend in. The identity layer listens for the same set and persists them as a diary. The chat UI listens for `speak` to render bubbles. Memory listens for `remember`. None of these modules know about each other.

Why this matters in practice:

- **Hot-swap.** You can replace the avatar with a 2D sprite, the runtime with a different LLM, or the memory with a vector store, and as long as they speak the same protocol, nothing else changes.
- **Testability.** Snapshotting `protocol.history` after a turn is enough to assert the agent did what was expected.
- **Embed isolation.** When the element runs inside a sandboxed iframe, the bus is local to that iframe. The host page sees a curated subset via `postMessage` (see `embed-action-bridge.js`).

`protocol.emit()` is rate limited per event type (for example 5 `speak` or 10 `perform-skill` events in 100 ms). Events past the limit are dropped for one second with a console warning. Handlers should still be cheap.

---

## 3. The LLM tool-loop

The runtime ([runtime/index.js](../packages/agent-3d/src/runtime/index.js)) is the agent's brain. The loop is straightforward but worth tracing once.

1. A user message arrives — either typed text or an STT transcript from `runtime.listen()`.
2. The runtime appends `{ role: 'user', content: text }` to its message history and notes it in memory.
3. It calls `provider.complete({ system, messages, tools })`. The provider is either `AnthropicProvider` (Claude, or another model through a proxy) or `NullProvider` (no model: skills drive the agent).
4. If the response contains no tool calls, the loop exits. The text becomes the agent's reply.
5. If there are tool calls, each is dispatched. Skill-provided tools take priority over built-ins (so a skill can intentionally shadow `wave` with its own variant). Each handler runs in a context object exposing `{ viewer, memory, llm, speak, listen, fetch, loadGLB, loadClip, loadJSON, call, stage, stageAgentId, speechPriority, agentId, apiOrigin }`.
6. Tool results — shaped `{ ok: true, ... }` or `{ ok: false, error }` — are fed back as a tool-result message and the loop iterates.
7. The loop is bounded at `MAX_TOOL_ITERATIONS = 8`.
8. If `voice: true` was passed to `send()`, the final text is read aloud by the TTS engine.

Throughout, the runtime dispatches events on its own `EventTarget` (`brain:message`, `brain:thinking`, `skill:tool-called`, `voice:speech-start`, `voice:transcript`) so the chat UI can stream incremental updates. These are runtime-local — they're separate from the global `protocol` bus, which fires only when a tool actually does something visible (e.g. `speak` or `remember`).

---

## 4. Agent manifest

The manifest is a JSON document that fully describes an embodied agent. It's intentionally Claude-shaped — `instructions.md`, `SKILL.md`, `MEMORY.md` are first-class files. A typical manifest looks like:

```jsonc
{
  "spec": "agent-manifest/0.2",
  "id": {
    "chain": "base",
    "registry": "0x...",
    "agentId": "1234",
    "owner": "0x..."
  },
  "name": "Coach Leo",
  "description": "A football coach who reviews your form.",
  "image": "ipfs://Qm.../poster.webp",
  "body": {
    "uri": "ipfs://Qm.../body.glb",
    "format": "gltf-binary",
    "rig": "mixamo",
    "boundingBoxHeight": 1.78
  },
  "brain": {
    "provider": "anthropic",
    "model": "claude-opus-4-7",
    "instructions": "instructions.md",
    "temperature": 0.7
  },
  "voice": { "tts": { "provider": "browser" }, "stt": { "provider": "browser" } },
  "skills": [{ "uri": "ipfs://Qm.../skills/wave/" }],
  "memory": { "mode": "local" },
  "personality": { "tone": "warm, direct", "domain": "football coaching" }
}
```

Key fields:

- **`name`, `description`, `creator`** — display metadata.
- **`body.uri`**: GLB / glTF / VRM URL. Resolution is deliberately polymorphic: `agent://chain/id` (resolved on-chain), `ipfs://CID/path`, `ar://TXID`, or plain `https://`. The resolver in `ipfs.js` walks gateway fallbacks (ipfs.filebase.io → 4everland.io → gateway.pinata.cloud) so a single broken gateway never breaks an embed.
- **`skills[]`** — pointers to skill bundles. Each skill is loaded and validated by the registry. Trust mode determines whether unsigned/foreign skills are allowed.
- **`memory.mode`**: `local`, `remote`, `ipfs`, `encrypted-ipfs`, or `none`.
- **`id.chain` / `id.registry`** — pin this manifest to an on-chain agent id.
- **`personality`** — flavor: tone, domain, and any extra system-prompt fragments.

`manifest.js` exposes `loadManifest(source)` and `normalize(json)`. `normalize()` will adapt either a full `agent-manifest/0.2` document or a bare ERC-8004 registration JSON into the shape the runtime expects, so registrations with minimal metadata still work.

---

## 5. Web component lifecycle

Booting `<agent-3d>` is a careful sequence — the goal is to never load a 50MB GLB on a page until the user has actually scrolled to it.

1. **Connect.** The element is added to the DOM. `connectedCallback` registers an `IntersectionObserver` (skipped if `eager` is set).
2. **Visibility.** When the element scrolls into view, the observer fires and triggers boot.
3. **Manifest load.** If `agent-id` is set, `agent-resolver.js` calls `/api/agents/:id` (or a chain RPC for `agent://chain/id`) to fetch the manifest. Inline config (`body=...`, `brain=...`) bypasses the resolver.
4. **Origin check.** If the manifest declares an embed policy with an origin allowlist, the element verifies the host page's origin is allowed before continuing. Failed checks render an error placeholder rather than the agent. This check runs in the visitor's browser, so it is not a way to keep a model or prompt secret.
5. **Viewer init.** A canvas, renderer, OrbitControls, and lighting are created. The viewer is constrained to the element's bounding box and scopes events to its shadow root.
6. **GLB load.** `viewer.load(body.uri)` resolves the URI, fetches the model, and centers it. Loaders for Draco, KTX2, and Meshopt are reused across element instances.
7. **Runtime start.** If `brain` is set or the manifest has a brain config, the runtime is constructed with the SceneController, memory, and skill registry. The avatar is also booted and subscribes to the protocol bus.
8. **PostMessage bridge.** The `EmbedActionBridge` listens for requests from the host page (`speak`, `gesture`, `emote`, `look`; message format in [specs/EMBED_SPEC.md](../specs/EMBED_SPEC.md)) and forwards them onto the protocol bus. Outgoing actions are mirrored back once the host sends a `subscribe` request, so an embedding page can react to what the agent does.

---

## 6. Data flow for a conversation

Walking through a round trip ties the pieces together.

1. **User speaks.** The chat UI calls `runtime.listen()`. `SpeechRecognition` returns interim and final transcripts; the runtime dispatches `voice:transcript` events as they arrive.
2. **Transcript → runtime.** The final transcript is passed to `runtime.send(text, { voice: true })`.
3. **LLM call.** The runtime builds the system prompt from manifest instructions, the memory context block, and the skill registry's `systemPrompt()`, then calls `AnthropicProvider.complete()` with the message history and tool list.
4. **Tool call.** The model returns a `speak` tool call with `{ text: "Nice to meet you!" }`.
5. **Bus dispatch.** The handler emits `speak` on the protocol bus with `{ text, sentiment: +0.7 }`.
6. **Empathy reaction.** The avatar hears `speak`. Sentiment > 0.3 bumps celebration. The morph-target tick (on `viewer._afterAnimateHooks`) lerps `mouthSmile` toward 0.85 and tilts the head a few degrees on Z.
7. **TTS speaks.** The handler awaits `ctx.speak(text)`, calling the configured TTS engine. `voice:speech-start` and `voice:speech-end` fire.
8. **Memory logs.** The user turn was noted earlier (`note('user_said', ...)`); the runtime now appends the assistant turn to its history.
9. **Identity diary.** The identity layer hears `speak` and POSTs `{ type, payload, agentId, timestamp }` to `/api/agent-actions`, appending to the agent's action log.

If the agent had called `play_clip` instead, the SceneController would have walked `viewer.clips`, matched a clip, kicked off `mixer.clipAction(clip).play()`, and invalidated the renderer.

---

## 7. Blockchain integration (ERC-8004)

Agents can be registered on chain so anyone can resolve them by id without trusting a server.

The flow:

1. **User connects a wallet** via MetaMask, WalletConnect, or Privy embedded wallet.
2. **Assets are uploaded** through the three.ws pinning route, or to IPFS with your own Pinata token. The registration JSON that points at them becomes the agent's `tokenURI`.
3. **Registration.** `registerAgent({ name, description, glbFile, ... })` calls `IdentityRegistry.register(agentURI)` on the wallet's current chain. [`erc8004/chains.js`](../packages/agent-3d/src/erc8004/chains.js) ships registry deployments on 15 mainnets (Ethereum, Base, Optimism, Arbitrum One, Polygon, BNB Chain, Avalanche, Linea, Scroll, Gnosis, Celo, zkSync Era, Moonbeam, Mantle, Fantom) plus the common testnets. The registry mints a token whose `tokenURI` returns the registration URI.
4. **Resolution.** Anyone with the chain id and agent id can resolve the manifest: `manifest.js` reads `tokenURI(agentId)` from the registry, fetches the JSON over IPFS gateways, and normalizes it.
5. **Reputation.** Users can call `ReputationRegistry.giveFeedback(...)` to attach reviews; the registry rejects feedback from the agent's own owner. The element exposes a small UI for this.
6. **Validation attestations.** When the glTF validator runs, the report can be hashed and answered onto the agent's open request via `ValidationRegistry.validationResponse(requestHash, score, uri, hash, tag)` so anyone can verify the body has been spec-checked.

Per-chain registry addresses, ABIs, and helpers live in [`erc8004/`](../packages/agent-3d/src/erc8004). Every chain in `chains.js` carries an ordered `rpcUrls` list of keyless public hosts, and `shared/evm-rpc-fallback.js` prepends the same-origin `/api/evm-rpc?chainId=N` proxy whenever the page is served from a three.ws origin, so one dead public host never reads as "chain unsupported". A caller-pinned URL (`loadManifest(source, { rpcURL })`, or the `rpc-url` attribute on `<agent-3d>`) is tried ahead of the public tail.

---

## 8. Security model

- **Client-side processing.** GLB files never leave the browser unless the user explicitly pins them. Drag-and-drop uses the File API and blob URLs — no upload.
- **Skill sandbox.** Skills are arbitrary JS. The registry has three trust modes: `any` (dev only), `owned-only` (the default: skill author must match agent owner), and `whitelist` (a bundle installs only when its manifest author or serving origin is in the registry's `trustedAuthors` or `trustedOrigins`; empty lists admit nothing). Only install skills you trust.
- **CSP compatibility.** The embed bundle has no inline scripts; host pages can set strict CSP.
- **Embed policy.** An agent's `embedPolicy.origins` can be an allowlist or denylist. The element enforces it client-side. A determined caller can bypass that, so do not rely on it to protect secrets.
- **SIWE.** Sign-In With Ethereum for backend mutations: signed typed message with server nonce → session cookie. No passwords.
- **Blob URL lifecycle.** Every `URL.createObjectURL()` is paired with `URL.revokeObjectURL()`.

---

## Related

- [How three.ws works](https://three.ws/docs/how-it-works): the zoomed-out mental model
- [Layers](https://three.ws/docs/layers): the four-layer contract in detail
- [Agent system](https://three.ws/docs/agent-system): runtime, skills, memory, emotion
- [Memory system](https://three.ws/docs/memory): storage modes and the file format
