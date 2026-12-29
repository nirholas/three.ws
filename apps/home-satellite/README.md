# home-satellite

A voice satellite for [Home Assistant](https://www.home-assistant.io) that lives on a screen. Home Assistant hears the household through it and answers through it, and the screen is told what is going on (listening, thinking, speaking) so that it can draw a 3D agent that reacts.

Home Assistant keeps doing the voice work: wake word, speech to text, intent and text to speech. This service registers as a [Wyoming](https://github.com/OHF-Voice/wyoming) satellite and adds a microphone and a speaker, both in a browser.

```
Home Assistant  --Wyoming/TCP-->  home-satellite  <--WebSocket--  a page with the agent
 (voice pipeline)                                                 (microphone, speaker)
```

**The page is not in this folder.** Use the one at three.ws, or write your own with the [viewer protocol](#viewer-protocol) below. To read the state of a home or control its devices from code, see [`@three-ws/home-bridge`](../../packages/home-bridge); this service does not need it.

## Run it

You need Node 22.20 or a later 22, or Node 24.5 or newer, and a Home Assistant with a working Assist pipeline.

```bash
npm install
node src/index.js satellite --local --name "Kitchen display" --area Kitchen
```

`--local` creates an identity on this machine. No account and no internet connection are needed. Check it from another terminal:

```bash
curl http://localhost:10701/healthz
```

Then add it to Home Assistant:

1. Open Settings, Devices and services, Add integration, **Wyoming Protocol**.
2. Enter the address of this machine and port `10700`.
3. Choose an Assist pipeline on the new device.

`ha_connected` in `/healthz` is now `true`.

### Speak to it without a page

`scripts/pipeline-run.mjs` takes the place of the browser. It needs a text to speech service that speaks Wyoming, such as [Piper](https://github.com/OHF-Voice/wyoming-piper), to make the spoken sentence:

```bash
node scripts/pipeline-run.mjs --token "$(node src/index.js token)" \
  --piper 127.0.0.1:10200 --say "turn on the kitchen lights"
```

It prints the transcript, the answer and the states a screen would have shown. `--out answer.wav` saves the speech. With `HOME_ASSISTANT_TOKEN` set, `--ha http://127.0.0.1:8123 --watch light.kitchen_lights` prints that light before and after. `--drop-viewer` hangs up after the sentence, to check that Home Assistant finishes with nobody watching.

### Docker

```bash
docker build -t home-satellite .
docker run -d --name home-satellite --network host \
  -v home-satellite:/data -e SATELLITE_LOCAL=on home-satellite
docker exec home-satellite node src/index.js token
```

Keep the `/data` volume: it holds the identity. The container runs as the user `node` (uid 1000), so a folder mounted there must be writable by that user.

## Settings

| Flag | Variable | Default | Meaning |
|---|---|---|---|
| `--local` | `SATELLITE_LOCAL=on` | off | Contact no server. The first run creates an identity here |
| `--pairing-code` | `THREE_WS_PAIRING_CODE` | none | Get the identity from three.ws. First run only |
| `--name` | `SATELLITE_NAME` | `three.ws agent` | Name in Home Assistant. First run only |
| `--area` | `SATELLITE_AREA` | none | Suggested area |
| `--state-dir` | `SATELLITE_STATE_DIR` | `./.satellite` | Where the identity is stored |
| `--host` | `BIND_HOST` | `0.0.0.0` | Address to listen on |
| `--wyoming-port` | `WYOMING_PORT` | `10700` | Port for Home Assistant |
| `--viewer-port` | `VIEWER_PORT` | `10701` | Port for screens |
| `--api-base` | `THREE_WS_API_BASE` | `https://three.ws` | Where a pairing code is redeemed. A paired satellite also contacts it at each start and to renew its hub token |
| `--no-hub` | `SATELLITE_HUB=off` | hub on | Never dial a hub. A paired satellite still contacts `--api-base` at start |

`node src/index.js token` prints a viewer token, accepted for one hour. Change that with `--ttl <seconds>` or `VIEWER_TOKEN_TTL`.

## Viewer protocol

Connect to `ws://<host>:10701/viewer?token=<token>`. Text frames are JSON, binary frames are audio. [`src/session.js`](src/session.js) has no dependencies and can be used in the browser; `readServiceMessage` checks what arrives.

The page sends:

| Message | Meaning |
|---|---|
| `{"t":"mic-start","mode":"wake"}` | Stream all the time; Home Assistant waits for its wake word |
| `{"t":"mic-start","mode":"command"}` | Push to talk, no wake word. Send `mic-stop` first if the microphone is already open |
| binary | Microphone audio: 16 kHz, 16-bit, mono PCM |
| `{"t":"mic-stop"}` | Close the microphone. Always send it, also after push to talk |
| `{"t":"played"}` | The answer has finished playing |
| `{"t":"ping","at":1}` | Answered with `pong` |

The satellite sends:

| Message | Meaning |
|---|---|
| `hello` | Once: `satellite` (`name`, `agent`, `version`, `wyoming`), the current `state`, and `viewers` |
| `state` | `state` and a `detail` text, which can be null |
| `wake` | The wake word was heard. `name` of the word, or null |
| `voice` | `speaking`: true when someone starts to speak, false when they stop |
| `transcript` | What was heard, as `text`. It can come in parts with `final: false`; the one with `final: true` is the whole sentence |
| `speech` | What is being answered, as `text` |
| `audio-start`, binary, `audio-stop` | The answer as PCM; `audio-start` gives `rate`, `width` (bytes) and `channels`. A page that connects during an answer gets the next one |
| `error` | `code` and `text`, from Home Assistant or from the satellite: `not_connected`, `paused` (muted in Home Assistant) or `restarting` |
| `pong` | `at`, as sent in the `ping` |

The states are `disconnected`, `idle`, `wake`, `listening`, `thinking`, `speaking`, `error` and `unpaired`. A page can add `pairing` and `offline` for itself.

- One viewer at a time holds the microphone. Others are ignored until it sends `mic-stop` or leaves.
- After Home Assistant reconnects, or mutes and unmutes the satellite, the microphone is closed. Send `mic-start` again.
- Microphone audio is dropped while an answer plays, so the screen does not hear itself. Send `played` to end that early. If you send `mic-start` during an answer, the state changes to `listening` when the answer is over.
- Push to talk right after an always-on session answers `restarting`: Home Assistant keeps a wake word run open that blocks the next one, so the satellite makes it reconnect. Try again after about three seconds.
- When nobody is watching, Home Assistant gets its `played` at once. When a viewer never reports back, it gets it after the length of the audio plus two seconds.
- Browsers allow the microphone only on `https` pages and on `localhost`, and an `https` page may not open a `ws://` address on your network. Serve your page from `localhost` on the display, or put TLS in front of both.

A socket is closed with code `4400` for an unknown message or too much audio, `1009` for a message over 200 kB, `4401` for a bad token and `4429` when 32 viewers are connected. A hub also closes a satellite with `4409` when another one with the same identity connects. A page that does not answer WebSocket pings, which browsers do by themselves, is dropped within about a minute.

## Watching from outside the house

A page on the internet cannot reach the satellite, so the satellite can dial out to a hub that both sides connect to. Pairing with three.ws sets this up:

```bash
node src/index.js satellite --pairing-code <code>
```

**Privacy:** a viewer that connects through a hub sends its microphone and receives the spoken answers through that hub. Use `--no-hub` or `--local` to keep audio on your own network. `--local` also works on a satellite that is already paired, and then nothing contacts three.ws.

You can run the hub yourself:

```bash
HOME_SATELLITE_HUB_SECRET=<random secret> node src/index.js hub --port 8080
```

It serves `/healthz` and `/room?token=<token>`. Tokens are made with `signToken({ sid, role }, secret, ttlSeconds)` from [`src/token.js`](src/token.js), with the role `satellite` or `viewer`. Rooms are held in memory, so run one instance. The satellite gets its hub address and token from the server in `--api-base`, by `POST /api/home/satellite` with these bodies:

| Request | Reply |
|---|---|
| `{"action":"claim","code","name","version","area"}` | `satellite_id`, `secret`, and optionally `hub_url`, `hub_token`, `hub_token_exp`, `agent`, `name` |
| `{"action":"session","satellite_id","secret"}` | `hub_token`, `hub_token_exp`, and optionally `hub_url`, `agent` |

## Security

- Port 10700 has no password, because Wyoming has none. Anyone who can reach it can act as your Home Assistant and hear a microphone that is open. Keep both ports on a network you trust, or bind them with `--host`.
- `/healthz` needs no token. It shows the satellite's id, name and agent, its state, some counters and the reason a pairing failed, but no audio or text.
- A viewer token is checked when a viewer connects. It does not end a connection that is already open.
- `identity.json` holds the key that signs viewer tokens. To revoke every token, delete the file and restart.

## Set up a test Home Assistant

`scripts/provision-ha-pipeline.mjs` adds speech to text, text to speech, wake word and this satellite to a Home Assistant, and builds a pipeline from them:

```bash
HOME_ASSISTANT_TOKEN=... node scripts/provision-ha-pipeline.mjs \
  --url http://localhost:8123 --satellite <this machine>:10700 \
  --stt <host>:10300 --tts <host>:10200 --wake <host>:10400
```

The addresses are the ones Home Assistant uses to reach each service. It does not touch your other devices or your default pipeline. Two flags do: `--set-preferred` changes the default pipeline, and `--replace-existing` first deletes **every** Wyoming entry in that Home Assistant.

## Tests

```bash
npm test
```

The tests use real sockets on localhost and no network. The service was also run against Home Assistant 2026.12.4 with stand-in speech services.

## Licences

Apache-2.0. The protocol code follows the Wyoming reference implementation (MIT, Michael Hansen); its notice is in [NOTICE](NOTICE). The only dependency is [`ws`](https://github.com/websockets/ws) (MIT).
