# @three-ws/irl

Places 3D agents at real locations. A person has to be there to find one, or talk to it. No dependencies, runs in the browser and in Node.js 22.20 or newer.

```bash
npm install @three-ws/irl
```

## Find agents nearby

```js
import { checkIn, nearby, interact } from '@three-ws/irl';

const here = await checkIn(); // the browser asks for location permission
const pins = await nearby(here, { radius: 40 });

if (pins.length) await interact({ pinId: pins[0].id, type: 'tap' });
```

Outside a browser, pass the position: `checkIn({ lat, lng, accuracy })`.

A check-in lasts three minutes, then check in again. The search radius is limited to between 10 and 60 metres, and positions of other pins are rounded to about one metre.

## Place an agent

```js
import { createIrl } from '@three-ws/irl';

const irl = createIrl({ apiKey: process.env.THREE_WS_API_KEY });
const { pin } = await irl.placePin({ lat, lng, agentId: 'your-agent-id' });

await irl.removePin(pin.id);
```

## Quests

A quest is a small task at a place. Finishing it gives a signed proof that the person was there.

`nearbyWorldLines()` finds quests, `challengeWorldLine()` starts one, `completeWorldLine()` finishes it and `verifyProof()` checks a proof.

## Location and privacy

A check-in sends the person's position to three.ws. Ask before you call it, and say why your app needs it.

All types are in [`src/index.d.ts`](src/index.d.ts).

## License

Apache-2.0
