# Troubleshooting & FAQ

Organized by symptom. Find your problem, check the likely causes, follow the fix steps.

---

## 1. Model Loading Issues

### The 3D model doesn't appear (blank canvas)

**Symptom:** The `<agent-3d>` element renders but the canvas is empty or stays on the loading poster.

**Likely causes:**
- Network error fetching the GLB
- CORS headers missing on the GLB host
- File too large for the browser to parse in time
- Wrong file format

**Fix steps:**

1. Open DevTools → Console (F12). Look for red errors, a failed fetch or a Three.js parse error will be logged there.
2. Open DevTools → Network. Find the GLB request. Check the HTTP status code:
   - `404`: the URL is wrong. Verify `src` attribute.
   - `403` / `401`: access is blocked. Make the file publicly readable.
   - `200` with a CORS error in Console: see the CORS section below.
3. Paste the GLB URL directly into a new browser tab. If it downloads or previews, the URL is valid.
4. Check file size. Models over ~100 MB can cause timeouts on slow connections. Compress with Draco (5-10× mesh size reduction). See "Model loads slowly" under Performance.
5. Verify the format. **glTF 2.0** (`.glb` or `.gltf`), USD (`.usd`, `.usda`, `.usdc`, `.usdz`) and splat avatars (`.gvrm`) are supported. glTF 1.0, OBJ, and FBX are not. If you're exporting from Blender, use File → Export → glTF 2.0 with "Format: GLB".

---

### "CORS error" in the console

**Symptom:** Console shows `Access to fetch at '...' has been blocked by CORS policy`.

**Likely causes:**
- The server hosting the GLB doesn't send CORS response headers.

**Fix steps:**

1. Add `Access-Control-Allow-Origin: *` to the response headers on the server that hosts your GLB. How to do this depends on your host:
   - **Nginx:** `add_header Access-Control-Allow-Origin *;` in the `location` block.
   - **Apache:** `Header set Access-Control-Allow-Origin "*"` in `.htaccess`.
   - **AWS S3 / CloudFront:** Set a CORS policy on the bucket (allow all origins, GET method).
   - **Vercel / Netlify:** Add a `headers` rule in the config file.
2. If you can't modify the server, re-host the file somewhere that sends CORS headers: the platform's hosted storage (uploads via the Studio are CORS-configured automatically), or any CDN/bucket with a permissive CORS rule (Cloudflare R2, S3 + CORS policy). Note that the `key-proxy` attribute is **not** a fetch proxy, it points the element at your LLM API-key proxy endpoint (so the key never reaches the client) and has no effect on GLB loading.

---

### Model loads but textures are missing

**Symptom:** The model's geometry appears but surfaces are grey or untextured.

**Likely causes:**
- For `.gltf` (JSON format): texture files aren't being served alongside the JSON file
- Texture URLs inside the glTF JSON are broken

**Fix steps:**

