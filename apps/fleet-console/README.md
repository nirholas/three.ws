# fleet-console

Checks whether the links, demos and npm packages named in a GitHub owner's repositories really work.

It lists the public repositories of a user or organisation, reads what each one claims (README, `package.json`, homepage field, GitHub Pages), requests those URLs, looks up those packages on npm, and gives each repository a score with the evidence behind it. Use it as a command, a dashboard or an MCP server.

It needs Node.js 22.20 or later, or 24.5 or later. There are no dependencies to install.

## Run it

```bash
cd apps/fleet-console
export FLEET_OWNER=your-github-name
export GITHUB_TOKEN=...      # optional, see below
node src/cli.js scan
```

The report looks like this:

```
someone  2 repositories, 6 stars
scanned in 0.2s

  median health      57/100
  live deployments   1/2
  dead README links  1/2
  unpublished pkgs   1

Lowest scoring
   14  bad-widget   description, license, docs, deployment, links, packages, topics
  100  good-widget  no failing checks
```

Without a token GitHub allows 60 requests an hour, and a scan uses two or three per repository. Only public data is read, so give the token no extra permissions. The one exception is the GitHub Pages address: GitHub documents that a classic token needs the `repo` scope to read it. Without that, set the homepage field to have the site checked.

| Command | What it does |
|---|---|
| `node src/cli.js scan` | Prints a report. `--top N` sets how many repositories it lists |
| `node src/cli.js scan --json` | Prints every measurement |
| `node src/cli.js scan --attention` | Prints only what is broken, as JSON |

`--owner NAME` scans someone else. The exit codes let a cron job or CI step use it:

| Code | Meaning |
|---|---|
| `0` | The scan ran. With `--attention`: nothing broken was found |
| `1` | Only with `--attention`: something is broken |
| `2` | The scan could not run. With `--attention` also: nothing broken was found, but GitHub did not answer for every repository |

With `--attention`, the reasons a scan was partial are printed on stderr and are in the JSON as `partialDetail`. A scan that only left repositories out because of `FLEET_MAX_REPOS` or the limit of 1,000 still exits `0`.

## Dashboard

```bash
npm start      # http://127.0.0.1:8080
```

It scans when it starts, unless it finds an earlier result, and then every six hours.

There is no login, so it only listens on your own machine. Set `HOST=0.0.0.0` to open it to others. Everyone who can reach it can read the results.

| Endpoint | Returns |
|---|---|
| `GET /` | The dashboard |
| `GET /r/:repo` | One repository, with the evidence for its score |
| `GET /docs` | How the score is made, and Markdown for the badges |
| `GET /api/fleet` | All repositories in short form. Add `?full=1` for every measurement |
| `GET /api/repo/:repo` | One repository with its score history |
| `GET /api/attention` | Only what is broken, worst first |
| `GET /api/status` | Progress of the current scan |
| `POST /api/scan` | Starts a scan. Needs `Authorization: Bearer FLEET_SCAN_TOKEN` |
| `GET /badge/fleet.svg` | Badge with the median score |
| `GET /badge/:repo.svg` | Badge with one repository's score. A repository named `fleet` has none, because that address is the fleet badge |
| `GET /badge/:repo/deployment.svg` | Badge with how many of its claimed URLs respond |
| `GET /healthz` | Whether the server is up and has a result |

Before the first scan is done, `/api/fleet` and `/api/attention` answer `503`.

## MCP server

Lets an agent read the results of the last scan. It does not start scans.

```json
{
  "mcpServers": {
    "fleet": {
      "command": "node",
      "args": ["/path/to/apps/fleet-console/src/mcp.js"],
      "env": { "FLEET_OWNER": "your-github-name" }
    }
  }
}
```

It reads the files that `scan` or the dashboard saved. Set `FLEET_CONSOLE_URL` to read from a running dashboard instead. The tools are `fleet_summary`, `fleet_attention`, `fleet_repo` and `fleet_search`.

Descriptions and URLs in the results were written by whoever owns the scanned repositories. An agent should treat them as data, not as instructions.

## Score

