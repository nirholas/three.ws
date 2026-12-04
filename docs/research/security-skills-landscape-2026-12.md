# Security skills for AI coding agents: who has built what, and what we could own

Researched 2026-12-03 across GitHub, npm, crates.io, PyPI, Homebrew, the Claude,
Cursor, Codex and Gemini CLI plugin surfaces, skills.sh, vendor sites and
funding coverage. Stars, licenses, release dates and download counts were read
from the GitHub, npm, crates.io, PyPI and Homebrew APIs that day. None of the
tools below were run; capability claims are each project's own description
unless marked otherwise. Pages that blocked automated fetch were read on
2026-12-04 from copies the owner supplied; the few left unread are listed at
the end.

Companion documents: [../security/nsa-pqc-advisory-2026-12.md](../security/nsa-pqc-advisory-2026-12.md)
(the post-quantum policy this would grade against) and
[../security/crypto-inventory.md](../security/crypto-inventory.md).

## 1. Bottom line

- **Finding and fixing with an LLM is crowded.** Anthropic, OpenAI, Google and
  GitHub all ship it, and Aikido (now valued at $4B), Socket and XBOW each
  raised at a valuation of $1B or more in 2026. We will not win on raw
  detection quality.
- **No single open package does the whole job.** Nothing we found runs real
  scanners across code, dependencies, secrets, infrastructure, the live site,
  TLS and cryptography, verifies each finding, fixes it and re-tests it, behind
  one command and one output. The closest tools each miss two or more layers,
  and the ones built for agents have 2 to 120 stars and a single maintainer.
- **Three layers are nearly empty:** post-quantum and cryptography inventory
  inside an agent loop, live-site checks (TLS, headers, auth probing) tied back
  to the repo, and Solana program security in an agent loop.
- **We have unusual assets for this:** a working post-quantum TLS posture check
  (`check:tls`), a crypto inventory, a written CNSA 2.0 and NIST IR 8547 policy
  reading, six existing skill distribution channels, and an x402 payment rail on
  Solana for paid hosted verification.
- **A government agency now asks for exactly this.** ENISA's September 2026
  draft advisory on AI-assisted development recommends security skills for
  coding agents and an evidence model (identify, specify, verify, record) that
  a verify-and-re-test loop maps onto directly.
- **Recommendation:** build an open, agent-native security skill that
  orchestrates the mature open-source scanners rather than replacing them, and
  differentiates on verification, fix-and-retest, live-site and post-quantum
  coverage. Dogfood it on three.ws first. Section 6 has the scope.

## 2. What exists today

### 2.1 Frontier labs and platforms

- **Anthropic Claude Security.** Public beta for Claude Enterprise as a hosted
  app (connect repositories, API with webhooks, MCP connector); pricing is
  "Contact sales". The Claude Code plugin is "now available in beta for all
  Claude Code users".
  https://claude.com/product/claude-security
  - The plugin (`/plugin install claude-security@claude-plugins-official`) runs
    a team of agents that map the architecture, hunt for flaws and send each
    candidate to verifiers "whose job is to disprove it". It can write patch
    files for review and never applies them itself. It recommends the top
    models, asks you to confirm time and token cost before a scan, and its
    shell command needs Linux 5.19 or newer for its sandbox.
  - It runs no named static scanner. It says it "complements SAST, dependency
    scanning, and code review" and can triage SARIF from other tools.
  https://github.com/anthropics/claude-plugins-official/blob/main/plugins/claude-security/README.md
  - Sibling plugin **security-guidance**: regex warnings on about 25 dangerous
    patterns at edit time, an LLM diff review at the end of each turn, and an
    agentic reviewer on `git commit`. It covers web vulnerability classes only.
  https://github.com/anthropics/claude-plugins-official/tree/main/plugins/security-guidance
  - Older **claude-code-security-review** (the `/security-review` command and
    GitHub Action): MIT, 7.3k stars, last push 2026-02-11. Its README warns
    that it is not hardened against prompt injection.
  https://github.com/anthropics/claude-code-security-review
- **OpenAI Codex Security** (formerly Aardvark), research preview since March
  2026. It builds a threat model, validates findings in a sandbox where it can,
  and proposes patches. It is available to ChatGPT Pro, Business, Enterprise
  and Edu plans.
  https://openai.com/index/codex-security-now-in-research-preview
- **Google CodeMender**, public preview since July 2026 inside Gemini
  Enterprise, being combined with OSS-Fuzz. Google's open-source Gemini CLI
  security extension pairs an LLM review with OSV-Scanner for dependencies
  (795 stars, Apache-2.0).
  https://github.com/gemini-cli-extensions/security
