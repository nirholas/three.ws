# Repository guards

This repository has no CI. GitHub Actions is unavailable on this account, so nothing runs your code when you open a pull request, and nothing blocks a bad merge. What protects the codebase instead is a set of small, fast, local guards wired into paths you cannot skip: the prebuild, the gate, the deploy build, and the git pre-push hook.

This page explains what each guard protects, when it runs, and how to add one. Everything here tracks [`data/guards.json`](https://github.com/nirholas/three.ws/blob/main/data/guards.json), and [`scripts/audit-guards.mjs`](https://github.com/nirholas/three.ws/blob/main/scripts/audit-guards.mjs) checks the two against each other on every gate run: every stage claim has to be true against the real npm chains, and every registered guard has to appear in a table below. So neither the stage column nor the guard list can quietly go stale.

Browse the same data as an interactive page at [/guards](/guards).

---

## The one rule

**A guard that is not wired into an unavoidable path protects nothing.**

Every failure this system exists to prevent had a checker that could have caught it. In several cases the checker already existed and simply was not run: eight working audit scripts sat in `scripts/` with no npm script at all, discoverable only by reading the directory. One of them stated in its own header that it was "wired as `npm run audit:console`" when no such script existed.

So the rule for adding a guard is not "write a checker." It is: **write the checker, then give it a home in a stage that runs whether or not anyone remembers it.**

---

## The stages

Guards are grouped by when they run, cheapest first.

### Prebuild

Runs on every `npm run build`, automatically.

These regenerate the page index and then immediately re-audit it, so a page cannot be advertised in `data/pages.json` and unreachable in the same build. Nothing to invoke by hand.

### Gate

```bash
npm run gate
```

The composite correctness sweep, and the one command to run before you call a feature done. It chains the CLAUDE.md truth check, the critical-path tests, and every offline audit.

Order is deliberate: the merge-conflict scan runs first because it costs seconds while the test stage costs minutes, and a conflict marker is a syntax error that neither eslint nor vitest will catch.

Do not pipe the gate through `head` or `tail`. Doing so closes the pipe early and npm exits with a broken-pipe error that looks exactly like a real failure. Redirect to a file instead:

```bash
npm run gate > /tmp/gate.log 2>&1; echo "exit=$?"
```

### Deploy build

```bash
npm run build:gcp
```

Guards that can only judge a finished artifact: whether a Node-only module leaked into the browser bundle, whether `dist/` holds every file the image needs, and whether every declared page resolves against the real route table.

The order inside this chain is load-bearing. The frontend build empties `dist/`, so everything that writes into it must come after. `build:gcp` already encodes the correct order, and `npm run check:claude` verifies that the runbook in `CLAUDE.md` still describes it accurately.

### Deploy submit

```bash
npm run deploy:gcp:submit
```

The last gate before code leaves the machine, and the only one that can see the finished artifact and the database it is about to ship over at the same time. It checks that no migration is pending, that nothing the server imports at runtime would be excluded from the build context, that the decoder assets `dist/` must carry are really there, that the lockfile survives an `npm ci` dry run under the exact npm the Dockerfile pins, and that every handler and shared module under `api/` still imports without throwing. A failure here is still cheap: nothing has been deployed.

### Pre-push

Runs automatically on `git push`. Installed into `.git/hooks` by [`scripts/setup-git-hooks.mjs`](https://github.com/nirholas/three.ws/blob/main/scripts/setup-git-hooks.mjs), which `postinstall` runs on every `npm install`, so a fresh clone is covered without a setup step.

The hook checks the CLAUDE.md hard rules against **exactly the commits being pushed**, using the remote and local shas git hands it on stdin:

```
node scripts/check-rules.mjs --base <remote sha> --head <local sha>
```

The same run also lints the subject line of every pushed commit: a generic subject such as `sync working tree`, `wip` or `update`, or one shorter than 15 characters after the type prefix, rejects the push. Fix it with `git commit --amend` (last commit) or a rebase. Merge commits and the neutral revert wording are exempt.

That scoping is the whole design. Several agents share this working tree, so a check against the worktree would block your push over somebody else's half-finished file. Diffing two commits sees only your work. It also means a violation introduced and fixed within the same push range does not block, because the two-endpoint diff shows the net result.

For the same reason the hook deliberately runs **only** this check, never `npm run gate`: the gate audits worktree state, and a requested push must not fail because of another agent's in-flight work.

Emergency bypass:

```bash
SKIP_PUSH_CHECKS=1 git push
```

### On demand

Guards that need a browser, live credentials, or a network round trip. They cannot sit on an automatic path without making it flaky, so each one has an npm script and you run it when you touch the area it covers.

---

## The guards

Run `npm run audit:guards` to print the current count and per-stage breakdown. The full table below is the same data as [`data/guards.json`](https://github.com/nirholas/three.ws/blob/main/data/guards.json).

### Correctness of the repo itself

| Guard | Command | Protects |
|---|---|---|
| Merge-conflict markers | `npm run check:conflicts` | No unresolved conflict marker can be built or deployed. |
| CLAUDE.md truth check | `npm run check:claude` | Every script, path, count, and runbook step named in CLAUDE.md matches the repo. |
| Vendored worker modules | `npm run check:vendored` | Every copy of a shared worker module (`worker_security.py`, `oin.py`, `oin_upload.py`, `gltf_meshopt.py` and its test) is byte-identical across all workers. |
| No unbounded outbound call | `npm run check:fetch-timeouts` | Every fetch to a third-party host carries a deadline, so one stalled upstream cannot hold a request until the platform kills it. |
| Hard rules, diff scoped | `npm run check:rules` | The CLAUDE.md hard rules on the lines you changed, and the post-quantum downgrade rule: an added line that turns on legacy TLS, pins key exchange to classical groups, moves a container to a runtime without ML-KEM, picks AES-128 or a broken cipher, or performs classical key establishment fails unless it carries `pq-allow: <reason>` ([crypto inventory](security/crypto-inventory.md#detection)). |
| The guard registry | `npm run audit:guards` | Every guard is registered and every stage claim is true. |
| Skills seed drift | `npm run check:skills-seed` | `data/skills/seed.json` still matches the SKILL.md files it is generated from, so a skill cannot read one way on disk and another in the marketplace. |
| Agent Skills pack manifest | `npm run check:skills-pack` | `.agents/skills/SKILLS.md` and `skills-pack.json` still describe the skill folders on disk, and every category they count has a description. |
| Standalone skill repos | `npm run check:skill-repos` | Every published standalone skill repo still selects at least one skill, and every skill it would ship has a `SKILL.md`. |
| Published 3D skill bundle | `npm run check:openai-skills` | `public/skills/3d-studio/` is byte-identical to the `.agents/skills` folders it is generated from, so the bundle strangers download is the one this repo ships. |
| ClawHub skill copy drift | `npm run check:clawhub-skills` | `integrations/clawhub/three-ws/skills` is exactly what the build generates from `public/skills/3d-studio`, so the copy published to ClawHub carries the current instructions and derived runtime requirements. |
| Hosted CLI script signatures | `npm run check:cli-scripts` | Every `public/cli/*.sh` has a checksum and a valid ed25519 signature matching its exact bytes, so the scripts users pipe into a shell can be verified. |
| Cron time budget wiring | `npm run check:cron-budget-wiring` | Every cron that `vercel.json` grants more than the 120s default exports that budget and passes it into `wrapCron`, so a long run is not cut off with a 503. |
| MCP tool annotations and prompts | `npm run test:mcp-surface` | Every tool on every MCP server sets all four hint booleans and carries a when-to-use sentence, and prompts only reference tools that exist. |
| Agent Skills specification | `npm run check:skills-spec` | Every three.ws-authored skill under `.agents/skills` has a `SKILL.md` whose frontmatter name equals its folder and passes the agentskills.io field rules. |
| Well-known skills index | `npm run check:well-known-skills` | The published `/.well-known/agent-skills` index and its `SKILL.md` copies equal what the generator produces, so registries never install a stale skill. |
| Postman collection sync | `npm run check:postman-collection` | The checked-in Postman collection is byte-identical to what the OpenAPI spec generates. |
| Motion signature index | `npm run audit:motion` | `public/animations/signatures.json` describes the clips that are actually baked, so a rebake cannot leave `/gestures` and the walk-layer tables describing motion that no longer exists. |
| One `<model-viewer>` build | `npm run check:model-viewer` | Every `<model-viewer>` reference in tracked source names one version, no version is served under two integrity hashes, and the vendored copy matches. |
| Quoted MCP counts | `npm run check:mcp-counts` | Every tool, resource and prompt count a living doc quotes for a three.ws MCP server equals the census in `public/tools.json`; `--fix` rewrites the markers. |
| Landing-page metadata | `npm run check:landing-meta` | The `<title>`, `<meta>` descriptions and their translated catalog values on the homepage, /forge, /create, /anatomy and /grok never name watsonx or Granite again. Runs in `scripts/test-gate.mjs`, inside `gate` and first in the Oracle release. |
| Unified MCP endpoint registry | `npm run check:mcp-tools` | The unified `/mcp` registry builds with no name collisions, every tool has a group and tier in the policy table, no hosted tool is dropped, `public/tools.json` carries the current unified census, and `vercel.json` routes `/mcp`. |
| Site-builder pinned releases | `npm run check:site-builder-embeds` | The WordPress, Framer and Webflow pinned-release files name the same `<agent-3d>` release as the release ledger; `--fix` regenerates them. |
| Agent eval smoke gate | `npm run evals:gate` | The agent loop the platform serves still clears the smoke suite (`evals/suites/smoke.json`) at its `gate.minScore`, scored task by task against the pinned eval model; skips with exit 0 when no model key is configured. |
| Design-token ratchet | `npm run audit:tokens` | Hardcoded colour hexes cannot creep back past a committed baseline. |
| Interactive-state ratchet | `npm run audit:states` | A selector that declares cursor:pointer cannot ship without a hover rule behind it. |
| Legacy button family ratchet | `npm run audit:buttons` | A per-page button class family that was migrated onto the canonical .btn system cannot reappear. |
| UX Flow Atlas drift | `npm run audit:ux-flows` | Every route cited in a UX Flow Atlas heading resolves, every cited source file exists in the strict clusters, and page coverage can only grow. |
| Motion ratchet | `npm run audit:motion-tokens` | A transition cannot spell its duration or easing as a literal past a committed baseline. |
| 3D standards ratchet | `npm run audit:3d` | A WebGL view cannot build its renderer outside the guarded factory, skip the pixel-ratio cap, ignore reduced motion on a turntable, or spell its exposure, lens, stage colour or damping as a literal past a committed baseline. Standard: [3d-standards.md](./3d-standards.md). |
| Credential material | `npm run check:secrets` | No dotenv file, private key, keystore, or downloaded cloud credential becomes a tracked file, and no added line carries a provider-issued key. |
| Python worker dependencies | `npm run audit:deps` | No pinned Python dependency in `workers/`, `services/` or `packages/` carries a known vulnerability in the OSV database. Needs network, so it runs on demand rather than in the gate. |
| Edge TLS posture | `npm run check:tls` | The public edge refuses TLS 1.0 and 1.1, offers only AEAD suites on TLS 1.2, and negotiates hybrid post-quantum key exchange (X25519MLKEM768) on TLS 1.3. Needs network, so it runs on demand, after a load balancer or certificate change. |
| DNS security posture | `npm run check:dns` | three.ws keeps a healthy DNSSEC chain with unexpired signatures, a CAA set that names the CAs its certificates renew with, and SPF, DKIM and DMARC for every sending domain. Needs network, so it runs on demand. |
| Dead code | `npm run audit:dead-code` | Report only. Runs pinned knip over `knip.json`, writes `reports/dead-code.json` (gitignored). Candidates, not verdicts: see [ops/dead-code.md](ops/dead-code.md). |
| Secrets in history | `npm run audit:secrets-history` | Pinned, checksum-verified gitleaks over every commit with `.gitleaks.toml`. Prints rule, file and commit, never the secret. Exit 1 on an unallowlisted finding. Complements the diff-scoped `check:secrets`. |
| iOS app icon | `npm run check:ios-icons` | The committed iOS icon and launch images are exactly what the current brand mark produces, and the icon carries no alpha channel. |
| macOS app icon | `npm run check:macos-icon` | The ten committed Mac icon sizes and their Contents.json are exactly what the current brand mark produces. |
| iOS app native layer | `npm run check:ios-app` | The iOS share extension is a real, embedded target with every file it needs, every target ships one `MARKETING_VERSION`, the app and the extension join the same App Group, and the Swift plugin, quick actions and scene delegate still match the routes and calls the site makes. Green means the halves agree, not that the Swift compiles. |
| Apple glance widget | `npm run check:apple-widget` | Both Xcode projects that build the Agent glance widget are consistent, every shared Swift source belongs to the targets that need it, and the Swift client still agrees with `api/glance/mine.js` on the endpoint, the headers, the states, the sizes and the token shape. |
| Windows glance widget | `npm run check:windows-widget` | The widgets member in `vite.config.js`, the glance service worker, the two glance endpoints and the Adaptive Card all agree: every field the board requires is present, the declared icons and screenshots exist at the sizes claimed, the worker handles all six board lifecycle events and registers the advertised refresh, and the card expands in the board's own templating engine with no unbound expressions and no dead button targets. |
| Windows glance widget, as deployed | `npm run check:windows-widget:live` | The same contract against what an origin is really serving: the manifest it declares, the worker bytes it returns, the picker assets it serves, and whether the Adaptive Card the board would fetch expands in that engine when bound with the deployed worker's own payload builder. Everything above it passes on a commit that has not shipped, which is how production served a card that drew nothing while this tree was green. Needs network, so it runs on demand, after a deploy. |

### Routing and pages

| Guard | Command | Protects |
|---|---|---|
| Route documentation | `npm run audit:pages` | Every human-facing route is documented in `data/pages.json`, and no page is submitted for indexing while its own HTML answers noindex or robots.txt disallows its path. |
| Declared pages resolve | `npm run check:pages` | Every page declared in `data/pages.json` is actually reachable. |
| Routing and 404 model | `npm run audit:routes` | Catalog pages reachable, unknown paths reach the designed 404, no shadowed routes. |
| Route shadowing | `npm run audit:route-shadowing` | Every handler under `api/` that looks routed can actually be reached through the production router's walk of `vercel.json`. |
| API handlers export a body | `npm run audit:handlers` | No API handler ships empty or without an export. |
| The `[hidden]` guard | `npm run audit:hidden-guard` | Every page resolves the CSS that makes `hidden` actually hide. |
| Site link integrity | `npm run audit:links` | Every navigable target resolves to a real route or file, and no public doc embeds an image from a `docs/` folder the build keeps off the site (`scripts/lib/private-docs.mjs`), which renders on the dev server and 404s in production. |
| On-page SEO | `npm run audit:seo` | Across the pages we ask Google to index: no duplicate title or description, every canonical self-referential, no sitemap entry answering noindex or a non-200, and structured data that parses. Reads a live origin, so `--base` points it at a preview. |
| MCP connection catalog | `npm run check:mcp-catalog` | `data/mcp-catalog.json`, the external MCP servers an owner can connect on `/integrations/mcp`, passes the same validator the API runs at request time, so a malformed entry fails the build instead of 500ing the integrations page. |
| Embed SRI pins | `npm run check:sri-pins` | Every documented `<agent-3d>` script tag that pins a released version carries the integrity hash the release ledger recorded for it, so a copied snippet is never refused by the browser. `--fix` rewrites stale hashes. `check:dist` runs the same check on every deploy build. |
| Awesome list freshness | `npm run check:awesome` | `awesome/README.md` and `public/awesome.json` still match `data/awesome.json`, the source both are generated from. |
| Prompt library freshness | `npm run check:prompt-library` | `public/prompts.json` and `public/prompts.txt` still match `data/prompt-library.json`, and every prompt in that source is well formed: unique id, known category and setup tier, balanced `<placeholder>` brackets, and links that resolve to real routes. |
| Awesome list link health | `npm run awesome:links` | Every url in the Awesome 3D Agents list still answers, and none is listed twice. Manual on purpose: it calls a hundred-odd third-party hosts, and it tells a bot-filter 403 apart from a dead link. |

### Docs and contracts

| Guard | Command | Protects |
|---|---|---|
| Documentation integrity | `npm run audit:docs` | No dead relative link, no site link that matches no route, no command naming a missing script, no `packages/*` or `workers/*` directory without a README, and no public doc that is live but unregistered in `data/pages.json` (or declared there with no article behind it). |
| Upstream resilience ratchet | `npm run audit:upstreams` | No new call to a third-party service without a deadline, and no existing one quietly getting weaker. |
| Tutorial reachability | `npm run check:tutorials` | Every tutorial appears in the library manifest, has its markdown on disk, and is registered in `data/pages.json`. |
| Documentation drift budget | `npm run check:docs-freshness` | No more docs describe code that changed after they were written than `data/docs-freshness-budget.json` allows. The budget is a ratchet: it only goes down, and raising it needs a recorded reason. |
| OpenAI directory field limits | `npm run check:openai-fields` | Every field pasted into the OpenAI Plugin Directory form fits under the length the portal silently truncates at, and each tool justification is one sentence describing behavior. |
| Home lane translation keys | `npm run i18n:home` | Every string the connected home speaks from JS has a key in `public/locales/en.json` whose English matches the code exactly, and no source value bakes a user's own room or device name into a translatable sentence. |
| Language picker parity | `npm run check:i18n` | Every locale in `.i18nrc.json` has a catalog at or above the manifest threshold, and `public/locales/manifest.json` lists exactly the languages those catalogs justify, so a language cannot silently drop out of the picker. |
| Home Assistant support table | `npm run check:home-matrix` | The version table in [smart-home.md](smart-home.md) is exactly what the last real matrix run measured, so a supported release is a measurement rather than a claim. |
| Runnable doc samples | `npm run check:runnable-docs` | Every sample a reader can press Run on still returns what the doc says it returns. |
| Doc figures | `npm run check:doc-media` | Every figure a doc points at was really captured, still matches its recipe, and carries alt text. |
| Announcement packs | `npm run check:announce` | Every announcement pack ships captured media with alt text, a post inside X's real weighted limit, an opening no other pack reuses, and no reference to a crypto project other than $THREE. |
| Tour bundle copy | `npm run audit:tour-global` | `public/tour-builder/tour.global.js` is the bundle this repo's tour-sdk actually builds, so the Tour Builder preview cannot drift from the package a reader installs. |
| Tour atlas truth | `npm run audit:tour-atlas` | `public/tour/atlas.json` matches a fresh render: every stop resolves, every promised screenshot exists, and the page's own copy (`data/pages.json`, `pages/tour-atlas.html`) advertises the number of stops the atlas actually has. |
| x402 endpoint catalog | `npm run audit:x402-catalog` | Every paid endpoint is documented, so a buyer can find it. |
| MCP manifests | `npm run audit:mcp` | Every MCP manifest satisfies the official registry's rules, offline. |
| MCP golden contracts | `npm run audit:mcp-golden` | Tool names, descriptions, and schemas against a committed snapshot. |
| MCP safety annotations | `npm run audit:mcp-safety` | Declared `readOnlyHint` and `destructiveHint` match what handlers do. |
| MCP tool catalog freshness | `npm run audit:mcp-catalog` | `public/mcp-catalog.json` matches what the MCP servers actually expose. |
| MCP directory listing source | `npm run audit:mcp-listing` | The one file every third-party MCP directory listing is written from still matches the manifests, and no new server lands without listing copy. |
| MCP resource and prompt listings | `npm run audit:mcp-surfaces` | Every hosted MCP server's registry manifest and `public/.well-known/mcp.json` list exactly the resources, templates and guided prompts the code serves. |
| pay registry provider listings | `npm run check:pay-skills` | The provider files in `distributions/pay-skills/` are exactly what the service catalog generates, so a published listing never quotes a route or price production no longer serves. |
| 3D Studio OpenAPI sync | `npm run check:studio-openapi` | The Actions file in the OpenAI submission kit is byte-identical to the OpenAPI schema the site serves. |
| Live event window | `npm run check:event` | `public/event.json` describes an event that will actually happen, on every surface that reads it. |
| Cron schedule drift | `npm run check:cron-syntax`, `npm run check:cron-drift` | Valid expressions, and agreement with the running Cloud Scheduler jobs. |
| Cron budget wiring | `npm run check:cron-budget-wiring` | Every cron that `vercel.json` grants more than the 120s default budget exports a matching `maxDuration` and passes it to `wrapCron` as `maxDurationMs`, so a long cron cannot answer 503 `cron_timeout` at the default. |

### Build and deploy

| Guard | Command | Protects |
|---|---|---|
| Browser bundle purity | `npm run check:browser-graph` | No Node-only module leaks into the browser bundle. |
| Bootstrap ordering | `npm run check:tdz-bootstrap` | No page calls its own entry point above the state that entry point writes, which renders fine in Chrome and throws in every Safari. |
| Build output shape | `npm run check:dist` | `dist/` contains every artifact the deploy expects. |
| Deploy artifact preflight | `npm run audit:deploy` | The artifact failure classes that have taken production down. |
| Every API module loads | `npm run check:api-imports` | Every handler and shared module under `api/` importing without throwing, since a load-time throw is a 500 on every request to that route rather than a build error. |
| Cloud Build upload | `npm run check:gcloudignore` | What `gcloud builds submit` would actually upload. |
| Worker image drift | `npm run check:worker-drift` | Every Cloud Run worker serves an image built from a commit that contains its current source, or the newer source is still inside the grace window. Read-only; needs gcloud credentials. |

### Runtime, assets, and money

| Guard | Command | Protects |
|---|---|---|
| CSP-safe inline markup | `npm run audit:inline-handlers` | No served HTML carries an inline event handler attribute or a `javascript:` URL. |
| Live CSP sweep | `npm run audit:csp` | No page violates the Content-Security-Policy the server sends with it, and every response carries the security headers `vercel.json` declares. `--headers-only --base https://three.ws` checks the header half against a live origin with no browser. |
| Security header sweep | `npm run audit:security-headers` | Every swept response carries each required security header unweakened, and `/.well-known/security.txt` passes RFC 9116. |
| Share preview sweep | `npm run audit:share-previews` | A sample of real URLs per page type serves og tags and an og:image that pass the LinkedIn and Teams preview rules. |
| Served asset length | `npm run check:asset-encoding` | The largest compressible files under `public/` arrive in full from the live site when requested with a browser's exact `Accept-Encoding`, so a CDN variant whose declared length disagrees with its body cannot hang a page. |
| Console sweep | `npm run audit:console` | A clean browser console on every route, desktop and mobile. Any route that fails in the parallel pass is re-run once serially and the second reading is the one reported, because this worktree is shared and a page that misses its settle window beside somebody else's full build has not failed. The report names how many cleared that way. |
| Computer-use operability sweep | `npm run audit:agent-operability` | The primary task on `/create`, `/forge`, `/connect`, an agent profile chat, and `/launch` stays reachable with accessibility-tree locators alone (`getByRole`/`getByLabel`), the way a screen reader or a computer-use agent drives it. |
| WCAG 2.2 AA axe audit | `npm run audit:a11y` | The 18 page types in the Accessibility Conformance Report, plus `/accessibility`, have no serious or critical axe-core violations in either theme at 1366px or 400px. Rewrites the evidence in `docs/accessibility/reports/`. |
| Tracking consent and GPC sweep | `npm run audit:privacy` | Nothing tracks a visitor (requests or storage) before they choose, after Reject, or while Global Privacy Control is on, and a live GPC signal beats an Accept stored earlier. Defaults to production; `--base http://localhost:3000` checks a local server. |
| Hosted IBM page | `npm run audit:ibm-hosted` | The publish-once partnership page still works from a domain that is not three.ws: the live update applies, i18n mounts, and the x402 widget binds. See [ops/ibm-hosted-page-audit.md](ops/ibm-hosted-page-audit.md). |
| `/play` event client | `npm run audit:event-client` | The /play world a meetup crowd loads on phones holds its measured ceilings (load time, bytes, heap, frames), downloads nothing twice, logs no errors, keeps its room socket, and passes the touch and failure-mode audits. |
| Event live-ops sheet freshness | `npm run check:live-ops` | `docs/event-readiness/LIVE-OPS.md` names the configured event and the release `/api/version` is serving, with no leftover lines from a previous event. |
| `/play` failure modes | `npm run audit:play-failures` | `/play` stays usable when its dependencies fail, and hostile deep-link params never execute. |
| Overlapping fixed overlays | `npm run audit:overlays` | No persistent floating widget can cover another one's controls. |
| Image loading attributes | `npm run check:images` | Every JS-rendered image sets `loading` and `decoding`. |
| Wardrobe catalog integrity | `npm run audit:garments` | Every garment validates and its GLB hash matches its manifest. |
| Rig coverage | `npm run audit:rig-coverage` | How well the canonicalizer maps skeletons actually stored in production. |
| Service wallet configuration | `npm run audit:service-wallets` | Balances, floors, and whether the advertised x402 fee payer matches the real secret. |
| Solana swap route liveness | `npm run check:trading-routes` | Each swap aggregator still quotes, builds, passes the outflow guard and simulates on mainnet, with nothing signed. |
| Fleet wallet flows | `npm run audit:wallet-flows` | Where the platform's SOL is, where it went, and whether any is leaking. |
| Relayer balances | `npm run check:relayer-balances` | Every configured Solana signer is above its documented minimum. |
| LLM spend metering | `npm run audit:llm-metering` | Every LLM lane that spends money reports a real cost, never exactly $0 and never an unknown. |
| Grok model catalog | `npm run check:xai-models` | Every Grok model id in `GROK_MODELS` (`api/_lib/chat-models.js`) is one xAI still serves, every chat model xAI serves is catalogued, and each catalogued price, context window, image input, tool calling and reasoning-effort set matches xAI's own figures, so no failover rung calls a retired model and Grok spend is metered at the real price. Reads the xAI models API with a key, xAI's public model docs without one. |
| Cron liveness | `npm run audit:cron-liveness` | Each cron in `vercel.json` resolves to a handler that exists, imports, answers a live request, and refuses an unauthenticated one. |
| Custodial key health | `npm run audit:custodial-keys` | Every stored custodial Solana secret still decrypts under the current `WALLET_ENCRYPTION_KEY`. |
| Home credential health | `npm run audit:home-credentials` | Every stored Home Assistant token still decrypts under the current `WALLET_ENCRYPTION_KEY`, so no connected house is sealed. |
| Hands-free voice loop | `npm run check:home-voice` | Nothing about listening loads before opt-in, an ambient "yeah" never confirms a guarded action, and the agent does not wake itself. |
| Delegation contract addresses | `npm run check:erc7710` | Every delegation-manager address is a deployed contract. |
| Connector reviewer path | `npm run audit:mcp-reviewer` | Every paid tool on the published stdio server answers an unpaid call with a clean, priced x402 challenge, and the reviewer entitlement lifts the paywall only for the right secret. |
| Earnings board agreement | `npm run check:earnings-board` | Every row of the live earnings leaderboard matches that agent's own Earned card over the same window: creator fees, service income, total and rank. Read-only; `--base <url>` points it at a local server. |

---

## Design principles

These are the rules the existing guards follow. A new guard that breaks one of them tends to get switched off, which leaves you worse off than having no guard at all.

**1. Be diff scoped when the rule is new.** Thousands of tracked files predate the typography rules. A repo-wide sweep would produce a diff that buries every real change for a month, so `check-rules` reads added lines only. Your change is held to the bar; the legacy around it waits until someone touches it deliberately.

**2. Never report a false positive.** A checker that cries wolf gets deleted by the first person it blocks. Several guards are deliberately conservative and say so in their headers: `check-merge-conflicts` only matches markers at column zero, because git only ever writes them there, and an unanchored search flags any file that merely *describes* a conflict.

**3. Ratchet instead of demanding perfection.** For long-tail debt, count violations against a committed baseline and fail only when the count rises. `audit-token-drift` works this way, and it makes the debt strictly decreasing without ever requiring a big-bang cleanup.

**4. Say what to do, not just what is wrong.** Every failure message names the file, the rule, and the fix. Compare "invalid stage" with the message `audit-guards` actually prints: *"claims it runs in `gate` but it is not in the gate chain. Wire it there, or correct the stage in data/guards.json."*

**5. Record the incident in the header.** Every guard here opens with a dated note explaining the failure that created it. That is what stops a future maintainer from deleting a check that looks pointless, and it is why the `why` field is required in the registry.

**6. Test the guard.** A checker with no test rots into a no-op silently, and you find out when something it was supposed to catch ships anyway. See [`tests/audit-guards.test.js`](https://github.com/nirholas/three.ws/blob/main/tests/audit-guards.test.js) and [`tests/check-merge-conflicts.test.js`](https://github.com/nirholas/three.ws/blob/main/tests/check-merge-conflicts.test.js) for the pattern: build a miniature repo in a temp directory, run the real script against it, and assert on both the pass and the fail.

---

## Proving a guard still works

`npm run audit:guards` proves a guard is *wired*. It cannot prove the guard still *catches* anything. A checker that has rotted into a no-op (a directory it no longer scans, a regex that stopped matching, an exclusion list that grew until it excluded everything) exits 0 forever, and exit 0 is indistinguishable from a clean tree. That is the worst failure mode a safety net has: loudest when it works, silent when it dies.

So every registry entry carries a `proof`: the violation the guard must reject.

```bash
npm run prove:guards                 # prove all of them, write public/guard-proofs.json
npm run prove:guards -- --only check-claude-md
npm run prove:guards -- --stage gate
npm run prove:guards -- --help
```

Each proof runs twice inside a throwaway git worktree overlaid with your working tree, and both halves are required:

1. **Control.** The sandbox is arranged so the guard must pass. A clean exit pins a known baseline; without it, "the guard exited non-zero" could just mean the sandbox is broken.
2. **Violation.** One surgical mutation is applied. The guard must now exit non-zero **and** print the expected fragment, because a guard that fails for the wrong reason is not a working guard.

A mutation proof is a fixture, not code:

```json
"proof": {
  "summary": "CLAUDE.md telling an agent to run an npm script that does not exist.",
  "violation": {
    "append": { "CLAUDE.md": "\n\nVerify with `npm run guard-proof-nonexistent`.\n" }
  },
  "expect": "guard-proof-nonexistent"
}
```

`violation` takes any of `write`, `append`, `delete`, `link`, and `json` (each `json` op needs a `file`, a `pointer`, and exactly one of `insert` / `set` / `removeWhere`), and an optional `setup` block arranges the control side first. A guard that genuinely cannot be proven offline (it needs `gcloud`, a browser, live credentials, or the network) declares the honest gap instead of a fake green:

```json
"proof": { "kind": "live", "reason": "Needs Playwright plus a server serving dist/, because the thing under test is the browser's own policy evaluation." }
```

`audit-guards` rejects a guard with no proof block at all, so this cannot be skipped. Results land in [`public/guard-proofs.json`](https://github.com/nirholas/three.ws/blob/main/public/guard-proofs.json) with a verdict per guard and the commit they were measured at.

The runner is deliberately safe to run while other agents are working in this same tree: each run gets its own sandbox worktree keyed to its process id, and reclaims sandboxes left behind by runs that were killed before their teardown.

---

## Adding a guard

The full walkthrough, with a complete worked example you can run, is in the tutorial: [Write a repository guard](/docs/tutorials/write-a-guard).

The short version:

1. Write `scripts/check-<thing>.mjs`. Exit non-zero with an actionable message.
2. Add an npm script for it in `package.json`.
3. Add it to `data/guards.json` with the stage it runs in, the incident that motivated it, and a `proof` block (see [Proving a guard still works](#proving-a-guard-still-works)).
4. Wire it into that stage's chain.
5. Add a row for it to the tables above, so the page that lists every guard still does.
6. Write `tests/check-<thing>.test.js` covering the pass case and the fail case.
7. Run `npm run audit:guards`. It will tell you if steps 3, 4, and 5 disagree.
8. Run `npm run prove:guards -- --only <id>`. It will tell you whether the guard actually catches what you claimed.

---

## Related

- [Write a repository guard](/docs/tutorials/write-a-guard): the step-by-step tutorial.
- [/guards](/guards): the same registry as a browsable page.
- [Start here](/docs/start-here): what three.ws is, if you landed here first.
