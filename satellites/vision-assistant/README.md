# three.ws Vision Assistant

![three.ws Vision Assistant talking with a three.ws agent about a shared picture](docs/media/01-conversation.png)

**A voice and vision assistant for your three.ws agents.**

The three.ws Vision Assistant is an open-source web app, a React interface with a small Node server, that lets you talk to one of your three.ws agents by voice or text while it sees a camera, window, screen or image that you choose to share.

Share a camera, browser tab, window, screen, selected area, or image, then talk about what you see.
Ask questions by voice or text, follow up naturally, and switch between the agents in your
[three.ws](https://three.ws) account.

It runs on the three.ws API: speech recognition, your agent's own chat brain, vision, and speech
synthesis. Run it locally with your own API key, or host it with the included Node server or Docker
image.

[Get started](#get-started) · [Use the assistant](#use-the-assistant) · [Configuration](#configuration) · [How it works](#how-it-works) · [Deploy](#deploy) · [Contribute](CONTRIBUTING.md)

> **Pre-release:** the first public release is being prepared. See [CHANGELOG.md](CHANGELOG.md).

## Features

- **Share visual context.** Show your camera, a tab, a window, your screen, a selected area, or an image.
- **Talk or type.** Use push to talk, hands-free voice, or text messages. Talk over a reply to stop it.
- **Choose your agent.** Agents load automatically from your three.ws account. Select one in the app.
- **Follow the conversation.** Read captions and the transcript, mute the microphone, or pause visual sharing.
- **Keep the assistant nearby.** Use a floating window where Document Picture-in-Picture is available.
- **Adjust the interface.** Change text size, contrast, motion, and keyboard shortcuts in Settings.

Running locally hosts the interface and app server on your computer. Replies come from your agent
on three.ws and follow its persona and brain settings.

## See it in action

[![The Characters picker listing three.ws agents](docs/media/02-characters.png)](docs/media/02-characters.png)
[![Settings showing exactly what is sent to three.ws](docs/media/03-privacy.png)](docs/media/03-privacy.png)

These are captures of this app running against the live three.ws API. Your agent list comes from
your own account.

## Get started

You need a [three.ws account](https://three.ws), an API key, and at least one agent.
**The API key is the only setting required.** The app loads your agents automatically; you do not
need to find, copy, or configure agent IDs. An account with no agents is offered the public
[three.ws agent directory](https://three.ws/agents) until you [create one](https://three.ws/create-agent).

### With an AI coding assistant

Download the repository and open its folder in your coding assistant. Ask:

> Read AGENTS.md, set up this project locally, help me add my three.ws API key, and open the app in my browser.

[AGENTS.md](AGENTS.md) guides the assistant through prerequisites, installation, API key setup, and
starting the local server. Enter your key in `.env.local` when instructed, **not in chat**.

### Manual setup

#### 1. Check the prerequisites

- **Node.js** `^22.20.0 || >=24.5.0` (the `engines` field in `package.json`).
- **pnpm** 10.17.1, pinned in `package.json` (Corepack installs it for you).
- **Browser:** desktop Chrome or Edge recommended; Firefox and Safari work for most features.
- **Devices:** a microphone for voice; a camera only for camera sharing.

#### 2. Install the project

Open a terminal in the project folder (the one containing `package.json`):

```sh
corepack enable
pnpm install --frozen-lockfile
```

If Corepack is unavailable, install the pinned version with `npm install --global pnpm@10.17.1`.

#### 3. Add your API key

Create `.env.local` from the example. These commands keep an existing file.

**macOS / Linux**

```sh
[ -e .env.local ] || cp .env.example .env.local
```

**Windows PowerShell**

```powershell
if (-not (Test-Path -LiteralPath .env.local)) { Copy-Item .env.example .env.local }
```

Create a key at [three.ws/dashboard/api](https://three.ws/dashboard/api) (**API & Embed**), then add
it to `.env.local`:

```dotenv
THREE_WS_API_KEY=your_api_key
```

Save the file as `.env.local`, not `.env.local.txt`. Git ignores it. Keep the variable name exactly
as shown: a `VITE_` prefix would expose the value to browser code.

#### 4. Start the app

```sh
pnpm dev
```

Open the address printed in the terminal, usually [http://localhost:5173](http://localhost:5173).
Complete the welcome flow, choose how you want to talk, and start the conversation. The app uses
your previous agent when available, or the first agent in your account.

Press **Ctrl+C** to stop the app. Restart it after changing `.env.local`.

## Use the assistant

1. **Choose what to share.** Select a visual source in the app and confirm access in your browser.
2. **Ask a question.** Hold **T** in push-to-talk mode, use hands-free mode, or open the text field with **/**.
3. **Continue the conversation.** Ask a follow-up, switch sources, or choose another agent.
4. **Control sharing.** Pause vision or mute the microphone whenever you need to.

Hands-free mode keeps the microphone open while enabled, and sends only the moments you speak.
While you share, the app takes one still of the shared picture for each question you ask. Pausing
vision stops new pictures from being sent; it does not erase earlier conversation context.

### Keyboard shortcuts

These are the defaults. Change supported shortcuts in **Settings → Shortcuts**. Single-key shortcuts
work while the app has focus and you are not typing, except where noted.

- **Hold T:** talk in push-to-talk mode; release to send.
- **Shift+T:** toggle hands-free mode (follows the configured talk key).
- **/**: open the message field. **Enter** sends, **Shift+Enter** inserts a newline.
- **M:** mute or unmute the microphone.
- **R:** show or hide the transcript.
- **Q:** open quick controls.
- **Ctrl+,**: open Settings.
- **Alt+V:** pause or resume vision; also works in text fields.
- **Ctrl+K:** open the Characters picker, which lists your agents; also works in text fields.
- **Esc:** close the active overlay or stop a reply.

On macOS, use **Command** for Ctrl shortcuts and **Option+V** for Alt+V.

## Configuration

Set these in `.env.local` for local use, or in the server environment when hosting.

- `THREE_WS_API_KEY` (required): the server-side API key whose account's agents appear in the app.
- `THREE_WS_URL` (optional): another three.ws origin, such as a staging deploy. Defaults to `https://three.ws`.
- `THREE_WS_CHARACTERS` (optional): set to `public` to offer the public agent directory instead of
  the account's agents.
- `PORT` (optional): the production Node server's port. Defaults to 3000, or 8080 in Docker.

Your selected agent and interface preferences are remembered in this browser when local storage
is available.

## How it works

The browser never sees the API key. The app server holds it and relays each call to three.ws.

1. `GET /api/characters` lists the agents behind the key (`GET /api/agents` on three.ws), or the
   public directory when the account has none.
2. `GET /api/token` gives the browser a session token, valid for one hour, that the app server signs
   with a key derived from the API key. Every relay route below requires it.
3. When you speak, the browser detects the start and end of your question, records it as 16 kHz
   WAV, and posts it to `POST /api/asr`, which three.ws transcribes.
4. If you are sharing, the browser takes one still and posts it with your question to
   `POST /api/vision`; the description grounds the agent's answer.
5. `POST /api/chat` streams your agent's reply from three.ws as it is written, with the last turns
   of the conversation for context.
6. `POST /api/speak` turns the finished reply into your agent's voice (three.ws text to speech),
   which the browser plays. Talking over it stops it.

The relay accepts only those shapes and sizes, strips any extra fields, and passes three.ws's rate
limits through as readable messages.

## Deploy

Hosting is optional. The app needs its server for the API routes; static hosting alone is not enough.

**Before sharing a deployment:** anyone who can reach it can talk through the configured three.ws
account, within that account's rate limits. This starter does not include visitor sign-in. Put it
behind access control suited to your audience.

Use HTTPS for remote hosting. Microphone, camera, and screen capture require a secure context;
`http://localhost` works for local development.

### Node.js

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

The server serves the production build and API routes at [http://localhost:3000](http://localhost:3000).
It reads `.env.local` when present. `pnpm preview` serves static assets without the API routes.

### Docker

```sh
docker build -t threews-vision-assistant .
docker run --rm --env-file .env.local -p 8080:8080 threews-vision-assistant
```

Open [http://localhost:8080](http://localhost:8080). The container runs as a non-root user, and the
key is supplied at runtime, never baked into the image. The image runs on any container host, such
as Google Cloud Run.

## Troubleshooting

- **`THREE_WS_API_KEY is not set`:** add your key to `.env.local`, save it, and restart `pnpm dev`.
- **three.ws refused the API key:** check the key at [three.ws/dashboard/api](https://three.ws/dashboard/api); it may have been revoked or expired.
- **three.ws is limiting requests:** the account reached a rate limit for speech, chat or vision. Wait a minute and try again.
- **No agents available:** [create an agent](https://three.ws/create-agent), then select **Reload characters**.
- **Page opens but conversations fail:** use `pnpm dev` or `pnpm start`; static preview does not serve the API.
- **Microphone or camera is blocked:** allow access in the browser's site settings, and check no other app holds the device.
- **Sharing does not start:** confirm a source in the browser picker and use HTTPS or localhost.
- **Compact mode is unavailable:** use a browser with Document Picture-in-Picture, or stay in the full window.

When reporting a problem, include the app version, browser, operating system, and steps to
reproduce it. Keep API keys, tokens, private conversations, and unredacted network captures out of
reports. See [SECURITY.md](SECURITY.md) for private vulnerability reports.

## Development

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm exec playwright install chromium
pnpm e2e --project=chromium
```

Unit tests drive the transport with fake media and a routed `fetch`; browser tests use fake media
and a fake transport. Neither needs an API key or uses three.ws, and neither replaces a live
conversation test. See [CONTRIBUTING.md](CONTRIBUTING.md) for the full checks.

`pnpm format` formats the source. `/gallery.html` displays the reusable interface components.

### Repository layout

- `src/app/`: application interface and interactions.
- `src/session/`: conversation state, and the three.ws transport (speech detection, WAV, API client).
- `src/vision/`: camera, capture, images, and selected areas.
- `src/characters/`: agent lists, search, languages, and recent selections.
- `src/credentials/`: browser requests to the app server.
- `src/kit/`: reusable interface components and styles.
- `server/`: the API routes and relay, the dev middleware, and the production Node server.
- `e2e/`: Playwright browser tests.
- `scripts/`: build, license, size, bundle and Docker checks.

## FAQ

### Do I need an API key, and does the browser see it?

You need one three.ws API key, created at three.ws/dashboard/api and set as `THREE_WS_API_KEY` in `.env.local`. Only the app server reads it. The browser gets a session token that is valid for one hour and is signed with a key derived from the API key, and every relay route requires that token. Do not give the variable a `VITE_` prefix, because Vite would expose it to browser code.

### What does it send to three.ws?

Each of your spoken questions is recorded as 16 kHz WAV and sent for transcription. While you share, one still picture of the shared source is sent with each question for a vision description, and the chat call carries the last turns of the conversation. The finished reply is sent to text to speech. The relay accepts only those request shapes and sizes and strips extra fields. Pausing vision stops new pictures from being sent but does not erase earlier context.

### Do I have to configure an agent ID?

No. Agents are loaded from your three.ws account and you pick one in the app, which remembers your previous choice. An account with no agents is offered the public agent directory, and setting `THREE_WS_CHARACTERS=public` offers the directory instead of your own agents.

### Can I use it with text only, without a microphone?

Yes. Press **/** to open the message field and type. A microphone is only needed for push-to-talk and hands-free voice, and a camera is only needed for camera sharing. Tab, window, screen, selected-area and image sharing do not use the camera.

### Which browsers does it work in?

Desktop Chrome or Edge are recommended, and Firefox and Safari work for most features. The floating compact window needs Document Picture-in-Picture, so in other browsers you stay in the full window. Microphone, camera and screen capture need HTTPS, or `http://localhost` for local use.

### Is it safe to host publicly?

Not without access control in front of it. The app has no visitor sign-in, so anyone who can reach a deployment can talk through the configured three.ws account, within that account's rate limits. Serve it over HTTPS, and run it with `pnpm start` or the Docker image, because `pnpm preview` serves static files without the API routes.

### Why do I see "THREE_WS_API_KEY is not set" or a refused key?

The server found no key in `.env.local` or its environment. Add the key, save the file as `.env.local` and restart `pnpm dev`, since the file is read at start. If three.ws reports that it refused the key, check at three.ws/dashboard/api that it was not revoked or expired.

## Contributing, security, and license

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request and follow the
[Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

Licensed under the [Apache License 2.0](LICENSE). Derived from Convai Vision Assistant for the web,
Copyright 2026 Convai Technologies Inc.; see [NOTICE](NOTICE) for the attribution and the changes
three.ws made, and `src/kit/fonts/OFL.txt` for the Inter font license. Production builds include
dependency license notices in **Settings → About**.
