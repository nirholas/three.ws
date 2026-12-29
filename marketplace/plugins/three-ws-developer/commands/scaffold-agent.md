---
description: "Add a three.ws agent to the current web project: a chat panel and a 3D avatar. Pass a name: /scaffold-agent MyAgent"
---

You are adding a three.ws agent to the user's web project. `$ARGUMENTS` is the agent name (default: `MyAgent`).

## Step 1 — Look at the project

Read `package.json` and find the framework and the browser entry file. The SDK runs in the browser and needs a bundler such as Vite or Next.js. If there is no `package.json`, use the plain HTML version in step 3.

## Step 2 — Install

Run `npm install @three-ws/sdk`, or the same with yarn or pnpm if the project has that lockfile.

## Step 3 — Create the agent

Create `src/agent.js` (or `.ts`), with the user's agent name:

```js
import { AgentKit } from '@three-ws/sdk';
import '@three-ws/sdk/styles';

export const agent = new AgentKit({
  name: '<AgentName>',
  description: 'A three.ws AI agent',
  endpoint: window.location.origin,
  onMessage: async (text) => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) throw new Error(`Chat failed: ${res.status}`);
    return (await res.json()).reply;
  },
});

agent.mount(document.body);
```

Import it from the entry file, in the browser only. In Next.js, import it inside `useEffect` in a client component.

If the project has no `/api/chat` route, ask which model provider they use and create one on the server that takes `{ text }` and returns `{ reply }`. Model keys stay on the server and never go in browser code.

To add a 3D avatar, or for a plain HTML page, use the web component:

```html
<agent-3d chat body="https://three.ws/avatars/default.glb" instructions="You are <AgentName>." width="100%" height="460px"></agent-3d>
<script type="module" src="https://three.ws/dist-lib/agent-3d.js"></script>
```

## Step 4 — Check and report

Start the project's dev server and confirm the page loads without errors. Tell the user which files you changed and which environment variables the chat route needs.
