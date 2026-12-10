# @three-ws/oracle-model

@three-ws/oracle-model is a zero-dependency JavaScript library that scores new token launches locally with the same published model the three.ws Oracle uses, with no API key and no network after one download.

**The three.ws Oracle, running on your machine, with the real weights.**

The Oracle watches every pump.fun launch for its first ninety seconds and scores
it. This package is that scorer. Not a client for a scoring API: the actual
model, downloaded once and evaluated locally.

```bash
npm install @three-ws/oracle-model
```

```js
import { OracleModel } from '@three-ws/oracle-model';

const oracle = await OracleModel.fetch();      // one request, about 20KB

const verdict = oracle.score({
  organic_score: 0.82,
  unique_buyers: 41,
  buy_volume_sol: 26,
  snipe_ratio: 0.12,
  smart_money_count: 2,
  dev_sold: false,
  creator_launches: 3,
  creator_wins: 1,
});

verdict.score          // 83
verdict.tier           // 'strong'
verdict.upside         // 93  chance it runs
verdict.rugRisk        //  5  chance a first-sight holder ends down 50%+
verdict.giveBackRisk   // 57  chance it runs and hands it straight back
```

The output above is from the model fitted 2026-11-04, the live one when this
README was last checked. The model refits (see "Watch it learn"), so run the
snippet to see the current values.

Requires Node 22.20+ (or 24.5+), as set by `engines` in `package.json`. The code
itself uses only `fetch` and plain arithmetic.

After `fetch()` there is no network. No API key, no rate limit, no per-call
billing, no telemetry. Score a million launches in a loop if you want.

## Why publish the weights

Most prediction products publish a number and ask to be believed. The model here
is a lookup table of bucket weights, so publishing it costs nothing and changes
what kind of claim we are making: every score three.ws has ever shown can be
reproduced offline, by anyone, forever.

That cuts both ways on purpose. `verify()` lets you re-measure the model against
outcomes **you** collected. If our published numbers do not survive contact with
an independent sample, you will find out from us.

## What the score means

The score line is **not a percentage**. A score of 86 claims a 45% chance, not
an 86% one.

| Tier | Score | Claims | Held out (n=100,000) |
|---|---|---|---|
| Prime | 86+ | P(win) >= 45% | 37.0% observed, n=794 |
| Strong | 72+ | P(win) >= 25% | 22.2% observed, n=1,290 |
| Lean | 56+ | P(win) >= 12% | 11.2% observed, n=2,715 |
| Watch | 34+ | P(win) >= 5% | 7.6% observed, n=8,111 |
| Avoid | 0+ | below that | 0.8% observed, n=87,090 |

The held-out column is the model fitted 2026-11-04. In that fit the upper tiers
observed below what they claim (Prime claims 45% and observed 37.0%), and
`performance().reliability` and `verify()` report exactly that, so you can
measure it yourself rather than take this table's word.

Use `probabilityFromScore()` and `scoreFromProbability()` to convert. The
`performance()` method returns the live table, so the numbers above can never go
stale relative to the model you actually loaded.

### Three questions, not one

The model has three heads, fitted together on one design matrix:

| Head | Question | Base rate | Held-out AUC |
|---|---|---|---|
| `win` | Did it run **and** is a first-sight holder still up? | 2.21% | 0.882 |
| `rug` | Is a first-sight holder down more than half? | 5.28% | 0.941 |
| `moon` | Did it run at all (graduated, or peaked 3x+)? | 7.73% | 0.931 |

The published score anchors on `win`. That is deliberate, and it is the whole
reason this version exists: ranking on `moon` alone means a coin that spikes 3x
and goes to zero counts as a hit, which is how a prediction engine ends up
confidently recommending a chart that is a cliff.

**`giveBackRisk` is the number to watch.** It is `1 - P(win) / P(moon)`: given
this coin runs, how often does one like it hand the run straight back? A launch
with 80% upside and 90% give-back is not an opportunity, it is a trap, and no
single-headed score can tell you the difference.

## Every score shows its work

```js
const { math } = oracle.explain(signals);

math.formula          // 'p = 1 / (1 + exp(-(intercept + sum(term log_odds))))'
math.intercept        // -4.2202
math.terms            // one row per bucket, with its sample count
math.total_log_odds   // add the column up; you will land here
math.probability      // sigmoid of that
```