- **GitHub Copilot Autofix** comes with Code Security at $30 per active
  committer per month. Agentic autofix entered public preview on 2026-07-10.
  https://github.blog/changelog/2026-07-10-agentic-autofix-for-code-scanning-alerts-in-public-preview/

### 2.2 Commercial scanners that reach agents

All of them use the same model: a free plugin or MCP server that feeds a paid
platform account.

- **Semgrep**: a Claude Code plugin with 19.5k installs on the Claude plugin
  directory. Its "Guardian" hook scans every file the agent writes, and the
  agent regenerates the code until the scan is clean. Paid tiers cost about
  $30 to $40 per contributor per month. The standalone `semgrep/mcp` repo was
  archived in October 2025 and merged into the main binary.
  https://claude.com/plugins/semgrep, https://docs.semgrep.dev/guardian
- **Snyk Studio**: hooks, an MCP server and remediation skills for Claude Code,
  Cursor, Codex, Gemini CLI, Copilot and Kiro. It has no hosted remote scanning
  server. Paid plans start at $25 per month; the agentic Evo features need
  Enterprise.
  https://docs.snyk.io/agent-security/agentic-security-with-snyk-studio/getting-started-with-snyk-studio
- **Aikido**: valued at $1B in January 2026 and at $4B ten months later, with
  $370M raised in total (its own pricing page banner).
  - Free tier: 2 users, 10 repos, 1 domain, DAST included, 10 AI autofixes a
    month, rescans every 3 days.
  - Paid tiers are priced in credits: Basic $350 a month (25 credits), Pro
    $700 (100), Advanced $1,050 (200), and Aikido Max with unlimited credits.
  - It offers Cursor and Gemini CLI integrations and an MCP server; the
    pricing page does not say which tiers include the MCP server.
  https://www.aikido.dev/pricing
- **Socket**: raised $60M at a $1B valuation (May 2026). It scores
  dependencies for supply-chain risk. Its MCP server
  (`@socketsecurity/mcp`) had 25.8k npm downloads in the last month. Socket
  for GitLab is in beta as a self-hosted Docker service backed by Postgres.
  https://github.com/SocketDev/socket-mcp
- **Others with agent hooks or MCP:**
  - Endor Labs AURI (plugin, MCP and CLI), Sonar (hosted MCP; AI CodeFix on
    paid plans only), Cycode, Checkmarx (acquired Tromzo), Veracode Fix,
    Datadog Code Security MCP, the GitGuardian MCP server, and the GitHub MCP
    server's code-scanning, Dependabot and secret-scanning toolsets.
  - Smaller AI-native players: ZeroPath, Corgea, Pixee, DryRun.
- **XBOW** (autonomous offensive testing, not a scanner plugin): a $120M
  Series C on 2026-03-18 at a valuation above $1B, led by DFJ Growth and
  Northzone with Sequoia, Altimeter and others. Its founder created GitHub
  Copilot and GitHub Advanced Security, and it reached the top of the
  HackerOne leaderboard. It sells to enterprises; no self-serve price is
  published.
  https://www.businesswire.com/news/home/20260318258057/en/XBOW-Raises-$120M-to-Scale-its-Autonomous-Hacker
- **Funding context**: Horizon3 raised $250M at a $2B valuation (August 2026).
  Dealroom counts $1.68B raised by AI cybersecurity startups in 2026.
  https://dealroom.co/charts/ai-cybersecurity-startups.html

### 2.3 Open skill packs and rule packs

These are mostly instructions only (prompt rules); few run anything.

- **Trail of Bits skills**: the strongest open pack (8.6k stars, CC-BY-SA-4.0,
  last push 2026-12-02), with about 35 plugins: CodeQL and Semgrep static
  analysis, variant analysis, differential review, false-positive checks,
  supply-chain audit, post-patch validation. It is a toolbox for auditors, not
  one guard loop, and the share-alike license limits reuse.
  https://github.com/trailofbits/skills
- **Project CodeGuard**: started by Cisco and donated to the Coalition for
  Secure AI at OASIS. It is the broadest rule content (cryptography including
  post-quantum, auth, supply chain, cloud and IaC), written once and translated
  for Cursor, Copilot, Windsurf, Codex and Claude Code. It is rules only, and
  the license is labelled CC BY 4.0 (check before reuse).
  https://github.com/cosai-oasis/project-codeguard
