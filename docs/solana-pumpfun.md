# Pump.fun integration for Solana agents

Pump.fun is a Solana token launchpad, and three.ws agents can watch it live: an agent avatar reacts (speaks, gestures, emotes) as launches, claims and token graduations happen, and the same activity shows on the agent's reputation page. If you just want to see it, add the `pumpfun-feed` widget to an agent in [Studio](https://three.ws/studio).

This is a feature description, not trading advice. Most pump.fun coins lose their value, and trading them can lose all your money. The watch skills only read and react; they never sign a transaction.

GitHub social-fee claims are classified by evidence. A real withdrawal alone
does not prove that a GitHub user created or endorses the coin. Only verified
repository-owner or creator-wallet relationships receive a positive
`first_claim` reputation signal; mismatched, unverified and pooled events remain
visible without increasing trust. Pooled withdrawals select no primary CA.

---

## Endpoints

| Endpoint | What it returns |
|---|---|
| `GET /api/agents/pumpfun-feed` | Live event stream (SSE), public, no sign-in. Each connection lasts 90 seconds and the browser reconnects. Filters: `kind`, `mint`, `minTier`, `mcMin`, `mcMax`, `minBuy`, `whale`. |
| `GET /api/agents/pumpfun?op=claims\|graduations\|token\|creator` | Recent claims, recent graduations, one token (`mint`) or one creator (`wallet`). Needs a session, or a bearer with the `mcp` or `profile` scope. |

The second endpoint answers with empty data when its claims source is not running. An unknown `op`, or `op=token` without `mint` / `op=creator` without `wallet`, is `400 validation_error`.

---

## Skills

Every fetch is bounded (8 s by default), so a stalled feed fails the skill instead of leaving the chat mid-reply.

| Skill | MCP-exposed | Effect |
|---|---|---|
| `pumpfun-recent-claims` | yes | Returns latest N enriched claims |
| `pumpfun-token-intel` | yes | Returns full intel for a mint |
| `pumpfun-watch-start` | no (browser only) | Opens SSE; emits `speak`/`emote`/`gesture` per event |
| `pumpfun-watch-stop` | no | Closes the stream |

### Reaction map (watch-start)

Each event is first distilled into a signal envelope (tier, market-cap multiple, dev track record, GitHub legitimacy, whale status), then mapped to a prioritized variant with an emote trigger, a gesture clip, and a spoken line. Representative variants:

| Variant | Trigger | Empathy Layer emote | Gesture | Speech sentiment |
|---|---|---|---|---|
| `graduation_standard` | any graduation | `celebration` 0.9 (up to 1.0 for moonshots) | celebrate clip | +0.7 to +0.95 |
| `claim_first_verified` | first claim, verified GitHub | `celebration` 1.0 | `thriller` (6s) | +0.85 |
| `claim_first_raw` | unverified first withdrawal | `curiosity` 0.65 | `look_around` (3s) | 0 |
| `claim_fake` | fake claim detected | `concern` 0.85 | `shake` (1.8s) | -0.6 |
| `claim_tier_mega` / `_influencer` | verified repeat claim by tier | `celebration` 0.7 / `curiosity` 0.55 | short taunt/reaction | +0.5 / +0.3 |

Whale-trade reactions (a trade of $1,000 or more) read the side from `is_buy` / `isBuy`, then fall back to `txType` or `type` equal to `buy`; an event carrying none of them is treated as a sell.

These are continuous-blend stimuli, not discrete states — they decay according to the per-second rates in [agent-system.md](agent-system.md#5-the-avatar-emotion-system-empathy-layer).

---

## Reputation signals

Pump.fun events whose wallet is linked to a three.ws agent become reputation signals. The agent's reputation response carries them as `pumpfun_signals: { count, weight, by_kind }`, and the agent passport card has a `pumpfun` block.

Default weights:

| Kind | Weight | Lane |
|---|---|---|
| `graduation` | +0.3 | graduations |
| `first_claim` | +0.2 | verified repository/creator-wallet claims only |
| `influencer` | +0.2 | claims |
| `whale_buy` | +0.1 | whales |
| `launch` | +0.05 | mints |
| `new_account` | -0.2 | claims |
| `fake_claim` | -0.6 | claims |

These are **off-chain** signals — flagged as such, not on-chain attestations. `verified=false` semantically. Weighting them into a final composite score is up to consumers; the endpoint exposes the raw aggregates.

---

## Widget

The `pumpfun-feed` widget renders a stack of cards (claim or graduation) as an absolutely-positioned overlay on top of the 3D viewer. With `autoNarrate: true`, the avatar narrates each event through the protocol bus. Cards link to trading terminals, and some of those links carry a referral code. Website and Telegram links on a graduation card come from the token's own metadata, so treat them as untrusted.

Studio config:

```js
{
  kind: 'all' | 'claims' | 'graduations',
  minTier: '' | 'notable' | 'influencer' | 'mega',
  autoNarrate: true,
  maxCards: 8,                 // 1..50
}
```

---

## Limits

- **On-chain signal attestations**: pump.fun signals are off-chain only. The platform's SPL Memo attestation layer exists (see [Solana reputation](https://three.ws/docs/solana-reputation)), but these signals are not written into it.

---

## Related

- [Solana agents](./solana.md): the identity NFTs these signals attach to
- [Agent Reputation on Solana](https://three.ws/docs/solana-reputation): how signals roll into the trust score
- [Mint mark ("3ws")](https://three.ws/docs/mint-mark): branding for coins launched through three.ws
