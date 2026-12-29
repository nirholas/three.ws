# The Oracle model, and how to run it yourself

The Oracle watches every pump.fun launch for its first ninety seconds and scores
it 0-100. This document is the whole machine: what it predicts, how it is fitted,
how its outcome labels are made, how a new version earns the right to
replace the live one, and how to download the weights and score launches on your
own hardware with no API key.

- **Live feed**: [/oracle](https://three.ws/oracle)
- **The model, rendered**: [/oracle-lab](https://three.ws/oracle-lab)
- **The model, raw**: [`/api/oracle/model`](https://three.ws/api/oracle/model)
- **npm**: `@three-ws/oracle-model`

---

## 1. What the score means

**The score line is not a percentage.** A score of 86 claims a 45% chance, not an
86% one, so do not read `score / 100` as a probability.

| Tier | Score | Claims | Observed on held-out data |
|---|---|---|---|
| Prime | 86+ | P(win) >= 45% | 37.0% (n=794) |
| Strong | 72+ | P(win) >= 25% | 22.2% (n=1,290) |
| Lean | 56+ | P(win) >= 12% | 11.2% (n=2,715) |
| Watch | 34+ | P(win) >= 5% | 7.6% (n=8,111) |
| Avoid | 0+ | below that | 0.8% (n=87,090) |

Those observed numbers are the holdout of the fit made on 2026-11-04: 100,000
launches the model had never seen. In that fit the top three tiers fall short of their claims. They are
recomputed on every refit and published live at
[`/api/oracle/model?view=card`](https://three.ws/api/oracle/model?view=card), so the table above
can go stale but the endpoint cannot.

### Three questions, not one

Version 3 fits three heads over one shared design matrix (figures from the 2026-08-28 fit):

| Head | Question | Base rate | Held-out AUC |
|---|---|---|---|
| `win` | Did it run, **and** is a first-sight holder still up? | 2.94% | 0.840 |
| `rug` | Is a first-sight holder down more than half? | 11.36% | 0.918 |
| `moon` | Did it run at all (graduated, or peaked 3x+)? | 9.51% | 0.892 |

The published score anchors on `win`.

A coin can spike 3x and still go to zero, so `moon` alone would count that as a
hit. `win` also asks whether a first-sight holder is still up.

### The number to watch: give-back risk

```
giveBackRisk = 1 - P(win) / P(moon)
```

Given this coin runs, how often does one like it hand the run straight back? A
launch with 80% upside and 90% give-back is not an opportunity, it is a trap, and
no single-headed score can tell the two apart. It is published on every verdict, so
the feed can be sorted by it.

---

## 2. How outcomes are labeled

A dollar threshold is a poor way to label a rug. A pump.fun bonding curve holding
no real reserves is worth a fixed amount of SOL. The launch parameters put 30
virtual SOL against 1,073,000,191 virtual tokens over a 1e9 supply:

```
30 * 1e9 / 1_073_000_191 = 27.958993 SOL
```

No coin on the curve can be worth less than that, so a rule such as "market cap
under $3,000" measures the price of SOL rather than the coin.

The labels use two ratios instead, both taken from the **same** market-cap
reading, so the SOL price cancels out of each:

```
retained      = last_market_cap_usd / ath_market_cap_usd
hold_multiple = ath_multiple * retained
```

`hold_multiple` is what a holder who bought at first sight and held would have.

```
moon = graduated OR ath_multiple >= 3
rug  = NOT graduated AND hold_multiple <= 0.5
win  = moon AND hold_multiple >= 1
```

Neither ratio can be moved by the price of SOL. A row with no `hold_multiple` at all cannot
answer the survival question, so it is neither a `win` nor a `rug` (it can
still be a `moon`); it is never read as a 100% drawdown and counted as a rug.

The rates stay close whether a coin is checked after an hour or after three days:

| Checked at | n | graduated | rug | win | moon |
|---|---|---|---|---|---|
| 60-90 min | 238,138 | 2.89% | 11.02% | 3.02% | 10.06% |
| 90-180 min | 1,215 | 2.39% | 10.45% | 2.55% | 9.22% |
| 6-24 h | 481 | 1.04% | 7.48% | 2.29% | 10.60% |
| 1-3 d | 9,228 | 1.28% | 9.27% | 1.34% | 7.49% |
| 3 d+ | 13,746 | 0.77% | 9.06% | 1.21% | 6.29% |

`label_version` marks which rule judged a row: `1` for an older USD-threshold
rule, `2` for the price-independent one. **The fitter trains on version 2 only.**

A coin that never moved and now sits at the empty curve is a **dud**, not a rug.
`at_floor` records that state exactly (the curve is within 2% of
`27.958993 SOL`) and is published separately rather than folded into the rug flag.

---

## 3. How the model is fitted

One bucketed logistic regression per head, over a shared one-hot design matrix.
Not a black box: **every weight is a per-bucket log-odds contribution published
with its sample size and the observed outcome rate behind it.**

Buckets rather than slopes, because several signals are genuinely non-monotone.
Mid-range snipe ratios and mid-range top-10 concentration both beat their own
extremes, and a linear term would fight the data at both ends. "Low
concentration" ninety seconds in usually means nobody bought.

```
score = anchors(sigmoid(intercept + sum of one bucket weight per feature))
```

### Thin buckets say less

After the fit, every weight is shrunk toward zero in proportion to the evidence
behind it: `w * n / (n + 200)`, where `n` is the number of rows in that bucket
(`fit.shrink_prior` in the model document). A bucket with 200 rows keeps half
its fitted weight, one with 2,000 keeps 91%, one with 34 keeps 15%. Without
this, a bucket with very few rows could reverse a verdict, because the
regression hands it whatever residual the correlated volume and buyer-count
features leave behind. The
shrinkage is applied before evaluation, never after, so the holdout numbers
describe the weights that actually ship.

### Features drop themselves

Any feature whose runner-up bucket holds fewer than 200 rows carries no fittable
information and is dropped, by name, into the report.

Deliberately **not** a share test. `smart_money_count` is non-zero on 0.3% of
launches, and those launches win 39% of the time against a 2.94% base. A rule
that dropped rare signals would throw away the strongest thing this dataset
knows.

Two features were dropped in the 2026-08-28 fit, `fresh_wallet_ratio` and
`bubblemap_connectivity`, and the reason is missing input data rather than a
property of the market. The
[live card](https://three.ws/api/oracle/model?view=card) lists the current set.

They are named on [/oracle-lab](https://three.ws/oracle-lab) and in the API response. **If their
data starts arriving, the next refit picks them up with no code change.**

A third, `coordination_score`, adds little: it computes as
`bundle_score * 0.6 + (bubblemap ?? 0) * 0.4`, and with bubblemap null it is a
scaled copy of `bundle_score`.

### Smart money is fitted, not assumed

The number of proven wallets that bought inside the observation window is a
fitted feature:

| Proven wallets in the window | n | win | rug | run |
|---|---|---|---|---|
| 0 | 296,111 | 2.85% | 11.38% | 9.29% |
| 1 | 347 | 25.65% | 2.59% | 95.39% |
| 2-3 | 351 | **54.99%** | **0.00%** | 98.86% |
| 4+ | 34 | 11.76% | 0.00% | 97.06% |

With two or three such wallets buying inside the observation window, 55% of 351 past
launches reached a survivable win and none were labelled rugs. Past results do not
predict new ones, and trading can lose all the money you put in.

When the active model carries a fitted `smart_money_count` feature, the expert
overlay's smart-money and creator-history terms **stand down automatically**.
The same evidence is never counted twice. What survives
in the overlay is only evidence the training set has no column for: whether the
proven wallets are already selling, whether any of them are tagged ruggers, and
the serial-rugger score ceiling (a product guarantee, not a probability estimate:
a dev with a graveyard behind them can never present as Strong).

---

## 4. How a new model earns the right to ship

A refit runs every six hours. It loads the labeled set, fits
three heads with a time-split holdout, and then has to get past a gate that can
say no.

| Check | Requirement |
|---|---|
| `fit_complete` | every epoch ran; a deadline-truncated fit is under-trained, not wrong, and must not quietly ship |
| `absolute_auc` | scoring head AUC >= 0.70, incumbent or not |
| `tier_honesty` | every populated band still earns at least 70% of the probability it claims |
| `feature_set` | did not lose more than 3 features (that is a broken signal source, not learning) |
| `auc_gain` | beats the incumbent by >= 0.004 AUC, which is more than SGD ordering noise |
| `no_regression_*` | no other head fell by more than 0.01 |

The gain bar is not zero on purpose. Two fits on nearly the same data differ by a
few thousandths of AUC from shuffle ordering alone, and promoting on that noise
would rewrite the live model every six hours, making every published score a
moving target and every track record unreproducible.

Every candidate is stored either way, **including the refused ones, with the
reason**.

```
GET /api/oracle/model?view=registry
```

Every stored verdict records `model_version_id`, so any score on the platform can
be traced to the exact weights that produced it and recomputed offline.

---

## 5. Run it yourself

```bash
npm install @three-ws/oracle-model
```

```js
import { OracleModel } from '@three-ws/oracle-model';

const oracle = await OracleModel.fetch();   // one request, about 20 KB

const v = oracle.score({
  organic_score: 0.82,
  unique_buyers: 41,
  buy_volume_sol: 26,
  snipe_ratio: 0.12,
  smart_money_count: 2,
  dev_sold: false,
  creator_launches: 3,
  creator_wins: 1,
});

console.log(v.score, v.tierLabel);   // for example 83 Strong; it changes with each refit
console.log(v.upside, v.giveBackRisk, v.rugRisk);
```

After `fetch()` there is no network. No key, no rate limit, no telemetry. Every
signal is optional: a missing one lands in the model's fitted `null` bucket,
which carries real information (a coin nobody has sold yet is telling you
something) rather than being treated as zero.

### Show the arithmetic

```js
const { math } = oracle.explain(signals);

math.formula        // 'p = 1 / (1 + exp(-(intercept + sum(term log_odds))))'
math.intercept      // for example -4.2202
math.terms          // one row per bucket, with its sample count
math.total_log_odds // add the column up by hand; you will land here
```

### Check our work

```js
const report = oracle.verify([
  { signals: { /* ... */ }, outcome: true },
  { signals: { /* ... */ }, outcome: false },
]);

report.auc          // ranking quality on YOUR data
report.brier        // calibration error
report.reliability  // does a claim of 25% happen 25% of the time?
```

If our published numbers do not survive contact with an independent sample, this
is how you find out, and we would rather you could.

### Watch it change its mind

```js
// docFromRegistry is your own loader for a model document you saved earlier
const older = new OracleModel(docFromRegistry(42));
const newer = new OracleModel(docFromRegistry(43));

older.diff(newer).moves.slice(0, 5);
// [{ key: 'snipe_ratio/0.3-0.7', from: 0.41, to: 0.58, delta: 0.17, samples: 8102 }, ...]
```

The same diff is available server-side at
`/api/oracle/model?view=diff&from=42&to=43`.

---

## 6. API reference

### `GET /api/oracle/model`

The active model in full: card, weights, holdout, provenance.

| Query | Effect |
|---|---|
| `view=card` | just the summary: what it predicts, how well, how old, what it dropped |
| `view=registry` | every version, promoted or refused, with the decision |
| `view=diff&from=&to=` | every bucket weight that moved between two versions |
| `network=` | `mainnet` (default) or `devnet` |

Public, no auth, cached 60s at the client and 300s at the edge.

### The verdict object

The API's verdict carries every field below. `score()` in the npm package returns
the same scores, with `why` in place of `reasons` and without `survival`,
`badges` and `predicts`.

| Field | Meaning |
|---|---|
| `score` | 0-100, anchored on P(win). Not a percentage. |
| `tier` / `tierLabel` | `avoid` \| `watch` \| `lean` \| `strong` \| `prime` |
| `probabilities` | raw `win`, `rug`, `moon` |
| `upside` | P(runs), 0-100 |
| `rugRisk` | P(holder down more than half), 0-100 |
| `giveBackRisk` | P(hands the run back \| it runs), 0-100 |
| `survival` | `100 - rugRisk` |
| `confidence` | share of the model's signals actually supplied |
| `reasons` | strongest evidence first, each with its bucket rate and sample count |
| `badges` | `smart-money`, `structure-flag`, `pedigree-flag`, `rug-risk`, `give-back`, `thin-data`, `momentum`, `news` |
| `predicts` | what the score claims, in words |
| `model` | version, fit time, training rows, scoring head |

---

## See also

- [Oracle: the conviction engine, end to end](https://three.ws/docs/oracle)
- [Coin Intelligence](https://three.ws/coin-intel), the observation pipeline that produces the signals
- [Oracle Lab](https://three.ws/oracle-lab), all of the above rendered
