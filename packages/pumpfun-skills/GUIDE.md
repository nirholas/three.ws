# @three-ws/pumpfun-skills

Builds pump.fun transactions for your app or agent. It returns unsigned or partly signed transactions. Your wallet signs and sends them, so this package never holds your key.

```bash
npm install @three-ws/pumpfun-skills
```

```js
import { swap, NATIVE_MINT } from '@three-ws/pumpfun-skills';

const { transaction } = await swap({
  inputMint: NATIVE_MINT,
  outputMint: mint,        // the coin you want
  amount: '10000000',      // 0.01 SOL, in lamports
  user: walletAddress,
});
// transaction is base64. Sign it with the user's wallet, then send it.
```

## Functions

| Function | What it does |
|---|---|
| `createCoin` | Builds a new coin |
| `swap` | Builds a buy or sell |
| `collectFees` | Builds a creator-fee claim |
| `sharingConfig` | Splits creator fees between up to 10 addresses |
| `coinFees` | Reads where a coin's creator fees go |
| `createMpl404Plan`, `isMpl404Compatible` | Plans a Metaplex hybrid token |

Use `createPumpfunSkills(options)` to set your own endpoints, headers or `fetch`. Types are in `src/index.d.ts`.

These transactions spend real SOL and cannot be undone. A new coin's name, symbol and supply are permanent. Show the user what they are signing.

## License

Apache-2.0
