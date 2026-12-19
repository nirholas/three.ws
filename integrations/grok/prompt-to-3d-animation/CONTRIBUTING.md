# Contributing

Thanks for helping improve Prompt to 3D Animation.

## Getting set up

```bash
cd examples/prompt-to-3d-animation/typescript
npm install
npx playwright-core install chromium
npm run typecheck
npm test
```

`npm test` runs against a mock of the Grok API, so it needs no API key and costs nothing. Use
`npm run test:live` only if you want to spend money on real runs. It stops before $15 (`LIVE_CAP_USD`).

## Pull requests

- Keep everything the app needs inside `examples/prompt-to-3d-animation/`, because that folder is copied into
  the xAI cookbook as is.
- Add or update tests for any behavior change.
- Make sure `npm run typecheck` and `npm test` pass.
- For changes to capture or retargeting, describe what you tested on and, if you can, include a before-and-after
  screenshot or a `check.png`.

## Reporting problems

Open an issue with the move you typed, the options you used, and the `report.json` from `output/<move>/`.
Remove any secrets first. For security problems, follow [SECURITY.md](SECURITY.md) instead.

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
