# Third-party Claude Code skills

The best public agent skills from GitHub, pinned and installed at user level (`~/.claude/skills`) so every Claude Code session on the machine can use them: interactive three.ws work, [Evolve](evolve.md), and every [fleet-evolve](fleet-evolve.md) session across the public repos.

```bash
node scripts/install-third-party-skills.mjs            # install or update to the pinned commits
node scripts/install-third-party-skills.mjs --check    # exit 1 if anything drifted
node scripts/install-third-party-skills.mjs --dry-run  # show what it would do
```

`fleet:start` runs the installer itself before the first session, so a fresh machine gets the skills the pass briefs name.

## What is installed

The list lives in [`scripts/third-party-skills.json`](../../scripts/third-party-skills.json). Each entry names a repo, a full commit SHA, the skill's path in that repo and its license.

- **Debugging and testing** (obra/superpowers): `systematic-debugging`, `test-driven-development`, `verification-before-completion`. These match the house rules: test-first bug fixes and nothing claimed without a check.
- **Security** (Trail of Bits, Sentry):
  - `differential-review`, `sharp-edges`, `supply-chain-risk-auditor`, `property-based-testing`, `find-bugs`;
  - `solana-vulnerability-scanner` for Anchor and native Solana programs;
  - `skill-scanner`, for vetting the next skill before it is added.
