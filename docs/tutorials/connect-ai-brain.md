# Connect Claude or xAI (Grok) as the brain

The agent's body is the avatar. The agent's voice is the TTS. The agent's *brain* is whatever LLM is generating its replies. By default an embedded agent runs on a **free open-weight lane** (`google/gemma-4-31b-it:free`), which works out of the box at no cost to you. When you want a frontier model, you pick it on the agent's embed policy and pay for it from your three.ws credits, or you run the LLM call on your own server with your own key.

This tutorial covers the whole brain layer. Where the LLM call actually happens (and why no key ends up in HTML), how a paid model is paid for, choosing between the Claude 5 family, Grok, and the free lanes, the latency and cost tradeoffs, how streaming and system prompts are configured, tool-use support per model, and where to watch your spend. The embed snippet doesn't change when you switch models, the model lives on the agent's embed policy, not in your HTML.

**What you'll build:**
- An agent powered by the Claude or Grok model you choose
- A working understanding of which model fits which use case (cost, latency, capability)
- An embed policy that pins the model, the monthly quota, and the per-minute rate limit
- A concrete read on what your agents are actually spending

**Prerequisites:** You have an agent at [three.ws/my-agents](https://three.ws/my-agents). For a paid model you have [three.ws credits](https://three.ws/credits); for Step 9 you need your own Anthropic key instead. Familiarity with the concept of system prompts (see [agent personality](./agent-personality.md)).

---

## Step 1: Where the LLM call actually happens

The single most important architectural detail: **the LLM call is server-side by default**. Unless you put a key in the page with `api-key` (see below), the browser never talks to the model provider directly, and no provider key is sent to the page.

When the agent on the page calls `agent.say('hi')`, the flow is:

1. The browser posts an Anthropic-shape body (`{ model, system, messages, tools, stream }`) to `three.ws/api/llm/anthropic?agent=<agentId>`.
2. The proxy reads that agent's **embed policy** and checks the referring origin against its allowlist, its per-minute rate limit, and its monthly quota, all before a single upstream token is spent. A new agent's allowlist is empty, so add your site's host first (Step 8).
3. It resolves which model actually runs (see the clamp below), looks up the matching upstream credential, and calls the provider from the server.
4. The response streams back as Anthropic-shape Server-Sent Events, whatever the upstream was, so the browser parser never changes.
5. The runtime fires `brain:stream` events with chunks and a final `brain:message` event with the complete reply. Both are re-dispatched on the `<agent-3d>` host element, so you listen on the element.

This matters for four reasons:

- **Keys stay secret.** Even a "view source" attack on your page reveals nothing. Keys live only on the server.
- **Rate-limit shaping and quota happen once, server-side**, per agent, from the embed policy.
- **A visitor cannot escalate you onto a paid model.** The proxy clamps the requested model: a caller may pick freely among the free lanes, but any paid model (every Claude and every Grok id) is forced back to whatever the *owner* configured in `policy.brain.model`. The response echoes the model actually used, so a clamped caller can see what it got.
- **The embed snippet doesn't know which model is running.** Change `policy.brain.model` and every page that embeds your agent picks up the change on next load. No code edits anywhere.

There is also a lane-failover chain: if the configured model's upstream returns a quota/billing/rate-limit error mid-request, the proxy retries down a chain of fallback models, free ones first, rather than failing the turn, and the response reports the model it landed on.

The corollary: setting `api-key="sk-ant-..."` directly on the `<agent-3d>` tag is supported but discouraged. It exposes your key in the DOM. Use it only for local prototypes that never get deployed. In production, use the platform proxy or your own endpoint (Step 9).

---

## Step 2: Fund a paid model

The free default needs nothing here. A Claude or Grok model is paid for by the agent's owner, from [credits](https://three.ws/credits):

1. Add credits at [/credits](https://three.ws/credits).
2. Open [/spend](https://three.ws/spend) and set a dollar budget on the agent. Without a budget, a paid model answers only you, and everyone else gets a free model.
3. Pick the model on the embed policy (Step 8).

When the credits or the budget run out, a free model answers instead. Prices and rules are in [AI charges](https://three.ws/docs/ai-charges).

The **AI Provider Keys** panel at [/dashboard/account](https://three.ws/dashboard/account) stores your own provider keys for other three.ws features. The embed proxy does not use them. To run an embed on your own key, see Step 9.

---

## Step 3: Pick a model

Each agent has a single active brain at a time, pinned as `brain.model` on its embed policy (Step 8 covers changing it). To compare models interactively before you commit, the **model grid and multi-model playground at [/dashboard/brain](https://three.ws/dashboard/brain)** streams the same prompt across several models side by side. That page also offers models, such as GPT, that an embed cannot run: the embed proxy accepts only Claude, Grok and the free ids listed below, and answers `400` for any other.

Prices change, so check [AI charges](https://three.ws/docs/ai-charges) and the provider's own price list before you choose.

### Anthropic models

**Claude Sonnet 5** (`claude-sonnet-5`): the default recommendation.

- **Capability:** Strong at coding and agentic work. The right default for support, sales, concierge, and personal agents.

**Claude Opus 5** (`claude-opus-5`): when you need depth.

- **Capability:** Deep reasoning, agentic and long-horizon work. **Thinks by default**, which is the tradeoff: better answers on hard questions, more latency and more billed output tokens on easy ones.

**Claude Fable 5** (`claude-fable-5`): the step above Opus 5, at a higher price.

- **Capability:** Reasoning, long-horizon agentic work, knowledge work, and vision. Reach for it when a specific quality gap survives prompt iteration on Opus.
- **Note:** thinking is always on and is not configurable; the proxy strips any non-adaptive `thinking` config rather than letting the upstream reject the call.

**Claude Haiku 4.5** (`claude-haiku-4-5-20251001`): when latency matters more than depth.

- **Capability:** Good for FAQ-style agents, lookups, and short interactions. Drops noticeably below Sonnet on long context or nuanced tone.
- **Use it when:** you have an agent handling many short turns (a wave-and-greet, a status-check agent) and you want it to feel instant.

The previous generation stays selectable: **Claude Opus 4.8, 4.7 and 4.6** (`claude-opus-4-8`, `claude-opus-4-7`, `claude-opus-4-6`) and **Claude Sonnet 4.6** (`claude-sonnet-4-6`). There is no reason to start a new agent on them, but existing agents keep working untouched.

> Both Opus 4.7+ and the whole Claude 5 family reject sampling parameters upstream. The proxy strips `temperature` for those models and upgrades a `budget_tokens`-style `thinking` config to the adaptive form, so an embed that ships its SDK's defaults doesn't draw an avoidable 400. You don't have to do anything; just don't expect `temperature` to change a Claude 5 reply.

### xAI (Grok) models

**Grok 4.7** (`grok-4.7`) is the largest Grok here, with vision and reasoning by default.

**Grok 4.3** (`grok-4.3`) is the cheaper Grok, with a large context window. Reach for it when the agent carries very large system prompts or memory.

**Grok 4.20 Fast** (`grok-4.20-0309-non-reasoning`) skips the thinking pass entirely, for a quicker first token.

Ids that xAI has retired resolve to a successor, so an agent that stored one keeps answering with no config change.

### Free lanes (no key, no bill)

The embed default, `google/gemma-4-31b-it:free`, costs nothing and is tool-call capable. The proxy also accepts these free ids: `nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3.5-lightning-30b-a3b`, `nvidia/nemotron-3-ultra-550b-a55b`, `qwen/qwen3.8-27b`, `Meta-Llama-3.3-70B-Instruct`, `mistral-small-latest` and `glm-4.7-flash`. Some of them are the fallback rungs the proxy walks when a lane errors, and they are perfectly serviceable as a primary brain for a low-stakes agent.

### Picking a model

A practical rule of thumb:

| Use case | Recommended model |
|---|---|
| Kicking the tyres, low-stakes embed | `google/gemma-4-31b-it:free` (the default, no key, no bill) |
| Support / FAQ agent for a SaaS | Sonnet 5 |
| Personal-website-me agent | Sonnet 5 |
| Onboarding co-pilot, sales bot | Sonnet 5 |
| Museum tour guide, long-form domain agent | Sonnet 5, escalate to Opus 5 only if needed |
| Legal, medical, financial assistant | Opus 5 |
| Hardest reasoning, vision-heavy knowledge work | Fable 5 |
| Status-check, wave-and-greet, micro-interaction | Haiku 4.5 |
| Multi-step tool chains, code assistance | Opus 5 |

Start at Sonnet 5 for almost everything. Move to Haiku if latency is the bottleneck. Move to Opus 5 or Fable 5 only when you have a specific quality issue that the smaller model can't fix with prompt iteration.

---

## Step 4: Configure the system prompt

The system prompt and the model are configured separately. You can swap models without touching the prompt, and vice versa.

The prompt lives on the agent's persona, which you build in the **Brain Studio** panel of the agent editor. It is an interview, not a text box: you direct a character with trait sliders and sample exchanges, and the studio extracts the system prompt from that. Read the extracted prompt back with `GET /api/agents/:id/persona`.

The same prompt works across all the models above, with one caveat: smaller models (Haiku, the free lanes) follow instructions less precisely, so prompts written for them benefit from being shorter and more explicit. A 600-word prompt that Sonnet handles cleanly may overflow Haiku's instruction-following budget.

If you're targeting Haiku or a free lane specifically, trim:

- Cut the longer "voice" descriptions to 2-3 traits
- Reduce the rules list to 3-4 hard bans
- Keep fallback responses but cut any explanatory commentary

For Sonnet and Opus, the full prompt template from the [agent personality](./agent-personality.md) tutorial works without modification.

**Sampling knobs are set on the client, not in a dashboard.** The runtime's provider takes them when it is constructed, and the `<agent-3d>` element passes them through from the agent manifest's `brain` block:

| Setting | Where it lives | Default | Notes |
|---|---|---|---|
| `temperature` | `manifest.brain.temperature` | `0.7` | 0.8 is a safe centre for a conversational agent. **Silently stripped for Opus 4.7+ and the whole Claude 5 family**, which reject sampling parameters upstream. |
| `maxTokens` | `manifest.brain.maxTokens` | `4096` | The proxy defaults a missing value to 4096, caps it at 16,000, and floors thinking-by-default models at 4096 so the visible reply isn't squeezed out by thinking tokens. |
| `thinking` | `manifest.brain.thinking` | `'auto'` | `'always'` requests extended thinking. Coerced to the adaptive form on models that demand it. |

There is no top-p knob and no streaming toggle: the client always requests `stream: true` (see Step 5). A long, stable system prompt gets a prompt-cache breakpoint added automatically once it clears the per-model length threshold, which lowers the input price of repeat turns. You don't opt in.

---

## Step 5: Streaming responses

By default the platform streams responses from the model as they generate. The browser receives tokens in `brain:stream` events and the full message arrives in `brain:message` once the model finishes.

You can see this in action:

```js
const agent = document.querySelector('agent-3d');

agent.addEventListener('brain:stream', (e) => {
  // e.detail.chunk is a small string: usually 1-5 tokens
  console.log('chunk:', e.detail.chunk);
});

agent.addEventListener('brain:message', (e) => {
  if (e.detail.role === 'assistant') {
    console.log('complete:', e.detail.content);
  }
});
```

For a custom chat UI, build incremental rendering on `brain:stream` so the user sees text arriving instead of waiting for the whole reply. The built-in chat input already does this, assistant messages fill in word by word.

There is no streaming off-switch: the runtime always requests `stream: true`. If you need whole messages only, ignore `brain:stream` and read `brain:message`, which fires once with the complete reply, the same end state, with no wiring change.

Streaming impacts perceived latency *much* more than actual end-to-end latency. A reply that takes 2 seconds to fully generate feels nearly instant with streaming on; without streaming, the same 2-second wait feels like the agent is broken.

---

## Step 6: Tool use per model

Tool use (the model invoking a function you've defined, a `searchProducts(query)` skill, a `lookupOrder(id)` skill) is supported across all the models above, but the quality varies. As a starting point, to check against your own tools:

| Model | Tool use quality |
|---|---|
| Claude Fable 5 | Excellent. The strongest option for long, ambiguous tool chains. |
| Claude Opus 5 | Excellent. Handles complex multi-tool chains and ambiguous tool selection cleanly. |
| Claude Sonnet 5 | Excellent for most tool flows. The default recommendation. |
| Claude Haiku 4.5 | Good for single-tool flows. Struggles with chains that require 3+ sequential tool calls. |
| Grok 4.7 | Reliable. |
| Free lanes | Tool-call capable, but noticeably weaker at picking the right tool. Fine for one or two tools with simple schemas. |

If you're building a skill-heavy agent: one that needs to look up products, check inventory, search documentation, and place orders, all in one conversation, pick Sonnet 5 at minimum. Haiku is acceptable for single-purpose lookups but gets confused on chains.

The runtime caps a single turn at 8 tool iterations, so a chain that can't resolve inside 8 round trips returns whatever it has rather than looping forever.

See the [custom skill tutorial](./custom-skill.md) for the full skill-writing workflow.

---

## Step 7: Observability and cost

Every chat turn costs tokens. For agents handling real traffic, you need to know where your spend is going.

Run these from the browser console on three.ws while signed in.

**The per-agent read.** `GET /api/agents/:id/usage` (owner-only) returns that agent's brain usage:

```js
const usage = await (await fetch(`/api/agents/${agentId}/usage`, { credentials: 'include' })).json();
// → {
//     agentId,
//     monthlyQuota,        // from the agent's embed policy; null = unlimited
//     currentMonthCalls,   // LLM calls this calendar month
//     dailyBreakdown: [{ day, calls }]   // last 30 days
//   }
```

Note what this is and isn't: it counts **calls**, not tokens. It is the number to watch for "is this agent about to hit its cap", not for a dollar figure.

**The account read.** `GET /api/usage/summary` returns your account-level numbers: plan quotas, avatar count and bytes, MCP tool calls in the last 24h, total events in the last 30 days, plus an `llm` block for the current calendar month:

```js
const summary = await (await fetch('/api/usage/summary', { credentials: 'include' })).json();
// summary.llm → {
//     calls_month,           // LLM calls billed to your account this month
//     tokens_month,          // input + output tokens across those calls
//     cost_micro_usd_month,  // server-priced spend, in millionths of a dollar
//     by_model: [{ model, calls, tokens, cost_micro_usd }]   // busiest models first
//   }
```

Session cookies work, and so does an API key with the `profile` scope (`Authorization: Bearer sk_live_...`). This is the account-wide view; use `/api/agents/:id/usage` above when you need one agent's numbers. The dashboard renders it under **Settings → LLM usage**.

**Cost.** There is no per-conversation cost chart. Budget with the dollar budget at [/spend](https://three.ws/spend) and with `monthly_quota` and `rate_limit_per_min` on the embed policy (Step 8). Those are checked before a call is made.

Two specific things to watch:

**Input-token growth across a session.** Long conversations accumulate context, every turn includes the full conversation history as input to the next turn. If you're seeing surprisingly large bills, this is usually the cause. The fix is either tighter session-end heuristics (clear memory after N minutes idle) or summarising older turns into a single context message.

**Tool-call expansion.** A tool that returns 5000 tokens of JSON balloons the next-turn input. If you have a skill that returns large data, summarise the response before it goes back to the model rather than passing the raw payload through.

For agents handling real volume, set `monthly_quota` deliberately rather than leaving the 1000-call default: once an agent crosses it the proxy answers `429` for the rest of the month, on free models too, which is a blunt but effective ceiling. There is also a token budget of 1,000,000 per agent per month. Pair it with a tight `origins` allowlist so nobody else's site can spend your quota in the first place.

---

## Step 8: Switch models without changing your embed

This is the part that often surprises people: the embed snippet on your website doesn't know which model is running. Everything is on the agent record.

If you have:

```html
<script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>
<agent-3d agent-id="YOUR_AGENT_ID" id="agent"></agent-3d>
```

…on a thousand pages, you can switch the brain from Sonnet 5 to Opus 5 by changing one field. No deploy. No code edit. The next page load picks up the new model.

That field is `brain.model` on the agent's **embed policy**, read and written at `GET`/`PUT /api/agents/:id/embed-policy`. The `PUT` takes the whole policy document, so read it first, change the one field, and write it back. It needs your signed-in session, so run it from the browser console on three.ws:

```js
const agentId = 'YOUR_AGENT_ID';
const { token } = await (await fetch('/api/csrf-token', { credentials: 'include' })).json();
const { policy } = await (await fetch(`/api/agents/${agentId}/embed-policy`, {
  credentials: 'include',
})).json();

await fetch(`/api/agents/${agentId}/embed-policy`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
  credentials: 'include',
  body: JSON.stringify({
    ...policy,
    brain: { ...policy.brain, model: 'claude-sonnet-5' },
  }),
});
```

The whole `brain` block is what you tune here:

| Field | Default | What it does |
|---|---|---|
| `mode` | `'we-pay'` | `we-pay` uses the platform proxy, and a paid model is charged to you (Step 2). `key-proxy` closes the platform proxy because you run your own (Step 9), and requires `proxy_url`. `wallet-gated` and `none` close the lane. |
| `model` | `'google/gemma-4-31b-it:free'` | The model the agent actually runs, and the ceiling a visitor is clamped to. |
| `monthly_quota` | `1000` | LLM calls per calendar month before the lane closes. `null` = no call limit. |
| `rate_limit_per_min` | `10` | Per-minute request cap. |

The `origins` block on the same document is the other half of cost control: with `mode: 'allowlist'` and your own hosts, a request from anywhere else is rejected *before* your model budget is touched. The [/dashboard/api](https://three.ws/dashboard/api) page has an editor for that allowlist.

This makes A/B testing painless. Common patterns:

- **Cost optimisation pass.** Move a low-stakes agent from Sonnet 5 to Haiku, watch the quality and spend for a week, decide whether to keep the change.
- **Capability spike.** Promote an agent to Opus 5 for a busy week (a launch, for example), then dial back down to Sonnet 5 for steady-state.
- **Provider failover.** If one vendor has a brief outage, switch `brain.model` to a peer on another provider and keep traffic moving. You don't have to do this for transient errors, though: the proxy already walks a fallback chain on a quota/billing/rate-limit failure mid-request.

The trick to making this work cleanly is to write your system prompt in a model-agnostic style. Prompts that lean hard on Claude-specific quirks ("respond in XML tags") can produce slightly different output on Grok or a free model. The prompt template in the [agent personality](./agent-personality.md) tutorial is intentionally portable across providers, use that style and expect fewer surprises when you switch.

---

## Step 9: Your own key via key-proxy (advanced)

If you want to use your own provider key, or keep the key on infrastructure you control entirely, run a **key proxy**: a small endpoint of your own that holds the key and makes the LLM call.

The flow:

1. You run an endpoint at, say, `https://your-domain.com/api/llm`. It accepts the Anthropic Messages request the element sends, calls the provider with your key, and streams the Anthropic-shape Server-Sent Events back. If it is on another origin than the page, it must answer CORS preflight requests. Rate-limit it and check the origin: anyone who can reach it spends your key.
2. You point the agent at it. Two places, and they do different things:
   - The **`key-proxy` attribute** on `<agent-3d>` replaces the platform proxy entirely: the runtime sends its request straight to your URL instead of `/api/llm/anthropic`.
   - **`brain.mode: 'key-proxy'`** with a `proxy_url` on the embed policy closes the platform's own proxy for this agent. The policy rejects `key-proxy` mode without a `proxy_url`. The element does not read `proxy_url`, so set the attribute too.

```html
<agent-3d
  agent-id="YOUR_AGENT_ID"
  key-proxy="https://your-domain.com/api/llm"
></agent-3d>
```

3. Every LLM call from that element goes through your endpoint, so the key never leaves your infrastructure.

This is genuinely advanced: most teams don't need it. The reasons to reach for it:

- Compliance requirements that prohibit storing third-party API keys outside your infrastructure
- Multi-tenant SaaS where each customer brings their own key and you don't want to pool them into a single account
- A desire to track per-request usage in your own logging stack before the LLM provider sees the call

For everything else, the platform proxy is the right answer.

---

## Step 10: A concrete switch: walk through

To make this concrete, here's the actual sequence for moving a production agent off the free lane and onto Claude, then upgrading it.

1. **Add credits** at [/credits](https://three.ws/credits).
2. **Set a budget** for the agent at [/spend](https://three.ws/spend), so the paid model answers your visitors too.
3. **Compare before you commit.** Open [/dashboard/brain](https://three.ws/dashboard/brain), select Sonnet 5 and one alternative, and run the same prompt through both in the playground.
4. **Pin the model.** `PUT /api/agents/:id/embed-policy` with `brain.model` set to `claude-sonnet-5` (the read-modify-write in Step 8). While you're there, set `monthly_quota` and lock `origins` to your own hosts.
5. **Test.** Open any page that embeds the agent and send a message. `GET /api/agents/:id/usage` should show `currentMonthCalls` incrementing.
6. **Upgrade if needed.** Repeat step 4 with `claude-opus-5`. Expect slower first tokens (it thinks by default) and better answers on hard questions. Fable 5 is the rung above that.
7. **Confirm the ceiling.** Re-read the policy and check `monthly_quota` and `rate_limit_per_min` are the numbers you meant. These are enforced before spend, so they are your real budget control.

The agent IDs in your existing embeds don't change. Visitors notice the smarter replies but the front-end is identical.

---

## What you learned

The brain layer in full:

- By default, LLM calls happen server-side through `/api/llm/anthropic`; no provider key reaches the page
- A paid model is charged to the agent owner's credits, within the budget set at [/spend](https://three.ws/spend); without one, visitors get a free model
- The embed default is a free open-weight lane. Sonnet 5 is the recommended paid default; Opus 5 is the reasoning-grade upgrade, Fable 5 the step above it; Haiku 4.5 is the latency pick
- Streaming is always on and matters more than total latency for perceived speed
- A visitor can never escalate you onto a paid model: the proxy clamps any paid model back to the owner's configured one
- Tool-use quality varies by model: pick Sonnet 5 or larger for skill-heavy agents
- `monthly_quota` and `rate_limit_per_min` on the embed policy are the real budget controls, enforced before spend; `GET /api/agents/:id/usage` is the counter to watch
- Switching models is one field on the embed policy; the embed snippet never needs to change
- A key proxy is the way to run an embed on your own key

The brain is the part of the agent you'll iterate on most after the system prompt. Pick a sensible default (Sonnet 5), ship, and only upgrade once you've identified a specific quality gap that prompt iteration can't close.

## Next steps

- [Give your agent a personality](./agent-personality.md), write a system prompt that holds up
- [Add a custom skill](./custom-skill.md): give the brain tools to use
- [Trigger the agent from page events](./trigger-from-page-events.md), wire the brain into your product flow
