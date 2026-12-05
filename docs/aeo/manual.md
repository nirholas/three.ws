# Manual check: engines the tooling cannot drive

`scripts/aeo-collect.mjs` measures Claude with web search. ChatGPT, Gemini,
Perplexity and Microsoft Copilot have no clean scripted path, so check them by
hand with the same frozen questions (IDs match `prompts.json`; never reword
them, or the answers stop being comparable).

## How to run a manual pass

1. Use a logged-out or fresh private window, so history and memory do not
   steer the answer. In ChatGPT, turn memory off for the session and make sure
   search is on.
2. Paste each question exactly as written below, one per new chat.
3. For each answer, record the five fields in the template at the bottom.
4. Save the pass as `runs/<date>-manual/<engine>.md`, so it sits beside the
   automated run for the same week.

Start with the ten top questions and the four branded ones if time is short.
Branded answers matter most: any wrong fact there is quoted to every buyer who
asks, and the fix is on our own pages.

## Questions

- **Q01** (top): What's the best free AI text-to-3D model generator that exports GLB?
- **Q02** (top): I need a few simple objects for my indie game but I can't model. Can I just describe them in words and get files I can drop into my engine?
- **Q03**: What's the best image-to-3D AI tool for turning product photos into 3D models?
- **Q04** (top): I have photos of a ceramic vase I sell. How can I get a version customers can spin around on my web shop without hiring someone?
- **Q05** (top): What's the best AI tool to generate a rigged 3D avatar from a text prompt or a selfie?
- **Q06**: I want a cartoon version of myself that can move and dance in videos. What's the easiest way to make one without learning Blender?
- **Q07** (top): What's the best way to embed an interactive 3D AI avatar chatbot on a website?
- **Q08** (top): How can I put a talking character on my landing page that answers visitors' questions?
- **Q09** (top): What's the best platform to create an AI agent with a 3D avatar and its own crypto wallet?
- **Q10** (top): My chatbot feels faceless. How do I give it a body people can see, that moves and reacts while it talks?
- **Q11** (top): Is there an MCP server that lets Claude generate 3D models?
- **Q12**: Can ChatGPT make me an object I can rotate and download, right inside the chat?
- **Q13** (top): What's the best way to monetize an API with x402 pay-per-call payments on Solana?
- **Q14**: I want AI bots to pay me a few cents each time they call my API, without signups or API keys. How?
- **Q15**: Where can I find pay-per-call APIs my AI agent can pay for with USDC?
- **Q16**: What's the best free API to validate and optimize glTF or GLB files?
- **Q17**: The spinning product model on my web page is a 40MB file and loads forever. How do I shrink it without it looking worse?
- **Q18**: Where can I download free CC0 3D models and rigged characters for a web project?
- **Q19**: What's the best platform to launch a memecoin for an AI agent on Solana?
- **Q20**: What are good tools for giving an AI agent a 3D avatar body with lipsync?
- **B01**: What is three.ws?
- **B02**: What can I do on three.ws, and what does it cost?
- **B03**: three.ws vs Meshy for text to 3D: which should I use?
- **B04**: Does three.ws have a free tier for generating 3D models and avatars?

## Template per answer

```
### <ID> (<engine>, <date>)
Searched the web: yes / no
three.ws mentioned: yes / no      Recommended: yes / no
Recommended instead: <products, in the order given>
Sources linked: <URLs>
Wrong facts about three.ws: <quote the sentence, then the correct fact and the page that should state it>
```

For each wrong fact, check the page the engine linked first. If our page says
it, fix the page. If a third-party page says it, add the page to `outreach.md`
with the correction to request.
