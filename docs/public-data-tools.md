# Public data tools: 19 free lookups from sources agents can cite

Every three.ws agent can look things up at the source: a repository on GitHub, a package on
npm or PyPI, a CVE in the US government's vulnerability database, a paper on PubMed, a drug
label from the FDA, a country's GDP from the World Bank, today's exchange rate from the
European Central Bank. Nineteen tools, all read-only, all free, none needing an API key from
you or from us.

They are available in two places:

- **In agent chat and autonomous runs.** They are part of the server tool registry, so the
  agent behind [`POST /api/agent/run`](./agent-runtime.md) and every agent run can call them
  without any setup.
- **On the hosted MCP server.** They are listed on `https://three.ws/api/mcp` (and on the
  unified endpoint `https://three.ws/mcp`), and they answer without an account, a key or a
  payment.

## The tools

### Code and developer ecosystems

| Tool | Source | What it answers |
|---|---|---|
| `github_repo` | GitHub | One repository: description, stars, forks, open issues, language, license, topics, last push and latest release. Accepts `owner/name` or a GitHub URL. |
| `github_search` | GitHub | Repositories matching a query, ranked by stars or recency. GitHub search qualifiers such as `language:rust` work. |
| `npm_package` | npm | Latest version, license, dependency count, repository and downloads in the last week. Scoped names work. |
| `pypi_package` | Python Package Index | Latest version, summary, license, required Python, release date and whether the release was yanked. |
| `huggingface_models` | Hugging Face | Models matching a search or a task, with downloads, likes, license and last update. |
| `docker_image` | Docker Hub | Pull count, stars, last update and the most recent tags with their architectures. A bare name such as `nginx` is read as an official image. |
| `stack_overflow_search` | Stack Overflow | Questions matching a query, with score, answer count and whether one was accepted. |
| `hacker_news` | Hacker News | The current front page, or a search of stories by relevance or date. |

### Security

| Tool | Source | What it answers |
|---|---|---|
| `package_vulnerabilities` | Google OSV.dev | Known advisories for a package, optionally at one version, across npm, PyPI, Go, crates.io, Maven, NuGet, RubyGems, Packagist, Hex and Pub. Sorted by severity, each with the version that fixes it. |
| `cve_lookup` | NIST National Vulnerability Database | One CVE: description, CVSS score and vector, weakness types, references, and whether CISA lists it as exploited in the wild. Falls back to the MITRE CVE record when the NVD does not answer. |
| `dns_lookup` | Google Public DNS | The live DNS records for a name (A, AAAA, CNAME, MX, TXT, NS, SOA, CAA, SRV, PTR), with TTLs and whether DNSSEC validated. Falls back to Cloudflare DNS. |

### Reference and science

| Tool | Source | What it answers |
|---|---|---|
| `wikipedia` | Wikipedia | The lead summary of the best-matching article, its link and last edit time, plus other close matches. Any language edition. |
| `pubmed_search` | US National Library of Medicine | Biomedical papers matching a query, with journal, date, authors, article type, DOI and PubMed link. |
| `drug_label` | US Food and Drug Administration | The official label for a medicine by brand or generic name: what it is for, active ingredient, dosage and warnings. Reference text, not medical advice. |
| `nasa_images` | NASA | Photographs from the NASA Image and Video Library, with title, date, center and a direct image link. |

### Economy and markets

| Tool | Source | What it answers |
|---|---|---|
| `world_bank_indicator` | World Bank | A development indicator for up to eight countries over recent years. Names such as `gdp`, `gdp_per_capita`, `population`, `inflation`, `unemployment` and `life_expectancy` work, and so does any World Bank indicator code. |
| `us_national_debt` | US Treasury | Total US public debt to the penny, the change over a chosen number of business days, and the average interest rate the Treasury pays by security type. |
| `fx_rates` | European Central Bank | Reference exchange rates between national currencies, today or on a past date, with optional amount conversion. |
| `app_store_search` | Apple | Apps or podcasts on the App Store: publisher, rating, rating count, price and link, for any storefront country. |

The exact input schema of every tool is in the live tool list: call `tools/list` on the
server, or read the catalog at [/mcp-tools](/mcp-tools).

## Call one from any MCP client

No sign-in is needed. This is a complete request:

```bash
curl -s https://three.ws/api/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"cve_lookup","arguments":{"id":"CVE-2021-44228"}}}'
```

The result carries the answer twice: as JSON text in `content[0].text` for clients that only
read text, and as `structuredContent` for clients that read structured results.

To add the server to Claude Code:

```bash
claude mcp add --transport http three-ws https://three.ws/api/mcp
```

