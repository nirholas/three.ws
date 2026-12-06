# Submitting three.ws to Monid

Monid lists a provider through a pull request to <https://github.com/monid-ai/monid> that adds `connectors/threews/`, followed by an email to Monid. The steps follow that repository's README ("Add a connector") and its reference connectors (`connectors/exa`, and `connectors/suzanne` for the mixed sync and async pattern), checked 2026-12-06 at monid-ai/monid `210ad13`.

## What was validated (2026-12-06)

- `deno fmt --check`, `deno lint` and `deno check` pass on `connectors/threews` and `connectors/ids.lock.json`.
- The connector's replay suite passes offline: 13 passed, 3 live tests skipped with no key.
- The live text-to-3d and image-to-3d tests pass against production with a real API key. The image chain in `fixtures/job-succeeded.json` was captured with Monid's own `deno task record`.
- Upstream CI runs only `deno task check` and `deno task test`. `deno task version:check` reports no contract-surface change.

## Owner steps

1. **Deploy first.** `POST /api/print/color` is committed (a96a5c6a1a) but production answers 404 for it, so a Monid reviewer calling `threews#api/print/color` would fail. Run `npm run deploy:gcp:full`, then confirm the color live test passes (see README "Verify").
2. Run `integrations/monid/submit.sh`. It runs the local check, forks monid-ai/monid to your GitHub account, adds the connector and the three ids on branch `add-threews-connector`, runs `deno task check` and the connector suite in the fork, and asks before it pushes and opens the pull request with [PR_BODY.md](./PR_BODY.md).
3. Email <support@monid.ai> with the PR link, the API docs link and the company name. Text to send:

   > Subject: three.ws connector PR
   >
   > Hi Monid team, we opened a pull request adding the three.ws connector: <PR link>. It has three endpoints: text to 3D, photos to 3D, and a colored model to a multi-filament 3MF print. API docs: https://three.ws/docs/forge. Company: three.ws. Create a free API key at https://three.ws/dashboard/api-keys if you want to run the live tests. Happy to answer any review questions.

   The alternative to the email is Monid's form: <https://forms.gle/NLPchCCwnTP6zQhV8>.
4. After it merges, flip the `monid` entry in `data/listings.json` to `live` with the provider's Monid URL and run `npm run listings:build`.

## Open questions for the Monid review

- **Provider payout is not documented.** Monid charges callers per call, but its README does not say whether or how a provider is paid, or whether the provider's own key or Monid's key makes the upstream call. Ask in the email. The connector bills the high tier against the API key the call carries, so whichever key Monid uses pays three.ws directly.
- **Monid's own x402 payments settle on EVM networks only.** That affects how Monid callers pay Monid, not this connector: three.ws is reached with a plain Bearer API key and needs no wallet.
