# Fork a trade: the one-tap "do what they just did"

Fork is the action that turns three.ws's read-only trading intelligence into
something you can act on without leaving the page. Wherever the platform shows
you a coin, a **Fork** button opens the real pump.fun trade panel for that exact
mint, pre-filled with the size being forked. Your own wallet signs it, and nothing
is bought until you confirm.

A fork spends real money, and memecoin trading can lose all of it.

Surfaces: [/radar](https://three.ws/radar) · [/trades](https://three.ws/trades)
· [/smart-money](https://three.ws/smart-money) ·
[/ghost-copy](https://three.ws/ghost-copy)

## Why it exists

The platform already shows what other wallets are trading: the
[Coin Radar](https://three.ws/docs/radar) scores every launch in its first 90 seconds, the
[Smart Money Radar](https://three.ws/docs/smart-money) shows which tracked wallets are accumulating
right now, [Ghost-copy](https://three.ws/docs/ghost-copy) replays a leader's real record against
your budget, and the [Live Trade Feed](https://three.ws/docs/trading-surfaces) opens the full
deep-dive on any mint.

## Using it

**On a page.** Click **Fork** on a radar card, a smart-money card, the coin
deep-dive header on /trades, or a still-open position in a ghost-copy replay.
The trade panel opens on that mint. On ghost-copy it opens at the size your
ghost budget used, so the paper position and the real one match.

**From a link.** Any page that mounts Fork also honors a `?fork=` deep link:

```
https://three.ws/trades?fork=<mint>&fork_size=0.5
```

Landing on that URL opens the trade panel for `<mint>` pre-filled with 0.5 SOL.
The fork params are stripped from the address bar once honored, so a refresh
does not reopen a panel you dismissed. Everything else in the query string is
left alone, including `ref`.

**Share sheet.** The Fork buttons that carry a share icon (the coin deep-dive
header on /trades, the smart-money coin drawer) build that link for you and hand
it to the X / Farcaster / copy panel, with your referral code appended when you
are signed in.

## What Fork does not do

- **It does not take custody.** The transaction is built server-side (unsigned)
  and your browser wallet signs it. No key is delegated and no balance is held.
  The one exception is your choice: an older account whose
  agent has a wallet held by three.ws can pick that agent under **Pay with**, and
  three.ws then signs from the agent's wallet within its spend limits.
- **It does not skip the safety checks.** The panel runs the same firewall as
  every other trade surface: honeypot and sell-tax simulation, authority checks,
  liquidity floor, price impact. A coin that fails hard shows **Blocked:
  unsafe to buy** and the buy button stays disabled. A forked link cannot
  route around that.
- **It does not trust the link's numbers.** A `fork_size` arrives from whoever
  wrote the link, so it is clamped to a positive amount no larger than 10 SOL
  and rounded to the precision the panel quotes in. The size is a suggestion you
  can edit; the amount you sign is always the one on screen.
- **It is not advice.** A fork is a pre-filled intent, nothing more. The coin may
  be a rug; the wallet you are following may be wrong. The panel shows you the
  pedigree and the risk verdict it has, and then it is your signature.

## Related

- [Ghost-copy](https://three.ws/docs/ghost-copy): find out what a leader would have done to your
  budget before you fork anything.
- [Copy trading](https://three.ws/docs/copy-trading): follow a leader and get notified when they trade,
  so you can place the trade yourself.
- [The trading surfaces](https://three.ws/docs/trading-surfaces): where every fork button lives.
- [Smart Money Radar](https://three.ws/docs/smart-money): the wallet ledger behind the coin
  pedigree the panel shows you before you sign.
