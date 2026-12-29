# Connecting a home that is only on your network

Most Home Assistant installs cannot be reached from the internet. They live on a LAN behind a
router, with no port forwarded and no public address, and three.ws runs on the public internet, so
there is no address for us to dial. That is not a minority case: it is the default install.

This page is how those houses connect anyway. **The house dials three.ws, and three.ws never
dials the house.**

If your Home Assistant already has a remote https address (Home Assistant Cloud, or your own
reverse proxy), you do not need any of this. Connect it at [three.ws/smart-home](https://three.ws/smart-home)
with a long-lived access token and you are done.

---

## For someone with a house

### What gets installed

One Home Assistant integration, from [HACS](https://hacs.xyz). It opens a single outgoing
WebSocket to three.ws and keeps it open.

- Nothing listens on your network.
- No port is forwarded, and no firewall rule changes.
- No tunnel daemon, no third-party service, no account anywhere else.
- **three.ws never receives a Home Assistant token.** The integration signs in to Home Assistant
  on your own machine with a credential it creates for itself, which never leaves the house.

### Installing it

1. In three.ws, open [/smart-home](https://three.ws/smart-home), choose **Connect a home that is
   only on my network**, and press **show me a code**. Leave that tab open: it has a ten-minute
   countdown on it.
2. In Home Assistant, open HACS, then **Custom repositories**. Add
   `https://github.com/nirholas/three-ws-home-assistant`, category **Integration**.
3. Install **three.ws** and restart Home Assistant.
4. **Settings, Devices and services, Add integration, three.ws.** Paste the pairing code.

The three.ws tab flips to connected on its own within a few seconds. From there the house behaves
exactly like any other connected home: the same rooms, the same scenes, and the same rule that
unlocking, opening and disarming always stop and ask a person first.

To install without HACS, download the latest release, copy `custom_components/three_ws` into your
Home Assistant `config` folder, restart, and do step 4.

The integration lives in its own repository,
[`nirholas/three-ws-home-assistant`](https://github.com/nirholas/three-ws-home-assistant), which
carries the integration's pytest suite plus a `SECURITY.md` and an `AGENTS.md` alongside the README.

### What it can and cannot do

Read [the threat model](home-relay-threat-model.md). It is written for someone deciding whether to
install this, and it is specific about the blast radius rather than reassuring.

The short version: three.ws can read your entities and your room layout, and it can call device
services, including ones that unlock doors after you approve them. It cannot run anything on the
machine Home Assistant lives on, cannot restart or reconfigure your instance, cannot purge your history or rewrite your logs, cannot reach
anything else on your network, and holds no Home Assistant credential. Someone who took over the
relay itself could call those same device services, unlocking included, without your approval; the
threat model says exactly what that position gets.

### Disconnecting

Either end works, and either end is immediate:

- **In three.ws:** disconnect the home. The house's outbound socket is dropped at the relay in the
  same request, and it is refused if it tries to dial back in.
- **In Home Assistant:** delete the three.ws integration. Its socket closes, and it deletes the
  local credential it made for itself.

### When it says the home is not answering

That means the integration is not currently dialled in, which almost always means Home Assistant
is restarting or the machine is off. There is nothing to re-pair. It dials back in on its own,
measured at about ten seconds after Home Assistant finishes starting.

The integration also exposes a `binary_sensor` inside Home Assistant, so you can see the state of
the link from your own dashboard: connected or not, with the last error and the number of refused
messages as attributes.
