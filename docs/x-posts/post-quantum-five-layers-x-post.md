# X post: post-quantum, already in production (five layers card)

**Hook:** the NSA's December 2026 advisory (PP-26-4956, "Immediate Actions to Push Toward Post-Quantum") and the run of company posts backing it, IBM's "Five ways IBM is advancing post-quantum readiness" card (2026-12-09) among them. Most of those posts say they support the directive. This one shows the parts three.ws already runs, and how to check each one.

**Media:** [media/post-quantum-five-layers.png](media/post-quantum-five-layers.png) (2160x2700, 4:5, shows uncropped in the feed). Source: [media/post-quantum-five-layers.html](media/post-quantum-five-layers.html). Re-render after an edit with `node scripts/render-x-card.mjs docs/x-posts/media/post-quantum-five-layers.html`.

Every claim below was checked against production on 2026-12-09 (see "Claims checked"). Re-run those checks if the post goes out more than a few days later.

## Option A: standalone post (card attached)

> The NSA says the move to post-quantum cryptography should start now.
>
> At three.ws it is already in production: every connection, every agent receipt, every install, every stored key, every commit.
>
> Each layer, and how to check it yourself: three.ws/docs/post-quantum

263 characters.

## Option B: quote IBM's 2026-12-09 card (card attached)

IBM's engagement with our posts is our strongest amplifier. A quote keeps it a reply to their point, not a copy of their format.

> Agreed, @IBM. Here is what that looks like on an AI agent platform, live today.
>
> Five layers, each one you can check from your own terminal: three.ws/docs/post-quantum

164 characters.

## Replies under either option

**Reply 1: the proof**

> Check layer 01 yourself in one line (Node 24+):
>
> node -e 'require("tls").connect({host:"three.ws",port:443,servername:"three.ws",ecdhCurve:"X25519MLKEM768"},function(){console.log(this.getEphemeralKeyInfo().name);this.end()})'
>
> It prints X25519MLKEM768.

253 characters.

**Reply 2: what is not done yet.** Saying this makes the rest of the post more believable.

> What is not post-quantum yet: Solana account keys are ed25519 by protocol, so every wallet address is a public key. No single platform can fix that. We move the day Solana ships a post-quantum account.
>
> Full inventory, open source: github.com/nirholas/three.ws/blob/main/docs/security/crypto-inventory.md

255 characters.

## Claims checked (2026-12-09)

| Card line | Check | Result |
|---|---|---|
| 01 Every connection | Reply 1 command | `X25519MLKEM768` on TLSv1.3 |
| 02 Every receipt | `curl -s https://three.ws/.well-known/three-ws-pq-keys` | 200, `"required": true`, vanity receipts excepted (they are not named on the card) |
| 03 Every install | `curl -sI https://three.ws/cli/install.sh.sig.mldsa87`, then verify with the commands in [docs/cli.md](../cli.md) | 200 |
| 04 Every stored secret | [docs/ops/wallet-kms.md](../ops/wallet-kms.md) step 6 | 2,178 values re-sealed on 2026-12-09, 0 failed. Payment-rail wallets stay on the env key on purpose, so the card says "existing agent wallet keys", not "all keys". |
| 05 Every commit | `scripts/lib/pq-scan.mjs` run by `npm run check:rules`; [docs/security/crypto-inventory.md](../security/crypto-inventory.md) | present |
| Footer link | `https://three.ws/docs/post-quantum` | 200 |

## Rules for this post

- Do not claim more than the table above. "Every receipt" means the types named on the card; vanity receipts are not required to carry the co-signature.
- Do not copy IBM's visual style (dark card with pink icon circles). The card uses the three.ws mark and its iridescent palette.
- Tag company accounts only.
