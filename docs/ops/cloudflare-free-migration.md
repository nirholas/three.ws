# Moving public sites to the free Cloudflare plan, 2026-12-10

Follow-up to [gcp-site-audit-2026-12-10.md](gcp-site-audit-2026-12-10.md). Every
public `nirholas` repo whose site was down, or that ran on Cloud Run only to
serve a site, was checked against the Cloudflare Workers Free limits and given
a one-command Cloudflare deploy. Private repos were out of scope.

All work sits on a local branch `cloudflare-free` in a clone under
`/home/user/cf-sites/<repo>`. Nothing has been pushed or deployed: both need
the owner's go-ahead and a Cloudflare account. Each repo's README has a
"Deploy to Cloudflare" section with the full steps. The existing Dockerfiles
and Cloud Build files are untouched, so Cloud Run stays available as the
fallback.

## Free plan limits that decided each verdict

- 100,000 Worker requests a day. Static asset requests are free, unlimited and
  do not run the Worker.
- 10 ms CPU per request, 128 MB memory, 50 outbound fetches per request.
- 3 MB gzipped Worker bundle. 20,000 files and 25 MiB per file for assets.
- 5 cron triggers per account. None of the sites below uses one, except
  kol-quest (1), which needs the paid plan anyway.

`wrangler dev` does not enforce the CPU or fetch limits, so CPU was measured
separately by running the same bundle in Node. Treat those numbers as estimates
until the Workers dashboard shows real ones.

## Verdicts

### Ready for the free plan

| Repo | Commit | Worker(s) | Gzipped bundle | What was verified | Secrets |
| --- | --- | --- | --- | --- | --- |
| paired.exchange | `c2a320e` | `paired-exchange` | 417 KB | 10/10 API tests; pages and API 200 with real data in `wrangler dev`; 5 pages without console errors | `PAIRED_ATTESTER_KEY` (optional) |
| first-onchain | `32c52f6` | `first-onchain` | 1.49 MB | 27/27 tests; full wallet sign-in round trip; was returning 500 on every route until the adapter upgrade | `SESSION_SECRET` |
| UCAI | `497c3c3` | `ucai-web`, `ucai-docs` | 6 KB (web), docs are assets only | both API routes answer with real upstream replies; strict mkdocs build, 94 files | explorer API key (see `web-v2/README.md`) |
| solana-vanity | `38b0936` | `solana-vanity` | 56 KB | 52 tests; generation runs in the browser, found a match in a real browser | `ATTESTATION_SEED` |
| evm-vanity | `1c2ee78` | `evm-vanity` | 61 KB | 74 tests; browser match found | `ATTESTATION_KEY` |
| create2-vanity | `8982257` | `create2-vanity` | 61 KB | 64 tests; browser match found | `ATTESTATION_KEY` |
| CTRL | `46f062b` | `ctrl` | assets only | routes, SPA fallback and cache headers match the old config | none |
| plugin.delivery | `5d690fa` | `plugin-delivery` | assets only | catalog `index.json` lists 72 plugins with CORS header | none |
| -w-.--- (clone `w-moomsi`) | `9d24476` | `w-moomsi` | assets only | 71 tests; live demo in the browser | none |

### Free plan with limits (works, but some routes will hit 10 ms CPU)

| Repo | Commit | Worker(s) | Bundle | What fits | What will exceed the limit |
| --- | --- | --- | --- | --- | --- |
| extract-llms-docs (llm.energy) | `045fa3e` | `llm-energy`, `llm-energy-docs` | 90 KB | 191/191 tests; pages, health (19 sites checked), cache admin, docs site | extracting docs larger than about 50 KB (7 ms at 50 KB, 86 ms at 1 MB) |
| github-to-mcp | `ce4af33` | `github-to-mcp`, `github-to-mcp-docs` | 442 KB | 383 tests; pages, OG images, streaming routes | conversions: 33 to 263 ms CPU measured. Large repos now return a partial result instead of failing on the fetch limit. Playground needs a Node host (`SANDBOX_ORIGIN`) |
| wallet-sleuth | `892b3c7` | `wallet-sleuth` | 197 KB | 197 tests; full Solana analysis with progress stream and SQLite cache in a Durable Object (Redis replaced) | EVM analyses: about 178 upstream fetches and 2.6 s CPU for 2 addresses |
| carsearch | `5f1e908` | `carsearch` | 339 KB | 224 tests; every API route against the real database (54,694 listings) | `/api/search` (430 to 930 ms) and `/api/market`. The crawler stays on Cloud Run |
| memescope-monday-directory | `b3692ea` | `memescope-monday-directory` | 1.1 MB | browse, search, coin pages, anonymous submissions against a real libSQL server | password sign-in (bcrypt, 60 to 100 ms), switched off with `PASSWORD_AUTH=off` |

