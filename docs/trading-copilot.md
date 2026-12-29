# The Trading Copilot — talk to your wallet

The **Trading Copilot** is the conversational front door to an agent's
Solana wallet. You talk to it — by text or by voice — and it answers with **real live
data** (your balance, holdings, open positions, coin safety, smart-money) and prepares
**guarded trades you confirm**. It never signs on its own.

Trading can lose all the money you put in. The checks below reduce some risks and remove none of
them.

The trades it prepares sign from the agent's platform-held wallet, which only some
older accounts have. A newer account never
gets a platform-held key (`platform_custody` is a [closed product](https://three.ws/legal/closed-products),
HTTP 451 `product_closed`), so it connects its own wallet instead. Reads and
withdrawals are never blocked.

It lives in the **Copilot** tab of the Agent Wallet hub (`/agents/<id>/wallet` →
Copilot) and is **owner-only**: only the wallet's owner can open it, because it reads
that wallet's positions and can place trades from it.

> Think of it as a chat that happens to hold a wallet: markdown replies,
> streamed tokens, tool-use disclosure, copy/regenerate — plus crypto-native data cards
> and confirm-before-execute trade cards.

---

## What it can do

| You say | It does |
| --- | --- |
| "How's my portfolio?" | Reads your live SOL balance, SPL holdings, and open sniper positions, and shows a **portfolio card** |
| "Is `<mint>` safe to buy?" | Runs the rug/honeypot **firewall** and shows a verdict card (allow / warn / block) with reasons, including a warning when one of the coin's earliest buyers is linked to its creator |
| "Is smart money in `<mint>`?" | Counts reputable wallets and scores smart-money conviction |
| "Buy 0.25 SOL of `<mint>`" | Surfaces a **buy card** — fresh quote + firewall verdict — that you confirm |
| "Sell 50% of `<mint>`" | Surfaces a **sell card** grounded on your actual held balance |
| "Cap my trades at 0.5 SOL" / "Pause trading" | Surfaces a **risk-limits card** (per-trade cap, daily budget, max impact, kill switch) |

Every read runs without a confirmation — the copilot calls the tool immediately instead of
asking permission. Every **trade or limit change** comes back as a card you explicitly
confirm.

## Slash commands

Type `/` in the composer to open the command palette:

| Command | Action |
| --- | --- |
| `/portfolio` | Show live balance, holdings & positions |
| `/limits` | Read your current risk guardrails |
| `/safety <mint>` | Run the firewall on a mint |
| `/buy 0.2 <mint>` | Start a buy proposal |
| `/sell 50% <mint>` | Start a sell proposal |
| `/clear` | Clear the conversation |
| `/help` | List what the copilot can do |

Arrow keys move through the menu, `Enter`/`Tab` selects, `Esc` closes.

## Chat conveniences

- **Markdown replies** — bold, lists, and links render inline.
- **Live data cards** — grounded numbers appear as cards under a "Looked at N sources"
  disclosure, so the narration stays short (and voice-friendly) while the figures are
  always visible and exact.
- **Copy / Regenerate** — hover any reply to copy it or re-run the last turn.
- **Stop** — the send button becomes a stop button while a reply streams.
- **Voice**: 🎙 dictates your message (browser `SpeechRecognition`); 🔊 speaks replies
  in the agent's configured voice (ElevenLabs, with a browser-speech fallback). The
  request names the agent, so an owner-cloned voice on the owner's saved ElevenLabs key
  also plays here.
- **Persistence** — the conversation, its data cards, and the executed-action log are
  saved per wallet + network in `localStorage` and restored when you return. Live trade
  proposals are intentionally **not** persisted, so a reload never resurrects a
  confirmable card grounded on a stale quote.
- **One thread across chats**: every finished web turn is also appended to the agent's
  cross-channel thread (channel `web`), the same thread the paired Telegram, Discord,
  and other chat gateways read and write.
  Each time the tab is opened or shown again it pulls what was said in those chats since
  it last looked and shows those messages tagged "via Telegram", "via Discord", and so on (a phone-call `voice` message is stored in the same thread but has no tag).

---

## How safety is enforced

The model is **read-and-propose only**. It cannot sign, and it cannot bypass a guard:

1. Read-only tools (`get_portfolio`, `get_coin_intel`, `get_smart_money`,
   `assess_safety`, `get_quote`, `get_trade_limits`) run **server-side** and feed
   grounded numbers back into the conversation. Balances, prices and
   safety verdicts on the cards come from those tools, not from the model.
2. Any state-changing intent (buy / sell / risk-limits) is returned to the browser as a
   **structured proposal**, never executed on the server.
3. The browser **re-quotes it live** and, only on your confirmation, calls the existing
   guarded endpoints:
   - `POST /api/agents/:id/solana/trade`: enforces the spend guards, the rug/honeypot
     firewall and the custody audit. There is also a `per_counterparty_daily_usd` ceiling
     on what one agent can send to a single destination per day. The copilot's risk-limits
     card edits the per-trade cap, daily budget, max price impact, and kill switch; the
     counterparty cap is set from the wallet hub. A trade you confirm in the copilot is
     your own action, so the lower cap on what the *agent* may sign alone does not apply
     to it; the per-trade, daily, firewall and kill-switch guards still do.
   - `PUT /api/agents/:id/trade/limits` — patches guardrails by key.

A conversation can therefore never bypass a spend cap, the kill switch, or the firewall.
If the firewall verdict is **block**, the buy card cannot be confirmed at all.

## The endpoint

```
POST /api/agents/:id/copilot          Owner-only. Body: { messages:[{role,content}], network, model?, paid_fallback? }
                                      → text/event-stream
GET  /api/agents/:id/copilot?after=<message id>&limit=<1-100>
                                      Owner-only. → { messages:[{id,role,content,channel,signatures,createdAt}], latest_id }
```

`POST` keeps the last 24 user and assistant turns, each cut to 4000 characters, and
refuses a request whose final message is not from the user (`422 no_message`). `GET`
returns the agent's cross-channel thread oldest first (30 messages by default), so a
client can merge what the owner said in a paired chat; pass the returned `latest_id` as
`after` next time to fetch only newer messages.

`model` overrides the agent's default model for this one message. The copilot, the chat gateways
and the agent message API all honor an agent's chosen model, including a Grok brain that
runs on the owner's saved xAI key when they have one. Because the copilot is a tool
loop, an override without tool calling is refused (`400 model_lacks_tools`), as is an
unknown id (`400 unknown_model`); an agent *default* without tool calling is skipped and
the turn runs on the platform chain instead. A paid model (Claude, GPT, Grok) is charged to
the owner's credits by the rules in [AI charges](https://three.ws/docs/ai-charges) and draws no free message.
One named for this message that the credits cannot cover is refused
(`402 insufficient_credits`); an agent default that cannot be paid for gives way to the
platform chain. Turns the owner's own saved key answers cost no credits; if that key is
refused, the turn is charged like any other. A free open model draws on the owner's
daily free-tier allowance and answers `429 free_tier_exhausted` with a `Retry-After`
header once it is spent; the error body carries a paid route, and resending with
`paid_fallback: true` skips the free tier, gates on the owner's credits, and bills each
model round to them.

SSE events:

| Event | Payload | Meaning |
| --- | --- | --- |
| `model` | `{ model, source, served?, lane?, chosen?, keySource?, failover? }` | the model chosen for the turn; re-sent each round with the model and provider lane that actually answered, the key source behind it, and whether a failover rung served instead of the chosen brain |
| `status` | `{ phase }` | thinking / continuing / finalizing |
| `tool` | `{ name, summary, data }` | a read-only tool ran; `data` is the card payload |
| `proposal` | trade/limits proposal | a confirm-before-execute card |
| `chunk` | `{ text }` | streamed narration tokens |
| `done` | `{ reply, proposals, citations }` | final reply |
| `error` | `{ code, message }` | turn failed |

With no `model` override, the copilot uses free models first and fails over from one
provider to the next, so it works without any paid key. A named model is tried first and the
free chain follows behind it. With no model reachable at all, the request is
`503 llm_unavailable` before the stream opens. Each round has a 45s deadline and fails over
on any transport or non-2xx error. A 15s heartbeat keeps the stream alive across slow tool
rounds; the client aborts a dead stream and offers Retry rather than hanging.

## Coins

The copilot trades **whatever mint the owner names at runtime**.

---

## Related

- [The trading surfaces: Radar, Mission Control, Feed, Watchlist, Intel](https://three.ws/docs/trading-surfaces)
- [Financial controls & custody guardrails](https://three.ws/docs/financial-controls)
