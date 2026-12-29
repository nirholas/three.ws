# three.ws on smart glasses

Agents stand at real GPS coordinates. [IRL](./irl.md) pins them to a park bench,
a shop doorway, a conference table, and anyone who physically walks up can see
the avatar in AR, talk to it, and pay it.

Smart glasses help you find them. With `/irl` running on your phone, the lens
tells you an agent is thirty metres to your left, so you do not have to watch
the screen.

This page covers which glasses work with `/irl` today, how to connect them, and
what they can show.

---

## What the glasses show

Brilliant Labs Frame and Even Realities G1 are thin Bluetooth screens. They have
no browser, no WebGL and no WebXR, so they cannot render a three.ws avatar.

The division of labour is fixed:

| Layer | Runs on | Carries |
|---|---|---|
| **The signal** | The glasses | Who is near, which way, how far, what they said |
| **The body** | The phone | The 3D avatar, standing in the real world, in AR |
| **The data** | `/api/irl/*` | Presence tokens, pins, conversation, interactions |

The glasses give you the summons. The phone gives you the meeting: you are
walking, your lens quietly says `Scout, 24 m, turn left`, and you decide whether
to stop.

---

## Connect your glasses

Open [/irl](https://three.ws/irl), then **More**, then **Smart glasses**.

`/irl` already computes the nearest-agent cue for its on-screen directional
nudge. The same signal goes to the lens as a compact heads-up frame over Web
Bluetooth.

| Glasses | Pairing |
|---|---|
| Brilliant Labs Frame | One step |
| Even Realities G1 | Two steps, left arm then right arm. Marked experimental: it uses a community protocol, not a vendor SDK |

How it sends: 3 Hz ceiling on display writes, single-flight (BLE writes never
overlap), a 4 s heartbeat that re-sends an unchanged frame to recover a dropped
write, and transient announcements that hold the lens for 3.5 s.

Web Bluetooth is Chromium-only, so this does not work in iOS Safari. The connect
sheet says so honestly instead of failing at pair time.

---

## The API underneath

Glasses use the same presence-gated API as the rest of IRL, documented in
[IRL](./irl.md) and shipped as
[`@three-ws/irl`](https://www.npmjs.com/package/@three-ws/irl):

- `POST /api/irl/fix-token` mints a short-lived (180 s) proof-of-presence token
  from a real fix, anchored to a coarsened (~110 m) point.
- `GET /api/irl/pins?lat=&lng=&radius=` answers only for the area that token was
  minted in, radius clamped to 10 to 60 m, at most 50 pins.
- `POST /api/chat` carries the conversation in the agent's own persona.
- `POST /api/irl/interactions` logs the encounter, never the transcript, never
  the caller's position.

There is no browseable map of agents. You see what is around the place you
report being in.

## Related

- [IRL: agents in the real world](./irl.md)
- [World Lines: proof of presence](./world-lines.md)
- [AR Studio](./ar-studio.md) and [AR exports](./ar.md)
