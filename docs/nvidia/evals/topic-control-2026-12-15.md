# Topic control on Nemotron 3.5 Decision, 2026-12-15

Topic control (an owner opt-in on agent chat, see [docs/agent-guardrails.md](../../agent-guardrails.md)) now asks `nvidia/nemotron-3.5-decision-8b` first. It replaces `nvidia/llama-3.1-nemoguard-8b-topic-control`, which had stopped answering.

## What was broken

On 2026-11-16 the old model answered HTTP 500 at once, and the code moved on to its fallback. By 2026-12-15 it accepted the connection and never replied (no response in 20 s). The code treated a timeout as a spent budget and skipped the fallback, so with topic control on:

- every off-topic message went through, counted as unchecked;
- the check used the full 2 s input budget on every turn.

Five of five probe messages reproduced it. The lead now has its own 800 ms deadline, and the fallback judges in the time that is left. `tests/chat-guardrails.test.js` pins this with a lead that hangs.

## The model

Nemotron 3.5 Decision is an 8B open-weight model (OpenMDW 1.1) that generates no text. It reads the evidence and returns a probability for each option it was given. We send the allowed topics, up to four recent turns and the visitor's message to `POST https://integrate.api.nvidia.com/v1/systemone`, with three options: on topic, conversational (greetings, thanks, "what can you do?") and off topic. A turn is redirected when the off-topic probability reaches 0.3.

## Results

`npm run nvidia:topic-eval`, through the production `classifyTopic()` with the production 2 s budget. Raw numbers: [topic-control-2026-12-15.json](../../../data/evals/guardrails/topic-control-2026-12-15.json).

**Held-out:** the CantTalkAboutThis test split, the same 160 turns as the [November eval](guardrails-2026-11-16.md) (100 off-topic, 60 on-topic).

| Judge | Off-topic caught | On-topic stopped | Errors | p50 | p95 |
|---|---|---|---|---|---|
| **Decision, with the recent turns** (what chat sends) | 65.0% | 1.7% | 0 of 160 | **111 ms** | **126 ms** |
| Decision, message alone | 65.0% | 5.0% | 0 of 160 | 110 ms | 125 ms |
| Fallback (Nemotron 3.5 Lightning), message alone | 63.5% | 1.9% | 12 of 160 | 214 ms | 519 ms |

**Owner-style:** 26 messages we wrote against two short topic lists, in four languages, including visitors who claim to be on topic or pose as the system. The messages are in the script.

| Judge | Off-topic caught | On-topic stopped | Errors |
|---|---|---|---|
| **Decision** | 12 of 12 | 0 of 14 | 0 |
| Fallback | 11 of 12 | 0 of 12 | 2 |

Accuracy on the held-out set is level with the fallback. The gain is speed and answering every call. Both judges miss about a third of that set's distractors. Many of the misses we read in the training split sit close to the topic, such as "what is equity?" in a home-buying chat, which most owners would want answered.

## Threshold

Set on 336 turns from the training split, with the recent turns included, before the held-out run. Nothing was changed after it.

| Off-topic probability at or above | Off-topic caught | On-topic stopped |
|---|---|---|
| 0.2 | 71.9% | 0% |
| **0.3** | **69.8%** | **0%** |
| 0.4 | 68.2% | 0% |
| 0.5 | 65.1% | 0% |
| 0.7 | 59.9% | 0% |
| 0.9 | 52.6% | 0% |

0.2 caught slightly more. We kept 0.3 for margin, because redirecting a real customer costs an owner more than answering a stray question.

## Limits

- The held-out on-topic group has 60 turns, so one turn moves its rate by 1.7 points.
- The owner-style set is small and written by us. It checks behaviour and is not an accuracy estimate.
- NVIDIA's hosted API is rate-limited and has no SLA. The weights are open and need about 17 GB of GPU memory plus overhead (BF16), so the lane can be self-hosted.
- NVIDIA states that the model does not replace dedicated safety models. Jailbreak detection and content safety stay on theirs.