1. Open the file in a glTF viewer (e.g. [gltf.report](https://gltf.report)) to isolate the problem from the viewer itself.
2. If using `.gltf` (not `.glb`): texture PNG/JPG files must be served from the same origin as the JSON and referenced by relative path. The simplest fix is to re-export as `.glb`, this embeds all textures in one file.
3. If using `.glb`: textures are embedded by default. If they're missing, the export settings may have excluded them. In Blender: tick "Include → Textures" when exporting.

---

### Model loads but looks wrong (black material, wrong colors)

**Symptom:** Model appears but with black surfaces, missing reflections, or washed-out colors.

**Likely causes:**
- No environment map: metallic materials need a reflection source
- Metalness = 1.0 with no environment (renders black)
- Inverted normal map

**Fix steps:**

1. Change the environment preset in the viewer panel. Metallic materials need an HDR environment to reflect.
2. If the model is all-black: open it in Blender and check the material's Metallic value. A fully metallic material with no environment will be pitch black. Set Metallic to 0 or load an HDRI in the viewer.
3. If lighting looks inverted: the normal map's G channel may be flipped (a common difference between DirectX and OpenGL conventions). Flip it in your 3D editor before re-exporting.

---

### Draco-compressed model fails to load

**Symptom:** Model exported with Draco compression either shows an error or silently fails to load.

**Likely causes:**
- Content Security Policy blocking the Draco decoder WASM (loaded from `three.ws`, or from `unpkg.com` as a fallback)

**Fix steps:**

1. Check the Console for CSP violations mentioning `draco_decoder.wasm` or those hostnames.
2. If CSP is blocking it, either add `https://three.ws` and `https://unpkg.com` to your `script-src` and `connect-src` directives, or re-export the model without Draco compression.

---

## 2. Agent / LLM Issues

### Agent doesn't respond to messages

**Symptom:** Chat input works but no reply appears. The agent is silent.

**Likely causes:**
- No `agent-id` and no `brain` attribute on `<agent-3d>`: the element then uses `NullProvider` (a no-op)
- The agent is loaded by an on-chain id (`agent-id="42" chain-id="8453"`), which also uses `NullProvider`
- Your site is not in the agent's allowed origins (`403`)
- Every provider is throttled (`503`)
- Rate limit reached

**Fix steps:**

1. Check how the element gets its model. An agent you saved on three.ws brings its own settings, so its UUID in `agent-id` is enough:
   ```html
   <agent-3d agent-id="YOUR_AGENT_ID"></agent-3d>
   ```
   With neither `agent-id` nor `brain`, `brain.provider` defaults to `none` and the agent uses `NullProvider`, which returns empty responses silently. If you set `brain` without `agent-id`, also set `key-proxy` to your own LLM proxy endpoint. An agent loaded by an on-chain id (`agent-id` with `chain-id`) does not chat, and `brain` does not change that; load it by its UUID instead.
2. Open DevTools → Network. Filter for `/api/chat` or `/api/llm`. Look at the response:
   - `401`: sign-in or the API key is missing or invalid.
   - `403`: the agent's embed settings do not allow your site. Add your domain to its allowed origins.
   - `429`: rate limited. Wait a minute and retry.
   - `503 rate_limited`: every provider is throttled or unreachable right now. The response carries `Retry-After: 20`; retry after that.
   - `500`: server error. Retry, and report it if it keeps happening.
3. Do not put a provider key in the `api-key` attribute on a public page: every visitor can read it. Keep the key on your server and point `key-proxy` at it.

---

### Agent responds but says something off-topic

**Symptom:** The agent replies but ignores its role or answers questions it shouldn't.

**Fix steps:**

1. Tighten the system prompt. A vague `instructions` field produces vague behavior. Be explicit: "You are a guide for [product]. You only discuss [topic]. If asked about anything else, say you can't help with that."
2. Add a boundary statement to the instructions: "Never break character. Never discuss topics outside [domain]."
3. If you're loading instructions from a `.md` file via `brain.instructions`, verify the file is being fetched correctly, check the Network panel for the `.md` request.

---

### Agent emotions not showing (no facial expression)

**Symptom:** Agent responds and speaks but the avatar's face doesn't change expression.

**Likely causes:**
- Model missing required morph targets
- Missing `Head` or `Neck` bone for head movement

**Fix steps:**

1. Verify your GLB has morph targets with the expected names (case-sensitive). The emotion system maps to: `mouthSmile`, `mouthFrown`, `mouthOpen`, `cheekPuff`, `browInnerUp`, `browOuterUpLeft` / `browOuterUpRight`, `noseSneerLeft` / `noseSneerRight`, `eyeSquintLeft` / `eyeSquintRight`, `eyesClosed`. These are the standard ARKit / humanoid avatar blendshape names. Common variants such as `eye_blink_left` and `eyeBlink_L` are recognized too.
2. For head tilt and lean, the skeleton needs a `Head` or `Neck` bone. Open the model in Blender and check the armature.

---

### Agent speaks but mouth doesn't move

**Symptom:** TTS audio plays but lips stay still.

**Likely cause:** The model has none of the mouth morph targets: visemes (`viseme_aa` and so on), `jawOpen` or `mouthOpen`.

**Fix steps:**

1. Open the GLB in Blender → Object Data Properties → Shape Keys. Look for `viseme_*`, `jawOpen` or `mouthOpen` (exact spelling).
2. If the shape key exists but has a different name (e.g. `Mouth_Open`), rename it to `mouthOpen` and re-export.

---

### TTS not working (agent doesn't speak aloud)

**Symptom:** Agent sends text responses but no audio.

**Likely causes:**
- Browser blocking audio autoplay
- Browser doesn't support `SpeechSynthesis`

**Fix steps:**

1. Click somewhere on the page first. Browsers block audio autoplay until there's been a user interaction. After clicking, retry the message.
2. Check browser support: run `'speechSynthesis' in window` in the Console. If `false`, the browser doesn't support the Web Speech API. Try Chrome or Edge.
3. Check system volume and browser tab mute state.

---

### ElevenLabs TTS not working

**Symptom:** ElevenLabs voice is configured but no audio plays, or audio falls back to browser TTS.

**Fix steps:**

1. Open DevTools → Network. Filter for `/api/tts` or `elevenlabs.io`. Check the response:
   - `400`: `voiceId` or `text` is missing, the text is over 500 characters, or ElevenLabs does not have that voice. Verify the `voiceId` in your manifest or config.
   - `401`: you are not signed in or, on a direct call to `elevenlabs.io`, your key is missing or wrong.
   - `429`: rate limited. Wait a minute and retry.
   - `502`: ElevenLabs refused the request, for example because the key is wrong or its quota is used up.

---

## 3. Embedding Issues

### Embedded agent doesn't appear

**Symptom:** The page loads but the `<agent-3d>` element is invisible.

**Likely causes:**
- Script tag not loaded before the element
- CSP blocking the CDN
- SSR rendering the web component on the server (which has no `window`)

**Fix steps:**

1. Verify the `<script>` tag loads before the `<agent-3d>` element in the DOM, or that it uses `defer`/`async` correctly.
2. Check the Console for CSP violations. The script origin (`https://three.ws`) must appear in your `script-src` policy (and in `connect-src` for API and model fetches).
3. For **Next.js**: web components use browser APIs (`window`, `document`, `SpeechSynthesis`) that don't exist server-side. Mark the component file with `'use client'` and disable SSR for the wrapper:
   ```js
   import dynamic from 'next/dynamic';
   const Agent3D = dynamic(() => import('./Agent3DWrapper'), { ssr: false });
   ```

---

### Iframe embed shows "Refused to connect" or blocked by X-Frame-Options

**Symptom:** An iframe pointing at the agent URL shows an error instead of the agent.

**Fix steps:**

1. Verify the `src` URL is correct: use the full HTTPS URL.
2. Do not use a URL that ends in `/edit` or `/dashboard`: those pages block framing for security. Use the agent's public embed URL (`/agent/<id>/embed`, `/w/<widget-id>`, or `/widget#widget=<id>`).
3. Only the dedicated embed routes send a `frame-ancestors *` CSP header; regular pages send `frame-ancestors 'self'` and will refuse to load in your iframe. If an embed route is being blocked, the block is coming from the host page's own CSP, the agent's embed policy (domain allowlist), or a browser extension.

---

### postMessage not working

**Symptom:** Messages sent to the agent iframe via `postMessage` don't produce a reaction.

**Fix steps:**

1. Target the correct origin: `'https://three.ws'` (or your self-hosted origin). Note there is no trailing slash: `e.origin` is a bare origin, so a comparison against `'https://three.ws/'` never matches.
2. Listen for `message` events on `window`, not on the iframe element itself:
   ```js
   window.addEventListener('message', (e) => {
     if (e.origin !== 'https://three.ws') return;
     console.log(e.data);
   });
   ```
3. Use the correct envelope shape. There are three related protocols, and none uses a type prefix like `3dagent:`:
   - The **agent iframe bridge** (`/agent/<id>/embed`) uses `{ type: 'agent:*', agentId, ... }`: send `{ type: 'agent:hello', agentId }` first, wait for `agent:ready`, then drive it with `{ type: 'agent:action', agentId, action: { type: 'speak', text: '...' } }`. Every message must carry the `agentId`. See example 9 in the [Examples gallery](examples.md#9-iframe-postmessage-integration).
   - The **element bridge** ([specs/EMBED_SPEC.md](../specs/EMBED_SPEC.md)) wraps every message in `{ v: 1, source: 'agent-host' | 'agent-3d', id, kind, op, payload }`, e.g. a speak request is `{ v: 1, source: 'agent-host', id: '<uuid>', kind: 'request', op: 'speak', payload: { text: '...' } }`.
   - The **host protocol** ([specs/EMBED_HOST_PROTOCOL.md](../specs/EMBED_HOST_PROTOCOL.md)) uses `{ v: 1, type: 'host.*' | 'embed.*', id, payload }`, e.g. `{ v: 1, type: 'host.chat.message', payload: { ... } }`.

   Messages that don't match the expected envelope (missing `agentId` or `v: 1`, wrong `source`/`type`) are silently ignored.

---

### Floating agent hidden behind other elements

**Symptom:** `mode="floating"` agent is clipped or hidden behind page content.

**Fix steps:**

1. The element sets `z-index: 2147483000` internally via `:host([mode="floating"])`. If another element has a higher z-index, it will cover the agent.
2. Check parent elements for `overflow: hidden`: this can clip absolutely-positioned children even with a high z-index.
3. If the agent is inside a stacking context (e.g. a `position: relative` container with `z-index`), the z-index is relative to that context. Move `<agent-3d>` to a direct child of `<body>` if possible.

---

### Agent looks tiny or invisible on mobile

**Symptom:** The agent element exists in the DOM but renders as a 0×0 or very small box.

**Likely cause:** CSS on the element or its container makes it very small. By default the web component is 100% wide and 480px tall.

**Fix steps:**

1. Set explicit dimensions. A good mobile starting point:
   ```html
   <agent-3d style="width: 100%; height: 50vh;" ...></agent-3d>
   ```
2. Avoid `display: inline` on the container: use `block` or `flex`.
3. For inline mode with automatic aspect ratio, set the **`width` attribute** and omit `height`. Responsive sizing is on by default, so there is no `responsive` attribute to add:
   ```html
   <agent-3d mode="inline" width="320" ...></agent-3d>
   ```
   The element then sets `aspect-ratio: 3/4` and height follows width. Two things switch it off: an explicit `height` attribute, and `responsive="false"`. A CSS-only width (`style="width:100%"`) does not engage it, because the element reads the `width` attribute, not the computed style.

---

## 4. Authentication Issues

### Can't connect wallet

**Symptom:** "Connect Wallet" button does nothing or shows an error.

**Fix steps:**

1. MetaMask: confirm the extension is installed, unlocked, and the correct account is selected.
2. WalletConnect: QR codes expire after ~60 seconds. Refresh the page and try again.
3. Confirm you're on the correct network. Some operations require switching to Base (chain ID 8453) or Base Sepolia (chain ID 84532 for testnet).
4. Incognito / private mode: MetaMask may not inject `window.ethereum` in private windows. Try a normal window.

---

### API key authentication fails

**Symptom:** Requests using an API key return 401 or 403.

**Fix steps:**

1. The key must be sent as `Authorization: Bearer <key>`, include the `Bearer ` prefix with a space.
2. Check if the key has been revoked in the dashboard (Settings → API Keys).
3. Verify the key's scope includes the endpoint you're calling. For example, reading avatar data requires `avatars:read`; creating or updating requires `avatars:write`.

---

## 5. Blockchain / ERC-8004 Issues

### Transaction reverts during registration

**Symptom:** The on-chain registration transaction fails with a revert error.

**Fix steps:**

1. Increase the gas limit by 20%: registration stores the manifest URI on-chain and can exceed estimates.
2. Check your ETH balance on Base. Bridge more if needed.
3. Confirm MetaMask is on the chain you intend to register on. The platform default is Base (chain ID 8453). The registry contracts are deployed at the same addresses on many EVM chains ([list](smart-contracts.md#mainnet)), but your wallet must be on the chain the registration flow targets, with gas funds on that chain.

---

### "IPFS pinning failed" during registration

**Symptom:** The upload step fails with a pinning error before the transaction is even sent.

**Fix steps:**

1. Retry: IPFS providers go down occasionally. Wait a minute and try again.
2. The default backend is three.ws storage (via `/api/erc8004/pin`). If you're supplying a Pinata JWT directly to the client, verify the token is valid and not expired in the Pinata dashboard.

---

### Agent doesn't appear on the discover/explore page after registration

**Symptom:** Transaction confirmed but the agent isn't visible on the on-chain listing.

**Fix steps:**

1. Wait 1-2 minutes. The indexer polls the chain periodically.
2. Access the agent directly by URL: `https://three.ws/a/<chainId>/<agentId>`, this bypasses the index.
3. Confirm the transaction was actually confirmed (not just submitted) on the block explorer for Base.

---

### ENS resolution not working

**Symptom:** Looking up an agent by ENS name returns "not found".

**How it works:** the API resolves the ENS name to its address, then returns the agents registered to that wallet address. There is no ENS text record to configure: the match is on the address your name resolves to.

**Fix steps:**

1. Verify the ENS name resolves to the wallet address that owns (or is linked to) your agent. If the agent's registered wallet is a different address than the one your ENS name points to, the lookup returns nothing.
2. ENS record changes can take 30+ minutes to propagate after being set.
3. Test direct resolution against the API: `https://three.ws/api/agents/ens/yourname.eth` (public, rate-limited; returns the resolved address and matching agents as JSON).

---

## 6. Memory Issues

### Agent forgets everything on reload

**Symptom:** The agent starts fresh with no memory of previous conversations.

**Likely causes:**
- Memory mode is `"none"`: conversations are never persisted
- localStorage was cleared

**Fix steps:**

1. Check the `memory` attribute or manifest setting. The default mode is `"local"` (persisted to `localStorage`). If your manifest or element sets `memory="none"`, memory is intentionally disabled.
2. Verify `localStorage` isn't being cleared. Open DevTools → Application → Local Storage and look for keys of the form `agent:<agentId>:memory`. If they're missing after a conversation, check if your browser settings clear storage on close.
3. Private/incognito mode: `localStorage` is cleared when the window closes. This is browser behavior, not a bug.

---

### IPFS memory not loading on another device

**Symptom:** A user's memory is stored but doesn't appear when they sign in on a different device.

**Cause:** In `ipfs` mode the element reads the pinned bundle named in the agent's manifest. What an embed writes is not pinned, so it lasts only for that session.

**Fix:** Use `memory="remote"` instead. That mode stores memory in the signed-in user's three.ws account, so it follows them between devices. It works on three.ws only: an embed on another site uses `local` memory instead. See [Memory](memory.md).

---

## 7. Performance Issues

### Model loads slowly

**Symptom:** The model takes many seconds to appear, or shows a long loading spinner.

**Fix steps:**

1. Check file size. Over 10 MB is noticeable on mobile; over 50 MB is slow on most connections.
2. Enable Draco compression on export. In Blender's glTF exporter: Geometry → Compression → enable. This typically reduces mesh data by 5-10×.
3. Scale down textures. 4096×4096 textures are rarely necessary, 1024×1024 is fine for most avatars. Use KTX2 format for GPU-compressed textures that decompress on the GPU rather than in JavaScript.
4. Merge meshes in Blender before exporting. Fewer objects = fewer draw calls = faster load.

---

### Low FPS / choppy animation

**Symptom:** Frame rate is visibly low or the animation stutters.

**Fix steps:**

1. On the three.ws viewer, open the stats panel (visible in the dat.gui panel on the right side of the viewer). Check which metric is the bottleneck, GPU time or JavaScript time.
2. Reduce polygon count. Under 100k triangles renders at 60fps on most desktop GPUs; under 50k for mobile.
3. Disable environment maps on mobile: IBL (image-based lighting) is GPU-expensive. In the viewer panel, set the environment to None.
4. Limit the number of `<agent-3d>` elements on a single page. Each one creates a WebGL context. Most browsers cap WebGL contexts at 8-16; 4-6 is a safe limit, fewer on mobile.

---

### Page freezes when loading a large model

**Symptom:** The browser UI freezes for several seconds while the model loads.

**Cause:** GLB parsing runs on the main thread. Models over ~50 MB can cause noticeable jank.

**Fix steps:**

1. Compress with Draco: the WASM decoder is more efficient and has less UI thread impact than uncompressed mesh parsing.
2. Split the model into multiple smaller files if possible, and load non-essential parts after the main avatar appears.
3. Moving model loading to a Web Worker is technically possible but requires custom viewer configuration, advanced use case.

---

## Augmented Reality (AR)

### The AR button doesn't appear on mobile

**Symptom:** The `<agent-3d ar>` element renders correctly, but no AR button is visible on an iPhone or Android phone.

**Check 1: `ar` attribute is present:**
```html
<agent-3d agent-id="..." ar></agent-3d>
```
Without `ar`, the button is never rendered, even on supported devices.

**Check 2: correct browser:**
- iPhone: use **Safari**. The button also shows in other iOS browsers, but an in-app browser may not open Quick Look.
- Android: must be **Chrome** (or a Chromium-based browser with ARCore). Firefox on Android does not support Scene Viewer or WebXR AR.

**Check 3: inside an iframe:**
Add `allow="xr-spatial-tracking"` to the `<iframe>` element. Without it, the browser blocks `navigator.xr` inside the frame.

```html
<iframe
  src="https://three.ws/embed/avatar/YOUR_ID"
  allow="microphone; camera; xr-spatial-tracking; fullscreen"
></iframe>
```

**Check 4: model not yet loaded:**
The AR button is only shown after the GLB finishes loading. If the model is large or on a slow connection, the button appears late. Check the console for load errors.

**Check 5: HTTP origin:**
`navigator.xr` is `undefined` on `http://` origins. All AR methods require HTTPS for the page or the model URL. Use an ngrok tunnel or a deployed HTTPS environment during development.

---

### AR button appears but tapping it does nothing

**iOS:** The model URL is `http://`. Quick Look silently refuses non-HTTPS model URLs, it opens briefly then closes immediately, or never opens. Use an HTTPS URL for both the page and the GLB.

**Android:** ARCore is not installed. Chrome shows a "Get ARCore" prompt on first use; if dismissed, nothing happens. Direct the user to install ARCore from the Play Store, then try again.

**WebXR fallback:** The page origin is `http://`. `navigator.xr.isSessionSupported` throws on insecure origins.

---

### Quick Look opens but immediately closes

Almost always a model problem:

1. **File too large.** Quick Look on older devices struggles above ~15 MB. Compress textures and simplify geometry, see [model optimization](ar.md#model-optimization-for-ar).
2. **CORS missing on the model URL.** The page has to read the GLB to convert it to USDZ. Verify `Access-Control-Allow-Origin: *` is present on the response headers for the GLB URL.
3. **USDZ conversion failed.** Check the browser console for errors *before* Quick Look opens, the in-browser USDZExporter logs any failures. A corrupt or oversize USDZ causes immediate dismissal.

---

### The model is invisible or floating in WebXR

**Background not cleared:** Verify the scene background is `null` when the XR session starts. If it's opaque, it occludes the camera passthrough, the agent is there but hidden behind the background color.

**Agent placed off-screen:** If `activateAR()` is called before the agent is positioned in the viewport, the model may be anchored outside the camera frustum. Ensure the agent is visible in the standard 3D view before activating AR.

**Hit-test not resolving:** WebXR hit-test requires a real flat surface with texture. Blank white desks, uniform floors, and glass surfaces confuse ARCore. Try a surface with visible pattern or grain.

---

### USDZ conversion is slow or fails

The in-browser GLB → USDZ conversion runs in the main thread and can take 5-15 seconds for complex models. If it fails:

- Check the browser console for errors from `USDZExporter`.
- Try the model in the [glTF Validator](https://three.ws/validation) first, invalid GLBs often cause export failures.
- Rigged meshes export with their animation when the model has a usable clip, and as a static pose when it does not.
- Models over ~30 MB may time out or exhaust memory during conversion on mobile. Reduce the model size before attempting Quick Look.

Pre-generate USDZ files on the server and set `ios-src` to skip in-browser conversion entirely.

---

### Testing AR locally (HTTPS required)

All three AR methods require HTTPS. `navigator.xr` is undefined on insecure origins; Quick Look and Scene Viewer require the model URL to be HTTPS regardless of the page origin.

**Option 1: ngrok:**
```bash
# In packages/agent-3d, after npm install and npm run build, with `ar` added to the avatar in example/index.html
npm run dev          # starts dev server on port 5173
ngrok http 5173 --host-header=rewrite   # creates an HTTPS tunnel
# Open the ngrok URL + /example/index.html on your phone
```

**Option 2: a deployed HTTPS environment:**
Deploy your page to any host with a valid HTTPS URL and open that URL on your phone.

**WebXR emulator (desktop testing):**
A browser extension such as Meta's Immersive Web Emulator adds a WebXR device simulator to DevTools. It won't show camera passthrough but lets you test the session lifecycle and model placement logic without a physical device.

See the [AR & WebXR guide](ar.md) for the full platform compatibility matrix and programmatic API reference.

---

## FAQ

**Is three.ws free?**

The core platform is free. Embedded agents chat on free models by default, and browser speech is free. Paid models, ElevenLabs voices and some tools cost credits or use your own provider account.

**Can I use any 3D model, or does it have to be a humanoid?**

Any glTF 2.0 / GLB model works. Humanoid models with the correct skeleton and morph targets unlock the full emotion system (facial expressions, head movement). Non-humanoid models display and animate fine, they just won't show emotions.

**Does the agent work without an Anthropic API key?**

The 3D viewer, animations, and widget system all work without a key. So does chat for an agent saved on three.ws: set `agent-id` to its UUID and a free model answers. With neither `agent-id` nor `brain`, the element uses `NullProvider` (no-op), it won't respond to chat messages.

**Is the agent data private?**

In local memory mode, conversation memory is stored in the browser's `localStorage`. Saved memories are sent to the model with your messages, and to the three.ws API to be ranked when a skill recalls them. Conversation messages go through three.ws, or your own `key-proxy` if you set one, to the model provider that answers, and that provider's privacy policy applies. Model files are never uploaded unless you explicitly save to your account. If you're building a sensitive application, review what data flows through each API.

**The `IdleAnimation` (blink / head-drift) doesn't seem to work.**

Idle blink and head-drift are active in the current release: [`idle-animation.js`](../packages/agent-3d/src/idle-animation.js) is wired into [`agent-avatar.js`](../packages/agent-3d/src/agent-avatar.js) (instantiated on avatar load and ticked every frame). If you don't see blinking, the usual cause is the model itself: the blink layer needs the `eyeBlinkLeft` / `eyeBlinkRight` morph targets, and head-drift needs a `Head` or `Neck` bone. See "Agent emotions not showing" above for the full morph-target list.
