# three.ws Forge for desktop

three.ws Forge is a free desktop 3D studio. Installers are published for
Windows and Linux (64-bit x64); on an Apple silicon Mac it runs from source. It
turns a photo into a 3D model with open-source generators running on
your own graphics card, or with the three.ws cloud when you have no GPU. It
chains mesh tools in a visual node workflow, imports free CC0 models from the
three.ws library, and publishes the result to your three.ws account in one
click.

It is based on [Modly](https://github.com/lightningpixel/modly) by
[Lightning Pixel](https://github.com/lightningpixel), used under the MIT
license. The source lives in [`apps/forge-desktop/`](../apps/forge-desktop/README.md).

Download page: [three.ws/forge-desktop](https://three.ws/forge-desktop).

## Get it

[three.ws/forge-desktop](https://three.ws/forge-desktop) reads the release feed
at `/releases/forge/release.json` and offers the build for your operating
system first, with every other build listed with its version, size, date and
SHA-256, and the release notes. You can always pick a different build from the
**All downloads** list.

What the page shows depends on the feed:

- **Your platform has a build** (Windows, or Linux as an AppImage or `.deb`):
  that installer is the main button, and the other platforms are offered below
  it.
- **Your platform has no build** (macOS today): the page says so plainly, leads
  with running from source, and still lists the builds that exist.
- **On a phone**: the page lists the builds for the computers that have one,
  since there is nothing to install on the phone itself.
- **No release is published**: the page says "Not released yet", leads with
  running from source, and points to the [changelog](https://three.ws/changelog)
  and its [RSS feed](https://three.ws/changelog.xml), where every new build is
  announced.
- **The feed cannot be reached**: a message says the download list did not
  load and why, with **Try again** and **Run it from source**. The page is
  never left empty and never shows a button that leads nowhere.

Running from source takes five commands:

```bash
git clone --depth 1 https://github.com/nirholas/three.ws
cd three.ws/apps/forge-desktop
npm install
npm run prepare-resources
npm run dev
```

You need Node.js 20 or later and Git. `prepare-resources` downloads a
standalone Python for your platform, so Forge never depends on the one your
system ships (Debian and Ubuntu leave out `ensurepip`, which breaks
`python -m venv`).

**First launch.** Forge asks where to keep its data (models, workflows, the
Python environment), then builds its Python environment and starts its local
engine on `127.0.0.1:8765`. That takes a few minutes once; later launches start
in seconds.

**Signing and checksums.** Each build on the page carries a *signed* or
*unsigned* label taken from the release feed; the current builds are unsigned.
An unsigned build makes your OS warn the first time you open it. On Windows,
choose **More info**, then **Run anyway** in SmartScreen. On Linux, mark the
AppImage executable (`chmod +x <file>`) before running it. Before you do,
compare the SHA-256 shown on the page (a **Copy** button sits beside each one)
with `Get-FileHash <file>` (PowerShell) or `sha256sum <file>` (Linux). The
checksums on the page are the ones in the release feed, and each download's
size matches it.

## System requirements

- **Windows:** Windows 10 or 11, 64-bit (x64). Installer (`.exe`).
- **Linux:** 64-bit (x64) Ubuntu 20.04+, Debian 11+, Fedora 39+ or another
  current glibc distribution. AppImage or `.deb`.
- **macOS:** no build is published yet. On an Apple silicon Mac (M1 or later)
  with macOS 12 Monterey or later, run Forge from source.
- **Disk:** about 1 GB for the app and its core Python environment. Each local
  generator adds its own PyTorch install and model weights, several GB per
  model, so leave 20 GB or more free to generate locally.
- **Local generation:** an NVIDIA GPU (CUDA), an AMD Radeon GPU (ROCm, on
  Windows and Linux), or Apple silicon when running from source. Graphics
  memory decides which models run: Hunyuan3D-2 needs about 6 GB for shape alone
  and 16 GB with texture, TripoSG at least 8 GB, and TRELLIS at least 16 GB on an
  NVIDIA card. The figures come from each model's own documentation.
- **Cloud generation:** no GPU needed. Generation runs on three.ws servers and
  uses your three.ws plan.

## Generate

The **Generate** screen takes an image (drop it on the panel or pick a file) and
runs the selected workflow. Two kinds of generator are available:

- **On your GPU.** Install Hunyuan3D, TripoSG, TRELLIS or another model from the
  **Models** tab (any GitHub repository with a Modly-compatible `manifest.json`
  works too) and run it locally with no queue and no upload. NVIDIA GPUs use
  CUDA, AMD Radeon GPUs use ROCm on Windows and Linux, and Apple silicon uses
  Metal. Each model lists its VRAM needs.
- **On the three.ws cloud.** The built-in three.ws nodes generate from a photo,
  a text prompt or a sketch on three.ws GPUs, and add auto-rigging and
  remeshing. They work on any laptop.

The finished model opens in the viewport. The toolbar has **Import** (a file
from disk, or the three.ws library), **Export** (GLB, OBJ, STL, PLY),
**Publish**, **Smooth** and **Decimate**.

## Node workflows

The **Workflows** tab is a visual graph editor. Connect an image input to a
generator, then to repair, remeshing, smoothing, optimization, auto-rigging or
export nodes, save the workflow, and run it again on the next image from the
Generate screen. Graphs are validated before a run: a broken wire shows inline
instead of discarding the current model.

## The three.ws library

**Import, then three.ws library** opens the [CC0 object library](https://three.ws/objects):
hundreds of public-domain models you may use, remix and sell. Search by name
(chairs, trees, cars), click a thumbnail, and the model downloads and opens in
the viewport as a starting point, a reference or a workflow input. No account
is needed.

## Your three.ws account

**Settings, then three.ws** connects Forge to your account. There are two ways:

- **Sign in with your browser** (recommended). Forge shows a short code and
  opens [three.ws](https://three.ws) to approve it, the same device flow as the
  three.ws CLI. When you approve, Forge receives a key scoped to this device.
- **Paste an API key** for managed machines or CI. Create one at
  [three.ws/dashboard/developers](https://three.ws/dashboard/developers); it
  starts with `sk_live_` and needs the `avatars:write` scope to publish.

The key is encrypted with the operating system's secure storage (Keychain on
macOS, DPAPI on Windows, the desktop keyring on Linux) through Electron's
`safeStorage`, and the screen only ever shows who is signed in. On a Linux
machine with no keyring at all, Forge logs a warning and keeps the key
unencrypted in its settings file, so prefer a keyring there. **Sign out**
deletes it. The three.ws workflow nodes read the same key, so they are signed
in as soon as the app is.

## Publish

**Publish** sends the model in the viewport to your account as a shareable 3D
page (`three.ws/avatars/<id>`) you can embed, rig or give to an agent. Give it
a name and tags, choose who can see it (private, unlisted or public), and Forge
uploads the GLB. When it is done, the popover links to the new page and copies
its URL in a click. If you are not signed in, the popover offers sign-in
first.

## The local engine and the browser

Forge's Python engine listens on `127.0.0.1:8765`, which is also Modly's
default port. Any web page you visit can send requests to a loopback address,
so the engine only answers the Forge app itself:

- **Loopback only.** It binds to `127.0.0.1`, and it refuses a request whose
  `Host` header is not `127.0.0.1`, `localhost` or `[::1]`, which defeats DNS
  rebinding.
- **A per-launch token.** Each time Forge starts, the app generates a random
  token and hands it to the engine. Every request must carry it in the
  `X-Forge-Token` header, which only the app attaches. A request without it
  gets `401`.
- **Foreign origins refused.** A request that names an `Origin` other than the
  app's own window gets `403` before it runs, so another site can neither read
  an answer nor trigger a change, even if it had the token. CORS admits only
  the app's own origin, never a wildcard.

This means a website, three.ws included, cannot drive Forge for desktop. The
**Use your GPU** panel on [three.ws/forge](https://three.ws/forge) connects to
[Modly](./modly.md) instead, and only after you press **Connect Modly**: nothing on
your computer is contacted when the page loads. It only ever talks to
`http://127.0.0.1:8765` or `http://localhost:8765` (or a loopback address you
save in the panel), and its engines appear in the engine picker only while
Modly is connected with a model downloaded. If a run on your GPU fails, Forge
offers the same photo to a hosted engine. When Forge for desktop is running,
the panel tells you that another app holds Modly's port and does not accept web
pages: generate in the desktop app, or quit it and start Modly to generate
from the browser.

## Command line and agents

[`apps/forge-desktop/tools/forge-cli/`](../apps/forge-desktop/tools/forge-cli/SKILL.md)
holds a stdlib-only CLI for the engine's HTTP API. It does not send the
engine's per-launch token yet, so a running Forge answers its requests with
`401`. Use the app's own UI to generate until the CLI supports the token.

## Troubleshooting

| You see | Do this |
|---|---|
| First-run setup stops at "Creating Python environment" | Run `npm run prepare-resources` in `apps/forge-desktop`, then relaunch. It stages a Python that includes `ensurepip`. |
| "Could not reach three.ws" in Settings | Check your connection and press **Retry**. A rejected API key shows **Dismiss** instead: create a new key and paste it again. |
| The library lists models but shows no thumbnails, or a model will not open | Your network blocks `*.r2.dev`, where the library's models and previews are hosted. Allow it, or download the model from [three.ws/objects](https://three.ws/objects) on another network and open it with **Import**. |
| The three.ws/forge **Use your GPU** panel says another app is using Modly's port | Forge for desktop is running and holds port 8765. Generate in the desktop app, or quit it, start Modly, and press **Retry**. |
| A local model runs out of memory | Pick a smaller variant in the Models tab (Mini or Turbo), or use the three.ws cloud nodes. |
| Something else failed | **Settings, then Logs** shows the Errors, Runtime (the Python engine) and App logs for this session and earlier ones, with a Copy button for bug reports. |

## Related

- [/forge-desktop](https://three.ws/forge-desktop): the download page.
- [Modly and three.ws](./modly.md): every way three.ws and Modly work together,
  including the three.ws nodes for an unmodified Modly.
- [Forge](./forge.md): generating 3D in the browser on three.ws servers.
- [Workbench](./workbench.md): the same kind of node workflow in a browser tab.
- Maintainers cut releases with the runbook at `docs/ops/forge-desktop-release.md` in the repository (operator docs are not published on the site).
