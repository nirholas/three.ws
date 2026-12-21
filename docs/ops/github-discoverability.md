# GitHub discoverability pass (three.ws repos)

Started 2026-12-10. The three.ws monorepo and the standalone `three-ws-*` repos it exports
(plugins, skills, SDK and integration mirrors) are reviewed by hand and tuned to be found by
GitHub search, Google and Bing, and AI answer engines (ChatGPT search, Perplexity, Claude,
Copilot, Google AI Overviews). Repos that are not part of three.ws are out of scope and are not
logged here.

Each repo is read in full before anything changes. Real defects found along the way (dead links,
unreleased versions, broken builds) are fixed in the same pass.

## The standard

Grounded in primary sources. The research notes and links are below the log.

**Every repo**

1. **Description** (at most 350 characters). One sentence saying what it is and who it is for,
   with the main search phrase in the first 100 characters. GitHub's default repo search matches
   only the name, description and topics.
2. **Topics** (at most 20; lowercase letters, digits and hyphens; 50 characters each). They must be
   accurate: language, domain, protocol, artifact type. No stuffing. Topics that don't apply
   (for example `claude-code-plugin` on a repo that is not a plugin) are removed.
3. **Homepage** set to a URL that loads: the live site, docs page or package page.
4. **README first screen.** An H1, then one sentence in the form "X is a Y that does Z", then
   install and a runnable example. Google indexes the repo root page, and github.com's robots.txt
   blocks `/tree/`, so key facts belong in the root README, not in `docs/`.
5. **FAQ section** in plain markdown, answering the questions people actually search for. The
   answers must be accurate and taken from the code or docs, never invented.
6. **License** that GitHub detects (an SPDX license in a `LICENSE` file).
7. **Releases** that match the version in the code, with real notes.
8. **Empty tabs off.** Turn off Wiki and Projects when they are unused.
9. **SECURITY.md** and private vulnerability reporting, for anything that touches keys, funds,
   homes or user data.
10. **AGENTS.md** for coding agents (build, test, layout, rules). It does not affect ranking, but
    it decides whether an agent can work in the repo correctly.
11. **Social preview** image (1280x640, under 1 MB). There is no API for this, so it is uploaded
    by hand in Settings. Coverage is tracked with GraphQL `usesCustomOpenGraphImage`.

**Only where it applies**

- **Live sites:** canonical link, unique title and meta description, Open Graph and Twitter tags
  with an absolute `og:image`, and `robots.txt` that allows search and AI crawlers. Also
  `sitemap.xml`, `llms.txt` at the domain root, `/.well-known/security.txt`, and JSON-LD
  `SoftwareApplication`/`SoftwareSourceCode` that matches the visible content. A robots.txt
  inside a `nirholas.github.io/<repo>` project site has no effect: it must sit at the host root.
- **npm packages:** `description`, `keywords`, `homepage`, `repository` (with `directory` in
  monorepos), `bugs`, `license`.
- **MCP servers:** the official MCP Registry (`server.json`, `mcpName` in package.json), plus
  `glama.json` to claim the Glama listing.
- **Claude Code plugins:** complete `.claude-plugin/plugin.json` and `marketplace.json` metadata
  (description, category, keywords, homepage, license, author).
- **CITATION.cff:** research-style repos only.

**Deliberately skipped (no evidence it helps)**

- **llms.txt in a repo root, as a ranking signal.** github.com serves no URL that crawlers fetch
  for it. Since 2026-12-15 the exporters still write one into every exported repo (`8eb3d69bb7`:
  Home Assistant, the plugin repos and the skill repos), as an index for an agent that has cloned
  the repo. Search visibility comes from the llms.txt on real domains.
- **FAQPage schema.** Google removed FAQ rich results on 2026-05-07. Visible FAQ text still
  helps.
- **Badge walls, keyword meta tags, and topic stuffing.**

## Blockers outside the repos

- **GitHub Actions is locked on the account by a billing issue** (seen 2026-12-10). Every
  workflow run fails before it starts, so the latest commit on every repo with a workflow shows a
  red X. It also blocks the HACS default-store submission (`scripts/hacs-default-submit.mjs`),
  which needs green HACS and hassfest runs. Only the account owner can clear it, under GitHub
  Settings, Billing.

## Duplicate repos

