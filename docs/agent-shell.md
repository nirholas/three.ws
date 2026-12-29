# The agent shell — your agent, the command line, and persistent navigation

On three.ws every user can have an embodied AI agent, and the agent shell makes
that agent the way you *use* the site, not just something you build on it. It
has three layers:

1. **Your agent, one click away.** Any visitor can summon a named agent with
   the nav "Walk" toggle, with no account and no wallet.
2. **An agentic ⌘K command line.** The search palette executes real work in
   place: generate a 3D model, read the day's news, quote a coin, ask a
   question.
3. **A persistent shell.** On shell-enabled pages, navigation swaps only the
   page content — the header, the command line, and your walking agent are
   never torn down.

---

## 1. Your agent (the companion with an identity)

When a visitor turns on the companion (nav "Walk" toggle or `?walk=1`), it
appears in the corner with a generated name ("Turbo Kraken", "Chrome Koi") and
a light 3D body. The identity is an **ephemeral agent
draft** stored locally — nothing is created server-side until the visitor
claims it.

- The chip under the avatar shows the agent's name. For guests it carries a
  **Claim →** link into `/create-agent`, which prefills the wizard from the
  draft; finishing the wizard creates the real agent and clears the draft.
  Signed-in visitors see their own agent's name.
- Below 520px the chip drops the name and keeps only the Claim action.
- The agent reacts to work done through the ⌘K palette — it waves and comments
  when a forge finishes or a digest arrives (`tws:palette-action` DOM events,
  mirrored onto the agent bus as `action:taken`).
- The companion is opt-in: it appears only when the visitor turns it on with
  the nav "Walk" toggle (or `?walk=1`).

## 2. The ⌘K command line

Press **⌘K / Ctrl-K** anywhere. Beyond search, the palette parses executable
verbs and runs them in place against the real APIs. `digest`, `price` and `ask`
need no account; `forge` does, because every `POST /api/forge` needs an account:

| Command | Example | What happens |
| --- | --- | --- |
| `forge <prompt>` (also `make`, `generate`, `imagine`) | `forge a bronze dragon statue` | `POST /api/forge` on the free text→3D lane (signed-in accounts only: a signed-out visitor gets 401 `sign_in_required`, and a sitewide banner offers a sign-in link back to the page), polls to completion, returns open/download/refine links for the real GLB |
| `digest` (also `briefing`, `what happened today`) | `digest` | `GET /api/news/digest` — the last 24h clustered into narratives, rendered as rows |
| `price <coin>` (also `quote`) or `$ticker` | `price btc`, `$sol` | `GET /api/coin/markets` + `/detail`, falling back to pump.fun token search |
| `ask <question>` (or any query of ten or more characters ending in `?`) | `ask what is x402?` | `POST /api/chat`: the site agent's answer streamed into the panel; honors the free lane's `retry_after` backoff when it's at capacity (up to two retries), and offers sign-in on a 401 |

Grammar rules: commands are strict verb-first parses — a bare verb (`forge`)
or a plain search query is never hijacked. A natural question ("how do agents
pay each other?") is *offered* as an Ask row under the search results, never
auto-run. `Esc` steps back from a run panel to the results; typing does the
same.

From the browser console on three.ws, `window.__twsSearch.parseCommand(q)`
exposes the grammar, and `window.__twsSearch.runCommand(q)` opens the palette
and executes.

## 3. The persistent shell

Pages that mark themselves with `data-shell` on their root `html` element get
same-document navigation: clicking between two shell pages fetches the
destination, swaps only the `main` element (plus title/meta), and pushes
history — the header, footer, corner stack, palette, and companion survive
untouched. Back/forward work the same way. Anything unexpected (an unmarked
destination, a fetch error) falls back to a normal full navigation, so the
shell can only ever *add* continuity.

Every page that has it today:

| Page |
| --- |
| [/markets](https://three.ws/markets) |
| [/coins](https://three.ws/coins) |
| [/pocket](https://three.ws/pocket) |
| [/markets/robinhood](https://three.ws/markets/robinhood) |
| [/markets/robinhood/desk](https://three.ws/markets/robinhood/desk) |
| [/markets/robinhood/portfolios](https://three.ws/markets/robinhood/portfolios) |
| [/markets/robinhood/portfolios/universe](https://three.ws/markets/robinhood/portfolios/universe) |

Navigating between any two of them is a content swap, which is what makes the
Robinhood Crypto cluster feel like one terminal rather than four pages.

---

## How the pieces reinforce each other

The shell is one loop, not three features: the visitor turns on their
agent → opens ⌘K → a command does real work (a forged model,
a digest) → the agent reacts, building the relationship → **Claim** turns the
relationship into an account with a real agent.

Related: [web-component.md](web-component.md) (the embeddable `agent-3d`
avatar), [companion.md](companion.md) (the same corner companion delivering
messages from connected sources in person), [feedback.md](feedback.md)
(reporting what broke through the companion).