- **MCP and UI** (Anthropic, Vercel): `mcp-builder`, `webapp-testing`, `frontend-design`, `web-design-guidelines`.
- **Web quality** (Addy Osmani, Cloudflare): `accessibility`, `core-web-vitals`, `web-perf`.
- **Postgres** (Supabase): `supabase-postgres-best-practices`. It applies to any Postgres, including our Neon database.
- **Audit and review** (Cloudflare, DietrichGebert, Addy Osmani): `security-audit` (Cloudflare's evidence-first audit by attack class), `ponytail-audit` (a ranked whole-repo quality audit) and `code-review-and-quality`.
- **Design and docs** (Paul Bakaus, Addy Osmani, blader): `impeccable` for frontend design craft and critique, `api-and-interface-design`, `documentation-and-adrs`, and `humanizer`, which strips machine-written tells from prose.
- **Search and AI discovery** (Corey Haines, `coreyhaines31/marketingskills`): `seo-audit`, `ai-seo`, `schema`. These are the three most installed search skills on skills.sh. `ai-seo` is the agent-optimization one: how answer engines pick sources, which AI crawlers to let in, llms.txt, and whether an agent can read and use the site.

The fleet maps them onto its passes in `PASSES` in `scripts/fleet-evolve.mjs`:
- triage gets the debugging skills;
- harden gets the security, audit, review and Postgres skills;
- innovate gets the MCP, UI, `impeccable` and API-design skills;
- polish gets the web-quality skills, `impeccable`, `documentation-and-adrs` and `humanizer`;
- discover gets the search and AI-discovery skills.

## Selection rules

A skill is added only when all of these hold:

1. **It is read in full first.** That covers its SKILL.md, references and scripts, and `skill-scanner` is run over it. Network calls must go only to the public metadata APIs the skill is about: OSV, npm, PyPI, deps.dev, OpenSSF Scorecard and GitHub for the supply-chain auditor. Every script must be something we would run ourselves.
2. **It does not stop to ask a human.** Fleet and Evolve sessions are unattended. Skills built around a mandatory question are left out, because they stall or get abandoned there. Left out for that reason:
   - Trail of Bits `semgrep` (a hard `AskUserQuestion` approval gate);
   - superpowers `brainstorming`;
   - Matt Pocock's `grill-me`.

   The fleet's system prompt tells sessions to decide on their own wherever an installed skill suggests asking.

   Left out for a different reason: the `claude-seo` and `geo-seo-claude` packs. Their skills call Python scripts that live at the plugin root, outside the skill directory this installer copies, so a skill installed on its own would point at files that are not there.
   Left out after the 2026-12-04 review of the most-starred skill repos, each for a reason that would hurt an unattended session:
   - `gstack`: installs globally, registers hooks and sends telemetry;
   - `claude-seo`: its skills need `CLAUDE_PLUGIN_ROOT`, which only a plugin install sets;
   - `archify`: 25 MB, and its output is an HTML site rather than changes to the repo;
   - the `karpathy-guidelines` skill: its core rule is "if uncertain, ask";
   - `graphify` and `Understand-Anything`: they install packages and write analysis artifacts into the repo;
   - `ui-ux-pro-max`, `hallmark`, `unslop` and `taste`: they overlap `impeccable`, and two `ui-ux-pro-max` skills stop on `AskUserQuestion`;
   - `open-code-review`: an npm tool with a postinstall step, not a skill;
   - collections and awesome-lists, which are indexes rather than skills, and skills for domains these repos do not have.
3. **It earns its context.** Every installed skill adds its description to every session's prompt. Overlapping skills are not stacked: one Core Web Vitals skill, one Postgres skill, one SEO audit skill, and Claude Code's built-in `security-review` instead of a second generic security reviewer.
4. **It is pinned to a commit.** The installer fetches by SHA, so an upstream push cannot change what our sessions load. To move a pin:
   - read the upstream diff between the old and new SHA;
   - rerun `skill-scanner` on the new version;
   - update the manifest and run the installer.

The installer replaces or prunes only directories that carry its `.third-party.json` marker. A hand-written skill under `~/.claude/skills` is never overwritten. It skips eval suites, bundled pytest files and agent manifests for other runtimes. When a skill directory has no license of its own, it copies the upstream repo license into the skill as `LICENSE.upstream`. Trail of Bits skills are CC-BY-SA-4.0, so they are installed with attribution, never vendored into this repo.

## Caveats recorded at vetting

Reading a skill in full also turns up what a session must not copy from it. These are written into the pass brief that names the skill.

- `seo-audit`, `ai-seo` and `schema` (read 2026-12-04, no scripts, no hidden instructions, no step that needs a human):
  - their examples carry placeholder star ratings, review counts, prices, an expert quote and statistics. Copied onto a real project those would be invented claims;
  - the sample robots.txt in `ai-seo` blocks the AI training crawlers. That is a publisher's opt-out, the opposite of what an open-source project wants;
  - `ai-seo` suggests third-party scanners (`npx is-agentic`, a site-bundle generator) and a curl loop that sends a search crawler's user agent. Sessions are told not to run them;
  - both name paid tools, two of them the author's own or a partner's, and say so in the text. Sessions are told not to recommend them;
  - `ai-seo` still lists FAQPage markup as a lever while `schema` notes Google retired FAQ rich results on 2026-05-07. The brief allows FAQPage only for questions the page visibly shows.

- `impeccable` (read 2026-12-04): its `scripts/impeccable` wrapper downloads the design engine binary from the project's own GitHub releases and checks it against the SHA-256 list shipped in the skill before running it. Nothing else leaves the machine.
- `ponytail-audit` is report-only by design. The fleet system prompt already tells sessions to fix what a report-only skill finds, test-first.
- `humanizer` lives at its repo root, so its manifest path is `.`. For a root skill the installer leaves out the repo's dot-directories and dotfiles (CI, issue templates, plugin manifests); its `package.json` has no scripts.

## Adding one

1. Find candidates on [skills.sh](https://skills.sh), the [LinklyAI best-skills ranking](https://github.com/LinklyAI/best-skills) and the official vendor repos.
2. Download the skill at a commit into a scratch dir and read it. Run `python3 -I ~/.claude/skills/skill-scanner/scripts/scan_skill.py <dir>` and judge every high finding by hand.
3. Add the entry to the manifest and, if a fleet pass should use it, to that pass's `skills` list. `tests/fleet-evolve.test.js` fails if a pass names a skill the manifest does not pin, or if a pinned skill serves no pass.
4. Run the installer, then `npx vitest run tests/install-third-party-skills.test.js tests/fleet-evolve.test.js`.