Found 2026-12-10 while reviewing three-ws-walk-sdk: 33 npm packages each had two or three public
repos. Two copies split stars, search results and inbound links, and the stale copy often ranks
first. The cause was `scripts/export-standalone-repos.mjs`, which picked its own repo names instead
of reading `data/standalone-mirrors.json`. It now takes the manifest's names and holds any path
another exporter owns (`tests/export-standalone-repos.test.js`).

The 28 live duplicates are listed in `data/retired-repos.json` with the canonical repo the
manifest names. Each one's description and homepage already point there, with Wiki and Projects
off (the previous values are saved outside the repo). Four more (`mocap`, `pose`, `react`,
`reputation`) were already archived and are left alone.

**Owner step:** `node scripts/stage-retired-repo-pointers.mjs` stages a one-commit pointer README
for each repo and prints the `git push --force` and `gh repo archive` lines to run.

**Owner choice before archiving:** in six pairs, the duplicate has as many stars as the manifest's
repo or more: `three-ws-agenc` 5 vs `agenc` 3, `forge` 6 vs `three-ws-forge` 5, and ties for
`motion`/`three-ws-motion`, `three-ws`/`three-ws-cli`, `three-ws-sign-language`/`sign-language`,
and `three-ws-viewer-presets`/`viewer-presets`. To keep the other name, change the repo in
`data/standalone-mirrors.json` and swap the pair in `data/retired-repos.json` first.

## Log

