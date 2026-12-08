# Audit reports

Generated and hand-kept audit output. The console sweep is the one with a gate.

## Console sweep

`npm run audit:console` drives every HTML route in `data/pages.json` through headless Chromium at desktop (1440x900) and mobile (390x844) and collects console errors, uncaught page errors, unhandled rejections and failed first-party requests. `--report` writes `console-sweep-<date>.md` here.

### Quiet-box rule

A reading is only evidence when the machine is quiet.

1. Check `uptime`. Run the sweep only when the 1-minute load average is below the core count (`nproc`). The report records the load at start and says so when the box was not quiet.
2. Start your own servers and point the sweep at them with `AUDIT_BASE`. A dev server owned by another session can vanish mid-run.
3. The tool re-runs failing routes serially and keeps the second reading. That clears a momentary spike but not a sweep run beside a long build. On 2026-09-09, 29 of 31 reported failures passed on a quiet box. Re-run just the failures once the load drops before acting on them.
4. Separate working-tree defects from deploy lag: run the repo's own API (`node server/index.mjs`, port 8080) and start Vite with `DEV_API_PROXY=http://localhost:8080`. A route that clears against the local API is deploy lag, not a defect.

5. On a fresh box, confirm headless Chromium can start before trusting the run. If the sweep dies at launch with `error while loading shared libraries` (for example `libatk-1.0.so.0`), the OS packages are missing, not the browser: run `sudo npx playwright install-deps chromium` once (and `npx playwright install chromium` if the browser itself is absent). Smoke-test with `node scripts/audit-console.mjs / /forge` first.

```bash
node --env-file-if-exists=.env --env-file-if-exists=.env.local server/index.mjs &
DEV_API_PROXY=http://localhost:8080 npx vite --port 3211 --strictPort &
AUDIT_BASE=http://localhost:3211 CONCURRENCY=3 npm run audit:console -- --report
```

### Budget and target

Plan the run before starting it. On 2026-12-08, at a 1-minute load of 150 to 190 on 32 cores, the sweep managed about 4 routes a minute against `https://three.ws` and about 1.5 a minute against a local Vite (each page's first transform is the bottleneck there), so the full 1,151 routes on both viewports would have taken 9 hours and more than a day respectively. On a quiet box it is far faster; on a busy one, sweep the money pages and any route you changed instead, and leave the full run for a quiet window.

`AUDIT_BASE=https://three.ws` sweeps the live site with no local servers at all. It measures what users get, so a page added since the last deploy reads as a 404 (deploy lag); re-run each failure against your own Vite before calling it a defect. The report's **Target** line names the server it measured.

### Baseline gate

`scripts/audit-console.baseline.json` maps route to viewport to the accepted error count. The target is empty. The sweep exits non-zero only when a route/viewport exceeds its baseline, and prints each new error plus any count that dropped. After fixing errors, ratchet the file down with `--update-baseline` (it rewrites only the routes and viewports that were measured and drops zeros). Never add an entry to hide a defect: fix the source, or filter environment noise in `scripts/lib/console-noise.mjs` with a stated reason.

Pure logic lives in `scripts/lib/console-baseline.mjs`, tested by `tests/console-baseline.test.js`. The rules for when an error is the machine rather than the page (a crashed or closed browser triggers a relaunch and re-read, and a refused connection triggers a wait for the dev server) live in `scripts/lib/console-harness.mjs`, tested by `tests/console-harness.test.js`.

### Reports

- `console-sweep-2026-09-04.md`, `-09-07.md`, `-09-09.md`: earlier sweeps. The 09-09 one was taken at load 80 to 100 and its failure list is mostly noise.
- `mobile-perf-2026-11-03.md`: mobile performance re-measure from `scripts/mobile-perf.mjs` (budget enforced by `--budget`).
- `python-deps-2026-09-07.md`: first OSV scan of the Python worker requirements files.
