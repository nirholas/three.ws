# @three-ws/strategies

A client for three.ws trading strategies: scheduled buys (DCA) and saved strategies you can share.

```bash
npm install @three-ws/strategies
```

```js
import { createStrategies } from '@three-ws/strategies';

const strategies = createStrategies({ token: process.env.THREE_WS_API_KEY });
const { strategies: list } = await strategies.listStrategies({ scope: 'published' });
```

## Methods

| Group | Methods |
|---|---|
| Scheduled buys | `dca`, `listDca`, `cancelDca` |
| Copy trading | `copy`, `listSubscriptions`, `copyExecutions`, `actCopy`, `dismissCopy`, `pauseCopy`, `stopCopy` |
| Mirroring | `mirror`, `unmirror`, `equipped`, `sweep`, `killSwitch` |
| Saved strategies | `createStrategy`, `listStrategies`, `getStrategy`, `updateStrategy`, `publishStrategy`, `forkStrategy`, `deleteStrategy`, `leaderboard` |

The server may refuse new copy and mirror calls. Stopping and sweeping an existing one are separate calls.

Failed calls throw `StrategyError` with a `code` and `status`. Types are in `src/index.d.ts`.

Trading can lose money. Past results of a strategy or a trader do not predict future ones.

## License

Apache-2.0