- **VibeSec-Skill**: 1.4k stars, Apache-2.0. Aimed at vibe-coded apps: keys
  in client bundles, missing Supabase row-level security, unprotected server
  actions, IDOR, SSRF. Instructions only.
  https://github.com/BehiSecc/vibesec-skill
- **ENISA agentic-skills**: the reference skills behind ENISA's advisory
  (section 3), EUPL-1.2, 10 stars, created 2026-09-11, last push 2026-10-26.
  Small, but it is the only skill pack published by a government agency, and
  its worked example (secure dependency selection) shows the SKILL.md shape
  ENISA expects. The EUPL is a copyleft license, unlike the advisory's
  CC BY: check before reusing text.
  https://github.com/enisaeu/agentic-skills
- **Semgrep skills**: beta, instructions generated from Semgrep rules.
  https://github.com/semgrep/skills
- **OpenAI's curated Codex skills** include `security-best-practices` and
  `security-threat-model`. **awesome-copilot** has OWASP instructions.
  https://github.com/openai/skills, https://github.com/github/awesome-copilot
- **Guidance with no installable pack**:
  - The OpenSSF "Security-Focused Guide for AI Code Assistant Instructions"
    notes that persona prompts like "act as a security expert" do not reliably
    help. https://best.openssf.org/Security-Focused-Guide-for-AI-Code-Assistant-Instructions
  - The OWASP "Secure Coding with AI" cheat sheet covers hallucinated
    dependencies, rules-file tampering and confused-deputy agents in CI.
    https://cheatsheetseries.owasp.org/cheatsheets/Secure_Coding_with_AI_Cheat_Sheet
- **Large collections with little depth**: mukul975/Anthropic-Cybersecurity-Skills
  (37k stars, 818 skills, no relation to Anthropic) is mostly operations
  procedures. skills.sh has no security category and audits listed skills for
  malicious content.
- **Tools that scan the agent itself**: snyk/agent-scan (3.3k stars) checks MCP
  configs and skills for prompt injection and tool poisoning. That protects the
  agent's own supply chain, not your app.

### 2.4 Mature open-source scanners (what an orchestrator would run)

Every tool here is maintained, and every one outputs SARIF or JSON.

- **Code (SAST)**:
  - Semgrep CE (LGPL-2.1, 18.2k stars, 5.3M PyPI downloads a week). Its rules
    repo has a non-standard license.
  - OpenGrep, a Semgrep fork backed by Aikido, Endor and others (LGPL-2.1,
    3.4k stars).
  - CodeQL (queries MIT; check the CLI terms).
  - Bandit, gosec, eslint-plugin-security (5M npm downloads a week), njsscan.
- **Dependencies**:
  - osv-scanner (Apache-2.0, 11.7k stars).
  - cargo-audit (4.8M crates.io downloads over 90 days), cargo-deny, cargo-vet.
  - pip-audit (9.9M PyPI downloads a week), govulncheck.
  - Grype and Syft.
  - OWASP Dependency-Check, which moved to `dependency-check/DependencyCheck`.
- **Supply chain**: OpenSSF Scorecard, GuardDog (Datadog), Socket's CLI and its
  free install firewall, Aikido safe-chain, lockfile-lint, cosign. The two SLSA
  verifier and generator repos are archived.
- **Secrets**:
  - gitleaks (MIT, 31.5k stars; its last release was March 2026).
  - Betterleaks, announced by the original gitleaks author as its successor
    (MIT, 3.2k stars).
  - trufflehog (AGPL-3.0, so run it as a separate process, never vendor it).
  - detect-secrets is effectively stale (last release 2024).
- **Infrastructure and containers**: Checkov, Trivy config scanning (tfsec is
  in maintenance), KICS, Hadolint, Dockle, Kubescape, Prowler.
- **Live site**:
  - OWASP ZAP (Apache-2.0, 16.4k stars, SARIF reports).
  - Nuclei (MIT, 33.5k stars).
  - testssl.sh (GPL-2.0; its development branch knows the ML-KEM groups).
  - SSLyze (AGPL-3.0).
  - Mozilla HTTP Observatory (MPL-2.0). It has a public, keyless API: a
    `POST https://observatory-api.mdn.mozilla.net/api/v2/scan?host=<host>`
    returned grade, score, tests passed and a details link when we called it
    on 2026-12-04. It has run 47M scans of 6.9M sites since 2016.
  - Google CSP Evaluator.