### Paid plan only (left on GCP)

| Repo | State | Blocking limit |
| --- | --- | --- |
| crypto-data-aggregator | committed `a907705`, README says Workers Paid | 4.29 MB gzipped bundle against the 3 MB cap; a static export would drop 142 live API routes |
| kol-quest | staged, not committed (diff names third-party data providers, commit gate) | data pages cost 400 to 750 ms CPU each (large JSON parsed per request). Bundle fits at 2.3 MB |

Both run as-is on Workers Paid (30 s CPU, 10 MB bundle). Both are up on Cloud
Run today.

### Not suitable for Cloudflare

- LooK and the xactions API: need a headless browser, native modules and long-lived processes.
- lyra-intel API (`cli.py serve`): Python with filesystem and git access. Its docs are already on Cloudflare Pages.
- three.ws, cryptocurrency.cv and the chat-app forks: far past every free limit.

### Already on Cloudflare (Cloud Run copy is redundant)

mcp-notify, lyra-intel and the other MCP docs subdomains, plus the sites
listed under "Cloudflare-served domains" in the audit. Their Cloud Run
services can be deleted once the owner agrees.

## Domains

| Domain | DNS today | Steps |
| --- | --- | --- |
| llm.energy, docs.llm.energy | Cloudflare | delete the `llm-energy-proxy` Worker route, then attach the custom domains on `llm-energy` and `llm-energy-docs` |
| github-to-mcp.modelcontextprotocol.name | Cloudflare | remove the Cloud Run record, attach to `github-to-mcp` (docs on `github-to-mcp-docs`) |
| mcp.ucai.tech, docs.ucai.tech | Cloudflare | detach `mcp.ucai.tech` from `ucai-web-proxy`, attach to `ucai-web`; attach `docs.ucai.tech` to `ucai-docs` |
| paired.exchange | Namecheap, A record is the dead Google LB | add the zone to Cloudflare, switch nameservers, `wrangler deploy --domain paired.exchange`. Copy old data first: `gcloud storage cp -r gs://clink-fun-data ./paired-data`, then `node scripts/migrate-data-to-kv.mjs ./paired-data --remote` |
| ctrl.best, plugin.delivery | Namecheap, GitHub Pages | fastest fix needs no Cloudflare: in the repo's Settings, Pages, remove the custom domain, save, add it again, then tick Enforce HTTPS (GitHub never issued the certificate). Cloudflare alternative: move the zone, attach the domain to the Worker |
| memescope.monday.directory | Namecheap, no record for the host | move the zone to Cloudflare (or a partial CNAME zone), attach the domain |
| everything else | none | serves on `<worker>.<account-subdomain>.workers.dev`, the subdomain is assigned at first deploy |

## Shipping, once Cloudflare access exists

Per repo, from `/home/user/cf-sites/<repo>`:

```bash
npx wrangler login                       # or export CLOUDFLARE_API_TOKEN
npx wrangler secret put <NAME>           # each secret in the tables above
npm run deploy:cloudflare                # pnpm in extract-llms-docs and github-to-mcp
npm run deploy:docs:cloudflare           # extract-llms-docs and github-to-mcp only
(cd deploy/cloudflare-docs && npm run deploy:cloudflare)   # UCAI docs
```

Secrets that already exist in GCP Secret Manager can be piped without
printing them, for example
`gcloud secrets versions access latest --secret=carsearch-database-url --project aerial-vehicle-466722-p5 | npx wrangler secret put DATABASE_URL`.

To keep the branches: `git push origin cloudflare-free` in each clone (owner
approval required, then merge on GitHub).

After a site is live on Cloudflare and verified from outside GCP, its Cloud
Run service can be set back to `--ingress internal` or deleted.

## Owner decisions still open

- kol-quest: approve committing a diff that names its data providers, and choose Workers Paid or Cloud Run.
- kol-quest's database is missing columns its auth library checks at HEAD, so sign-in failed there; the staged work turns the schema check off. A migration is still needed for the admin and wallet-link features.
- `-w-.---`: its LICENSE says "All rights reserved" while the README calls it a copy of an open-source library. Check the upstream license.
