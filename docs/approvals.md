# Approvals: the inbox for actions your agents pause to ask about

Some actions are yours to decide. When you set an agent's spend policy to
**Ask me** (the Policy tab at `/agent/<id>/wallet`), the agent no longer moves
funds on its own for that rule: it writes an **approval request**, tells you
on every channel you have connected, and waits. You answer from a push
notification's Approve or Deny button, from the email, or from the inbox at
[/approvals](https://three.ws/approvals). Approving runs exactly the action you
were shown, once. Denying, ignoring it, or letting it expire runs nothing.

| Piece | Where | Source |
|---|---|---|
| Inbox page | [/approvals](https://three.ws/approvals), deep links `/approvals/<id>?t=<token>` | [pages/approvals.html](../pages/approvals.html), [src/approvals-page.js](../src/approvals-page.js) |
| Library (lifecycle, hashing, links, policies) | server | [api/_lib/approvals.js](../api/_lib/approvals.js) |
| Inbox API | `GET/POST /api/approvals`, `GET/POST /api/approvals/:id`, `GET/POST/DELETE /api/approvals/policies` | [api/approvals/](../api/approvals) |
| Wallet intent wiring | where a gated transfer or swap becomes a request, and where an approved one executes | [api/_lib/wallet-intents.js](../api/_lib/wallet-intents.js), [api/_lib/agent-trade-guards.js](../api/_lib/agent-trade-guards.js) |
| Push Approve/Deny buttons | the browser service worker | [public/push-sw.js](../public/push-sw.js) |
| Schema | `approval_requests`, `approval_auto_policies` | [api/_lib/migrations/20261010120000_approval_requests.sql](../api/_lib/migrations/20261010120000_approval_requests.sql) |
| Tests | tamper, expiry, idempotency, policy matching | [tests/approvals.test.js](../tests/approvals.test.js) |

---

## What triggers a request

A spend rule set to **Ask me** makes the spend-limit check raise
`policy_step_up` instead of letting the action through. The wallet intent
engine catches that and calls `createApprovalRequest()` with the exact action
it was about to take. Approving lifts only that step-up rule. Your numeric
caps, block rules, and any wallet freeze still apply when the approved action
runs, so an approval can never push an action past a limit you set elsewhere.

The @trythreews content queue raises requests too: a reviewed X post its
approval policy leaves to the owner becomes an `x_post` request (venue
`x_post`, never auto-approvable). Its confirmation table shows the account,
every post of the thread in full, the poll, the media and alt text, and when
it goes out, instead of an amount and recipient, and the inbox renders the
thread as it will appear on X. Approving releases the post to the queue's
schedule; see [Approving from the inbox](./x-content-pipeline.md#approving-from-the-inbox).

A digital twin raises one too: a setpoint change on a live plant tag
(`POST /api/twin/:id/write`, or the MCP tool `twin_propose_setpoint`) parks a
`twin_write` request (venue `twin_write`, "Plant setpoint changes", never
auto-approvable). It moves no funds but can move a valve, so every one is
answered by hand, and nothing reaches the plant until you approve. See
[Industrial twin](./industrial-twin.md).

Each request stores:

- the **payload**: the exact action the executor will run, nothing more;
- a **confirmation table** built from it: action, amount, asset and chain,
  recipient (with a label when the address is known), the USD value when it
  can be priced, the venue, and the expiry;
- **risk notes**, such as "first transfer to this address";
- the **gate reason**: which rule asked you;
- an **idempotency key** (and a `source_ref`), so an agent retrying the same
  action never stacks duplicate requests.
  Reusing a key or an open `source_ref` is only accepted for the same action:
  a changed payload under an existing key is refused with `409
  payload_mismatch`, and a key that belongs to another account with `409
  idempotency_conflict`, instead of silently returning the old request.

## Lifecycle

```
pending ──approve──> approved ──> executing ──> executed
   │                                     └────> failed
   ├──deny──────────> denied
   └──deadline──────> expired
```

- **pending**: waiting on you. A swap waits 15 minutes, because prices move;
  a transfer of a fixed amount waits 6 hours.
- **approved / executing**: claimed by your decision. The move from
  `approved` to `executing` is a conditional update, so even two decisions
  arriving at the same instant (push on your phone, click on your laptop) run
  the action once. The second caller gets the request's current state back
  with `idempotent: true`.
- **executed**: done, with the transaction signature and an explorer link.
- **failed**: the executor ran and refused or errored (for example, a cap
  you set later now blocks it). A failed request is never retried
  automatically; the agent asks again if the action is still wanted.
- **denied / expired**: terminal, nothing ran. Expiry is lazy: a request
  past its deadline is written as `expired` the next time anything reads or
  decides it, so no cron is involved, and an expired request can never be
  approved.

## Why approving is safe

**The payload hash.** Every request carries the SHA-256 of its payload in
canonical JSON (keys sorted). The inbox shows the action and sends that hash
back with your approval. If the stored action differs from the one you were
shown, the approval answers `409 payload_mismatch` and nothing runs. The
executor re-hashes the stored payload once more right before it runs, so an
edit to the row after approval also fails closed.

**Signed deep links.** Every delivery carries a link of the form
`/approvals/<id>?t=a1.<claims>.<hmac>`. The claims bind the request id, its
owner, its payload hash, and its expiry, signed with the server secret. The
page shows "This link matches the request on file" when it verifies, or says
why it does not (`payload_changed`, `wrong_request`, `bad_signature`,
`malformed`). A decision made through a link that does not match is refused
with `409 link_mismatch`.

**Your session, not a key.** Reading the inbox works with a session or a
read-only bearer. Deciding needs a signed-in browser session plus a CSRF
token. A machine credential, which an agent could hold, can never approve
its own request. A paired chat is the one other place a decision can come
from, and only from the person the chat is paired to (below).

## Delivery

A new request goes out through the same fan-out as every notification, in
the **Approvals** category (on by default for every channel):

| Channel | What you get |
|---|---|
| Bell and [/notifications](https://three.ws/notifications) | A row that opens the request's deep link. |
| Web push | A notification with **Approve** and **Deny** buttons. Each request has its own tag, so two pending approvals never replace each other. The Approve button sends the request's payload hash, so it executes exactly what the notification described. |
| iOS app | An APNs alert that opens the deep link. |
| Microsoft Teams | A Universal Actions card in your 1:1 chat with the three.ws app, with the confirmation table, risk notes, deadline and **Approve** and **Deny** buttons. It refreshes to show who decided and what happened. Switch it off on [/approvals](https://three.ws/approvals). See [Approving from Microsoft Teams](#approving-from-microsoft-teams). |
| Telegram and Discord | A message in every paired chat with the full confirmation table, the risk notes, the payload fingerprint, the deadline, the deep link, and signed **Approve** and **Deny** buttons. See [Approving from Telegram and Discord](#approving-from-telegram-and-discord). |
| Email | The fallback. Sent only when no push device, chat or Teams card received the request, and only if email is on for Approvals in `/dashboard/settings`. It carries the full confirmation table, the risk notes, and the deep link. |

Turn browser push on from the **Turn on push** button in the inbox header.
Change channels from **Delivery settings**, which opens `/dashboard/settings`.

## The inbox

[/approvals](https://three.ws/approvals) has:

- **Status tabs**: Pending, Done, Denied, Expired, All, each with a live count.
- **An agent filter** listing only the agents that have asked you something.
- **Cards** with the confirmation table, copy buttons for the recipient and
  amounts, risk notes, and a countdown to the deadline. Approve is two steps
  (click, then **Confirm approve**; Escape cancels) so a stray click never
  moves money.
- **Bulk deny**: select pending requests, or select all, and deny them in
  one action.
- **Auto-approve rules** (below).
- **An activity log** of every request, approval, denial, execution,
  failure, and rule change, read from the account audit log.

Opening a deep link pins that request on top of the list with its payload
fingerprint and the link check result.

## Approving from Telegram and Discord

Pair a chat once from `/settings/connections` (or send `/start` to the bot),
and every new request lands there as a message like this one (a real render,
from the gateway test suite). When the recipient is shown shortened, a
`Full address:` line follows with the whole address.

```
Approval needed from Treasury Bot
Send 0.5 SOL to the treasury wallet

Recipient: THREEsynthetic11111111111111111111111111111
Amount: 0.5 SOL (~$75.00)
Asset: SOL
Chain: Solana devnet
Venue: Transfers to addresses this wallet has paid before
Held because: Above your per-transfer approval threshold

Risk notes:
- First transfer to this address

Payload hash: 60c9369d86304139...
Expires in 15 min. Nothing runs unless you press Approve.
Review on the web: https://three.ws/approvals/<id>?t=...

[ Approve ]  [ Deny ]
```

Pressing a button decides the request through the same path as the inbox, so
everything in [Why approving is safe](#why-approving-is-safe) still holds, and
the message is edited in place to the outcome ("Approved and executed." with
the signature, "Denied. Nothing was sent.", "Expired before a decision",
or why it did not execute). The buttons are removed once a request is decided.

**What makes a button safe to press.** Each button's callback data
(`ar1<verb><id><expiry><mac>`, at most 64 bytes, the Telegram limit) carries
an HMAC under the server secret over the platform, the verb, the request id,
the paired link, the presser's platform account, the request's payload hash,
and its deadline. A press is refused, and nothing runs, when:

| Case | What the owner sees |
|---|---|
| The request's payload or hash changed after the message was sent | "This button does not match the request on file, so nothing ran." The request stays pending for review on the web. |
| The stored payload was edited under an unchanged hash | The executor's re-hash fails, the request is marked `failed` with `integrity: false`, and the message says it did not execute. |
| The button was altered, or pasted into another chat of the same account | "does not match", nothing ran. |
| Someone other than the paired owner presses it (a group chat) | "Only the account owner paired to this chat can approve or deny." |
| The chat is not paired | "This chat is not paired to a three.ws account, so these buttons do nothing here." |
| The deadline passed | "Expired before a decision. Nothing was sent." |
| The button is pressed again after a decision | The outcome is redrawn ("Already executed."); the action never runs twice. |

A chat decision is recorded with `decided_via` set to `telegram` or
`discord`, and shows in the activity log like any other.

### Chat commands

| Command | What it does |
|---|---|
| `/approvals` | Sends every pending request (up to five, soonest deadline first), each with its own signed buttons. |
| `/agents` | Lists your agents; `/use <number or name>` picks the one this chat talks to. |
| `/positions [agent]` | Open Solana positions for the chat's agent (or the named one): entry, live value, and P&L. |
| `/pause [agent]` | Freezes one agent: outbound spending frozen (withdrawals still work), discretionary trading off, its sniper off. |
| `/kill` | Does the same for every agent on the account, engages the account-wide strategy kill switch, and denies every pending request. |

Anything that is not a command is a message to the chat's agent. Chat
control only moves in the safe direction: a chat can stop agents and deny
requests, but lifting a freeze is done on the web (the agent's wallet,
**Withdraw**, then **Limits & Safety**), so a lost or hijacked chat account can
halt your agents and never unfreeze them. Every `/pause` and `/kill` is
written to the audit log as `gateway.pause_agent` or `gateway.kill_all`.

### What a chat ignores

- **Unpaired chats.** A command from a chat that is not paired gets only the
  pairing prompt. Nothing reaches an agent or a wallet.
- **Other people in a paired group.** They are told the chat belongs to
  someone else, and their buttons are refused.
- **Forwarded messages.** Anything forwarded (from a person, a channel, or
  posted through another bot) is someone else's words, so it is never run as a
  command or passed to the agent, even when it reads as `/kill` or "send my
  SOL to ...". The owner is told it was ignored; an unpaired chat gets no reply,
  and a forwarded `/link` pairs nothing.

Telegram delivery runs on the [agent-gateway worker](../workers/agent-gateway/README.md).

### Live check with a throwaway bot

The unit and replay tests cover the signing and the state machine. To also see
the real Telegram surface (the rendered table, the toasts, the message edits),
run the live check against a bot you made only for this:

1. Create a bot with [@BotFather](https://t.me/BotFather) (`/newbot`) and copy
   its token. Do not reuse the production bot.
2. Run `TELEGRAM_BOT_TOKEN=<token> npm run approvals:telegram-live-check`.
3. Send the printed `/link CODE` to the bot, then tap the buttons when the
   script asks.

What the script guarantees, so nothing real can move:

- **Isolated database.** It runs the real gateway worker, approvals library and
  notification fan-out in one process, but routes every query to a throwaway
  PGlite database built from the production schema
  ([scripts/lib/isolated-db.mjs](../scripts/lib/isolated-db.mjs)). The
  `DATABASE_URL` in `.env.local` is never opened, so the production worker
  cannot race this one for inbox rows. It long-polls Telegram instead of
  needing a webhook.
- **Paper mode only.** `SNIPER_MODE=simulate`, devnet, a fresh random
  `JWT_SECRET`, and no Redis, email, push or other chat credentials.
- **Refuses a production bot.** It stops if the token fails `getMe`, if the bot
  has a webhook set, or if the bot id matches the production token.

It creates two paper swaps of $THREE on Solana devnet and checks three things:

| Step | You do | Pass condition |
| --- | --- | --- |
| Approve once | Tap **Approve** on request A (0.01 SOL, 15 min) | Status leaves `pending` via `telegram`, exactly one `approval_executed` or `approval_failed` audit row |
| Replay | Tap **Approve** on the "Replay check" message, which re-posts A's identical signed buttons | Toast "Already failed." (or "Already executed."), the row's `updated_at` and the audit count do not change |
| Expiry | Wait for request B (0.02 SOL, `--expire-seconds`, default 120) to lapse, then tap **Approve** | Toast "Already expired.", message edited to "Expired before a decision. Nothing was sent.", status `expired`, nothing executed |

A paper buy on devnet usually has no bonding curve to price against, so request
A typically ends "Approved, but it did not execute: could not price the buy".
That is the fail-safe outcome and still proves the button runs the action
exactly once. The script prints a JSON report and PASS or FAIL (exit 0 or 1);
the toasts and edits you saw in the chat are the part only a human can report.
Flags: `--expire-seconds`, `--pair-timeout`, `--step-timeout`, `--health-port`,
`--report <file>`.

## Approving from Microsoft Teams

Every request also goes to the owner's 1:1 chat with the three.ws app in
Microsoft Teams, as an Adaptive Card (schema 1.5) with Universal Actions. It
carries the same content as the inbox: the agent, the action, the confirmation
table (recipient, amount, asset, chain, formatted by `confirmationTable`), the
venue, why it was held, the risk notes, the payload fingerprint and the
deadline. **Approve** and **Deny** are `Action.Execute` buttons.

| Piece | Source |
| --- | --- |
| Delivery, owner mapping, invoke handler, test card | [api/_lib/teams-approvals.js](../api/_lib/teams-approvals.js) |
| The card and the signed button data | [api/_lib/teams-approval-cards.js](../api/_lib/teams-approval-cards.js) |
| Routing (before the Forge handler) | [api/_lib/teams-bot.js](../api/_lib/teams-bot.js) `handleActivity` |
| Settings API | [api/approvals/teams.js](../api/approvals/teams.js) |
| Schema | `teams_conversation_refs`, `teams_approval_prefs` in [20261116144659_teams_conversation_refs.sql](../api/_lib/migrations/20261116144659_teams_conversation_refs.sql) |
| Tests | [tests/teams-approvals.test.js](../tests/teams-approvals.test.js) |

**Setting it up.** Add Microsoft as a sign-in method in
`/dashboard/settings#sign-in-methods`, add the three.ws app in Teams and send
it any message. The **Microsoft Teams** panel on `/approvals` shows each step,
the on/off switch (on by default once the app is installed) and **Send a test
card**.

**Who can decide.** Teams posts `adaptiveCard/action` to
`/api/microsoft-teams/messages`. The Bot Framework token is verified first
(`verifyBotToken`). The presser is `<tenant id>:<Entra object id>` from the
activity, and they are the owner only when that is the Microsoft identity
linked to the account that owns the request (`user_identities`, the key Sign in
with Microsoft writes), or a Teams identity linked with `link <code>`. Anyone
else, including someone a card was forwarded to, gets a read-only card with no
request details.

**What a press does.** The button data is an HMAC under `JWT_SECRET` over the
verb, the request id, the presser's identity, the payload hash and the
deadline. The handler recomputes it from the row on file, then calls
`decideApproval({ via: 'teams' })`, the same path as the inbox: the payload
hash in the conditional UPDATE, single execution, idempotent repeats, the
executor's re-hash. The response is the updated card. `refresh` is scoped to the
owner (`userIds`), so opening the chat later shows the current state: pending,
approved by, denied by, expired, or executed with a **View transaction** link.

| Case | What the owner sees |
| --- | --- |
| The button was altered, moved to another request, or the payload changed after sending | "This button does not match the request on file, so nothing ran." |
| A different three.ws account presses it | "Only the three.ws account owner this request belongs to can view or decide it." No details. |
| The Teams account is not linked | How to link it. No details. |
| The deadline passed | "Expired before a decision. Nothing ran." |
| Double click, or a press after a decision | The card is redrawn as it stands; the action never runs twice. |
| Above the wallet-signature threshold | "Not executed:" with the reason; sign it on the web. |

**Failure isolation.** The Teams leg runs inside `deliverApproval` after the
bell, push and chats, and never throws. A delivered card counts as out-of-app
reach, so the email fallback is skipped; a Teams failure leaves email as the
fallback. A 403 or 404 from the Bot Connector (the app was removed) forgets
that chat. Uninstalling the app deletes the conversation reference.

**The test card.** `POST /api/approvals/teams { action: "test" }` creates an
`approval_test` request (venue `approval_test`, never auto-approved, 15 minute
deadline, at most five per 10 minutes) and sends it to Teams only, even with
the switch off. Its executor runs nothing and records "Test approval: nothing
ran." The card is titled "Test approval (nothing runs)".

**Bot command.** `approvals` in the 1:1 chat replies with every pending
request (up to five, soonest deadline first), each as its own card.

**Live check.** `npm run approvals:teams-live-check` runs the real server on a
throwaway database (`scripts/lib/isolated-db.mjs`), sends signed Bot Framework
activities over HTTP, captures the card the fan-out posts to the Bot Connector,
validates it against the Adaptive Cards 1.5 schema, and asserts a single
execution, the restricted card and the tamper refusal. Nothing reaches
Microsoft. `--serve` leaves it running with an owner session for driving the
`/approvals` panel in a browser.

**Needs.** `MS_TEAMS_BOT_APP_ID` (token audience) and
`MS_TEAMS_BOT_APP_PASSWORD` (proactive posting). Without the password the
panel says the bot cannot post and requests arrive by push and email.

## Auto-approve rules

The default is that every gated action asks you. An auto-approve rule is an
explicit exception you create:

- **venues**: which kinds of action it covers. `jupiter` (token swaps) and
  `wallet_transfer` (transfers). A rule for swaps never covers transfers. Payout wallet changes and plant setpoint changes are also gated by an approval but can never be auto-approved: the request shows the old and new address, and the new wallet takes effect 24 hours after approval.
- **max_usd**: the largest single action it covers, capped at $1,000 per
  action. Anything larger always asks.
- **agent_id** (optional): limit it to one agent. **team_id** (optional):
  limit it to one team.
- **expires_at** (optional): the inbox offers 1 day, 7 days, 30 days, or no
  expiry.

Three kinds of request are never auto-approved, whatever rules exist: a
transfer to an address this wallet has never paid before, an action whose
USD value cannot be priced, and anything outside the rule's venues or size.
When several rules match, the one with the smallest cap wins. An
auto-approved request is recorded as `approved` via `auto_policy` with the
rule id, and shows up in the inbox and the activity log like any other.
Revoking a rule stops it immediately; the row stays for the audit trail.

## API

All endpoints answer `{ error, error_description }` on failure. Reads accept
a session or bearer; writes need a session plus `x-csrf-token`.

```
GET    /api/approvals?status=pending|done|denied|expired|all&agent=<uuid>&limit=&cursor=
POST   /api/approvals            { action: "bulk_deny", ids: [uuid, ...] }
GET    /api/approvals/:id?t=<link token>
GET    /api/approvals/:id?media=<n>   (x_post requests: the nth image or video, as reviewed)
POST   /api/approvals/:id        { decision: "approve"|"deny", payload_hash, token?, via? }
GET    /api/approvals/teams      (the Microsoft Teams panel: linked, installed, bot_configured, enabled)
PUT    /api/approvals/teams      { enabled: true|false }
POST   /api/approvals/teams      { action: "test" }   (a labelled test card that runs nothing)
GET    /api/approvals/policies
POST   /api/approvals/policies   { venues, max_usd, agent_id?, team_id?, expires_at?, label? }
DELETE /api/approvals/policies?id=<uuid>
```

`GET /api/approvals` returns `{ items, counts, agents, next_cursor }`.
`POST /api/approvals/:id` returns `{ request, idempotent }`. Errors worth
handling:

| Status | Code | Meaning |
|---|---|---|
| 400 | `payload_hash_required` | Approve was sent without the hash of the action shown. |
| 404 | `not_found` | No such request on your account. |
| 409 | `payload_mismatch` | The stored action differs from the one you approved. Nothing ran. |
| 409 | `idempotency_conflict` | On queueing: the idempotency key belongs to another account's request. |
| 409 | `link_mismatch` | The deep link does not match the request on file. Nothing ran. |
| 409 | `already_denied` / `already_decided` | The request is already terminal. |
| 410 | `expired` | The deadline passed. Nothing ran. |

Example: approve the request you just read.

```js
const { request } = await fetch(`/api/approvals/${id}`, { credentials: 'include' }).then((r) => r.json());
const csrf = await fetch('/api/csrf-token', { credentials: 'include' }).then((r) => r.json());
const res = await fetch(`/api/approvals/${id}`, {
	method: 'POST',
	credentials: 'include',
	headers: { 'content-type': 'application/json', 'x-csrf-token': csrf.token },
	body: JSON.stringify({ decision: 'approve', payload_hash: request.payload_hash }),
});
```

## The capped burner

An owner can tell an agent how much it may spend on its own and what must come
back to them. The policy lives on the agent (`meta.burner_policy`) and is edited
in the agent wallet hub's **Burner cap** tab, or with
`PUT /api/agents/:id/solana/limits` and a `burner_policy` object:

| Field | Meaning |
|---|---|
| `autoMaxUsd` | Largest single spend the agent signs alone. Empty turns the cap off. |
| `dailyAutoMaxUsd` | Rolling 24h ceiling on what it signs alone. Once reached, later spends wait for you. |
| `confirmAboveUsd` | Above this a tap is not enough: you sign the approval with a Solana wallet linked to your account. |
| `expiryMinutes` | How long a confirmation request stays answerable (2 to 60, default 10). |

Above the cap nothing fails. The spend becomes a pending approval carrying the
recipient, amount, token and chain, delivered on every linked channel and the web
inbox. The classifier ([api/_lib/burner-tier.js](../api/_lib/burner-tier.js)) is
pure and shared: the server guard and the tab's live preview ("a $X spend would
be: auto / needs your confirmation / needs your wallet signature") run the same
code. An unpriced spend always asks.

Above `confirmAboveUsd` the approvals page asks your wallet to sign the request
text (`three.ws approval`, request id, recipient, amount, chain, payload hash).
The server verifies the ed25519 signature against your linked wallets
([api/_lib/owner-sign.js](../api/_lib/owner-sign.js)); a signature for another
request, an unlinked wallet or a missing one runs nothing. The requirement is
stored in the hashed payload, so it cannot be edited out of the row. An expired
request cannot execute, even with a valid signature.

Every burner-gated request, approval (with the signing wallet), denial and expiry
is appended to the agent's tamper-evident decision trail as a `burner_gate`
decision. Tests: [tests/burner-tier.test.js](../tests/burner-tier.test.js),
[tests/burner-approvals.test.js](../tests/burner-approvals.test.js).

To see every path on a real chain, run
[scripts/burner-devnet-proof.mjs](../scripts/burner-devnet-proof.mjs)
(`node scripts/burner-devnet-proof.mjs`). Funding asks every devnet endpoint the
repo knows (Helius, Alchemy and dRPC when their keys are set, then the public
cluster, whose RPC faucet is closed) for an airdrop; when all decline, fund any
devnet keypair once at https://faucet.solana.com and pass it with
`--funder <keypair json>`. It loads the production schema into an
in-process Postgres, generates a fresh custodial agent wallet, funds it on
devnet and drives the production modules through all five cases: an auto spend,
a spend above the per-spend cap approved with a tap, a daily total that flips a
later in-cap spend to pending, a spend above `confirmAboveUsd` that refuses a
tap and an unlinked wallet's signature but runs on the owner's, and a request
left past its window that can never execute. It refuses any RPC whose genesis
hash is not devnet and never reads a production secret or database. Path 5
waits out the real two-minute minimum window, so a run takes about three
minutes.

## Adding a new kind of request

A source registers an executor in the `EXECUTORS` map in
[api/_lib/approvals.js](../api/_lib/approvals.js). The contract:
`executor(row)` receives the stored row, executes only `row.payload`, and
returns `{ status: 'ok'|'error'|'paused'|'skipped', signature?, note?, usd? }`.
Registered sources include `wallet_intent` (agent transfers and swaps from
wallet intents), `mail_rule` (an [agent mail](./agent-mail.md) rule in
`approve` mode: approving starts a read-only, zero-budget run on the email that
matched, and its table names the agent, the email and the instruction with
`Spend: None`), `payment_session_execute` (an agent payment session call
priced above its `approval_threshold_usd`: [api/pay/execute.js](../api/pay/execute.js)
parks the call instead of failing it, and the caller polls the same endpoint
with `GET` until it resumes), and `a2a_hire` (an agent-to-agent hire priced
above the hiring agent's `approval_threshold_usd`: [api/agents/a2a-hire.js](../api/agents/a2a-hire.js)
parks the hire and the caller's retry with the same idempotency key re-polls
it). Then call `createApprovalRequest()` where the source hits
its step-up gate, with an idempotency key derived from the action. Engines
that execute inline (an auto-approved request) call `runApproved(row, run)`,
which provides the same once-only and integrity guarantees.

Related: [Notifications](./notifications.md) for the delivery fan-out and the
preference matrix, [STRUCTURE.md](../STRUCTURE.md) for where everything lives.