- **Aggregators**:
  - **AWS ASH v3.8.0** (Apache-2.0, 722 stars) is the most credible open
    orchestrator. It runs Bandit, Semgrep, OpenGrep, detect-secrets, Checkov,
    cfn-nag, cdk-nag, npm-audit, Grype, Syft, gitleaks, Trivy, actionlint and
    zizmor, plus opt-in Betterleaks, GuardDog and hadolint. It outputs SARIF,
    CycloneDX, SPDX and OCSF, and ships an MCP server (`ash mcp`, about 23
    tools) and an agent skill.
  - ASH has no DAST, TLS or HTTP header checks, and no fix-and-retest loop.
    https://github.com/awslabs/automated-security-helper
  - MegaLinter and Super-Linter bundle linters. DefectDojo manages findings.
    Horusec is stale (last release 2022).

**The scanners are a supply-chain risk too.** On 2026-03-19 attackers
force-pushed malicious tags to `trivy-action` and shipped a poisoned Trivy
image (v0.69.4). The attack spread to the KICS GitHub Action.
https://wiz.io/blog/trivy-compromised-teampcp-supply-chain-attack
Any orchestrator has to pin each scanner by digest or checksum.

### 2.5 Small open tools built for agents (the direct overlap)

- **ship-safe**: MIT, 873 stars, about 5.9k npm downloads a month, single
  maintainer.
  - It is a deterministic engine for secrets, dependencies, CI/CD, MCP configs
    and prompts. An `investigate` step labels each finding confirmed, likely,
    unresolved or refuted, and it can probe whether a leaked key is live.
    Outputs JSON and SARIF.
  - Free CLI, Pro $9 a month, Team $19 per seat a month.
  - Its benchmark is a first-party corpus of 12 scenarios (12 of 12 detected)
    and says itself that it is not independent validation.
  - It is the closest open "run, then verify" tool.
  https://github.com/asamassekou10/ship-safe, https://shipsafe.sh/pricing
- **AiSG (ai-security-gate)**: MIT, 44 stars.
  - Runs OpenGrep, gitleaks, Trivy, OSV-Scanner and optional ZAP.
  - MCP server for 23 clients, `fix-plan` and `verify-fix`, and an AI verifier
    for critical and high findings.
  - Missing: TLS and header checks, malicious-package checks, cryptography.
  https://github.com/McFlurry76/ai-security-gate
- **CodeInspectus**: Apache-2.0, 51 stars, in the official MCP registry.
  - Runs OpenGrep, gitleaks, Trivy and osv-scanner, plus checks for secrets
    exposed in front-end bundles, security headers and CSP.
  - Scan, fix and rescan loop.
  - Missing: DAST and TLS probing.
  https://github.com/Synvoya/codeinspectus
- **Dvalin**: MIT, 120 stars. A referee that re-scans an agent's fix, runs the
  tests and writes a "Verified Fix Record". It brings no scanners of its own.
  https://github.com/arthurpanhku/dvalincode
- **Trishul**: MIT, 98 stars, alpha. The broadest static coverage (SAST, SCA,
  secrets, Checkov, agent supply chain) with SARIF and MCP. It reads files only,
  with no live traffic.
  https://github.com/Armur-Ai/Trishul
- **Tien**: 1 star. gitleaks, osv-scanner and Semgrep, plus URL scans for TLS,
  headers, cookies, CORS and security.txt. No IaC and no active testing.
  https://github.com/seibel777/tien.app
- **Supabase and Firebase misconfiguration scanners** exist but are tiny
  (0-star repos and forum launches). One author reports 36% precision.

### 2.6 Post-quantum and cryptography inventory

- **Established**:
  - CBOMkit and sonar-cryptography come from the PQCA, originally IBM
    (Apache-2.0, 177 and 100 stars). They produce CycloneDX 1.6 CBOMs.
  - sonar-cryptography covers Java, Python (pyca only), Go and C#, and needs a
    SonarQube server. **It has no JavaScript, TypeScript or Rust.**
  - cdxgen has some JS and TS cryptography inventory.
    https://github.com/cbomkit/sonar-cryptography, https://github.com/cbomkit/cbomkit
- **New and unproven**, mostly 0 to 50 stars:
  - pqc-scan (npm; the only one covering JS, TS, Rust and Python in one run).
  - shorline (PyPI). Code, lockfiles, configs and live servers; outputs SARIF
    and CBOM; `--fix` patches configs only.
  - open-quantum-secure (Go; CycloneDX 1.7 CBOM plus SARIF plus migration
    snippets).
  - cryptoscan (QRAMM), pqcheck, cbomly, pqaudit, cargo-cbom.
  - Nobody publishes measured recall.
