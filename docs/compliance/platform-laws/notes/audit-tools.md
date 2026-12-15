# Audit tools, packages, agent skills and legal-change feeds

Checked 15 December 2026. Nothing was installed, run, starred or forked.

How to read the numbers:
- Stars, licence, last commit and release come from the GitHub API for the linked repo. Versions, dates and weekly downloads come from `registry.npmjs.org` and `api.npmjs.org/downloads/point/last-week/PACKAGE`. Each table row links the repo or package page for the same facts.
- "Last commit" is the newest commit on the default branch, not `pushed_at`.
- "Stale" means no commit in 12 months.
- GitHub shows "NOASSERTION" for some licences. Where that happened the licence file was read.
- The shared web-search budget ran out part-way through. Later facts come from direct reads of primary pages. Items that could not be confirmed are in Gaps.

## Privacy and trackers: which tools are worth using?

### Takeaway
Use the EDPS Website Evidence Collector (WEC) for evidence. Use `@slashgear/gdpr-cookie-scanner` for a pass/fail consent check in CI, but treat it as a small one-maintainer project. No maintained, general-purpose tool proves that a site obeys Global Privacy Control (GPC), so a short Playwright test of your own is needed. Fides, long the main open privacy platform, is archived.

### Cited Findings

| Tool | What it checks | Duty it helps with | Version, date | Last commit | Stars | npm/wk | Licence | One command | Limits |
|---|---|---|---|---|---|---|---|---|---|
| [Website Evidence Collector](https://code.europa.eu/EDPS/website-evidence-collector) (EDPS) | Cookies, local storage, beacons, third-party requests, screenshots; optional testssl.sh run | ePrivacy Art. 5(3), GDPR evidence and cookie inventory | 5.0.0, 2026-11-20 | 2026-12-15 | 11 on code.europa.eu | Not on npmjs | EUPL-1.2 | `website-evidence-collector --max 10 https://example.com` | Needs Node 24.22.1+. Visits only the landing page by default. Collects evidence; does not judge it. No GPC mention in its changelog |
| [WEC Online](https://code.europa.eu/EDPS/wec-online) | Web version of WEC | Same | 3.0.0, 2026-11-25 | 2026-12-14 | 4 | n/a | EUPL-1.2 | Self-host | Extra service to run |
| [EDPB Website Auditing Tool](https://code.europa.eu/edpb/website-auditing-tool) | Desktop app: gather, analyse and report trackers by hand | Same; this is the regulators' own inspection tool | 3.0.1, 2026-09-28 | 2026-10-23 | 5 | n/a | EUPL-1.2+ (README) | Download from the releases page | Manual, not for CI. Not all builds are signed, per its README |
| [`@slashgear/gdpr-cookie-scanner`](https://github.com/Slashgear/gdpr-cookie-scanner) | Banner detection, dark patterns, cookies before and after accept/reject, trackers; 0-100 grade | GDPR/ePrivacy consent | 3.8.3, 2026-11-16 | 2026-11-16 | 28 | 308 | MIT | `npx @slashgear/gdpr-cookie-scanner scan https://example.com --fail-on C` | Small project. Needs Node 24+ and a Playwright browser. Default locale is fr-FR, so set `-l en-US`. Its README says an A grade is not compliance |
| [`@themarkup/blacklight-collector`](https://github.com/the-markup/blacklight-collector) | Session recorders, key logging, canvas fingerprinting, Meta Pixel and Google Analytics events, third-party trackers, cookies | US wiretap-style claims, FTC and state privacy exposure | 3.11.0, 2026-06-04 | 2026-06-04 | 246 | 387 | GPL-3.0 (licence file) | See `blacklight-query` below | Library, not a CLI. README says it holds "some, but not all" of Blacklight's code |
| [blacklight-query](https://github.com/the-markup/blacklight-query) | Runs the collector over a URL list, locally | Same | No releases | 2026-06-04 | 55 | n/a | GPL-3.0 | `./blacklight-query urls.txt` (from a checkout) | Scans one page per URL unless configured |
| [Tracker Radar Collector](https://github.com/duckduckgo/tracker-radar-collector) | Puppeteer crawler for requests, cookies and API calls | Research-grade tracker evidence | No releases | 2026-12-15 | 172 | not checked | Apache-2.0 (licence file) | `npm run crawl -- -u "https://example.com" -o ./data/ -v` (from a checkout) | Raw data only |
| [GPC Web Crawler](https://github.com/privacy-tech-lab/gpc-web-crawler) | Loads a site with GPC on and compares US Privacy string, GPP string and OneTrust values before and after | CCPA/CPRA, Colorado, Connecticut and New Jersey opt-out signals | 3.0.6, 2026-10-17 | 2026-12-08 | 14 | n/a | MIT | Docker compose stack | Heavy: Selenium, Firefox Nightly and a SQL database. Crawl from the state being tested. Reads known consent strings only, so a custom opt-out is not recognised |
| [Privado](https://github.com/Privado-Inc/privado) | Static data-flow scan: 110+ personal data elements to third parties, logs, databases | GDPR Art. 30 record, data map | 1.3.92, 2026-10-14 | 2026-10-14 | 669 | n/a | LGPL-3.0 | `privado scan <dir>` | **Java and Python only in the open version; README says JS/TS is "coming soon".** Poor fit for Node |
| [Bearer](https://github.com/Bearer/bearer) | SAST plus sensitive data-flow and privacy report | GDPR/CCPA data mapping, OWASP | 2.1.3, 2026-10-28 | 2026-12-04 | 2,813 | n/a | **Elastic License 2.0**, not open source | `bearer scan . --report privacy` (flag from prior knowledge, unverified) | Source-available; may not be offered as a hosted service |
| [HoundDog.ai](https://github.com/hounddogai/hounddog) | Code scan: 100+ data types into 900+ sinks, including AI prompts and logs | GDPR data map, AI data sharing | 5.3.2, 2026-12-11 | 2026-12-08 | 133 | n/a | **No licence file: treat as proprietary** | `hounddog scan .` | Public repo, but not open source. CLI updates itself unless disabled |
| [Nuclei `gpc-json` template](https://github.com/projectdiscovery/nuclei-templates/blob/main/http/miscellaneous/gpc-json.yaml) | Whether `/.well-known/gpc.json` exists | GPC support statement | Templates 10.5.4, 2026-12-04 | 2026-12-15 | 13,566 | n/a | MIT | `nuclei -u https://example.com -id gpc-json` | Proves only that the file is published, not that trackers stop |

Archived, stale or moved:
- **Fides (Ethyca) is archived.** Last commit and last release (2.86.2) are both 1 June 2026; Apache-2.0, 484 stars - [GitHub](https://github.com/ethyca/fides). No reason or successor was found. PyPI's latest is also 2.86.2 - [PyPI](https://pypi.org/project/ethyca-fides/). Do not adopt it for new work.
- **Webbkoll is archived.** Last commit November 2022 - [GitHub](https://github.com/andersju/webbkoll).
- **WEC has left GitHub.** The old repo returns 404. Install needs its own registry line: `@EDPS:registry=https://code.europa.eu/api/v4/projects/812/packages/npm/` - [WEC README](https://code.europa.eu/EDPS/website-evidence-collector). Any `website-evidence-collector` on npmjs is not this tool; the name was unclaimed there on 15 December 2026, which makes it a name-squatting risk.

Privacy policy generators and data maps:
- [app-privacy-policy-generator](https://github.com/nisrulz/app-privacy-policy-generator): 5,027 stars, 5.3.0 (2026-12-07), AGPL-3.0. Aimed at mobile apps and fills in a template. Not a substitute for a policy drawn from real data flows.
- No credible, maintained open-source generator that builds a web privacy policy from scan results was found in GitHub searches.

### Inferences
- A GPC test that means something: load each key page twice, once with the `Sec-GPC: 1` header and `navigator.globalPrivacyControl = true`, once without, then compare third-party requests and cookies. Fail if any sale, share or advertising request survives. Playwright can set both.
- Blacklight's collector accepts custom `headers`, so it can send `Sec-GPC: 1`. It would not set the JavaScript property, so client-side GPC code would not react.
- For Node code, the practical data map is WEC or Playwright output (what leaves the browser) plus a hand-kept list of server-side processors. Privado's open version will not do it.

### Gaps
- `bearer scan` is confirmed in its README; the `--report privacy` flag is not.
- None of these tools were run, so accuracy is untested here.

## Consent management: which library, and does it honour GPC?

### Takeaway
`vanilla-cookieconsent` is the best light choice for static sites, and it can now honour GPC, but the option is **off by default**. `c15t` fits React and Next.js apps that need server-side consent records. Klaro, Orejime, tarteaucitron and Osano's old library showed no GPC code in their shipped builds.

### Cited Findings

| Library | Version, date | Last commit | Stars | npm/wk | Licence | GPC |
|---|---|---|---|---|---|---|
| [`vanilla-cookieconsent`](https://github.com/orestbida/cookieconsent) | 3.3.1, 2026-12-05 | 2026-12-05 | 5,812 | 856,154 | MIT | **Yes, opt-in.** `respectGpc`, default `false`, added in 3.2.0 on 2026-10-30 ([release notes](https://github.com/orestbida/cookieconsent/releases), [docs](https://github.com/orestbida/cookieconsent/blob/master/docs/reference/configuration-reference.md)) |
| [`c15t`](https://github.com/c15t/c15t) (`@c15t/react`, `@c15t/nextjs`) | 3.3.0, 2026-11-26 | 2026-12-14 | 2,070 | 293,838 (`@c15t/nextjs` 255,965) | Apache-2.0 | **Yes.** Reads `navigator.globalPrivacyControl` ([source](https://github.com/c15t/c15t/blob/canary/packages/core/src/libs/global-privacy-control.ts)) |
| [Probo cookie banner](https://github.com/getprobo/probo/blob/main/packages/cookie-banner/src/client.ts) | Part of Probo | 2026-12-15 | 1,592 (whole repo) | not checked | MIT | **Yes.** Keeps only necessary categories when GPC is detected and no choice is stored |
| [`tarteaucitronjs`](https://github.com/AmauriC/tarteaucitron.js) | 1.39.0, 2026-12-09 | 2026-12-09 | 1,067 | 23,990 | MIT | No GPC string in the build; has Do Not Track |
| [`orejime`](https://github.com/boscop-fr/orejime) | 3.2.1, 2026-08-03 | 2026-08-03 | 193 | 13,483 | BSD-3-Clause | None found in the build. Its focus is accessibility |
| [`klaro`](https://github.com/klaro-org/klaro-js) | 0.7.21 on npm, 2024-03-26 | **2025-03-27: stale** | 1,534 | 38,706 | BSD-3-Clause | None found in the build |
| [`cookieconsent`](https://github.com/osano/cookieconsent) (Osano) | 3.1.1, 2019-05-23 | **2020-07-25: dead** | 3,589 | 84,196 | MIT | None. Avoid |

- The "none found" results come from searching the published files for `globalPrivacyControl`, for example [klaro](https://unpkg.com/klaro@0.7.21/dist/klaro.js), [orejime](https://unpkg.com/orejime@3.2.1/dist/orejime-standard-en.js) and [tarteaucitron](https://unpkg.com/tarteaucitronjs@1.39.0/tarteaucitron.js). An add-on could still provide it.
- `respectGpc` applies only until the visitor makes a choice. After that, the visitor's stored choice wins over the signal - [docs](https://github.com/orestbida/cookieconsent/blob/master/docs/reference/configuration-reference.md).

### Inferences
- Library support is not compliance. GPC must also reach scripts loaded outside the banner, tag-manager tags and server-side event sharing.
- A site with no advertising or analytics cookies may need no banner. Removing trackers is cheaper than managing consent.
- Counsel should confirm whether a stored "accept" may override a live GPC signal in each state, given the `respectGpc` behaviour above.

### Gaps
- c15t's exact GPC defaults per region and its hosted pricing were not checked.

## Accessibility: which tools, and what share of WCAG issues do they catch?

### Takeaway
Run axe-core in CI, plus one second engine on key pages. Automation finds roughly 30% to 57% of issues depending on how it is counted. Even 10 tools together missed 29% in the UK government test, so manual keyboard and screen-reader checks stay necessary.

### Cited Findings

What automation catches:
- **57% by volume.** Deque studied 2,000+ audits, 13,000+ pages and nearly 300,000 issues in March 2021. On average 57% of issues were fully covered by its automated tests - [Deque](https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/). Deque makes axe-core, so this is a vendor's own figure. The [axe-core README](https://github.com/dequelabs/axe-core) repeats it.
- The same release says the older, widely held belief was 20% to 30%, based on the share of WCAG criteria rather than issue volume - [Deque](https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/).
- **Independent test:** the UK Government Digital Service planted 143 barriers in 2017. Ten tools together found 71%; 42 barriers (29%) were missed by all - [GDS blog](https://accessibility.blog.gov.uk/2017/02/24/what-we-found-when-we-tested-tools-on-the-worlds-least-accessible-webpage/).
- In the later 13-tool, 142-barrier table (last updated April 2018), the best single tool found 40% and aXe found 29% - [GDS audit](https://alphagov.github.io/accessibility-tool-audit/). Old data, but the best independent source found.

| Tool | Version, date | Last commit | Stars | npm/wk | Licence | One command | Limits |
|---|---|---|---|---|---|---|---|
| [`axe-core`](https://github.com/dequelabs/axe-core) | 4.14.1, 2026-11-16 | 2026-12-15 | 8,029 | 128,464,138 | MPL-2.0 | Library | Rules for WCAG 2.0, 2.1 and 2.2. "Incomplete" results need a human |
| [`@axe-core/cli`](https://github.com/dequelabs/axe-core-npm) | 4.14.1, 2026-11-24 | 2026-11-24 | 743 | 87,424 | MPL-2.0 | `npx @axe-core/cli https://example.com --exit` | Initial page state only |
| [`@axe-core/playwright`](https://github.com/dequelabs/axe-core-npm) | 4.14.1, 2026-11-24 | 2026-11-24 | 743 | 30,629,560 | MPL-2.0 | `npx playwright test` | You write the flows. Best for large apps |
| [`pa11y`](https://github.com/pa11y/pa11y) | 10.0.0, 2026-08-28 | 2026-11-01 | 4,615 | 288,293 | LGPL-3.0 | `npx pa11y https://example.com` | One page at a time |
| [`pa11y-ci`](https://github.com/pa11y/pa11y-ci) | 5.0.0, 2026-10-05 | 2026-11-01 | 650 | 149,026 | LGPL-3.0 | `npx pa11y-ci --sitemap https://example.com/sitemap.xml` | Best fit for many static sites; needs a sitemap or URL list. Default engine is HTML_CodeSniffer, so set `runners` to include `axe` |
| [`lighthouse`](https://github.com/GoogleChrome/lighthouse) | 13.8.0, 2026-12-09 | 2026-12-13 | 31,375 | 8,927,490 | Apache-2.0 | `npx lighthouse https://example.com --only-categories=accessibility` | Runs a subset of axe rules. A score of 100 is not conformance |
| [`@lhci/cli`](https://github.com/GoogleChrome/lighthouse-ci) | 0.17.0, 2026-12-09 | 2026-12-10 | 7,191 | 3,038,797 | Apache-2.0 | `npx @lhci/cli autorun` | Same |
| [`unlighthouse`](https://github.com/harlan-zw/unlighthouse) | 0.20.0, 2026-11-20 | 2026-12-15 | 4,999 | 42,183 | MIT | `npx unlighthouse --site https://example.com` | Whole-site Lighthouse; heavier |
| [`accessibility-checker`](https://github.com/IBMa/equal-access) (IBM) | 4.0.36, 2026-12-11 | 2026-12-11 | 790 | 38,722 | Apache-2.0 | `npx achecker urls.txt` | Good second engine, with its own rule set |
| [`eslint-plugin-jsx-a11y`](https://github.com/jsx-eslint/eslint-plugin-jsx-a11y) | 6.10.2, 2024-10-26 | **2026-01-04, nearly stale** | 3,632 | 66,675,037 | MIT | `npx eslint .` | JSX source only; no new npm release in two years |
| [GitHub accessibility-scanner](https://github.com/github/accessibility-scanner) | 3.5.2, 2026-11-05 | 2026-12-11 | 404 | Action | MIT | `uses: github/accessibility-scanner@v3` | Public preview. Needs a token with write access; files issues and can hand fixes to Copilot |

Duty: these support WCAG 2.1 and 2.2 AA checks, which feed ADA, Section 508, EN 301 549 and European Accessibility Act work. None proves legal conformance.

### Inferences
- axe, Lighthouse and the GitHub scanner share the axe engine by default, so running all three adds little. IBM's checker or AccessLint adds a different view.
- Overlay widgets are not a replacement for fixing the code.

### Gaps
- No independent study newer than 2018 was confirmed. A shared search showed 2025-2026 blog claims of 13% to 32% of WCAG criteria, but those were not traced to primary sources.
- `@axe-core/cli`, Lighthouse and Unlighthouse flags come from prior knowledge and were not re-read today.

## Security: which scanners?

### Takeaway
A small team can cover most ground free with `npm audit`, OSV-Scanner, Opengrep or Semgrep, TruffleHog, MDN HTTP Observatory, testssl.sh, ZAP baseline and zizmor. Three traps: CodeQL is not free for private code, the Gitleaks Action needs a licence key for organisation accounts, and Trivy was compromised in March 2026, so pin it by commit hash.

### Cited Findings

| Tool | What it checks | Version, date | Last commit | Stars | npm/wk | Licence | One command | Limits |
|---|---|---|---|---|---|---|---|---|
| [`@mdn/mdn-http-observatory`](https://github.com/mdn/mdn-http-observatory) | Security headers, CSP, cookie flags; grade and JSON. The package name is still current | 1.7.2, 2026-10-26 | 2026-12-10 | 152 | 4,485 | MPL-2.0 | `npx @mdn/mdn-http-observatory example.com` | Headers only |
| [testssl.sh](https://github.com/testssl/testssl.sh) | TLS versions, ciphers, certificates | 3.2.5, 2026-11-04 | 2026-12-15 | 9,342 | n/a | GPL-2.0 | `docker run --rm ghcr.io/testssl/testssl.sh:3.3dev example.com` | Docker Hub image is to be retired on 31 Dec 2026, so use GHCR. On a CDN it tests the CDN |
| [OWASP ZAP](https://github.com/zaproxy/zaproxy) and [action-baseline](https://github.com/zaproxy/action-baseline) | Passive web app scan | ZAP 2.17.1, 2026-11-29; action 0.15.0, 2025-10-24 | 2026-12-14; 2026-12-04 | 16,485; 377 | n/a | Apache-2.0 | `docker run -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://example.com` | Baseline is passive. Use the full scan only on your own staging site |
| [Nuclei](https://github.com/projectdiscovery/nuclei) | Template checks for CVEs, exposures, misconfiguration | 3.11.1, 2026-08-08 | 2026-12-14 | 33,801 | n/a | MIT | `nuclei -u https://example.com` | Active probing: scan only systems you own. Templates are community code |
| [Trivy](https://github.com/aquasecurity/trivy) | Containers, dependencies, IaC, secrets, licences, SBOM | 0.77.0, 2026-12-01 | 2026-12-15 | 40,266 | n/a | Apache-2.0 | `trivy fs .` | See compromise below |
| [OSV-Scanner](https://github.com/google/osv-scanner) | Known CVEs in lockfiles; licence allow-list | 2.7.1, 2026-11-09 | 2026-12-15 | 11,783 | n/a | Apache-2.0 | `osv-scanner scan source -r .` | Its `fix` command can run package scripts; README warns against untrusted projects |
| `npm audit` and [`npm audit signatures`](https://docs.npmjs.com/cli/v11/commands/npm-audit) | Known CVEs; registry signatures and provenance | Built into npm | n/a | n/a | n/a | n/a | `npm audit --omit=dev && npm audit signatures` | Misses new malware |
| [Semgrep](https://github.com/semgrep/semgrep) | SAST | 1.189.0, 2026-12-09 | 2026-12-10 | 18,348 | PyPI 6.2M/wk | LGPL-2.1 engine | `semgrep scan --config p/javascript --metrics=off` | Rules are under the [Semgrep Rules License](https://semgrep.dev/legal/rules-license): own internal business use only. Cross-file analysis needs the paid version |
| [Opengrep](https://github.com/opengrep/opengrep) | Fork of Semgrep, vendor-consortium backed | 2.1.0, 2026-11-25 | 2026-12-15 | 3,512 | n/a | LGPL-2.1 | `opengrep scan --config <rules> .` | Bring your own rules and check their licence |
| [CodeQL](https://github.com/github/codeql) and [action](https://github.com/github/codeql-action) | Deep data-flow SAST | bundle 2.27.7, 2026-12-14 | 2026-12-15 | 10,500; 1,690 | n/a | Queries MIT; **CLI proprietary** | Turn on code scanning default setup in repo settings | [CLI terms](https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md) allow automated use only on open-source codebases unless you pay for GitHub Advanced Security |
| [TruffleHog](https://github.com/trufflesecurity/trufflehog) | Secrets in git history, with live verification | 3.100.1, 2026-11-23 | 2026-12-14 | 30,079 | n/a | AGPL-3.0 | `trufflehog git file://. --results=verified` | Verification calls the provider with the found key |
| [Gitleaks](https://github.com/gitleaks/gitleaks) | Secrets by pattern | 8.30.1, 2026-03-21 | 2026-10-23 | 31,836 | n/a | MIT | `gitleaks git -v` | README: "feature complete", security patches only. Author has moved to [Betterleaks](https://github.com/betterleaks/betterleaks) (1.10.1, 2026-11-12, 3,343 stars, MIT) |
| [gitleaks-action](https://github.com/gitleaks/gitleaks-action) | Same in CI | 3.0.0, 2026-05-30 | 2026-07-21 | 696 | n/a | **Commercial EULA** | Run the CLI instead | Licence key required for organisation-owned repos, per its [licence](https://github.com/gitleaks/gitleaks-action/blob/master/LICENSE.txt) |
| [OpenSSF Scorecard](https://github.com/ossf/scorecard) and [action](https://github.com/ossf/scorecard-action) | Repo hygiene: branch protection, pinned actions, token rights | 5.7.0, 2026-11-19; action 2.6.0, 2026-11-19 | 2026-12-08 | 5,925; 438 | n/a | Apache-2.0 | `scorecard --repo=github.com/OWNER/REPO` | Scores process, not code |
| [zizmor](https://github.com/zizmorcore/zizmor) | GitHub Actions workflow flaws | 1.33.1, 2026-11-22 | 2026-12-15 | 7,325 | n/a | MIT | `uvx zizmor .github/workflows` | Actions only |
| [Socket CLI](https://github.com/SocketDev/socket-cli) (`socket`) | Malicious or risky npm packages | 1.23.0, 2026-12-09 | 2026-12-15 | 351 | 116,272 | MIT client, hosted service | `npx socket scan create .` | Sends manifests to Socket's service; more needs an account |
| [Aikido Safe Chain](https://github.com/AikidoSec/safe-chain) (`@aikidosec/safe-chain`) | Blocks known malware at install | 1.5.31, 2026-12-09 | 2026-12-14 | 1,977 | 455,540 | AGPL-3.0-or-later | Install script from its [releases](https://github.com/AikidoSec/safe-chain/releases) | Wraps your package manager |
| [Syft](https://github.com/anchore/syft) | SBOM | 1.57.2, 2026-11-16 | 2026-12-14 | 10,067 | n/a | Apache-2.0 | `syft . -o cyclonedx-json` | Inventory only; pair with [Grype](https://github.com/anchore/grype) (0.122.1, 2026-11-18) |
| [`@cyclonedx/cyclonedx-npm`](https://github.com/CycloneDX/cyclonedx-node-npm) | npm SBOM | 7.0.1, 2026-11-13 | 2026-12-03 | 154 | 672,384 | Apache-2.0 | `npx @cyclonedx/cyclonedx-npm --output-file sbom.json` | npm projects only |
| [`@cyclonedx/cdxgen`](https://github.com/cdxgen/cdxgen) | Multi-language SBOM | npm 12.9.3 (2026-11-19); GitHub 13.10.0 (2026-12-15) | 2026-12-15 | 1,159 | 511,575 | Apache-2.0 | `npx @cyclonedx/cdxgen -o bom.json` | npm trails GitHub by a major version; check for a new package name |
| [`license-checker-rseidelsohn`](https://github.com/RSeidelsohn/license-checker-rseidelsohn) | Dependency licences | 5.0.1, 2026-05-27 | 2026-12-03 | 204 | 780,787 | BSD-3-Clause | `npx license-checker-rseidelsohn --production --summary` | Reads package metadata, not licence text |
| [ScanCode](https://github.com/aboutcode-org/scancode-toolkit) | Licence and copyright text in files | 33.0.0, 2026-12-01 | 2026-12-14 | 2,700 | n/a | Apache-2.0 code, CC-BY-4.0 data | `scancode -clp --json-pp out.json .` | Slow, thorough |

- Avoid [`license-checker`](https://github.com/davglass/license-checker): last commit January 2019, though still 1.16M downloads a week.
- **Trivy compromise, 19-23 March 2026 (CVE-2026-33634).** Attackers repointed trivy-action tags (0.0.1-0.34.2) and setup-trivy tags, and shipped a credential stealer in Trivy 0.69.4 and Docker images 0.69.5 and 0.69.6 - [Aqua advisory](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23), [Microsoft](https://www.microsoft.com/en-us/security/blog/2026/03/24/detecting-investigating-defending-against-trivy-supply-chain-compromise/). These details were read as search extracts, not full pages. The current action is [0.36.0](https://github.com/aquasecurity/trivy-action/releases), 2026-04-22. Any pipeline that ran an affected version should have its secrets rotated.
- Trivy has since published further advisories, including a high-severity path traversal on 15 June 2026 - [advisories](https://github.com/aquasecurity/trivy/security/advisories).

Duties served: "reasonable security" under GDPR Art. 32 and CCPA, SOC 2 and ISO 27001 evidence, EU Cyber Resilience Act vulnerability handling and SBOMs, and open-source licence terms.

### Inferences
- OSV-Scanner overlaps with Trivy for lockfiles. A team without containers can skip Trivy.
- Pin every third-party GitHub Action to a full commit hash. The Trivy event shows that tags can be moved.

### Gaps
- Commands for ZAP, Nuclei, Trivy, Scorecard, zizmor, Syft, cdxgen and ScanCode come from prior knowledge. Check them against the README before scripting.

## Compliance platforms: which open-source options?

### Takeaway
For a small team, Probo (MIT) or CISO Assistant (AGPL) are the strongest. Only adopt one when a customer asks for SOC 2 or ISO 27001. They organise evidence; they do not make a site compliant.

### Cited Findings

| Platform | What it does | Version, date | Last commit | Stars | Licence | Start | Limits |
|---|---|---|---|---|---|---|---|
| [Probo](https://github.com/getprobo/probo) | Risks, controls, vendors, DPIAs, processing records, rights requests, cookie banner, 270+ MCP tools | probod 0.374.0, 2026-12-15 | 2026-12-15 | 1,592 | MIT | `docker compose up` | Very fast release pace, so pin a version |
| [CISO Assistant](https://github.com/intuitem/ciso-assistant-community) | GRC with 200+ frameworks | 4.4.3, 2026-12-14 | 2026-12-15 | 4,764 | AGPL-3.0; `enterprise/` folder is commercial | `./docker-compose.sh` | Broad, with a learning curve |
| [Comp AI](https://github.com/trycompai/comp) | SOC 2, ISO 27001, HIPAA, GDPR evidence and policies | 3.111.1, 2026-08-05 | 2026-12-15 | 2,221 | AGPL-3.0 | Self-host | README says the paid cloud is now a **separate codebase** with more features |
| [Openlane](https://github.com/theopenlane/core) | Compliance automation backend | 2.21.9, 2026-12-15 | 2026-12-15 | 353 | Apache-2.0 | Self-host | Smaller community |
| [Prowler](https://github.com/prowler-cloud/prowler) | Cloud and SaaS configuration checks, mapped to frameworks | 5.55.0, 2026-12-11 | 2026-12-15 | 15,458 | Apache-2.0 | `uvx prowler github` or `prowler cloudflare` | Also covers AWS (662 checks), Oracle Cloud (52), Cloudflare (43) and GitHub (24), per its README |
| [OpenSCAP](https://github.com/OpenSCAP/openscap) with [ComplianceAsCode](https://github.com/ComplianceAsCode/content) | Linux host hardening (CIS, STIG) | 1.4.6, 2026-10-22; content 0.1.83, 2026-11-27 | 2026-12-10; 2026-12-15 | 1,873; 2,874 | LGPL-2.1; mixed | `oscap xccdf eval --profile <id> <file>` | Servers only, no help for static sites |

- [StrongDM Comply](https://github.com/strongdm/comply) is stale: last commit July 2022.

### Inferences
- With static sites and a few apps, Prowler pointed at Cloudflare, GitHub and the cloud account gives more value than a GRC platform at first.

### Gaps
- Setup effort was not tested. The Probo and Prowler commands are the usual pattern, not verified.

## Agent skills and MCP servers: are any credible and safe?

### Takeaway
Yes, a few. Trail of Bits' security skills, Sentry's review skills and Anthropic's `claude-for-legal` come from known publishers and are readable. No skill makes legal output reliable: one popular CCPA skill, marked "last verified 2026-12-05", states an outdated revenue threshold. Install from the publisher's repo at a fixed commit, never from a registry search result.

### Cited Findings

Registry risk:
- Snyk's February 2026 study looked at 3,984 skills on ClawHub and skills.sh. It confirmed 76 as malicious and found critical issues in 534 - [Snyk](https://snyk.io/blog/toxicskills-malicious-ai-agent-skills-clawhub/) (read as a search extract).
- NVIDIA's scanner README cites a 31,132-skill research set: 26.1% had vulnerabilities and 5.2% showed likely malicious intent - [SkillSpector](https://github.com/NVIDIA/SkillSpector).

Skills read on GitHub (SKILL.md plus a look at scripts, hooks and config; not a full code audit):

| Skill repo | Publisher | Status | What it does | Shell, network, remote code | Verdict |
|---|---|---|---|---|---|
| [trailofbits/skills](https://github.com/trailofbits/skills) | Trail of Bits, security firm | 8,910 stars, commit 2026-12-10, CC-BY-SA-4.0 | Relevant: `supply-chain-risk-auditor`, `static-analysis` (Semgrep, CodeQL, SARIF), `agentic-actions-auditor`, `differential-review` | **Runs shell.** The supply-chain skill runs two Python scripts via `uv` and calls npm, PyPI, OSV, deps.dev, GitHub and Scorecard APIs. The Semgrep skill `git clone`s third-party rule sets, after asking for approval of the plan | **Recommend.** It does not read `yarn.lock` or `pnpm-lock.yaml` |
| [getsentry/skills](https://github.com/getsentry/skills) | Sentry | 1,249 stars, commit 2026-12-11, Apache-2.0 | `security-review`, `gha-security-review`, `skill-scanner` | Mostly instructions. `skill-scanner` runs one bundled Python file through `uv` | **Recommend** the three named skills |
| [anthropics/claude-for-legal](https://github.com/anthropics/claude-for-legal) | Anthropic | 10,254 stars, commit 2026-07-23, Apache-2.0 | `privacy-legal` (policy drift, DPA review, DSAR, PIA, regulation gap), `product-legal` (marketing claims, launch review), `regulatory-legal` (feed watcher), `ip-legal` (open-source licence review) | Markdown; the privacy, product and regulatory hook files are empty stubs (18 bytes). Privacy and regulatory plugins bundle Slack and Google Drive MCP connectors. The feed watcher fetches public feeds | **Recommend, for drafts.** README: every output is "a draft for attorney review". No commit in five months; source list verified only to May 2026 |
| [anthropics/knowledge-work-plugins](https://github.com/anthropics/knowledge-work-plugins) | Anthropic | 38,129 stars, commit 2026-12-14, Apache-2.0 | `legal/compliance-check`, `design/accessibility-review` | Prompt text only in the two files read | Useful but generic. The accessibility one covers WCAG **2.1**, not 2.2 |
| [addyosmani/web-quality-skills](https://github.com/addyosmani/web-quality-skills) | Addy Osmani, individual | 3,304 stars, commit 2026-08-24, MIT | Accessibility (WCAG 2.2), best practices, SEO, performance | One bash script, `analyze.sh`, described as read-only. First part read; no network calls seen there | Reasonable, low risk |
| [AccessLint/skills](https://github.com/AccessLint/skills) | AccessLint | 129 stars, commit 2026-12-13; no licence detected on the repo | Scan, inspect, WCAG-EM audit, fix, diff | **Runs `npx -y @accesslint/cli@latest`, `@accesslint/chrome@latest` and `@accesslint/mcp@latest`**: unpinned remote code on every run | Good method. Pin versions before use |
| [Community-Access/accessibility-agents](https://github.com/Community-Access/accessibility-agents) | Volunteer community | 474 stars, 7.1.0 (2026-10-28), commit 2026-11-07, MIT; MCP package 86 downloads/wk | 113 skills, 39 MCP tools, legal mapping and VPAT drafting | **Installs hooks on every prompt, edit and shell command, and blocks UI edits until its review has run.** Its "GLOW" tools default to a hosted service at `letitglow.app` and can upload files | Serious work, but intrusive. Do not install globally; copy single skills instead |
| [Sushegaad GRC skills](https://github.com/Sushegaad/Claude-Skills-Governance-Risk-and-Compliance) | One individual | 1,186 stars, 2.4.0 (2026-12-06), commit 2026-12-13, MIT | 36 text skills: GDPR, CCPA, WCAG, SOC 2, ISO 27001, EU AI Act and more | No scripts in the GDPR, CCPA and WCAG plugin folders. Each folder also ships a zipped `.skill` file that was not opened | **Reference only.** See error below |
| [facebookresearch/secpriv-skill](https://github.com/facebookresearch/secpriv-skill) | Meta research | 14 stars, commit 2026-11-24, MIT | One skill for security (CWE) plus privacy (GDPR) code review | Experiment scripts sit outside the skill | Promising, research stage |
| [mukul975/Privacy-Data-Protection-Skills](https://github.com/mukul975/Privacy-Data-Protection-Skills) | One individual | 373 stars, commit 2026-03-16, Apache-2.0 | README claims 282+ skills; the tree holds 824 SKILL.md files | Many have a bundled `process.py` | **Skip.** No update in nine months, too large to review |
| [zubair-trabzada/ai-legal-claude](https://github.com/zubair-trabzada/ai-legal-claude) | One individual | 1,914 stars, commit 2026-03-27, **no licence** | Contract review | Not reviewed | Skip |

- **Proof that skills go wrong:** the Sushegaad CCPA skill gives the revenue threshold as $25 million ([SKILL.md](https://github.com/Sushegaad/Claude-Skills-Governance-Risk-and-Compliance/blob/main/plugins/ccpa/skills/ccpa/SKILL.md)). The regulator's table shows $26,625,000 for 2025-2026 and $28,488,750 from 1 January 2027; $25 million ended in 2024 - [CPPA](https://cppa.ca.gov/regulations/cpi_adjustment.html).
- [anthropics/claude-code-security-review](https://github.com/anthropics/claude-code-security-review) (GitHub Action, 7,362 stars, MIT): last commit 11 February 2026. Its README says it is "not hardened against prompt injection attacks and should only be used to review trusted PRs".
- [anthropics/skills](https://github.com/anthropics/skills) has no privacy, legal, security or accessibility skill among its 20 SKILL.md files.
- [openai/skills](https://github.com/openai/skills) has `security-best-practices` and `security-threat-model`; last commit 24 June 2026.

MCP servers:

| Server | Use | Status | Caution |
|---|---|---|---|
| [`chrome-devtools-mcp`](https://github.com/ChromeDevTools/chrome-devtools-mcp) | Lighthouse audits, network requests, cookies | 1.16.0, 2026-12-09; 3.6M/wk; Apache-2.0 on npm | Google usage statistics are **on by default**; add `--no-usage-statistics` |
| [`@playwright/mcp`](https://github.com/microsoft/playwright-mcp) | Drives a browser for consent and keyboard checks | 0.0.87, 2026-12-10; 13.1M/wk; Apache-2.0 | Use a clean profile |
| [`@accesslint/mcp`](https://www.npmjs.com/package/@accesslint/mcp) | Accessibility rules | 0.11.1, 2026-08-25; 5,262/wk; MIT | Small project |
| [Deque axe MCP](https://github.com/dequelabs/axe-mcp-server-public) | axe in the IDE | Commit 2026-11-11 | Proprietary; needs a commercial licence |
| [Semgrep MCP](https://github.com/semgrep/mcp) | SAST | Repo archived; now inside the `semgrep` binary | Use the main package |
| [EU compliance MCP](https://github.com/Ansvar-Systems/EU_compliance_MCP) | EU law text | **Archived**, last commit 2026-07-22 | Skip |

Scanners to run on any skill before install:
- [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector): 2.14.0 (2026-12-15), Apache-2.0, static checks plus optional LLM pass, on [PyPI](https://pypi.org/project/skillspector/).
- [Cisco skill-scanner](https://github.com/cisco-ai-defense/skill-scanner): 2.3.3 (2026-12-03), 2,845 stars, `cisco-ai-skill-scanner` on [PyPI](https://pypi.org/project/cisco-ai-skill-scanner/), Apache-2.0.
- [Snyk agent-scan](https://github.com/snyk/agent-scan): 0.7.4 (2026-12-10), 3,352 stars, Apache-2.0. It can **start the MCP servers it finds**, so run it in a sandbox. Uses a Snyk token with a daily limit.

### Inferences
- Skills are best for finding and drafting. Dates, thresholds and fines in any skill must be checked against the regulator's page.
- Safe install routine: read every file, pin a commit, copy only the skills needed, run a scanner, and avoid skills with hooks or `@latest` installs.

### Gaps
- Skill registries themselves (skills.sh, ClawHub) were not browsed, because web search ran out. GitHub search was used instead.
- No skill was run, and scripts in the larger repos were sampled, not read in full.

## Legal-change monitoring: what can keep a site current?

### Takeaway
Free official feeds cover US federal, EU, UK, French and California regulator news. There is no free, machine-readable source that says "this law now applies to you". The IAPP tracker is the best human-readable state-law check.

### Cited Findings

Each feed below was requested on 15 December 2026.

| Source | What it gives | Access | Result |
|---|---|---|---|
| [Federal Register API](https://www.federalregister.gov/api/v1/documents.json?conditions%5Bagencies%5D%5B%5D=federal-trade-commission&order=newest) | US rules, proposed rules, notices, by agency | Free, no key | Works; newest FTC item 2026-12-14 |
| [Congress.gov API](https://api.congress.gov/) | Federal bills | Free key | Works with the demo key |
| [Open States API v3](https://v3.openstates.org/docs/) | State bills, legislators | Free account and key | Schema loads. Its own note says committee and event data is incomplete. [Scrapers](https://github.com/openstates/openstates-scrapers) active (2026-12-15), GPL-3.0 |
| [LegiScan](https://legiscan.com/legiscan) | State and federal bills | Key | Site blocked automated reading; free-tier limits **unverified** |
| [EUR-Lex RSS](https://eur-lex.europa.eu/EN/display-feed.rss?rssId=222) | Official Journal L series | Free | Works, updated today |
| [EU Publications Office SPARQL](https://publications.europa.eu/webapi/rdf/sparql) | Structured EU law metadata | Free | Works; steep to learn |
| [EDPB news feed](https://www.edpb.europa.eu/feed/news_en) | EU data protection guidance | Free | Works, item dated today |
| [CNIL English feed](https://www.cnil.fr/en/rss.xml) | French regulator | Free | Works, updated today |
| [legislation.gov.uk feed](https://www.legislation.gov.uk/new/data.feed) | New UK legislation | Free | Works |
| [CalPrivacy feed](https://privacy.ca.gov/feed/) | California regulator | Free | Works, updated today |
| [California AG feed](https://oag.ca.gov/news/feed) | Press and enforcement | Free | Works |
| [W3C WAI feed](https://www.w3.org/WAI/feed.xml) | WCAG news | Free | Works, updated 2026-12-14 |
| [IAPP state privacy tracker](https://iapp.org/resources/article/us-state-privacy-legislation-tracker/) | Comprehensive state privacy bills and laws | Web page, labelled member resource | Last updated 2026-11-30. No API. Excludes narrow or sector bills |
| [Open Terms Archive engine](https://github.com/OpenTermsArchive/engine) | Tracks changes to published terms | `@opentermsarchive/engine` 17.0.2, 2026-11-18, EUPL-1.2 | Useful to watch vendors' terms, or prove your own history |

- **Trap:** the old California feed at `cppa.ca.gov/feed` still answers but its newest item is 20 November 2025. The agency [moved its announcements](https://cppa.ca.gov/announcements/) to privacy.ca.gov on 26 January 2026. Anthropic's [source catalogue](https://github.com/anthropics/claude-for-legal/blob/main/regulatory-legal/skills/reg-feed-watcher/references/source-catalog.md) and feed skill still point to the old site.

### Inferences
- A weekly job that reads these feeds, filters by words such as "privacy", "accessibility", "children" and "artificial intelligence", and opens an issue for a human to triage is enough for a small team. Alert when a feed has no new item for 60 days, to catch the dead-feed trap above.

### Gaps
- LegiScan's free limits and licence, and the FTC's RSS address: both sites refused automated requests.
- No open dataset was found that maps laws to website duties with effective dates.

## Recommended stack for many static sites, Node apps and a few large web apps

### Takeaway
Put one shared, reusable GitHub workflow in front of every repo, keep it to about six checks, and add deeper tests only to the large apps. All items below are free for this use. Two are not fully open source: CodeQL's CLI, and Semgrep's official rules.

### Cited Findings
Facts for every tool are in the tables above.

**Tier 1: every static site (weekly, and on deploy)**
1. Accessibility: `pa11y-ci --sitemap` with the axe runner.
2. Headers: `npx @mdn/mdn-http-observatory <host>`.
3. Trackers: WEC, saving `inspection.json` as dated evidence. Compare with the last run and fail on any new third-party host.
4. Secrets: TruffleHog on the full git history once, then on each push.
5. Workflows: zizmor, with all actions pinned to commit hashes.
6. TLS: testssl.sh monthly, or rely on the CDN's setting.

**Tier 2: Node apps (each pull request)**
7. `npm audit --omit=dev` and `npm audit signatures`.
8. OSV-Scanner with a licence allow-list, which replaces a separate licence checker.
9. Opengrep or Semgrep with `--metrics=off`. CodeQL default setup on public repos only.
10. CycloneDX SBOM attached to each release.

**Tier 3: large web apps**
11. `@axe-core/playwright` on the top user flows, with IBM `accessibility-checker` as a second opinion each quarter.
12. An in-house Playwright test for GPC and for trackers before consent, run in both states: no choice, and rejected.
13. ZAP baseline weekly against staging.
14. Prowler against the cloud, Cloudflare and GitHub accounts.

**Consent:** remove trackers first. If some must stay, use `vanilla-cookieconsent` with `respectGpc: true` on static sites, and `c15t` in Next.js apps.

**Agent help:** Trail of Bits `supply-chain-risk-auditor`, Sentry `gha-security-review`, and Anthropic `privacy-legal` and `product-legal` for drafts, each pinned to a reviewed commit.

**Law watch:** the weekly feed job above, plus a look at the IAPP tracker each month.

### Inferences
- If time allows only three things, choose pa11y-ci, the GPC and pre-consent test, and TruffleHog with OSV-Scanner. They address the most visible exposures: accessibility claims, tracker claims and breaches.

### Gaps
What no tool covers:
- **Which laws apply.** Revenue, user counts, audience and location need human facts.
- **Whether the privacy policy is true.** Tools see browser traffic, not server-side sharing, retention, staff access or vendor contracts.
- **Server-side tracking,** such as conversion APIs. Browser scanners cannot see it, so GPC must be tested in back-end code.
- **About half of accessibility issues:** sensible alt text, reading order, keyboard logic, captions, clear language, real screen-reader use.
- **Consent quality:** whether wording is fair and refusal is truly as easy as acceptance.
- **Rights requests:** answering access and deletion requests on time, with proof.
- **Children and age rules,** terms of service, auto-renewal, refunds, marketing claims, AI disclosure, copyright notices and DMCA agent registration.
- **Crypto, payments, sanctions and financial promotion rules.** Nothing in this list tests them.
- **Legal sign-off.** No scanner, skill or badge is a legal opinion.