There is no hidden layer and nothing to trust. Every term is a bucket the model
was fitted on, published with the number of labeled launches behind it and what
actually happened to them:

```js
oracle.score(signals).why.find((w) => w.feature === 'smart_money_count');
// {
//   feature: 'smart_money_count', label: 'proven wallets in the book',
//   bucket: '2-4', weight: -0.2316, samples: 79,
//   observed: { rug: 0, win: 0.1519, moon: 1 }
// }
```

79 launches had 2 or 3 proven wallets buy inside the window. All 79 ran, but only
15.2% ran and held, and none rugged. That is the claim, and the count is right
beside it. (Fields `pillar` and `value` are also present. The numbers are from the
model fitted 2026-11-04 and change when the model refits.)

## Check our work

```js
const report = oracle.verify([
  { signals: {/* ... */}, outcome: true  },
  { signals: {/* ... */}, outcome: false },
]);

report.auc          // ranking quality on YOUR data
report.brier        // calibration error
report.reliability  // does a claim of 25% happen 25% of the time?
```

## Watch it learn

The model refits every six hours against fresh outcomes and only replaces the
live one if it beats it on held-out ranking. Every version, promoted or refused,
is public with the reason.

```js
const registry = await fetch('https://three.ws/api/oracle/model?view=registry')
  .then((r) => r.json());

registry.versions[0];
// { id, status, decision, fitted_at, training_rows, promoted_at, holdout_auc: { win, rug, moon } }
```

`status` and `decision` say whether a refit was promoted or refused and why.
To see what moved between two model documents you hold, save one and diff it
against the live one:

```js
import { readFile, writeFile } from 'node:fs/promises';

const live = await OracleModel.fetch();
await writeFile('oracle-pinned.json', JSON.stringify(live.document));   // pin today's model

// later, after a refit:
const pinned = new OracleModel(JSON.parse(await readFile('oracle-pinned.json', 'utf8')));
const latest = await OracleModel.fetch();

pinned.diff(latest).moves.slice(0, 5);
// [{ key: 'snipe_ratio/0.3-0.7', kind: 'moved', from: 0.41, to: 0.58, delta: 0.17, samples: 8102 }, ...]
```

The API can also do the comparison server side:
`GET /api/oracle/model?view=diff&from=<id>&to=<id>` with two ids from the registry.

That is a machine changing its mind, in public, with the evidence attached.

## API

| Method | What it does |
|---|---|
| `OracleModel.fetch(opts?)` | Download the live model. One request. Options: `endpoint`, `network` (`mainnet` default, or `devnet`), `fetch`, `signal`. |
| `new OracleModel(doc)` | Build from a document you already have (pin a version). |
| `.score(signals)` | Verdict: score, tier, three probabilities, `why`. |
| `.explain(signals)` | The same, with the arithmetic shown term by term. |
| `.performance(head?)` | Held-out AUC, Brier, precision, reliability curve. |
| `.verify(samples, head?)` | Re-measure the model on your own labeled data. |
| `.diff(other, threshold?)` | Every bucket weight that moved between two versions. |
| `score(signals, opts?)` | Module-level shortcut: fetches the live model once, then scores. Hold an `OracleModel` instead if you score more than once. |
| `.rank(launches, opts?)` | Sort a list of launches by score, best first. |
| `.probabilityFromScore(s)` | Convert a 0-100 score to the probability it claims. |
| `.scoreFromProbability(p)` | The inverse. |
| `.tierFor(score)` | Which rung a score sits on. |

The package also exports `TIERS` (the tier boundaries) and `bucketLabel(feature, value)`
(the function that places a raw value in its fitted bucket), and ships TypeScript
types.

Every signal is optional. A missing one lands in the model's fitted `null`
bucket, which carries real information (a coin nobody has sold yet is telling you
something) rather than being silently treated as zero. `verdict.confidence`
reports how much you actually supplied.

### Signals