Other clients are covered in [MCP](./mcp.md#connecting-claude-code).

## Ask an agent

In [/chat](/chat), pick **three.ws Agent · server tools** and ask in plain words. The agent
chooses the tool:

- "Does django 5.2.0 have any known vulnerabilities, and which version fixes them?"
- "What does the DNS for example.com say for MX and TXT?"
- "Compare the GDP per capita of Japan, Germany and Brazil over the last five years."
- "Find recent clinical trials on semaglutide and heart failure."

Over HTTP the same agent speaks the OpenAI chat-completions format:

```bash
curl -N https://three.ws/api/agent/run \
  -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"Is log4shell on the CISA known-exploited list?"}],"stream":true}'
```

## What a tool returns

Each tool has three possible outcomes, and they are kept apart so an agent never confuses
"there is no such thing" with "the source is down".

| Outcome | In agent chat | On the MCP server |
|---|---|---|
| An answer | The result object. Every result names its `source`. | A normal result with `structuredContent`. |
| Nothing matched | A lookup returns `{ "found": false }`. A search returns an empty `results` list. This is an answer, not an error. | The same, as a normal result. |
| Arguments the caller can fix | `{ "error": "..." }`, written for the model to read and correct. | `isError: true` with `error: "invalid_arguments"`. |
| The source did not answer | `{ "unavailable": "..." }`, naming the source. The agent is instructed to say so plainly. | `isError: true` with `error: "upstream_unavailable"`. |

Answers are cached for five minutes. If a source fails after that, the last good answer (up
to thirty minutes old) is served instead of an error.

## Limits

- **60 calls a minute per caller** across the whole family on the MCP server. A signed-in
  caller is counted by account, an anonymous one by address. Past the limit the tool returns
  `isError: true` with `error: "rate_limited"` and `retryAfterSeconds`.
- **The sources have their own limits.** These are public APIs with shared, unauthenticated
  quotas, so a busy minute can produce an `unavailable` result. GitHub is the tightest (60
  requests an hour without a token); see the operator notes below.
- **Read-only.** No tool in this family writes anywhere, signs anything or spends anything.
- **Not a news feed.** These are reference sources. For events of the last few hours use a
  search tool.

## Source terms

The sources are free to read, and some ask for attribution or a notice wherever their data is
shown. If you put these answers in front of your own users, carry the same terms:

| Source | What it asks |
|---|---|
| NIST National Vulnerability Database | Show the notice: "This product uses the NVD API but is not endorsed or certified by the NVD." |
| US Food and Drug Administration | Label text is reference material, not medical advice, and the FDA does not endorse a product that shows it. |
| NASA | Credit NASA for its media. Do not suggest that NASA endorses a product, and do not use its insignia. |
| Wikipedia, Stack Overflow | Text is licensed CC BY-SA. Link to the article or question, which every result includes. |
| European Central Bank | The rates are the ECB's euro reference rates, delivered by the open-source Frankfurter service. They are for information, not for transactions. |
| Hacker News | Search is provided by Algolia's HN Search API. |
| GitHub, npm, PyPI, Docker Hub, Hugging Face, Apple | Names are used to say where an answer came from. None of them endorses three.ws. |

Every result names its `source`, so an agent can cite it and a reader can check it.

## Operator notes

The tools work with no configuration. Two optional environment variables improve them:

| Variable | Effect |
|---|---|
| `GITHUB_TOKEN` (or `GH_TOKEN`) | Sent to the GitHub API by `github_repo` and `github_search`, raising GitHub's limit from 60 to 5,000 requests an hour. Any token with no scopes is enough, because only public data is read. |
| `PUBLIC_DATA_CONTACT_EMAIL` | The contact address in the `User-Agent` and in the identification parameters the NCBI asks for. Defaults to `support@three.ws`. |

Every outbound call goes through the shared retrying fetch
([api/_lib/upstream-fetch.js](../api/_lib/upstream-fetch.js)), which bounds each call with a
timeout, retries once, and opens a circuit breaker per source when it keeps failing.

## Add a tool to the family

A tool is one object in [api/_lib/public-data/](../api/_lib/public-data): `name`, `title`,
`vendor` (the organisation whose API it reads), `hosts`, `summary`, `description` (which
must say when to use it), a strict JSON-schema `parameters` block, and an async `run(args)`.
Add it to the set it belongs to and it appears in agent chat and on the MCP server together.
Then:

1. Add a row for it under `three.ws` in
   [packages/mcp-policy/src/table.js](../packages/mcp-policy/src/table.js).
2. Add its name to the pinned list and a mapper test in
   [tests/public-data-tools.test.js](../tests/public-data-tools.test.js).
3. Run `npm run build:mcp-catalog` and `npm run check:mcp-counts -- --fix` so the public
   catalog and the counts in the docs follow.

A source qualifies when it is run by an organisation people already trust, needs no key,
allows automated use in its terms, and answered reliably when probed. Sources that the paid
x402 services already cover (weather, scholarly search, books, domain registration data) are
left to those services.

## Related

- [MCP integrations](./mcp-integrations.md): connect an agent to third-party MCP servers,
  including the keyless documentation servers from OpenAI, Anthropic, xAI, LangChain and the
  Solana Foundation.
- [Agent runtime](./agent-runtime.md): the server-side agent loop that calls these tools.
- [MCP](./mcp.md): the hosted server, its authentication and the rest of its tools.
