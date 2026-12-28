# Free LLM APIs: the list three.ws actually runs on

three.ws serves chat, agent brains and copilots on almost no LLM budget. The trick is not one great free tier. It is a long list of them, tried in order, moving to the next one on any error. This page is that list, written so you can use the same providers in your own project.

Last checked against the three.ws source on 2026-12-03. Free tiers change often (models get retired without notice, limits move), so treat every limit below as "about" and re-check the provider's page before you build on it.

## How to call them

Every provider below speaks the OpenAI chat-completions format. One client works for all of them: change the base URL, the key, and the model name.

```js
import OpenAI from 'openai';

const client = new OpenAI({
	baseURL: 'https://api.groq.com/openai/v1',
	apiKey: process.env.GROQ_API_KEY,
});

const res = await client.chat.completions.create({
	model: 'qwen/qwen3.8-27b',
	messages: [{ role: 'user', content: 'Say hi in five words.' }],
});
console.log(res.choices[0].message.content);
```

Or with plain `curl`:

```sh
curl https://api.groq.com/openai/v1/chat/completions \
  -H "Authorization: Bearer $GROQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"qwen/qwen3.8-27b","messages":[{"role":"user","content":"hi"}]}'
```

## No key, no signup

These answer anonymous requests. Rate limits are per IP, so they are good for prototypes and as a last fallback, not as your only provider.

| Provider | Base URL | Models | Free limit |
|---|---|---|---|
| [Kilo Code](https://kilo.ai) | `https://api.kilo.ai/api/gateway` | `nvidia/nemotron-3-ultra-550b-a55b:free`, `nvidia/nemotron-3.5-super-vl:free` | About 200 requests/hour. Send `"reasoning": {"enabled": false}` or the answer lands in the reasoning field instead of `content`. |
| [OVHcloud AI Endpoints](https://help.ovhcloud.com/csm/en-public-cloud-ai-endpoints-capabilities) | `https://oai.endpoints.kepler.ai.cloud.ovh.net/v1` | `Meta-Llama-3_3-70B-Instruct` | About 2 requests/minute per IP. |
| [Pollinations](https://github.com/pollinations/pollinations/blob/master/APIDOCS.md) | `https://text.pollinations.ai/openai` (full endpoint) | `openai-fast` | Anonymous, always on. |
| [LLM7.io](https://llm7.io) | `https://api.llm7.io/v1` | `gemma4:31b` | About 30 requests/minute per IP. A free key from [dash.llm7.io](https://dash.llm7.io/#/api-keys) raises it. |

## Free with an account (no card)

Sign up, make a key, done. Each one is its own quota pool, so stacking several multiplies your free capacity.

| Provider | Base URL | Models | Free limit |
|---|---|---|---|
| [Groq](https://console.groq.com) | `https://api.groq.com/openai/v1` | `qwen/qwen3.8-27b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b` | The fastest here (often under a second). About 8,000 tokens/minute, counted per model, so using all three models triples it. |
| [OpenRouter](https://openrouter.ai) | `https://openrouter.ai/api/v1` | `google/gemma-4-31b-it:free`, `nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3.5-lightning:free` | About 1,000 free requests/day per account (extra keys on the same account share it). Only models ending in `:free` are free. They get retired without warning: check [openrouter.ai/models](https://openrouter.ai/models) for the live list, then make one real call, because a listed model can still answer 404. The Nemotron models think before they answer: send `"reasoning": {"enabled": false}` or a short answer comes back empty. |
| [NVIDIA NIM](https://build.nvidia.com) | `https://integrate.api.nvidia.com/v1` | `nvidia/nemotron-3-ultra-550b-a55b`, `nvidia/nemotron-3.5-lightning-30b-a3b` | About 40 requests/minute. Send `"chat_template_kwargs": {"enable_thinking": false}` for a direct answer. Each model has its own queue. |
| [Cerebras](https://cloud.cerebras.ai) | `https://api.cerebras.ai/v1` | `llama-3.3-70b` | About 1M tokens/day. |
| [SambaNova](https://cloud.sambanova.ai) | `https://api.sambanova.ai/v1` | `Meta-Llama-3.3-70B-Instruct` | About 20 requests/minute and 200K tokens/day per model. |
| [Mistral](https://console.mistral.ai) | `https://api.mistral.ai/v1` | `mistral-small-latest` | "Experiment" tier: about 1B tokens/month at 1 request/second. The catch: you agree to let them train on your data. |
| [Z.AI (Zhipu)](https://z.ai) | `https://api.z.ai/api/paas/v4` | `glm-4.7-flash` | Permanently free, rate-limited. Docs at [docs.z.ai](https://docs.z.ai). |
| [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) | `https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/v1` | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | 10,000 "neurons"/day, shared across every Workers AI model. |
| [Hugging Face Inference Providers](https://huggingface.co/settings/tokens) | `https://router.huggingface.co/v1` | `meta-llama/Llama-3.3-70B-Instruct` | A small monthly credit on any free account. Answers 402 once it is spent. |
| [Google AI Studio](https://aistudio.google.com) | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash-lite` | Free tier, no card. |
| [SiliconFlow](https://siliconflow.com) | `https://api.siliconflow.com/v1` | `Qwen/Qwen3-8B` | Free small model, its own quota pool. |

## Tried and dropped

- **GitHub Models**: retired in 2026.
- **Cohere**: the free trial key is licensed for non-commercial use only.
- **Ollama Cloud**: the free tier publishes no limits.
- **ModelScope**: requires Alibaba Cloud real-name verification.
- **Third-party models on NVIDIA NIM** (DeepSeek, Kimi, GLM and others): listed, but they often queued for over a minute on the free tier while NVIDIA's own Nemotron models answered in under two seconds.

## Making it reliable

No free tier is reliable on its own. They throttle under load, cap you per minute or per day, and retire models overnight. What works:

1. **Chain them.** Put several providers in an ordered list and move to the next one on any error: a 429, a 5xx, a timeout, or an empty reply.
2. **Back off per provider.** On a 401, 402, 403, 404 or 410 (bad key, no credit, retired model), skip that provider for about 30 minutes. On a 429, wait for its `Retry-After`. Otherwise every request pays for the same dead provider again.
3. **Set a timeout.** A provider that hangs is worse than one that fails fast.
4. **Watch for retired models.** A model id that worked last week can start returning 404. Re-check the provider's model list on a schedule.
5. **Keep a keyless provider at the end** so the chain is never empty, even with no keys configured.

To see how three.ws wires this up (order, back-off rules, tests), read [the free LLM failover chain](free-llm-providers.md) and [`api/_lib/llm.js`](../api/_lib/llm.js).
