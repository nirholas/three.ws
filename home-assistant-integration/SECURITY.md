# Security policy

This integration sits between a home and the internet, so security reports get priority.

## Supported versions

Only the latest release receives fixes. Update through HACS and restart Home Assistant. Pairing
survives an update.

## Reporting a vulnerability

Do not open a public issue. Report privately, either way:

- GitHub: **Security, Report a vulnerability** on
  [nirholas/three-ws-home-assistant](https://github.com/nirholas/three-ws-home-assistant/security/advisories/new).
- Email: [security@three.ws](mailto:security@three.ws). The full disclosure policy is at
  [three.ws/trust](https://three.ws/trust#disclosure).

Include the integration version (Settings, Devices and services, three.ws), your Home Assistant
version and install type, and the steps to reproduce.

## Scope

In scope: anything that lets three.ws, the relay, or anyone on the network path do more inside a
home than the allowlist in `custom_components/three_ws/allowlist.json` permits, leaks the local
credential this integration creates, or accepts a pairing it should refuse.

What a compromised relay can and cannot do by design is written down in the
[threat model](https://github.com/nirholas/three.ws/blob/main/docs/home-relay-threat-model.md).
Behaviour that matches it is not a vulnerability, but a gap between the document and the code is.