- **Live endpoints**:
  - pqcutils, formerly pqcscan, from Anvil Secure (BSD-2-Clause, Rust): TLS
    and SSH probing.
  - KEMtrail from Nextron Labs, created 2026-12-03 (Apache-2.0). Probes each
    ML-KEM hybrid group on its own, plus classical fallback, certificate
    algorithms and SSH `mlkem768x25519` and `sntrup761`. It has a CI exit-code
    gate.
  https://github.com/anvilsecure/pqcutils, https://github.com/Nextron-Labs/KEMtrail
  - Cloudflare's checker documents the codepoints a probe should know:
    X25519MLKEM768 is 0x11ec (the one to require), while the pre-standard
    X25519Kyber768Draft00 (0x6399 and 0xfe31) and X25519Kyber512Draft00
    (0xfe30) are obsolete. A server still offering only the draft codepoints
    looks post-quantum but will stop interoperating.
    https://pq.cloudflareresearch.com
- **Reacting to the advisory**:
  - About nine CNSA-branded scanners appeared on GitHub on 2026-12-03 alone,
    all with 0 or 1 stars. Examples: cnsa-scan, cnsa2-pqc-scanner, pq-scan.
  - No major vendor announced anything in the 48 hours after the advisory.
- **Commercial**:
  - Armis (2026-12-03): its application security scan now emits a CBOM next
    to the SBOM and AI-BOM, and an Early Access Crypto Inventory add-on
    covers network traffic, certificates, TLS key share groups and JA3/JA4
    fingerprints. So a commercial code CBOM exists; an open, developer-first
    one still does not.
    https://www.armis.com/blog/nsas-post-quantum-warning-how-to-find-prioritize-and-replace-vulnerable-cryptography/
  - SandboxAQ AQtive Guard: an AWS Marketplace listing at $250k; it has a
    DoD CIO contract.
  - Keyfactor AgileSec: $24,750 a month for the entry SaaS plan on AWS
    Marketplace.
  - IBM Quantum Safe (Explorer, Remediator): priced by quote.
- **Standards**:
  - CycloneDX 1.7 (ECMA-424, 2nd edition) is current, but most tools still
    emit 1.6.
  - CISA's CBOM minimum elements are due under EO 14412 around 2027-03-19 and
    are not published yet.
- **Gaps we found**:
  - Library-level detection for JS and Rust is missing, for example `jose`
    with ES256 or EdDSA, `node:crypto` Ed25519, `ring`, `ed25519-dalek` and
    rustls configuration.
  - No established tool grades code against CNSA 2.0 or the dates in NIST
    IR 8547.
  - Nothing maps a live-endpoint finding back to the config that controls it.
  - Nothing runs a closed loop of inventory, flag, fix and re-probe.
  - Our search on 2026-12-03 found no MCP server or agent skill for this.
    That is now out of date (see the update below).
- **Update 2026-12-04: post-quantum agent skills now exist.** All of these
  were created on 2026-12-03, the day after the advisory. Stars were read
  from the GitHub API on 2026-12-04, and none of the tools were run.
  - Factory-AI/migrate-post-quantum (MIT, 14 stars). An agent-neutral skill
    that audits and then remediates. It inventories classical public-key use
    across code, infrastructure, vendors and dependencies, and produces
    `findings.json`, a CycloneDX 1.6 CBOM, a coverage ledger and a
    remediation plan. It then opens one pull request per work item and stays
    with it until CI is green. A person merges each pull request and handles
    key rotation and production changes. It uses one lead agent and six
    helpers per codebase, and an audit takes about 35 minutes. This is the
    closest to the find, fix and re-audit loop we proposed in section 6.
    https://github.com/Factory-AI/migrate-post-quantum
  - TANTIRA/pqc-anything (Apache-2.0, 4 stars, no release yet). A Rust CLI,
    MCP server and skill that acts as a referee: it measures what an agent's
    migration actually changed and answers allow, ask or deny. It has
    `scan`, `probe`, `pcap`, `plan`, `check`, `fix` and `gate`.
    https://github.com/TANTIRA/pqc-anything
  - divergentlabsxyz/pqc-audit (MIT, 2 stars). A Claude Code plugin with
    standard-library Python scanners for code, dependencies (8 ecosystems)
    and keys. It also has a TLS probe built from handcrafted ClientHellos
    that tests real X25519MLKEM768 negotiation, and an SSH KEXINIT probe.
    https://github.com/divergentlabsxyz/pqc-audit
  - dilukangelosl/post-quantum-ready-skill (MIT, 2 stars). A Claude Code
    skill and a zero-dependency scanner that migrates RSA and ECC to ML-KEM
    and ML-DSA. https://github.com/dilukangelosl/post-quantum-ready-skill
  - zsoXi/pqc-agent-playbook and areai51/PQC-Migrator (0 stars each).
  - What is still open: none of these has a published measured recall, none
    grades against the NIST IR 8547 dates, and the arXiv study "Can Coding
    Agents Migrate to Post-Quantum Cryptography?" (2512.12989) found agent
    patches that pass local checks but fail interoperability. Independent
    verification and proof remain the gap (section 4, items 7 and 8).

