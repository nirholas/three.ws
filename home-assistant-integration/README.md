# three.ws for Home Assistant

**three.ws for Home Assistant is a HACS custom integration that connects a Home Assistant on your
local network to [three.ws](https://three.ws), so a 3D AI agent with a voice can see and control
your smart home, over one outbound connection and with no port forwarding.**

[![Open your Home Assistant instance and add this repository to HACS.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=nirholas&repository=three-ws-home-assistant&category=integration)
[![Open your Home Assistant instance and start setting up three.ws.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=three_ws)

Put a 3D agent with a voice in front of your house, from a Home Assistant that only exists on
your own network.

[three.ws](https://three.ws) can already connect to a Home Assistant that has a remote https
address. Most installs do not have one: they sit on a LAN behind a router, with no port forwarded
and nothing public, and three.ws runs on the internet, so there is no address for it to dial.

This integration is the answer for those. **Your house dials three.ws, and three.ws never dials
your house.**

- Nothing listens on your network. No port is forwarded. No firewall rule changes.
- No tunnel daemon, no third-party service, no other account.
- **three.ws never receives a Home Assistant token.** This integration signs in to Home Assistant
  on your own machine, with a credential it makes for itself, that never leaves the house.

Works on every install type: Home Assistant OS, Supervised, Container and Core. Needs Home
Assistant 2024.12.0 or newer.

---

## Install

### Through HACS

The first button above does steps 1 to 3 for you. By hand:

1. Open HACS, then the three-dot menu, **Custom repositories**.
2. Add `https://github.com/nirholas/three-ws-home-assistant`, category **Integration**.
3. Install **three.ws**, then restart Home Assistant.
4. **Settings, Devices and services, Add integration, three.ws.**

### By hand

1. Download the latest release.
2. Copy `custom_components/three_ws` into your Home Assistant `config` folder.
3. Restart Home Assistant, then do step 4 above.

## Pair it

1. In three.ws, open [three.ws/smart-home](https://three.ws/smart-home), choose **Connect a home
   that is only on my network**, and press **show me a code**.
2. Paste that code into the integration's setup dialog.

The code works once and lasts ten minutes. If it expires, get another one: it goes back to the
same home, not a second one.

That is the whole setup. The three.ws tab flips to connected on its own within a few seconds.

## What it adds to Home Assistant

One entity, named **three.ws connection** on the device three.ws created for this home (so its
entity ID is `binary_sensor.<home name>_three_ws_connection`), so you can see the state of the
link from your own dashboard without opening three.ws:

| Attribute | What |
|---|---|
| `relay_id` | This home's public handle. Not a secret. |
| `open_sessions` | How many connections three.ws currently holds |
| `refused_messages` | How many messages this integration refused as outside the allowlist |
| `last_error` | The last reason the link dropped, if any |

It also creates one system user, **three.ws relay**, visible in Settings, People. That is how it
signs in to your own Home Assistant locally, the same pattern the built-in Supervisor integration
uses. Deleting the integration deletes that user and its credential.

## What three.ws can do through this

Everything it can do is fixed by an allowlist that this integration enforces on your machine,
independently of anything three.ws says. It is shipped as `allowlist.json` inside this
integration, generated from the relay's own source, so the two cannot quietly disagree.

**Permitted:** reading entity states, reading your floor, area, device and entity registries, the
live state subscription, and calling device services.

**Refused outright, and no confirmation anywhere unlocks them:** every service on
`shell_command`, `python_script`, `hassio`, `supervisor`, `backup`, `update`, `cloud`, `config`,
`auth`, `command_line`, `recorder`, `logger`, `system_log` and `downloader`, plus
`homeassistant.restart`, `homeassistant.stop`, `homeassistant.set_location`, the reload services,
and persistent notifications (`persistent_notification.create` and `notify.persistent_notification`).
Those administer your machine rather than a device: they would wipe your history, rewrite your
logs, write files to the host, or move your home, so this integration never runs them on
three.ws's behalf.

There is no path through this integration that lets three.ws pick an arbitrary URL, run arbitrary
code, or reach anything else on your network.

**Unlocking, opening and disarming are permitted, and that is deliberate**, because a smart-home
agent that cannot unlock your door when you ask it to is not a smart-home agent. Every one of them
stops on the three.ws side and waits for a person to approve it explicitly, and every one of them
is written to an audit log there and to your own Home Assistant logbook here.

Read [the threat model](https://github.com/nirholas/three.ws/blob/main/docs/home-relay-threat-model.md)
before you decide. It is specific about what a compromise of three.ws would mean for your house,
and it does not undersell it.

## Remove it

Delete the integration in Home Assistant. Its outbound connection closes and the local credential
it created is deleted. Disconnecting from the three.ws side works too, and takes effect
immediately at both ends.

## Troubleshooting

**"Home Assistant could not reach three.ws"** during pairing: this machine has no outbound
internet access, or something is blocking it. The integration only ever makes outgoing
connections, so nothing needs to be opened inbound.

**"That pairing code is not recognised"**: codes expire in ten minutes and work once. Generate
another in three.ws.

**"This three.ws integration is too old for the relay"**: update it in HACS and restart. The
pairing survives an update; nothing has to be redone.

**"Pairing failed. Check the Home Assistant log"**: three.ws answered with something unexpected.
The log line says what. The usual cause is a captive portal or a proxy answering in place of
three.ws, so check that this machine reaches `https://three.ws` directly.

**The connection sensor is off**: the integration is not dialled in. It retries with backoff and
comes back on its own. `last_error` says why. Nothing needs re-pairing.

## FAQ

### Do I need to forward a port, open a firewall rule or run a tunnel?

No. The integration opens one outgoing WebSocket from your Home Assistant to three.ws and keeps
it open. Nothing listens on your network, and there is no tunnel daemon or third-party relay
account.

### Does three.ws get my Home Assistant access token?

No. The integration creates its own local system user and signs in to Home Assistant on your
machine. That credential never leaves the house, and deleting the integration deletes it.

### Which Home Assistant installs does it work on?

Home Assistant OS, Supervised, Container and Core, on Home Assistant 2024.12.0 or newer.

### What can the three.ws agent do in my home?

Read entity states, read your floor, area, device and entity registries, follow live state
changes, and call device services. Everything else is refused by an allowlist that runs on your
own machine (see [What three.ws can do through this](#what-threews-can-do-through-this)).

### Can it unlock my door or disarm my alarm?

Yes, when you ask it to, and only after a person approves that specific action on the three.ws
side. Every unlock, open and disarm is written to an audit log on three.ws and to your own Home
Assistant logbook.

### My Home Assistant already has a public https address. Do I need this?

No. three.ws can connect to a Home Assistant with a remote https address directly. This
integration is for the installs that have no public address at all.

### What happens if three.ws itself is compromised?

An attacker who controls the relay could read the state of every home connected at that moment
and call device services in it, including unlocking locks and disarming alarms, because the human
approval step lives on the three.ws side. They still could not run code on the host, restart or
reconfigure Home Assistant, read any Home Assistant credential or reach anything else on your
network, because the allowlist is enforced again on your machine. Service calls are capped at 60 a
minute and every one is recorded in your own logbook. The
[threat model](https://github.com/nirholas/three.ws/blob/main/docs/home-relay-threat-model.md)
covers this in full. If that trade is not acceptable, use a remote https address instead of this
integration.

## Developing on it

```
custom_components/three_ws/
  __init__.py       setup, the local system credential, teardown
  config_flow.py    pairing, the only place a code is entered
  relay_client.py   the outbound socket, and session multiplexing
  ha_link.py        one authenticated loopback connection to this Home Assistant
  allowlist.py      the allowlist, enforced here, independently of the relay
  allowlist.json    generated from services/home-relay/src/protocol.js
  binary_sensor.py  the connectivity entity
```

The integration's own tests run against a real Home Assistant core:

```
pip install pytest-homeassistant-custom-component
pytest
```

The relay side, the protocol and its tests live in the
[three.ws repository](https://github.com/nirholas/three.ws): `services/home-relay/`,
`docs/home-relay.md`, and `tests/home-relay-*.test.js`.

## Security

Report a vulnerability privately, as described in [SECURITY.md](SECURITY.md).

## License

Apache-2.0.
