# AI safety: disclosure and crisis help

Every agent on three.ws is an AI, and the person talking to it can always find that out. If someone writes that they may hurt themselves, the reply starts with a real crisis line. This page says what happens, where, and what it does not do.

## What people see

- **A notice by the message box.** "You are talking to an AI, not a person. Replies can be wrong." It is on avatar pages, the site assistant, Instant Agent, wallet chat, the browser sidebar, game characters, and every `<agent-3d>` or assistant embed on other sites.
- **A straight answer.** An agent may have a name, a face and a character. If someone sincerely asks whether it is a person, it says it is an AI. Owners cannot turn this off, and the [Content Policy](/legal/content-policy#ai-agents) does not allow instructions to claim otherwise.
- **No false credentials.** An agent never claims to be a licensed doctor, therapist, lawyer or financial adviser.

## When someone may hurt themselves

1. Our server compares each chat message with a fixed list of phrases in English, Spanish, Portuguese, French and German. It looks for first-person statements such as "I don't want to be alive", and for someone worried about a friend.
2. When one matches, the reply opens with a crisis line for the person's country, says plainly that the agent is an AI, and asks them to call their emergency number if they are in danger.
3. The model then answers with care: no persona, no sales goal, no methods, and a question about whether they are safe. Payments and other actions do not run on that turn.
4. If every model is down, or the agent's owner has a safety filter that blocks the message, the crisis line is still sent.

| Country | Line |
|---|---|
| United States, Canada | 988 (call or text) |
| United Kingdom, Ireland | Samaritans, 116 123 |
| Australia | Lifeline, 13 11 14 |
| New Zealand | 1737 (call or text) |
| India | Tele-MANAS, 14416 |
| Spain | 024 |
| France | 3114 |
| Germany | TelefonSeelsorge, 0800 111 0 111 |
| Brazil | CVV, 188 |
| Everywhere else, and chat apps that do not tell us a country | [findahelpline.com](https://findahelpline.com) |

**Nothing is refused, and nothing is stored.** The message still reaches the model and the model still answers. The check runs on our own server. Its result is not logged, saved or sent to anyone.

## Marks inside AI-made files

- **Images.** Every PNG or JPEG that three.ws generates carries the IPTC tag `DigitalSourceType: trainedAlgorithmicMedia`, the one search engines and photo tools read to label an AI image. The picture itself is not changed.
- **3D models.** Each generated GLB gets a free signed credential: who made it, when, with which model, and a hash of the file. Anyone can check one at `GET /api/provenance`. See [provenance.md](provenance.md).

A mark is a label, not proof that an image is real. Anyone can strip it, and many sites do when they resize an upload. Speech, video and images returned straight from a provider do not all carry one yet.

## What it cannot do

- It matches phrases, so it misses indirect messages, other languages and typos. The model is the second line, not a guarantee.
- It sometimes fires on a figure of speech. The cost is two extra sentences.
- An embedded agent (`<agent-3d>`) tells the model to give the crisis line, instead of writing it first. A site that calls our API from its own server controls its own prompt and notices.
- An agent is not a counselor, and nobody at three.ws watches chats.

## For developers

The rules are in [api/_lib/agent-safety.js](../api/_lib/agent-safety.js), tested by `tests/agent-safety.test.js`. One test fails if any prompt in the code tells an agent to hide that it is an AI.

`POST /api/chat` marks these turns, so a client can show the line its own way:

```json
{ "type": "safety", "kind": "crisis", "resource": { "country": "US", "name": "988 Suicide and Crisis Lifeline", "contact": "988", "how": "call or text 988, or chat at chat.988lifeline.org" } }
```

The final `done` event carries the same object as `safety`, and its `reply` already includes the crisis line. Reuse `AI_DISCLOSURE` from the module for any new chat screen, and `safetyPrompt()` for any new place that builds an agent's prompt.

Related: [reporting content](reporting.md), [agent guardrails](mcp-safety.md), [trust center](/trust).