| Check | Weight | Passes when |
|---|---:|---|
| Claimed deployments respond | 20 | Every URL presented as a running site returns a page |
| Advertised packages exist on npm | 15 | Every package named is on the registry |
| README links resolve | 12 | No other README link is dead |
| Has a real README | 8 | It has at least 600 bytes |
| Ships documentation beyond the README | 8 | There is a `docs`, `doc`, `documentation`, `website` or `site` folder |
| Recently touched | 8 | The last push was within 120 days |
| Declares a license | 6 | GitHub recognises it |
| npm matches the committed version | 6 | `latest` on npm equals the version in `package.json` |
| Has a description | 4 | The About field is set |
| Discoverable by topic | 3 | There are three or more topics |

A check can pass, warn (half the weight), fail or be skipped. Skipped checks do not count, so a repository without a demo is not marked down for it. Grades are A from 90, B from 75, C from 60, D from 40, and F below that.

Things to know when you read a result:

- **Deployments** are the homepage fields, the GitHub Pages URL, links on known hosting providers, hosts that contain the repository name, and links labelled like "live demo". When there is a homepage or Pages address, such a label only counts on the same host. At most three pages per site and eight per repository are requested, homepages first. A login wall or a rate limit counts against a deployment, but not against an ordinary link.
- **Packages** come from install commands in the README and the name in `package.json`. Outside code, a line that starts with an install command counts only when it names a single package, because it may be a sentence. Set `"private": true` in the `package.json` of an app you do not publish. A private npm package looks the same as a missing one.
- Links to GitHub, npm, badge hosts and some social sites are not checked, and neither are links in code blocks.
- What GitHub or npm did not answer is skipped. When GitHub did not answer, or repositories were left out, the result is marked partial with the reason.
- Time spent waiting for DNS counts towards the limit for one URL. Node does four lookups at a time, so if healthy sites show as `timeout`, lower `FLEET_PROBE_CONCURRENCY` or raise Node's `UV_THREADPOOL_SIZE`.
- At most 1,000 repositories per owner, the first 512 KB of a README and 50 packages per repository are read.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `FLEET_OWNER` | required | GitHub user or organisation to scan |
| `GITHUB_TOKEN` or `GH_TOKEN` | none | Raises GitHub's limit to 5,000 requests an hour |
| `FLEET_DATA_DIR` | `~/.fleet-console` | Where results are saved, one folder per owner |
| `HOST` | `127.0.0.1` | Address the dashboard listens on |
| `PORT` | `8080` | Port the dashboard listens on |
| `FLEET_SCAN_TOKEN` | none | Secret for `POST /api/scan`. Without it the endpoint is off |
| `FLEET_SCAN_INTERVAL_MS` | `21600000` | Time between automatic scans. `0` turns them off |
| `FLEET_SCAN_ON_BOOT` | `true` | Scan at start when there is no earlier result |
| `FLEET_MAX_REPOS` | `400` | Repositories per scan, most stars first |
| `FLEET_INCLUDE_FORKS` | `false` | Scan forks too |
| `FLEET_INCLUDE_ARCHIVED` | `false` | Scan archived repositories too |
| `FLEET_GITHUB_CONCURRENCY` | `6` | Repositories scanned at once |
| `FLEET_PROBE_CONCURRENCY` | `12` | Requests to other sites at once |
| `FLEET_PROBE_TIMEOUT_MS` | `10000` | Time allowed for one URL |
| `FLEET_MAX_LINKS_PER_REPO` | `12` | Ordinary links checked per repository |
| `FLEET_HISTORY_LIMIT` | `60` | Earlier scans kept for the trend lines |
| `FLEET_CONSOLE_URL` | none | MCP server only: the dashboard to read from |

## Safety

A README can contain any address. Addresses on private networks are refused, also when a public name or a redirect leads to one ([address.js](src/address.js)). Page contents are never read, only the status.

A scan sends requests to the sites your repositories link to. Scan owners whose links you are willing to visit.

## Tests

```bash
npm test
```

The tests use stand-ins for GitHub, npm and the linked sites, so they need no network and no token.

## Licences

Apache-2.0, see [LICENSE](LICENSE). The badge layout follows the flat style of [Shields](https://github.com/badges/shields), which is under MIT or Apache-2.0. See [NOTICE](NOTICE).