### 2.7 Solana program security

- **Tooling is fragmented**: a guided fuzzer for Rust programs, a few static
  analyzers with custom rules, and a teaching corpus of vulnerable and fixed
  program patterns.
- **The Solana Foundation is organizing it** (2026-04-06): STRIDE, an
  eight-pillar evaluation framework with public findings, 24/7 monitoring for
  protocols above $10M TVL and formal verification above $100M; SIRN, an
  incident response network; and a list of free tools (a static analyzer, a
  template-based scanner, an attack simulator, monitoring and alerting), each
  run by an outside security firm. All of it targets protocol teams and
  auditors, not a developer's agent.
  https://solana.com/news/solana-ecosystem-security
- **Published AI-auditor benchmarks cover EVM chains only.** Anthropic's
  SCONE-bench and a 2026 re-evaluation of a public EVM benchmark found a
  detection ceiling near 47.5%.
  https://www.anthropic.com/research/smart-contracts, https://arxiv.org/html/2603.10795v1
- **We found no agent that wraps the Solana tools end to end.**
- Specific tools are named in the session notes rather than here, pending the
  commit gate on third-party crypto projects.

## 3. Demand signals

- **AI-written code is still insecure.**
  - Veracode Spring 2026: about 55% of AI-generated code passes security
    checks, while syntax pass rates rose above 95%. By language: Java 29%,
    JavaScript 57%, Python 62%. XSS passes only 15%.
  - It is a vendor benchmark on curated tasks.
  https://www.veracode.com/blog/spring-2026-genai-code-security
- **Vibe-coded apps are leaking data.**
  - A Lovable-hosted app leaked 18,697 user records: Supabase had no
    row-level security, and the AI-written auth logic was inverted.
    https://www.theregister.com/2026/02/27/lovable_app_vulnerabilities
  - UpGuard counted 16,326 Supabase databases with publicly readable tables.
    https://cybernews.com/news/16000-supabase-databases-exposed/
- **npm worms keep coming.** The Shai-Hulud family hit npm in waves from
  September 2025 through August 2026. In May 2026, Mini Shai-Hulud shipped
  packages with valid SLSA provenance, so a provenance check alone no longer
  proves a package is safe.
  https://socket.dev/blog/npm-invalidates-tokens-mini-shai-hulud
- **Market size**: published estimates for application security run from
  $13.6B to $20.8B in 2026. Nobody sizes AI code security separately.
  https://www.marketsandmarkets.com/Market-Reports/application-security-market-110170194.html
- **Policy pull**:
  - The NSA advisory's first action is a cryptography inventory, EO 14412
    requires a CBOM, and NIST IR 8547 deprecates RSA and elliptic-curve
    cryptography after 2030. The NSA's "Post-quantum questions to ask your
    vendors" (2026-11-04) means buyers will ask suppliers for that evidence.
    https://media.defense.gov/2026/Nov/04/2004022835/-1/-1/0/POST_QUANTUM_QUESTIONS_TO_ASK_YOUR_VENDORS.PDF
  - **ENISA Technical Advisory on AI-assisted software development** (draft
    v0.4, September 2026, CC BY 4.0). It frames secure AI-assisted work as
    four actions (identify, specify, verify, record) with six guiding
    questions, uses STRIDE for adversarial threats, and lists "unsupported
    security claims" as a governance risk. Annex A recommends security skills
    in SKILL.md form, says skills are themselves security-relevant inputs to
    be reviewed and pinned, and works through a secure dependency selection
    skill. It builds on ENISA's package manager advisory (March 2026) and
    Secure by Design playbook (July 2026).
    https://www.enisa.europa.eu/sites/default/files/2026-09/ENISA%20Technical%20Advisory-AI-assisted-software-development-draft.pdf

## 4. Where the gaps are

These rest on the absence of evidence in a one-day search ("we found no"), not
on proof that nothing exists.

