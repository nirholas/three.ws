# Forge hardening: progress log

Handoff log for the `forge-hardening` campaign ([index](forge-hardening-00-INDEX.md)). Each entry is appended when an order is retired: what shipped, what was measured, and what is left for the owner. Newest last.

## 2026-12-08: order 181, desktop app and local generation (archived)

- **Measured first.** `/api/nvidia/stats` 7-day lanes: `trellis_selfhost` 2119 done, 12 failed (99.4%, protected), `trellis_nvcf` 370 done, 57 failed (86.7%, protected), `triposg` 12 done, 2 failed (open, under 20 jobs), `trellis2`, `hunyuan3d` and `pixal3d` no jobs. Production served commit `0167aacb7`.
- **Release links.** `/releases/forge/release.json` publishes 0.5.0 (2026-10-09) for Windows and Linux only. The Windows installer, the AppImage and the `.deb` all answer 200, and their sizes and SHA-256 sums match the feed (checked by streaming, with nothing saved or run). `latest.yml` and `latest-linux.yml` answer 200. `SHA256SUMS` and the bare directory answer 404, and nothing links to either.
- **Page.** `/forge-desktop` was already correct in every feed state: all platforms, a missing platform (macOS), phone, unpublished (404) and unreachable. Each state was checked in a browser on port 4181 against the live feed. `tests/forge-desktop-release.test.js` already covered those states. The Windows requirements row no longer promises a portable build the feed never had.
- **Fixed, test-first.** The desktop sidecar (`apps/forge-desktop/api/access_control.py`) now refuses any request whose `Origin` is not the app's own with 403, before the request runs. Before, CORS only hid the answer, so a foreign page holding the token could still change settings (`62595702f6`, `tests/test_api_security.py`).
- **Fixed, test-first.** When Forge for desktop held port 8765, the `/forge` "Use your GPU" panel said "Modly isn't running". It now runs a loopback-only no-cors check, says another app holds the port and refuses web pages, and adds no engine to the picker (`877ff0ed08`, `tests/modly-local.test.js`, `tests/forge-modly-panel.test.js`). Checked in a browser against the real access layer and against an empty port.
- **Docs.** `docs/forge-desktop.md` now states the real builds, the system requirements, how signing and checksums work, the local engine's security model and the panel's behaviour (`40db21c487`).
- **Found, not fixed.**
  - `apps/forge-desktop/tools/forge-cli/agent.py` never sends `X-Forge-Token`, and its `serve` command never sets `FORGE_API_TOKEN`, so every CLI request gets 401. The doc now says so.
  - `/modly` (`src/modly-page.js`) still shows the plain "not running" text when the port is refused.
- **Owner.** Deploy the web changes with `npm run deploy:gcp:full`, after the `deploy-runbook` skill. The sidecar origin check reaches users with the next desktop release, cut with the runbook in `docs/ops/forge-desktop-release.md`.
