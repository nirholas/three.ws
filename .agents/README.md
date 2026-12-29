# three.ws Core

The three.ws skill pack for Claude Code. Generate and rig 3D models and avatars, design
characters, create, sell and hire agents on three.ws, and use a wallet with x402 payments,
all from natural language.

## Skills

| Group | Skills |
| :---- | :----- |
| 3D creation | `generate-3d-model`, `3d-print`, `create-3d-avatar`, `rig-a-model`, `find-3d-assets`, `embed-three-ws-avatar`, `design-a-3d-character`, `render-a-character-sheet`, `make-a-2d-sprite-pack`, `build-a-character-select-scene`, `dance-video-to-avatars`, `anatomy` |
| Build on three.ws | `create-a-three-ws-agent`, `build-an-agent-skill`, `sell-an-agent-skill`, `hire-an-agent`, `connect-three-ws-mcp` |
| Wallet and x402 payments | `authenticate-wallet`, `fund`, `send-usdc`, `trade`, `search-for-service`, `pay-for-service`, `monetize-service`, `query-onchain-data`, `x402` |

Claude selects the right skill from the task. You can also call one explicitly, e.g.
`/three-ws-core:generate-3d-model`. The machine-readable index is
[`skills/skills-pack.json`](skills/skills-pack.json).

## Configuration

Making or rigging a model needs a free three.ws account. Create an API key at
[three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) and give it only the
scopes the task needs. The secret is shown once, so keep it in an environment variable and
never in a file in your repo.

Wallet skills use Coinbase's `awal` CLI and its own email sign-in, handled by
`authenticate-wallet`. Transfers and payments spend real money and are irreversible.

## License

Apache-2.0. The nine wallet and x402 skills are adapted from
[coinbase/agentic-wallet-skills](https://github.com/coinbase/agentic-wallet-skills), MIT,
Copyright (c) 2026 Coinbase: see
[LICENSE-coinbase-agentic-wallet-skills.md](LICENSE-coinbase-agentic-wallet-skills.md).