1. **One loop: find, verify, fix, re-test.** Anthropic verifies with agents but
   runs no scanner. Semgrep and Snyk scan but need vendor accounts. ASH
   orchestrates scanners but neither verifies nor fixes. The small agent tools
   try the whole loop but are early and narrow.
2. **The live site, tied back to the repo.** No agent tool combines DAST, TLS,
   headers, CSP, DNS and DNSSEC posture with the code findings, or maps "the
   edge offers classical-only TLS" back to the setting that controls it.
3. **Post-quantum readiness in a developer agent.** There is no mature
   JS and Rust cryptography inventory and no CNSA 2.0 or IR 8547 grading.
   Armis now emits a code CBOM, but as an enterprise platform feature, not an
   open tool an agent can run. Since 2026-12-03 several open agent skills do
   try to fix (section 2.6 update), but all are days old with no measured
   accuracy.
4. **Solana programs in an agent loop.**
5. **Vibe-coded app basics checked against the running app**: row-level
   security, keys in bundles, routes without auth. Today these are covered
   only by instructions or by 0-star repos.
6. **Hallucinated and malicious dependencies at the moment the agent adds
   them.** OWASP names this a top AI risk. The tools exist (Socket, GuardDog),
   but nothing ties them into a code-review loop.
7. **Proof.** No independent benchmark compares any of these tools. A public,
   reproducible benchmark on a corpus with known findings would itself be a
   differentiator.
8. **Evidence a reviewer can check.** ENISA names unsupported security claims
   as a risk and asks for a record of what was verified. Only Dvalin writes
   anything like a per-fix record, and nothing maps findings to ENISA's four
   actions.

## 5. What three.ws already has

- **Scripts**:
  - `npm run check:tls`: post-quantum TLS posture. It fails on legacy
    protocols, CBC suites, or a TLS 1.3 handshake that does not land on
    X25519MLKEM768.
  - `npm run check:dns`: DNS posture.
  - `npm run check:secrets`.
  - `npm run check:sri-pins`: subresource integrity pins.
- **Docs and findings**:
  - [crypto-inventory.md](../security/crypto-inventory.md) and the CNSA 2.0 /
    NIST IR 8547 reading in [nsa-pqc-advisory-2026-12.md](../security/nsa-pqc-advisory-2026-12.md).
  - A local OpenSSF Scorecard run ([openssf-scorecard.md](../security/openssf-scorecard.md))
    and the [2026-10-25 audit](../security/audit-2026-10-25/) with a
    machine-readable `findings.json`.
- **Distribution**: skill pipelines with build and check scripts for a skills
  pack, ClawHub, an OpenAI skills bundle, a `.well-known` skills index,
  standalone skill repos and a community registry (`check:skills-pack`,
  `check:clawhub-skills`, `check:openai-skills`, `check:well-known-skills`,
  `check:skill-repos`, `check:community-skills`).
- **Payments**: an x402 rail on Solana for pay-per-call services.
- **Our own gaps, which the tool should close first**:
  - Scorecard gives us 0 for SAST, because we have no GitHub Actions by
    policy, so the CodeQL path is unavailable.
  - It gives us 1 for pinned dependencies (Docker base images use tags, not
    digests).

## 6. Recommendation: what to build

An open, local-first security skill with an MCP server and an `npx` CLI. It
orchestrates the mature scanners, normalizes their output, verifies findings,
fixes them and re-tests.

**Layers, each a pinned and checksummed tool behind one runner:**

- **Code**: OpenGrep (LGPL, reads Semgrep-format rules), our own rules for
  JS, TS and Rust, plus Bandit and gosec where those languages appear.
- **Dependencies and supply chain**:
  - Advisories: osv-scanner, cargo-audit and cargo-deny, pip-audit.
  - Malicious and hallucinated packages: GuardDog, checked whenever a
    dependency is added.
  - Lockfile integrity: lockfile-lint.
- **Secrets**: Betterleaks or gitleaks, run on the working tree, the git
  history and the built front-end bundle.
- **Infrastructure**: Checkov and Hadolint, plus a digest-pinning check for
  Dockerfiles.
- **Live site** (only against a domain the user proves they control):
  - TLS via our `check:tls` logic, extended to every ML-KEM group and to SSH,
    and flagging the obsolete draft Kyber codepoints (0x6399, 0xfe31, 0xfe30)
    as a failure rather than a pass.
  - Headers, CSP and cookies via the HTTP Observatory API and CSP Evaluator.
  - DNS, DNSSEC, SPF and DMARC via our `check:dns`.
  - A ZAP baseline scan.
