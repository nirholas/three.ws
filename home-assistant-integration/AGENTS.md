# AGENTS.md

Guidance for AI coding agents working in this repository.

## What this is

A Home Assistant custom integration (domain `three_ws`), distributed through HACS. It opens one
outbound WebSocket from a LAN-only Home Assistant to the three.ws home relay and multiplexes
three.ws sessions over it. It never listens on the network and never sends a Home Assistant token
out of the house.

## Source of truth

This repository is exported from the three.ws monorepo
([nirholas/three.ws](https://github.com/nirholas/three.ws), folder `home-assistant-integration/`)
by `scripts/export-hacs-repo.mjs`. Make changes there, then re-export. An edit made only here is
overwritten by the next export.

`custom_components/three_ws/allowlist.json` is generated from
`services/home-relay/src/protocol.js` in the monorepo. Never edit it by hand: the relay and this
integration enforce the same list, and a drift between them is a security bug.

## Layout

```
custom_components/three_ws/
  __init__.py       setup, the local system credential, teardown
  config_flow.py    pairing, the only place a code is entered
  relay_client.py   the outbound socket and session multiplexing
  ha_link.py        one authenticated loopback connection to this Home Assistant
  allowlist.py      enforces allowlist.json, independently of the relay
  binary_sensor.py  the connectivity entity
  brand/            icons HACS and Home Assistant show
tests/              pytest suite that runs against a real Home Assistant core
```

## Commands

```sh
pip install pytest-homeassistant-custom-component
pytest                                     # the integration's tests

# Home Assistant's manifest and integration validator, locally
docker run --rm -v "$PWD":/github/workspace ghcr.io/home-assistant/hassfest
```

## Rules

- Bump `version` in `custom_components/three_ws/manifest.json` for every release, and cut a GitHub
  release with the same tag (`v1.2.3`). HACS installs from releases.
- Keep `requirements` empty unless a dependency is unavoidable: everything used ships with Home
  Assistant core.
- Anything that widens what three.ws can do inside a home also needs the threat model in the
  monorepo (`docs/home-relay-threat-model.md`) updated in the same change.
