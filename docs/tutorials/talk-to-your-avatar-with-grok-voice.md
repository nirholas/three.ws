# Talk to your avatar with Grok Voice

By the end of this tutorial you will be having a spoken conversation with a 3D avatar whose mouth moves with every word, talking over it when you want to, and then building a 3D scene around it just by saying what you want. It runs on Grok Voice, xAI's speech-to-speech model, with your own xAI key.

Most voice assistants are a chain: speech recognition turns your words into text, a chat model writes a reply, speech synthesis reads it out. Each hop adds a wait, typically a few seconds in total. Grok Voice replaces the chain with one live connection. Your microphone streams straight to the model and its spoken reply streams straight back, so the avatar starts answering about as fast as a person would, and stops when you interrupt.

**Time:** 10 minutes.
**Cost:** $0.08 per minute of conversation, billed by xAI to your own account (xAI's published price).

**Prerequisites**

- A three.ws account ([sign in](/login)).
- An xAI API key: [console.x.ai](https://console.x.ai), then API keys.
- A desktop browser (Chrome, Edge, Firefox or Safari) and a microphone. A headset works best: it keeps the avatar's voice out of your microphone.

---

## Step 1: Save your xAI key

Open [account settings](/dashboard/account), find **AI Provider Keys**, and paste your key into **Grok (xAI)**.

The key is stored encrypted on the three.ws server and never sent to your browser. When you start a conversation, the server uses it to ask xAI for a session secret that expires in five minutes, and only that secret reaches the page. Every minute you talk is billed to your xAI account, not to three.ws. You can remove the key from the same panel at any time.

The same key also powers Grok in three.ws chat, so you only save it once.

## Step 2: Start a conversation

Open [/voice/grok](/voice/grok).

1. **Pick an avatar** under **Avatar**. Avatars with a full face (ARKit or VRM blend shapes) show the clearest lip sync; others move their jaw. To come back to the same one later, the page keeps it in the address as `?avatar=...`.
2. **Choose a microphone mode:**
   - **Open mic** listens all the time and replies when you stop talking. Best with a headset.
   - **Push to talk** listens only while you hold the button or the space bar. Best on laptop speakers, where open mic could hear the avatar.
3. Press **Start conversation** and allow the microphone.
4. Say something: "Hi, what can you do?"

The avatar answers out loud and its mouth follows the reply as you hear it. The transcript on the right shows both sides.

**Interrupt it.** Start talking while it is answering. It stops mid-sentence, drops the rest of its reply, and listens. That is the biggest difference from a chain, where you wait for each answer to finish.

Press **End** when you are done. The session stops billing the moment it ends.

## Step 3: Read the latency panel

**Latency, measured** shows two numbers for every turn, from real timestamps:

| Number | What it measures |
| --- | --- |
| Response | From the moment you stop talking to the first sound of the reply |
| Mouth | From the first sound of the reply to the avatar's first mouth movement |

The mouth number stays small because three.ws delays the mouth by exactly the time your speakers take to play the sound (40 to 150 ms on wired output, around 300 ms on Bluetooth), so lips and voice line up for what you actually hear. For comparison, the standard chain on the same avatar measured a median of 4.6 seconds to first audio ([how it was measured](../voice-grok.md#latency-measured)).

## Step 4: Build a world by talking

Open [/voice/grok/world](/voice/grok/world). The avatar is the same; now Grok can also change the scene around it. Press **Start talking** and try:

- "Put a wooden table here." A real 3D model appears beside the avatar.
- "Put a lamp on it." It lands on the table top.
- "Make it night." The light changes over about a second.
- "Do a little dance."
- "Check the weather in Austin right now and light the scene to match." Grok looks it up first, then sets the light.

**What Grok is doing** lists every action as it happens: found, placed, moved, lit, with the credit for each model. Ready-made objects come from free CC0 catalogs and appear in a moment. Something the catalogs do not have ("make a glowing crystal dragon") is generated, which takes a minute or more, and the conversation keeps going while it is made.

You can also type in **Type instead of talking**. When you like the scene, **Share world** copies a link that opens it for anyone.

## Step 5: Record a clip to share

On the world page, press **Start talking** and then **Record 30 s**. The page records the stage with both voices for 30 seconds and downloads a WebM with a small three.ws watermark: one take, nothing to edit.

For a longer, narrated product demo built from a screen recording, see [Narrate a demo video with Grok](grok-demo-voiceover.md).

## Step 6: Put Grok Voice on your own avatar

On any page that embeds a three.ws agent, one attribute switches its microphone button to Grok Voice:

```html
<script type="module" src="https://three.ws/agent-3d/1.5.3/agent-3d.js"></script>
<agent-3d agent-id="YOUR_AGENT_ID" voice-provider="grok-realtime"></agent-3d>
```

The agent keeps its identity: when you own it, Grok speaks with its private persona; anyone else gets its public name and description. The conversation runs on the xAI key of the visitor who is signed in to three.ws, so on a public page, visitors without their own key get the standard voice chain on the same click instead. Two events tell your page what happened:

```js
const agent = document.querySelector('agent-3d');
agent.addEventListener('voice:latency', (e) => console.log(e.detail.kind, e.detail.ms));
agent.addEventListener('voice:error', (e) => console.warn(e.detail.code, e.detail.message));
```

The full attribute and event reference is in [the web component docs](../web-component.md).

---

## Troubleshooting

| What you see | What to do |
| --- | --- |
| A notice that Grok Voice is not enabled, and the page uses the standard voice chain | You are signed out, or no xAI key is saved. Sign in and add the key in step 1, then reload. The standard chain still works on the same avatar meanwhile. |
| The avatar keeps interrupting itself | Open mic is hearing your speakers. Use a headset or switch to **Push to talk**. |
| The microphone never starts | Allow microphone access for three.ws in the browser's site settings, then press **Start conversation** again. |
| The session ends with an error about your key | The saved key was revoked or is out of credit. Check it in the xAI console and save it again. |
| Lips look a beat off on Bluetooth | The page corrects for the latency your browser reports; some Bluetooth devices report it late. Wired output is exact. |

## Next

- [Grok Voice realtime](../voice-grok.md): how the session broker, lip sync and fallbacks work, with the LiveKit and Pipecat examples.
- [The world builder](../voice-grok-world.md): every tool Grok can call in the scene.
- [Narrate a demo video with Grok](grok-demo-voiceover.md): turn a screen recording into a narrated clip.