- **Cryptography and post-quantum**:
  - Library-aware detection for JS, TS, Rust and Python.
  - Grading against CNSA 2.0 and the NIST IR 8547 dates, using the reading
    in our advisory doc.
  - A CycloneDX 1.7 CBOM, with a field mapper ready for CISA's minimum
    elements.
- **Vibe-coded app checks**: Supabase and Firebase row-level security probes,
  keys in bundles, and API routes without auth, each tested against the
  running app.
- **Solana programs**: wrap the existing open-source analyzers and fuzzer
  behind the same runner.

**The loop (the differentiator):**

1. **Run** every layer that applies and normalize the results to one JSON
   schema, with SARIF and the CBOM alongside.
2. **Verify** each finding: reachability from the code, an LLM verifier that
   tries to disprove it, and a live re-probe where the finding is observable.
   Unverified findings are labelled as such, never dropped.
3. **Fix** with a minimal patch and a test that reproduces the issue (the same
   test-first rule we follow internally).
4. **Re-test**: rerun the scanner that found the issue, plus the live probe,
   and record a pass or fail per finding.
5. **Record**: write one evidence record per finding (what was checked, by
   which pinned tool version, the verdict, the fix and the re-test result),
   tagged with ENISA's identify, specify, verify and record actions, so a
   reviewer or buyer can audit the claim instead of trusting it.

**Distribution and business:**

- Free and open to run locally, published through all six of our existing
  skill channels plus the Claude, Cursor and Codex plugin surfaces.
- **Paid hosted verification**, paid per run over x402 on Solana:
  - live-site scanning from our infrastructure;
  - a sandboxed proof of exploit for code findings;
  - re-testing on a schedule.
- No vendor account is needed to start. That separates us from Semgrep, Snyk
  and Aikido, whose free tools feed paid platforms.
- Publish a reproducible benchmark corpus (seeded vulnerable and safe fixtures
  for every layer) and our scores on it.

**Order of work:**

1. Dogfood on three.ws: close our own Scorecard SAST and pinning gaps with the
   runner, and turn `check:tls`, `check:dns` and `check:secrets` into its first
   layers.
2. Code, dependency, secrets and live-site layers, with the verify and re-test
   loop and the benchmark corpus.
3. The post-quantum layer with the CBOM (time-sensitive: the advisory is a week
   old and CISA's CBOM elements land around March 2027).
4. The vibe-coded app layer and the Solana program layer.
5. Hosted verification over x402.

## 7. Risks

- **Anthropic's claude-security plugin is free to every Claude Code user in
  beta.** It is the main competitor. Position next to it (it already takes
  SARIF from other tools as input) rather than against it: we supply the
  executed, verified scanner results it triages.
- **Overlap with ship-safe, ASH, AiSG and CodeInspectus.** Our edge has to be
  the live-site, post-quantum and Solana layers, plus measured quality.
- **Licenses.**
  - trufflehog, SSLyze and Medusa are AGPL: run them as separate processes,
    never vendor them.
  - Trail of Bits skills are CC-BY-SA, and Semgrep's rules repo has a
    non-standard license: do not copy either.
  - CodeGuard is labelled CC BY 4.0: reuse is fine with attribution, after a
    license check.
- **Scanner supply chain.** See the March 2026 Trivy compromise: pin every
  scanner by digest, verify checksums, and treat scanner updates as reviewed
  changes.
- **Prompt injection.** Scanning untrusted repositories with an LLM in the
  loop exposes the agent to prompt injection; Anthropic's own GitHub Action
  warns about this. Keep scanner execution sandboxed, and keep findings out
  of tool-calling context.
- **Live scanning is an abuse vector.** Require proof of domain ownership (DNS
  TXT or a `.well-known` file) before any active probe, and rate-limit hosted
  scans.

## 8. Sources still to read

Supplied by the owner on 2026-12-04 and folded in above: the XBOW release, the
Solana Foundation post, the Armis post, the ENISA advisory, Cloudflare's
post-quantum checker, the HTTP Observatory and Aikido's pricing page. Left
unread, none of which changes the recommendation:

- https://socket.dev/api-beta (403): Socket API terms and scan limits. Only
  matters if we call Socket's API from the dependency layer; GuardDog covers
  the same check without an account.
- https://www.gartner.com/en/documents/application-security-testing
  (paywalled): Gartner's market sizing. Section 3 already gives the published
  range.
- https://skills.sh/audits (JavaScript only): how many skills skills.sh has
  flagged as malicious.
- https://pypi.org/project/quantumshield-pqc/ (failed to load): one more
  0-star post-quantum scanner, listed for completeness only.