| Stars | Repo | Changes | Notes |
|---|---|---|---|
| 0 | [three-ws-home-assistant](https://github.com/nirholas/three-ws-home-assistant) | Rewrote the description; topics 6 to 16; Wiki and Projects off; private vulnerability reporting on; README definition sentence, My Home Assistant install buttons and FAQ; SECURITY.md; AGENTS.md; cut release v1.0.3 (code was at 1.0.3, latest release was 1.0.2) | Source lives in `home-assistant-integration/` here and is exported by `scripts/export-hacs-repo.mjs`, which now ships SECURITY.md and AGENTS.md. hassfest passes locally (Docker). HACS store listing is blocked by the Actions billing lock |
| 1 | [three-ws-cursor-plugin](https://github.com/nirholas/three-ws-cursor-plugin) | Description, 20 topics, homepage and license were already accurate (tool count and homepage re-checked live). README definition sentence and an 8-question FAQ; AGENTS.md and SECURITY.md; private vulnerability reporting on; cut release v1.4.1 | Source lives in `integrations/cursor/three-ws/` here. `scripts/export-plugin-repo.mjs` now writes AGENTS.md and SECURITY.md into every exported plugin repo (Cursor, Grok Build, Hermes, Gemini CLI), so the other plugin repos get them on their next export. Not yet on the Cursor Marketplace (`cursor.com/marketplace/three-ws` is a 404); the cursor.directory submission is an owner step in `marketing/growth/submissions/agent-registries/cursor-directory.md`. The 1.4.1 CHANGELOG links a three.ws commit that resolves once main is pushed |
| 2 | [three-ws-3d-skills](https://github.com/nirholas/three-ws-3d-skills) | Rewrote the description (it still promised "no account, no key" after making a model started needing a free account); topics 7 to 20; homepage to three.ws/docs/agent-skills; Projects off; private vulnerability reporting on; re-synced five stale skill files; README definition sentence, a Before you start section (which skills need an account, the key, the studio MCP server) and a 10-question FAQ; AGENTS.md and SECURITY.md; cut release v1.1.0 (latest release was v0.1.0 while the manifests said 1.0.0) | Generated by `scripts/build-standalone-skill-repos.mjs`, whose `REPO_SPECS` entry now owns the version, topics, homepage, FAQ and setup text and prints the `gh repo edit` line; `tests/standalone-skill-repos.test.js` fails if the listing contradicts the skills about accounts. The repo declares Apache-2.0 while each SKILL.md declares `license: MIT`; the README states both, and which one governs is the owner's call. `claude plugin validate` passes |
| 3 | [three-ws-walk-sdk](https://github.com/nirholas/three-ws-walk-sdk) | Description and homepage now point to [3d-avatar-companion](https://github.com/nirholas/3d-avatar-companion); Wiki and Projects off; listed for retirement | A duplicate of `walk-sdk`'s real mirror (see Duplicate repos above), so it gets no full pass. 3d-avatar-companion gets it when its star count comes up. License conflict for the owner: every LICENSE copy (monorepo, both repos, the npm tarball) says all rights reserved; `walk-sdk/package.json` and the npm metadata say Apache-2.0; the duplicate's package.json says UNLICENSED |
| 3 | [agenc](https://github.com/nirholas/agenc) | Rewrote the description; topics 8 to 18; private vulnerability reporting on (Wiki and Projects were already off). README rewritten: definition sentence, correct Node range, the real task states, full error table, 10-question FAQ. Re-rendered the GitHub Pages site from it with heading ids (every in-page link was dead) and fixed its title, meta, Open Graph and JSON-LD; llms.txt, llms-full.txt, AGENTS.md (said Node 20) and CITATION.cff brought in line | Source is `packages/agenc/`. The pass found six bugs, each fixed test-first here: (1) the SDK, README and MCP tools named states the protocol does not have (Claimed, Expired); (2) the bridge sent no CORS header to other sites, so the SDK failed in any browser outside three.ws; (3) devnet task lists returned 500 because Alchemy's free tier refuses `getProgramAccounts` with a 400 the RPC rotation did not recognize; (4) mainnet `list-tasks` took 17 to 60 seconds because web3.js retried each 429 for about 7.5 s before rotating (now about 2 s); (5) the MCP tools derived PDAs under the old program `6UcJz...` while reading from the IDL's `HJsZ5...`, so get-task by id and get-agent by id could never find an account, and list-tasks returned no task PDA; (6) get-task answered 500 for the 2026-08-06 devnet tasks the platform's feed lists, which program `GN69CoBM...` wrote in an older layout (now 404). The API fixes need a deploy; `@three-ws/agenc` 0.1.3 (npm has 0.1.2), `@three-ws/solana-agent` (new `connectionConfig`) and `@three-ws/mcp-server` need npm releases. The recent-tasks feed still lists those older devnet tasks; the ledger stores no program id, so hiding them needs an ownership check or a cutoff, which is the owner's call. The repo was created by `scripts/publish-standalone.mjs` with a docs site and llms files, but `data/standalone-mirrors.json` assigns it to `sync-standalone-repos.mjs`, whose force-push would delete them: one exporter must own it |

## Mirror README pass (2026-12-10)

The package READMEs in this monorepo are the source of each public mirror's README, so the pass
was done here: every README was read against its package's code, given a one-sentence definition
and a code-checked FAQ, and corrected where it promised something the code does not do (wrong
Node ranges, options the code ignores, tool counts, an account requirement that was missing).

A mirror's README was then updated through the GitHub contents API (one ordinary commit, no force
push) only when both of these held:

1. The live README, minus the generated `three.ws:badges`, `three.ws:growth` and
   `three.ws:ecosystem` blocks, equalled the monorepo README before the edit, so nobody had
   hand-edited the mirror and it was not behind.
2. The mirror's source matched the monorepo, or the difference was read and was internal only
   (a version constant, a lint comment, a test file).

The generated blocks were carried over from the live README byte for byte.

**Updated (54):** activity-mcp, agent-glance, agent-payments-sdk, agent-runtime, agent-vitals,
agentcore-payments-mcp, ai-tutor-mcp, alibaba-cloud-mcp, assistant-mcp, audio-mcp,
avatar-agent-mcp, avatar-cli, avatar-schema, billing-mcp, brain-mcp, clash-mcp, concierge-mcp,
copy-mcp, crypto-portfolio-mcp, crypto-signals-mcp, glb-quality-gate, herald-mcp, ibm-watsonx-mcp,
ibm-x402-mcp, knock-mcp, kol-mcp, loom-mcp, mcp-policy, nft-marketplace-mcp, onchain-agent-wallets,
oracle-model, provenance-mcp, push-notifications-mcp, sign-language, solana-vanity-mcp,
spatial-mcp, three-token-mcp, three-ws-assistant, three-ws-guardian, three-ws-intel, three-ws-irl,
three-ws-knock, three-ws-mocap, three-ws-pose, three-ws-react, three-ws-render,
three-ws-reputation, three-ws-retarget, three-ws-see, three-ws-shipfeed, three-ws-witness,
token-naming-mcp, tty-avatar, viewer-presets.

**Not updated, and why:**

- **x402-fetch.** npm still serves 1.0.4 (checked 2026-12-21), which lacks the pinned-USDC check
  that `packages/x402-fetch/src/parse-challenge.js` has here (1.0.5, unreleased). In 1.0.4 the
  price is computed from the decimals the server declares, so a hostile 402 can understate the
  price against `maxPaymentUsd`. This is the one security-relevant release in the list. The
  mirror itself has moved on: since 2026-12-18 it is the source of truth, rebuilt for x402 v2 at
  2.0.0 with its own README, and the copy here is only a reference (see the next point).
- **Ten x402 repos are now the source, not mirrors.** Since `57d60f0c3b` (2026-12-18)
  `data/standalone-mirrors.json` marks agent-payments-sdk, x402-bridge, 3d-agent-mcp,
  solana-sniper-mcp, onchain-agent-wallets, solana-vanity-mcp, vscode-x402, x402-fetch,
  x402-payments-mcp and x402-server as `"direction": "in"`. `scripts/sync-standalone-repos.mjs`
  leaves them alone, so a README change made here no longer reaches them: edit the standalone
  repo.
- **Eleven mirrors whose code is behind this monorepo or was edited by hand** keep their previous
  README: 3d-agent-mcp, 3d-avatar-companion, 3D-AR-Studio, 3d-scene-mcp, alerts-mcp,
  autopilot-mcp, image-analysis-mcp, intel-mcp, solana-sniper-mcp, x402-bridge, and the launchpad
  MCP mirror. They need a full sync (`scripts/sync-standalone-repos.mjs`, owner step) first,
  except 3d-agent-mcp, solana-sniper-mcp and x402-bridge, which the sync now skips (above).
- **Six package READMEs are edited but not committed**, because their new lines name a
  third-party project and that needs the owner's approval under the commit gate.
- **Mirrors that are a release behind.** The monorepo is one version ahead of npm and the mirrors
  for most packages. Their READMEs are corrected here and reach the mirrors with the next sync.
  A second wave corrected 32 more package READMEs this way (commits `b942e5ffce`, `c8752c7620`,
  `47d9900921`, `adfd5442ca`): each got a definition sentence, the real Node range, and a FAQ
  checked against the code. None of the 32 was pushed to its mirror, because every one of those
  mirrors is behind the monorepo and the README gate held it.
- **Code defects the README pass found and fixed here**, each with a test written first:
  `paid()` in x402-server now forwards `acceptThree`, `threeAmount` and `mimeType`
  (`aa1755d03a`), and create-agent refuses a reference image on an object run instead of
  dropping it (`413a24a798`). Both reach users with the next npm release of those packages.
- **x402-payment-modal is outside the mirror flow.** `data/standalone-mirrors.json` lists it (and
  `x402-modal-sdk`) with `"repo": null`, so the sync tooling never touches the public repo. That
  repo was given a hand pass directly and its source is now 1.3.0, with the same three fixes this
  copy has: the receipt escapes the merchant-supplied transaction id, `pay({ endpoint, body })`
  goes out as POST (`b607f5198d` here, test first), and a merchant rejection is no longer shown
  as a wallet cancel. npm is still 1.2.1, so the fixes reach users with the next release. The two
  copies are not the same line: the public repo defaults to no brand and no builder code, this
  copy defaults to the three.ws brand and builder code, and the license fields disagree (the
  public LICENSE is proprietary, `package.json` here says Apache-2.0). The owner picks the
  canonical line and license before 1.3.0 is published.

Rules that came out of this pass, for the next one:

- Never replace a mirror README with the monorepo file as it is: the publish pipeline adds the
  three generated blocks to the mirror copy, and a plain overwrite deletes them.
- Check for source drift before describing behaviour on a mirror. A README that is true here can
  be false for the code a reader of the mirror installs.
- A changed line counts as an added line at commit time. Leave an existing line that names a
  third-party project byte for byte and write the new sentence beside it.

## Research sources

- Topics: https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics
- Repo search fields: https://docs.github.com/en/search-github/searching-on-github/searching-for-repositories
- Social preview: https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/customizing-your-repositorys-social-media-preview
- Google on AI features (no llms.txt, no special AI optimization): https://developers.google.com/search/docs/appearance/ai-features
- AGENTS.md: https://agents.md/
- llms.txt spec: https://llmstxt.org/
- MCP Registry: https://modelcontextprotocol.io/registry/quickstart
- Claude Code plugin marketplace: https://code.claude.com/docs/en/plugins/marketplace-reference.md
- Crawler user agents: https://developers.openai.com/api/docs/bots, https://docs.perplexity.ai/guides/bots, https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler
