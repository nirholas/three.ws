# GCP-hosted site audit, 2026-12-10

Scope: all 676 `nirholas` GitHub repos (527 carry a homepage URL), every
Google Cloud project on the account, and every Cloud Run service, load
balancer, VM and domain mapping in them. Every public URL was probed from
outside Google Cloud with check-host.net (two nodes), because the workstation
sits inside the `aerial-vehicle-466722-p5` VPC and Cloud Run treats its
requests as internal (an `internal` service answers 200 from here and 404 to
everyone else).

## What changed

| Date (UTC) | Change | Effect |
| --- | --- | --- |
| 2026-12-04 07:36 | Essentials-only cost plan: one bulk run set ingress `internal` on every Cloud Run service in `aerial-vehicle-466722-p5` | Every site in the project went dark publicly, including other projects' sites the plan of record ([gcp-migration-manifest.md](gcp-migration-manifest.md), "out of scope") excluded |
| 2026-12-04 to 12-09 | Reopened to `all`: `sperax-x402-facilitator`, `model-trellis`, `three-ws-api`, `three-ws-multiplayer`; `cryptocurrency-cv` set to `internal-and-cloud-load-balancing` | Those came back |
| 2026-12-07 | Project `three-ws` lost trial billing | Its LB (136.82.11.20), Cloud Run and Redis stopped. No repo homepage resolves to it any more |
| 2026-12-10 | This audit reopened ingress `all` on 10 other-project sites (below) | Verified 200 externally |

## Restored by this audit (were 404 publicly since 2026-12-04)

All are CPU-only, min instances 0, so they cost nothing idle.

| Cloud Run service | Repo | Public URL |
| --- | --- | --- |
| `kol-quest` | kol-quest | https://kol.quest |
| `llm-energy` | extract-llms-docs | https://llm.energy |
| `look` | LooK | https://look.modelcontextprotocol.name |
| `github-to-mcp-web`, `github-to-mcp-docs` | github-to-mcp | https://github-to-mcp.modelcontextprotocol.name |
| `crypto-data-aggregator` | crypto-data-aggregator | https://crypto-data-aggregator.modelcontextprotocol.name |
| `first-onchain` | first-onchain | https://first-onchain-93741856042.us-central1.run.app |
| `ucai-web`, `ucai-docs` | UCAI | run.app URLs (no custom domain) |
| `carsearch-web` | carsearch | run.app URL (no custom domain) |

Revert any one: `gcloud run services update <svc> --project aerial-vehicle-466722-p5 --region us-central1 --ingress internal`.

## Still down

| Site | Cause | Fix |
| --- | --- | --- |
| https://paired.exchange (repo paired.exchange) | LB `paired-exchange-urlmap` routes to NEG `paired-exchange-neg`, which points at Cloud Run service `clink-fun`. That service was deleted (with all 10 revisions) on 2026-10-23 02:49 UTC, so the LB answers 404; down since then, unrelated to the December changes. `www` redirects to the apex | Deploy the paired.exchange app as `clink-fun` in us-central1 (ingress `internal-and-cloud-load-balancing`), or repoint the NEG at whatever service now serves it |
| `xactions-api` | Was `internal`, and its revision answers 503 even from inside the VPC | xactions.app itself is up (served by Cloudflare). Fix the API revision before reopening it |
| three.ws workers (`model-*` except `model-trellis` us-central1, `rembg`, `remesh`, `segment`, `stylize`, `garment-forge`, `avatar-reconstruction*`, `granite-guardian`, `okx-chat-bot`, bots, `liquidation-collector`, `pulse`, `three-live`, ...) | Switched off on purpose by the essentials-only plan; their URLs were removed from `three-ws-api` on 2026-12-08 | Owner decision per [production-log-triage.md](production-log-triage.md) "Bringing a worker back" |

## Up, verified externally

- three.ws and www.three.ws (LB 136.68.246.178, aerial)
- cryptocurrency.cv (LB 8.233.190.191 to `cryptocurrency-cv`)
- x402.sperax.io (domain mapping to `sperax-x402-facilitator`)
- chat.sperax.io (VM `sperax-web-01`, project `sperax-os-prod`) and `hq` (Cloud Run, `sperax-os-prod`)
- Cloudflare-served domains, independent of Cloud Run: xactions.app, pumpk.it, sdk.pumpk.it, modelcontextprotocol.name and its lyra-intel, mcp-notify, bnbchain-mcp, lyra-registry, lyra-tool-discovery, x402-deploy, crypto-market-data, binance-mcp, ethereum-wallet-toolkit and solana-wallet-toolkit subdomains, mcp.giving, sperax.click, vid2context.com, pai.direct, promptpad.fun, repocard.xyz, openbare.xyz, clawd.bot, sonar.cool

## Down, not on GCP (unrelated to the December changes)

- **Vercel, `402 DEPLOYMENT_DISABLED`** (account disabled in July): AI-Agents-Library, memescope-monday-launch, ai-agent-plugins, plugins, plugin-delivery, mcp-index, swarms, pumpfun, `-w-.---`, docs.SPA.io, lair-tg, and paste.markets (repos paste-markets, paste-markets-og)
- **Vercel 404** (project gone): SPA-archive, slatty, chatty, github2mcp
- **Cloudflare Workers, DNS gone**: solana-vanity, create2-vanity, evm-vanity (`*.gold-cornucopia.workers.dev`)
- **Custom domain DNS gone**: memescope.monday.directory, netinko.com
- **GitHub Pages custom domain with a certificate mismatch**: plugin.delivery, ctrl.best, erc8004.agency, nothingeverhappens.world
- **GitHub Pages 404** (Pages not enabled or not built): pumpfun-skills, three-ws-vanity, three-ws-strategies, three-ws-brownout, vanity, strategies, brownout, pai1, aqua, pre-agents, metaverse, `1`
- **Homepage points at a missing repo**: agent-payments-sdk-swarmsy links to github.com/nirholas/agent-payment-sdk (404)

## Re-run

Inventory: `gcloud run services list --project aerial-vehicle-466722-p5 --format="value(metadata.name,metadata.annotations['run.googleapis.com/ingress'])"`.
Probe from outside GCP (check-host.net or any off-GCP host); a probe from the
workstation says nothing about `internal` services.