| Signal | Meaning |
|---|---|
| `organic_score` | 0-1, demand that does not look manufactured |
| `bundle_score` | 0-1, how bundled the opening buys were |
| `snipe_ratio` | 0-1, share of supply taken at open |
| `timing_entropy` | 0-1, how spread out the buys were in time |
| `concentration_top1` / `top5` / `top10` | 0-1, holder concentration |
| `unique_buyers` / `unique_sellers` | wallet counts in the window |
| `buy_volume_sol` / `sell_volume_sol` / `net_volume_sol` | SOL flow |
| `trade_count`, `buy_sell_ratio` | tape shape |
| `largest_buy_sol`, `avg_buy_sol`, `median_buy_sol` | buy size distribution |
| `dev_buy_sol`, `dev_sell_sol`, `dev_sold` | what the creator did |
| `mc_sol_first_seen` | market cap in SOL when first observed |
| `smart_money_count` | proven wallets that bought in the window |
| `creator_launches`, `creator_wins` | creator track record (or `creator_record`) |
| `category` | narrative bucket (`animal`, `news`, `tech`, ...) |

Two more (`fresh_wallet_ratio`, `bubblemap_connectivity`) are accepted and
currently ignored: they are null in the training corpus, so the fitter drops them
rather than pretend to have learned something. `oracle.droppedFeatures` names
them. If they start arriving, the next refit picks them up with no code change,
here or upstream.

The model fitted 2026-11-04 drops four: the two above plus `holder_gini` and
`seeded_share`. Read `oracle.droppedFeatures` for the current list.

## A note on how the labels are made

The outcome a model is trained on matters more than the model. Ours used to ask
whether a coin's market cap had fallen under a hardcoded $3,000.

A pump.fun bonding curve with no real reserves is worth exactly
`30 * 1e9 / 1073000191 = 27.958993 SOL`. So that test was asking whether SOL was
above roughly $107.30. Of 206,428 coins labeled "rugged", 206,419 were under
$3,000; of 25,180 labeled survivors, the cheapest was exactly $3,000. Identical
dead curves, sorted by a price feed.

The labels now use two ratios taken from the same market-cap reading, so the SOL
price cancels out of both:

```
retained      = last_market_cap / ath_market_cap
hold_multiple = ath_multiple * retained
```

`rug` is `hold_multiple <= 0.5`. `win` is a run with `hold_multiple >= 1`. At
the time of that change the real rug rate was 11.4%, not the 91% the old rule reported, and it holds within
two points whether a coin is checked at 60 minutes or three days old, which is
what a property of the coin is supposed to do.

## FAQ

### How do I score a launch locally without an API key?
Run `npm install @three-ws/oracle-model`, call `await OracleModel.fetch()` once, then `oracle.score(signals)` for each launch. Only `fetch()` touches the network (one request for the weights). Every score after that is local arithmetic with no key, rate limit or telemetry.

### Does it work offline?
Yes, after the model is loaded. Save `oracle.document` to a file, and later rebuild the model with `new OracleModel(JSON.parse(text))` without any request. That also pins a version, so you can reproduce a score exactly.

### What does the score mean? Is 86 an 86% chance?
No. The 0-100 score is not a percentage. It is anchored on the probability that a launch runs and a first-sight holder is still up: a score of 86 claims a 45% chance, and `probabilityFromScore()` converts any score to the probability it claims.

### What is giveBackRisk?
It is `1 - P(win) / P(moon)`: given that a launch runs, how often one like it hands the run straight back. A high `upside` with a high `giveBackRisk` is a launch that spikes and then collapses.

### Do I have to supply every signal?
No. Every signal is optional. A missing one is scored in the model's fitted `null` bucket, and `verdict.confidence` reports how much of the input you actually supplied.

### Can I check whether the model is accurate?
Yes. `oracle.performance()` returns the held-out AUC, Brier score and reliability curve that shipped with the weights. `oracle.verify(samples)` measures the model against labeled outcomes you collected yourself, where each sample is `{ signals, outcome }`.

### Why does OracleModel throw "this package needs a v3+ model"?
You passed a model document older than version 3, for example a saved copy of an early model. Fetch the live model with `OracleModel.fetch()`, or pass the `model` object from `GET /api/oracle/model`.

### Is this financial advice?
No. It is a statistical model that reports probabilities and shows the evidence behind them, and its held-out reliability table shows where it over- or under-claims. Use `verify()` on your own data before relying on it.

## Links

- **Oracle Lab** (weights, reliability curves, version diffs, live scorer): https://three.ws/oracle-lab
- **Model API**: https://three.ws/api/oracle/model
- **Docs**: https://three.ws/docs/oracle-model
- **Live feed**: https://three.ws/oracle

Apache-2.0
