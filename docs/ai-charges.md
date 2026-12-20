# AI charges

Who pays for an AI model, and how much, is decided in one file: [api/_lib/pricing/ai-charges.js](../api/_lib/pricing/ai-charges.js). The same rules can be set with the `AI_CHARGES` environment variable, which needs a restart but no code change.

People pay with [credits](https://three.ws/credits), which they can buy with SOL, USDC, $THREE or [Coinbase](coinbase-business.md). One credit is one US dollar. With [automatic refills](coinbase-business.md#automatic-refills) on, a balance that drops under the person's limit is topped up from their Coinbase approval, so a paid model keeps answering instead of returning `insufficient_credits`.

## Recipes

| You want to | Rule |
|---|---|
| Charge 1.5 times what Grok costs you | `xai/*=paid@1.5` |
| Change the price of every paid model | `*=paid@1.4` |
| Give one provider's models away | `openai/*=free` |
| Charge a fifth of a cent a message for models that are free to you | `free-models=paid#0.002` |
| Stop offering one expensive model | `openai/o3-pro=off` |
| Offer only what you list | `*=off; anthropic/*=paid; free-models=allowance` |
| Stop charging altogether | `*=free` |

Join rules with `;`:

```bash
AI_CHARGES="xai/*=paid@1.5; openai/o3-pro=off"
```

Check the result before you restart. This prints the rules in force, flags any entry it cannot read, and shows what a typical message costs you and them:

```bash
npm run billing:check -- grok-4.7 claude-opus-5
```

## Rules

| Mode | Who pays |
|---|---|
| `free` | Nobody |
| `allowance` | Nobody, within the daily limits the page or API already has |
| `paid` | Credits. Signed-out visitors cannot use the model |
| `off` | Our key is never used. People can still use their own |

**Which rule wins**, first to last:

1. `own-key`: the call runs on the person's own provider key.
2. `provider/model` or `provider/prefix*`: the longest match.
3. `free-models`: models that cost us nothing.
4. `provider/*`
5. `*`

Claude is `anthropic`, Grok is `xai` and GPT is `openai`, whichever service delivers them.

**Price.** `@1.5` multiplies what the provider charges us. Where the provider states that charge on the reply (xAI's `cost_in_usd_ticks`, OpenRouter's `cost`), the stated figure is the cost; it is the only one that covers xAI's reasoning tokens, which are billed but left out of the completion token count, and its cheaper cached prompt tokens. `#0.002` replaces that with a flat price in dollars per call. If we hold no price for a model, it is sold at the published `three-ws/agent` rate, so nothing is given away by accident.

**Defaults.** Models that cost us money are `paid` at 1.2 times cost. That is the margin the `three-ws/agent` rate already had to clear (`INFERENCE_MIN_MARGIN`). Free models and own keys are free.

The `three-ws/agent` model is the exception. It has its own published rate, `INFERENCE_USD_PER_MTOK` in [api/_lib/pricing/catalog.js](../api/_lib/pricing/catalog.js).

## What a message goes through

1. The rule is found. A model that is `off` is refused.
2. The expected price is set aside, so one small balance cannot start many calls at once. Too little credit gets a `402 insufficient_credits` that says what the message needs and links to `/credits` with an amount filled in.
3. The model answers.
4. The real price is taken and the rest is released. A hold that is never released stops counting after five minutes.

**People never pay for more than they picked.** If a free model steps in because the paid one failed, the message is free. If a dearer model steps in, it costs what the picked one would have. A message that started free stays free.

**Someone in crisis is always answered.** If they have no credits, a free model replies.

## Who pays when an agent uses its own model

The agent's owner does.

- **The owner talking to their agent** pays from their credits.
- **Anyone else talking to it** is paid for by the owner only once the owner has set a dollar budget on that agent at [/spend](https://three.ws/spend). Without one, a free model answers visitors.
- **A visitor who brings an [Agent Tab](./agent-tab.md)** for this agent (USDC on Base they signed for once, sent as `x-agent-tab`) pays for themselves: the reply is priced exactly as a credit charge (same rules, same 1.2x margin, never more than the model they picked), the owner's markup is added on top, and the total is recorded on the tab. Nothing is held from the owner's credits and the owner's budget is not touched, even when one is set. A signed-out visitor holding a tab gets the agent's own model, not the free tier. If the tab cannot cover the expected price (too little left, closed, expired, or Agent Tab is off), the turn falls back to the two rules above, and the reply says why in `x-agent-tab-status`. One reply is never billed to both.
- **When the owner runs out** of credits or budget, a free model answers. The owner is told, at most once a day.
- **When the owner saved their own key** for the model (Grok, under AI Provider Keys), turns that key answers are free. If xAI refuses the key (revoked, out of credit), the platform key answers that turn instead, and the turn is charged by the rules above. When nobody can pay for it, the platform key is skipped and the free chain answers.

This covers the agent's page, site embeds, Teams, Telegram, Discord and the other chat apps.

An embed that sells replies ([pay per reply](x402-batch-settlement.md#pay-per-reply-embedded-agents)) changes none of this. The visitor's per-reply payment goes to three.ws and never pays for the model; the model is charged by the rules above.

## What is charged

| Path | Charged |
|---|---|
| Chat (`/api/chat`), `/brain`, agent copilot, agent questions, chat apps, Teams, site embeds | By these rules |
| `POST /api/v1/agents/:id/messages`, agent runs | By these rules for a named paid model |
| Strategy loop | The higher of these rules and the `three-ws/agent` rate |
| `/api/v1/chat/completions` | The `three-ws/agent` rate |
| Voice synthesis, 3D generation, other fixed-price actions | [api/_lib/pricing/catalog.js](../api/_lib/pricing/catalog.js) |
| Grok voice sessions, hero clips, features that pick their own model | Not charged |
| A visitor's [Agent Tab](./agent-tab.md) (USDC on Base, off until configured) | The visitor's signed ceiling in escrow, not the owner's credits: each reply on the agent's own model on `/api/chat`, `/api/agent-ask` and site embeds (`/api/llm/anthropic`) is a charge on the tab, the price by these rules plus the owner's markup, paid out to the treasury and the owner at settlement |

To charge a new path, call `openAiCharge()` before the model, then `settle()` and `close()` after it. For an agent's own model call `openAgentCharge()`, passing `tab: readTabHeader(req)` ([api/_lib/agent-tab/header.js](../api/_lib/agent-tab/header.js)) so a visitor's tab can pay. Both are in [api/_lib/ai-billing.js](../api/_lib/ai-billing.js).

## Before you switch it on

Apply `20261217100000_credit_holds.sql`:

```bash
node scripts/apply-migrations.mjs --apply --file 20261217100000_credit_holds.sql
```

Without it, charging still works, but only the balance is checked, so several calls started together can spend the same dollar.

Tests: [tests/ai-billing.test.js](../tests/ai-billing.test.js).
