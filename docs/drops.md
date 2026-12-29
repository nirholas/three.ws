# 3D Drops: generative collections of rigged characters

[three.ws/drops](https://three.ws/drops) is the collection launcher. You give it
a base style and a set of weighted trait layers; it rolls a supply-capped
collection where every item is a real, rigged, animation-ready 3D character, its
rarity is recomputable by anyone holding the spec, and its art is forged on
reveal instead of bulk-rendered up front.

Related surfaces: [Minted 3D Assets](minted.md) for one-off Metaplex Core mints,
[the Forge](https://three.ws/docs/forge) for the text-to-3D pipeline every reveal
runs on, and [the avatar gallery](https://three.ws/gallery) for individual avatars.

## The idea in one paragraph

A drop stores its **spec**, not its art. Every item's traits come from three
inputs and nothing else: the drop's `seed`, the item's `index`, and the trait
layers. That makes the whole supply a pure function, which buys two things. A
holder can recompute the entire collection from the published spec and check it
against what the site served them, so "nothing was changed after publishing" is a
checkable claim rather than a promise. It does not prove more than that: the
creator can choose the seed and sees the roll while the drop is still a draft, so
a collection could have been rolled several times before it was published. And the platform can
re-forge a lost model years later without ever having stored a per-item random
state.

## Launching a collection

Open [/drops](https://three.ws/drops), sign in, and press **Launch a
collection**. You supply:

- **Name and symbol.** The symbol is 2 to 10 letters or digits, shown on cards.
- **Supply.** 1 to 10,000. The roll is instant and free at any size, because no
  art is generated at this step.
- **Base style.** The look every item shares, for example
  `stylized matte-clay guardian creature, soft rim light, chunky proportions`.
- **Trait layers.** Each layer (Species, Outfit, Aura) has options with relative
  weights. The builder shows each option's resulting share as you type. An
  option can carry its own prompt fragment when the trait's display name is not
  what you want fed to the generator: the value `Bomber jacket` can generate
  from `wearing a worn leather bomber jacket`. A drop takes at most 12 layers
  and 64 options per layer.
- **Early window (optional).** `early_minutes`, 0 to 10080, default 15. It is how
  long after publishing reveals stay limited. Pass `0` to open reveals to
  everyone at once.

Submitting rolls the supply and lands you on the collection page. The drop
starts as a **draft**: its seed is withheld, so the provenance hash it publishes
is a commitment rather than a description. Pressing **Publish** freezes the spec
and reveals the seed. That is one-way, on purpose: after the seed is out,
editing the spec would invalidate every rarity claim the collection has already
made.

### From an agent or a script

```bash
curl -X POST https://three.ws/api/drops/create \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer <token with avatars:write>' \
  -d '{
    "name": "Clay Wardens",
    "symbol": "WARDEN",
    "style": "stylized matte-clay guardian creature, soft rim light",
    "supply": 250,
    "layers": [
      {"name": "Species", "options": [
        {"value": "Fox", "weight": 60},
        {"value": "Wolf", "weight": 30},
        {"value": "Dragon", "weight": 10}
      ]},
      {"name": "Outfit", "options": [
        {"value": "Bomber jacket", "weight": 50, "prompt": "wearing a worn leather bomber jacket"},
        {"value": "Lab coat", "weight": 50}
      ]},
      {"name": "Aura", "options": ["None", "Ember", "Frost"]}
    ]
  }'
```

A layer's options may be bare strings, in which case each weighs 1 and its value
doubles as its prompt fragment. Optional body fields are `description`,
`visibility` (`public` by default, or `unlisted` / `private`) and `seed`. The
`201` response wraps the collection in `drop`, which carries the `slug`, the
`provenance_hash`, and (for the creator) the `seed`.

## How rarity is computed

Rarity is scored from the **actual rolled distribution**, not from the declared
weights. Those two always diverge on a finite supply, and the honest number is
the one a holder can recount from the published items.

Each item's score is the sum over its traits of `supply / (how many items share
that trait value)`. A value held by 1 item in 1000 contributes 1000; one held by
half the supply contributes 2. Summing rather than multiplying keeps a single
ultra-rare trait from swamping every other signal in the collection.

Items are then ranked (ties broken by index, so the ordering is total and
reproducible) and bucketed into the same four tiers the rest of the platform
uses for cosmetics:

| Tier | Top percentile of the ranking |
|---|---|
| `legendary` | 1% |
| `epic` | 10% |
| `rare` | 35% |
| `common` | the rest |

## Reveal: art is forged per item

A freshly rolled item is **sealed**. Its traits are already public and its rank
is already fixed; only the art is unforged. Pressing **Reveal this item** on the
collection page (a draft must be published first, otherwise `409 not_published`)
composes the item's prompt (the base style, then each rolled trait's prompt
fragment in layer order, then the hints that keep the output riggable) and
submits it to [the Forge](https://three.ws/docs/forge). The page then polls until the GLB lands.

Publishing stamps `public_opens_at` as now plus `early_minutes`. Until that
instant a reveal from anyone but the creator can answer `402`. The collection page shows a
live countdown and opens to everyone when it ends. Drops published before the window existed
have no `public_opens_at` and stay open to all.

Ordering the fragments by layer is what holds a collection together visually: a
given trait always occupies the same position in the prompt, so the generator's
output stays coherent across the supply instead of drifting item to item.

Reveal states are `sealed`, `revealing`, `revealed`, and `failed`. A failed
reveal keeps its error and is retryable from the same button. Claiming an item
for reveal is a conditional database update, so a double-clicked button cannot
start two paid generation jobs for the same token, and a claim that never comes
back is released to `sealed` by the next poll once it is fifteen minutes old,
rather than needing a sweeper cron. The button reads **Retry reveal** after a
failure.

Because every item is generated as a full-body character in a neutral A-pose, it
inherits the platform's universal animation retarget: any revealed item drives
the pre-baked clip library, and can be exported as GLB, VRM 1.0, or USDZ.

## Verifying a roll

The **Verify this roll** button on every collection page calls:

```bash
# clay-wardens is an example slug; use the slug of a real collection
curl "https://three.ws/api/drops/verify?slug=clay-wardens&index=7"
```

A draft answers `409 not_revealed`, because its seed is not public yet. For a
published drop, the response re-derives the provenance hash from the stored spec and, when an
`index` is given, re-rolls that item through the same pure function a third
party would:

```json
{
  "slug": "clay-wardens",
  "seed": "ff65b26d-d3c5-4a1b-90ed-82c132b7bd7d",
  "supply": 120,
  "published_hash": "94c97a50...",
  "recomputed_hash": "94c97a50...",
  "hash_matches": true,
  "item": {
    "index": 7,
    "served_traits": [{"layer": "species", "value": "Dragon"}],
    "recomputed_traits": [{"layer": "species", "value": "Dragon"}],
    "traits_match": true
  }
}
```

You do not have to trust the endpoint. The hash is a sha256 over the canonical
JSON of `{version, seed, supply, style, layers}` with keys sorted recursively,
and each trait is a weighted pick against a deterministic draw in the range 0 to 1,
keyed by the seed, the item's index and the layer's key. `version` is 1. The draw
is the first output of a mulberry32 generator, seeded with the first output of
xmur3 over the string `<seed>#<index>::<layer key>`. Multiply it by the layer's
total weight, then subtract each option's weight in order; the option that takes
the result below 0 is the trait.

One consequence worth knowing: because each layer draws from its own stream
keyed by the layer's slug, adding a layer to a draft does not perturb the values
already rolled on the layers beside it, and reordering the layer array changes
nothing at all.

## Minting on Solana

A drop becomes a real on-chain collection in two steps, both on the collection
page under **Put on Solana** (creator only):

1. **Create the collection.** One Metaplex Core collection per drop, carrying the
   drop's `provenance_hash`, supply and (once the drop is live) its seed, so the
   commitment travels with the collection account. A drop has exactly one
   collection on exactly one network; a second call returns the first.
2. **Mint items into it.** Each revealed item becomes a Core asset in that
   collection, owned by the wallet you choose (default: your linked Solana
   wallet), with an enforced 5% Royalties plugin paid to you, the GLB as its
   `animation_url`, and its traits and rarity as attributes so marketplaces can
   filter the collection. Mint one item, or **Mint all revealed**, which works in
   bounded batches the page loops over until nothing is left.

The ownership model matches [Minted 3D Assets](minted.md): the holder owns the
asset, the three.ws collection authority pays the rent and stays the collection's
update authority. Every drop mint is also recorded as a launch row, so it
appears in `/minted` with its collection address in the provenance.

**Network.** Devnet is the default and free. Mainnet is a real, irreversible
on-chain write that spends SOL rent (roughly 0.003 SOL per item), so the page
puts it behind a toggle, shows the cost, and requires a confirmation checkbox,
and the API refuses a mainnet call without `confirm_mainnet: true`. Mainnet is
capped at 25 mints per account per day.

**Safe to retry.** Claims are atomic conditional updates. A double submit returns
the same mint and sends no second transaction; a transaction that definitely did
not land (rejected, reverted, or its blockhash expired) releases the claim so the
item can be minted again; a claim abandoned by a crashed process expires after
ten minutes. An unrevealed item cannot be minted.

Confirmation polls the signature status over HTTP and never opens a
websocket, so a dropped socket cannot make a landed mint look failed. When a
transaction was sent but is still undecided at the end of the confirm window,
the call answers `409 confirm_pending` with the signature and keeps the claim
held, because releasing it would let the next click mint the same item twice.
The claim frees itself after ten minutes, long after the blockhash is dead.

Item states: `sealed`, `revealed`, `minting`, `minted`, `failed`.

## API reference

All routes live under `/api/drops/`. Reads are public and rate-limited by IP;
writes need a session cookie or a bearer token with `avatars:write`.

| Method | Route | What it does |
|---|---|---|
| `GET` | `/api/drops/list?limit=&before=&mine=1` | Public collections, newest first. `mine=1` lists your own, drafts included. |
| `GET` | `/api/drops/get?slug=` | One collection with its stats, trait distribution, and first page of items. |
| `GET` | `/api/drops/items?slug=&limit=&offset=&tier=&status=&sort=` | Paginated items. `sort` is `rank` (default) or `index`. |
| `GET` | `/api/drops/verify?slug=&index=` | Recompute the provenance hash, and optionally one item's traits. |
| `POST` | `/api/drops/create` | Roll a new collection. Body as shown above. |
| `POST` | `/api/drops/publish` | Freeze a draft and publish its seed. Body `{slug}`. |
| `POST` | `/api/drops/reveal` | Start one item's generation. Body `{slug, index}`. `402` inside the early window. |
| `POST` | `/api/drops/mint-collection` | Create the drop's Core collection. Body `{slug, network?, confirm_mainnet?}`. Creator only. |
| `POST` | `/api/drops/mint` | Mint one item `{slug, index, owner_wallet?, network?, confirm_mainnet?}` or a batch `{slug, all: true, ...}`. Creator only. |
| `GET` | `/api/drops/mint?slug=&index=` | Collection address and counts, or one item's state (`sealed`, `revealed`, `minting`, `minted`, `failed`). |
| `GET` | `/api/drops/reveal?slug=&index=` | Poll an in-flight reveal. One upstream check per call. |

A deployment with no database answers `503 not_configured` on every route; the
rest of the platform is unaffected.

Note that `/drops/:slug` (a collection) and `/drop/:id` (the unrelated sealed
wallet gift claim page) are different surfaces. The routes are declared so they
can never shadow each other.
