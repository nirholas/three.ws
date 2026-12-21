# Custodial wallet keys under Cloud KMS

> **Down since the Google Cloud billing account closed (2026-12-10).** Production now runs on an Oracle server ([oracle-production.md](oracle-production.md)), Cloud KMS sealing went with the old account, and the sniper is not running. The server also has no metadata server, so `getRuntimeAccessToken` fails there and no `kms1:` row can be opened or written, even if the key returns, until secret-box is given an identity it can use off Google Cloud. The 2,178 values re-sealed on 2026-12-09 (step 6), and any an owner sealed since, are intact but cannot be opened, so those wallets cannot sign; their backup copies are sealed under the same key. Keys on `WALLET_ENCRYPTION_KEY` are unaffected. The `gcloud run` commands below apply to the old host. Keep the key and its project: deleting either makes those wallets unrecoverable.

Every custodial secret the platform holds goes through one primitive,
[api/_lib/secret-box.js](../../api/_lib/secret-box.js). Examples: agent wallets on every chain, master wallets, x402 ring and fresh wallets, vaults, IRL drops, signers, launch intents, MCP connection credentials, and home satellites.

With only `WALLET_ENCRYPTION_KEY`, whoever holds that env var and a copy of the database can decrypt every wallet offline, forever. A Cloud KMS key closes that: a secret sealed under it opens only through an IAM-checked, audit-logged call to a key that never leaves Google's HSMs.

It ships as an option first. With `WALLET_KMS_KEY` set and `WALLET_KMS_WRITES` left at its default (`opt-in`), every service can open KMS envelopes, but new secrets stay on the env key unless something asks for the HSM. Today that something is an agent owner: the **Key protection** tab in the agent wallet seals that agent's signing keys. The full switchover (`WALLET_KMS_WRITES=all`, then the re-seal tool for existing rows) comes later, once opt-in agents have run on it for a while.

## What it protects against, and what it does not

**Closed:**
- A leaked database dump, backup or replica. It holds only envelopes.
- A leaked env file, Cloud Run env export or `.env.local`. `WALLET_ENCRYPTION_KEY` opens nothing sealed under KMS.
- Both leaked together. Neither half can unwrap a data key; only an authenticated KMS call can.
- A row rewritten by someone with database write access to name a key they control. An envelope opens only when it names `WALLET_KMS_KEY` or a key listed in `WALLET_KMS_KEY_PREVIOUS`.
- Silent bulk theft. Every unwrap is an IAM-checked call recorded in Cloud Audit Logs (data-access logging for `cloudkms.googleapis.com`, enabled on project `aerial-vehicle-466722-p5`), and access ends the moment a binding is removed.

**Not closed, and what limits it:**
- **A compromised running service** (code execution inside the API or sniper) can still ask KMS to unwrap, because it is the identity KMS trusts, and nothing in the application stops it from signing whatever it likes. What KMS changes is the shape of that theft: the attacker has to keep the service compromised while unwrapping, every unwrap lands in the audit log, and removing the service account's binding ends it at once. Offline theft from a copied dump is no longer possible.
- **Abuse through product paths** (a hijacked session or agent driving the real endpoints) is bounded by the per-agent spend policy ([api/_lib/agent-spend-policy.js](../../api/_lib/agent-spend-policy.js)): at most 1 SOL per transaction and 5 SOL per day by default, reserved under a per-agent advisory lock. That policy runs inside the service, so it does not bound the compromised-service case above.
- **A GCP principal with decrypt rights on the key** (project owners included) can unwrap. Keep the key's IAM list to the identities below.
- **Everything not sealed yet.** The re-seal of 2026-12-09 (step 6) moved every existing agent wallet, master wallet and Home credential production can open under KMS. Still on the env key: the x402 ring and fresh wallets (see step 6 for why), the rows no production key opens, and every secret written after the re-seal while `WALLET_KMS_WRITES` stays `opt-in`. New wallets keep landing on the env key until step 5 runs.
- **Account takeover and phishing** of a user's own login are a separate problem. KMS protects keys at rest, not sessions.

`WALLET_ENCRYPTION_KEY` stays in the service env after the switch. It still opens rows written before the re-seal, and other secrets derive from it when their own variable is unset (`WALLET_CAPABILITY_SECRET`, `PERSONA_WALLET_SECRET`, `AGENT_MARKET_ESCROW_SECRET`), so treat it as sensitive.

## The key

    WALLET_KMS_KEY=projects/aerial-vehicle-466722-p5/locations/us-central1/keyRings/wallet-custody/cryptoKeys/secret-box

- HSM protection level. Symmetric encryption, automatic rotation every 90 days (next 2027-03-08).
- Destroy hold of 120 days, the maximum. A scheduled destroy of a version can be cancelled for four months before any wallet sealed under it is lost.
- Created 2026-12-08 in `aerial-vehicle-466722-p5`, the project production serves from. The first key (`projects/three-ws/.../secret-box`, created 2026-12-02) became unreachable on 2026-12-07 when project `three-ws` lost billing; keys cannot be exported. No secret-box record was ever sealed under it, so nothing was lost. The x402 backup copies and the unsold vanity inventory sealed under that project's other keys are still stranded. Recovery steps: [gcp-project-migration.md](gcp-project-migration.md#what-is-still-stranded-in-three-ws).
- Keep the key in the project whose billing production already depends on. A wallet sealed under a key in a project that loses billing cannot sign until billing returns, which is why the re-seal of existing rows (rollout step 6) stays owner-gated: it removes the last env-key copy of each secret.
- KMS data-access audit logs (`DATA_READ`, `DATA_WRITE` for `cloudkms.googleapis.com`) are on in `aerial-vehicle-466722-p5`, so every unwrap is recorded.

`roles/cloudkms.cryptoKeyEncrypterDecrypter` is granted to exactly these identities:

- `three-ws@aerial-vehicle-466722-p5.iam.gserviceaccount.com`: the production API `three-ws-api`.
- `agent-sniper-sa@aerial-vehicle-466722-p5.iam.gserviceaccount.com`: the sniper worker, which signs with agent wallets.
- `user:nich@sperax.io`: the operator running the re-seal and custody CLIs.

**Which identity calls KMS.** secret-box calls KMS as the service's runtime service account, read from the Cloud Run metadata server ([api/_lib/gcp-auth.js](../../api/_lib/gcp-auth.js) `getRuntimeAccessToken`), and never through `GCP_SERVICE_ACCOUNT_JSON`. `three-ws-api` carries that variable (the exported `vercel-inference@` key from secret `gcp-vercel-inference-sa-key`) and every other GCP client in the API uses it, so without this rule the API's wallet KMS calls would run as `vercel-inference@`, which holds no binding here, and every write and read would fail with a 403. Granting that account instead would put a long-lived key file in the env back in front of the wallets, which is the exact exposure this change removes. Operator CLIs are the one exception: they call as the operator's gcloud login.

[scripts/gcp/wallet-kms-setup.sh](../../scripts/gcp/wallet-kms-setup.sh) creates the keyring, the key, these bindings and the KMS data-access audit logs. It is idempotent; re-run it with the new service account added whenever another service starts reading wallet secrets.

Two Cloud Run jobs also carry `WALLET_ENCRYPTION_KEY` and need nothing:
- `vanity-grinder` seals inventory under its own vanity KMS key ([api/_lib/vanity-vault.js](../../api/_lib/vanity-vault.js)).
- `three-ws-x-partners` inherited the variable with a copied env and never opens a wallet secret.

## How it works

`encryptSecret` writes `kms1:` + base64 JSON `{v, k, dek, iv, ct}`:
- A fresh random 256-bit data key encrypts the secret with AES-256-GCM.
- Cloud KMS wraps that data key.
- `k` names the KMS key.

The envelope format is the one [api/_lib/kms-envelope.js](../../api/_lib/kms-envelope.js) already uses for the x402 wallet backups and the vanity vault.

`decryptSecret` reads either format. `kms1:` rows go to KMS. `v2:` and legacy rows go to the env key, so nothing written earlier breaks.

**Failure behavior:**
- A write with `WALLET_KMS_KEY` set fails closed when KMS is unreachable. It never falls back to the env key.
- A read during a KMS outage throws `SecretBoxKmsError` with `retryable: true`. Its `status` is always 503, so an endpoint that lets it bubble answers 503 rather than echoing KMS's own 403 or 400 to the caller; KMS's answer is kept in `kmsStatus`. The message says the stored secret is intact.
- Three codes are permanent (`retryable: false`), because retrying the same call cannot succeed:
  - `secret_box_kms_key_not_allowed`: the row names a key that is in neither variable. The custody audit counts it per row.
  - `secret_box_kms_not_configured`: the row is a KMS envelope and this process has no KMS key at all. The custody audit aborts on it, so a shell without `WALLET_KMS_KEY` never reports every wallet as lost.
  - `secret_box_kms_misconfigured`: `WALLET_KMS_KEY` is not a full key resource name.
- A malformed `kms1:` row is reported as unopenable, not as an outage, so it cannot abort a re-seal.
- That error is excluded from every path that treats an undecryptable secret as lost:
  - the re-key self-heal in `agent-pumpfun.js`
  - the custody audit in `custodial-key-health.js`, which aborts the run instead of counting rows
  - the treasury sweep-back, which reports `secret_kms_unavailable`, not `secret_undecryptable`, and the self-heal alert, which counts those wallets apart from failed sends and lost keys
  - the stale launch-wallet re-key (`scripts/rekey-stale-launch-wallets.mjs`), which never replaces a wallet it could not open because of KMS
  - Robinhood connections (503 `credentials_temporarily_unavailable`, not "paste your key again") and home satellites (503, not "not paired")

  An outage therefore never makes the platform abandon a wallet.
- Unwrapped data keys are cached in memory for 10 minutes (1024 entries, expired entries swept on every lookup), so a signing burst costs one KMS call per wallet, and hot wallets keep signing through a short KMS blip. Concurrent opens of the same envelope share one unwrap.

**The write-key binding.** The database records which key it is written under (`app_settings.secret_box_write_key`). In `opt-in` mode the binding stays on the env key, including for the owner-sealed writes, so a process without `WALLET_KMS_KEY` keeps writing normally. Under `WALLET_KMS_WRITES=all` the first write moves the binding to the KMS key; from then on a process configured with only the env key is refused with `secret_box_key_mismatch` instead of writing weaker records. That is why every writer needs `WALLET_KMS_KEY` before any service gets `all`.

## Write modes

`WALLET_KMS_WRITES` decides which new writes `WALLET_KMS_KEY` seals. Any value other than the two below is refused as `secret_box_kms_misconfigured`.

- **`opt-in` (default, also when unset).** New writes use the env key. A caller that passes `encryptSecret(plaintext, { seal: 'kms' })` gets a KMS envelope. A sealed request on a process with no `WALLET_KMS_KEY` throws `secret_box_kms_not_configured` and never downgrades to the env key.
- **`all`.** Every new write is sealed under KMS, and the binding moves as described above. This is the full switchover.

**Per-agent opt-in.** [api/_lib/agent-key-seal.js](../../api/_lib/agent-key-seal.js) seals every key an agent signs with: its Solana wallet, its EVM wallet, its Hyperliquid API wallet and its delegated session key. For each key it:
- opens it and checks it still derives the address stored beside it (a key with no stored address is refused, not sealed blind)
- seals it under KMS and opens the result again through KMS
- writes it back with a compare-and-swap, so a key that changed meanwhile is reported as `key_changed`, not overwritten

Nothing is written unless every key verifies first, and a rerun on a sealed agent calls KMS for nothing.

Once an agent has any sealed key, `sealOptsFor(meta)` marks it, and every writer that replaces a key for that agent passes the result to `encryptSecret`:
- a vanity upgrade or import
- the rotate-after-export flow
- a custody transfer to a marketplace buyer
- a lazy re-provision
- an on-chain deploy
- a Hyperliquid relink
- a new session grant

The mark is derived from the stored ciphertexts, not a meta flag, so a meta write cannot clear it. The product has no unseal path; an operator can still roll a row back with the re-seal tool.

**Owner surface.** `GET /api/agents/:id/solana/key-protection` lists each key as `server` or `hsm`, plus `available` (whether this service has `WALLET_KMS_KEY`) and `mode`. `POST` seals behind CSRF and writes a `custody.keys_sealed` audit entry. Its errors:
- `503 key_service_unavailable`: KMS did not answer or rate-limited. Retry.
- `503 key_sealing_unavailable`: no key, or KMS answered 4xx (a missing grant or a wrong key name). Waiting will not fix it.
- `409 key_address_mismatch` or `409 key_changed`

The wallet hub tab ([src/agent-wallet-hub/tabs/keyseal.js](../../src/agent-wallet-hub/tabs/keyseal.js)) shows that status. Before the owner confirms, it states the tradeoff: a sealed agent cannot sign while Cloud KMS is unreachable.

## Rollout

The order matters. Code older than this change cannot read `kms1:` rows, so no service gets `WALLET_KMS_KEY` before it runs this code. Steps 1 to 4 are the opt-in phase and leave every existing row and every default write exactly as they were. Steps 5 to 7 are the full switchover, for later.

1. **Key and IAM** (done 2026-12-02 in `three-ws`, re-done 2026-12-08 in `aerial-vehicle-466722-p5`): `scripts/gcp/wallet-kms-setup.sh` with the identities above.

2. **Deploy the code everywhere that reads these columns.** Each deploy is owner-gated.

       CLOUDSDK_CORE_ACCOUNT=nich@sperax.io npm run deploy:gcp:full   # three-ws-api, rebuilds the shared image
       npm run deploy:sniper                                          # agent-sniper

3. **Give every reader the key, the API last** (API done 2026-12-08, revision three-ws-api-00579; sniper done 2026-12-10, revision agent-sniper-00042-mr6, by `npm run deploy:sniper`, which carried the API's custody env). Config-only updates are pre-approved. `--update-env-vars` keeps the rest of the env. With `WALLET_KMS_WRITES` unset this only lets the services open KMS envelopes and lets owners opt in; default writes stay on the env key.

       K=projects/aerial-vehicle-466722-p5/locations/us-central1/keyRings/wallet-custody/cryptoKeys/secret-box
       gcloud run services update agent-sniper --region us-central1 --project aerial-vehicle-466722-p5 --account nich@sperax.io --update-env-vars WALLET_KMS_KEY=$K
       gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 --account nich@sperax.io --update-env-vars WALLET_KMS_KEY=$K

4. **Prove the opt-in.** Seal a test agent from its wallet's Key protection tab, check its `encrypted_solana_secret` starts with `kms1:`, and make one small signed action with it (a devnet airdrop or a tiny withdrawal). Then create a fresh agent and check its row still starts with `v2:`.

   Accounts created on or after 2026-12-02 cannot get a platform-held wallet (`451 product_closed`), so the QA login in `.env` has no custodial row to seal. Without a pre-December test account, prove the same path in three parts:
   - Seal a throwaway keypair with `sealWithKmsKey` from `api/_lib/secret-box.js` under `$K` (operator token via `scripts/lib/operator-kms-token.mjs`, `KMS_GCLOUD_ACCOUNT=nich@sperax.io`), open it with `decryptSecret`, and sign and verify a message with the restored key.
   - Read `GET /api/agents/:id/solana/key-protection` as any owner: it should report `available: true, mode: opt-in`.
   - Count `agent_identities.meta->>'encrypted_solana_secret'` by prefix: the newest row should still be `v2:`.

   Done that way on 2026-12-09: the throwaway key sealed to `kms1:`, opened to the same address and signed a message that verified. The newest agent row, created 2026-12-09, was `v2:`, and no row was sealed yet.

5. **Switch every write over (later).** Set `WALLET_KMS_WRITES=all` on the sniper, then the API. Prove a fresh agent wallet now starts with `kms1:`. `GET /api/health` proves the key itself: whenever `WALLET_KMS_KEY` is set, the wallet probe's `secret_box_kms` check seals and opens a canary through it (cached for a minute). It reads `degraded` on a KMS failure in `opt-in` mode and `down` under `all`.

       gcloud run services update agent-sniper --region us-central1 --project aerial-vehicle-466722-p5 --account nich@sperax.io --update-env-vars WALLET_KMS_WRITES=all
       gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 --account nich@sperax.io --update-env-vars WALLET_KMS_WRITES=all

6. **Re-seal the existing rows.** Run a dry run first; it is read-only and prints only table names and counts.

       export DATABASE_URL="$(node scripts/read-service-env.mjs '^DATABASE_URL$' --raw)"
       export WALLET_ENCRYPTION_KEY="$(node scripts/read-service-env.mjs '^WALLET_ENCRYPTION_KEY$' --raw)"
       export JWT_SECRET="$(node scripts/read-service-env.mjs '^JWT_SECRET$' --raw)"
       export KMS_GCLOUD_ACCOUNT=nich@sperax.io
       RESEAL_NEW_KMS_KEY=$K node scripts/reseal-custodial-wallets.mjs            # dry run
       RESEAL_NEW_KMS_KEY=$K node scripts/reseal-custodial-wallets.mjs --apply --hold-mismatched   # owner-gated

   The dry run against production on 2026-12-02 counted 16,477 sealed values:
   - **16,385 resealable:**
     - 12,208 x402 fresh wallets
     - 2,000 ring wallets
     - 1,462 agent Solana secrets
     - 694 agent wallet keys
     - 14 master wallet keys
     - 7 home connection tokens
   - **84 undecryptable** by every key production holds. They are reported and never touched:
     - 45 agent secrets
     - 35 home connection tokens
     - 2 home satellites
     - 2 vanity rows
   - **8 address mismatches.** These are the stranded wallets in [stranded-wallets.md](stranded-wallets.md), which is why the apply carries `--hold-mismatched`: without it the agent wallet table aborts instead of skipping them.

   For each row, the tool:
   - decrypts it with the old keys
   - seals it under KMS
   - opens the new envelope under the KMS key alone
   - checks that the secret still derives the address stored beside it
   - writes the new ciphertext and a backup row in one compare-and-swap batch

   The backup row (`custodial_reseal_backup`) is itself sealed under KMS (`kmsbak1:` around the old ciphertext). A plain copy of the old `v2:` value would leave every wallet open to a database dump plus `WALLET_ENCRYPTION_KEY`, the exact pair this change closes. Backup rows written by earlier env-key re-seals are lifted the same way:

       RESEAL_NEW_KMS_KEY=$K node scripts/reseal-custodial-wallets.mjs --seal-backups           # dry run
       RESEAL_NEW_KMS_KEY=$K node scripts/reseal-custodial-wallets.mjs --seal-backups --apply

   Production had no backup table on 2026-12-02, so this is only needed if an env-key re-seal runs before the KMS one.

   A rerun skips rows already under the key, so an interrupted run resumes. A KMS outage aborts the run without touching the rows it had not reached.

   **Done 2026-12-09, one table at a time with `--only=<target>`,** with `WALLET_KMS_WRITES` still `opt-in`:

   | Target | Re-sealed |
   |---|---|
   | `agent_identities.meta.encrypted_solana_secret` | 1,463 |
   | `agent_identities.meta.encrypted_wallet_key` | 694 (8 mismatched held) |
   | `master_wallets.encrypted_solana_secret` | 7 |
   | `master_wallets.encrypted_evm_key` | 7 |
   | `home_connections.access_token_enc` | 7 |

   That is 2,178 values, with no failure. Between the first table and the rest, `GET /api/ops/payment-outcomes` (stranded custody panel) had the production runtime open 1,347 of 1,356 custodial wallets, most of them already `kms1:`. The 9 it could not open fail with `wrong_key`: the retired-key wallets in [stranded-wallets.md](stranded-wallets.md), the same before and after. The 82 rows no production key opens were left untouched.

   **The x402 ring and fresh wallets (14,208) were deliberately left on the env key.** The custody trigger in `20261121120100_x402_wallet_custody.sql` copies the old `encrypted_secret` into the append-only `x402_wallet_key_history` on every rewrite. A re-seal would leave an env-key copy of each wallet there permanently, so a dump plus `WALLET_ENCRYPTION_KEY` would still open them. Meanwhile every payment would gain a KMS unwrap. Closing that exposure needs a history design that stores the archived copy sealed (as `custodial_reseal_backup` does with `kmsbak1:`) before these two tables are re-sealed. Each of these rows already has a second copy under the x402 backup KMS key.

   The sniper (`agent-sniper`) is the one other reader. Its revision of 2026-11-25 predated this code and could not open a re-sealed agent wallet (it fails to sign rather than signing wrongly). Revision agent-sniper-00042-mr6 (2026-12-10) runs current code with `WALLET_KMS_KEY`; through the sniper's own `loadAgentKeypair`, all 11 enabled mainnet strategies' `kms1:` keys opened and derived their stored addresses.

7. **Confirm** with a second dry run. Every target should report zero `resealable`, and `current` should equal the resealable count of the first run. The undecryptable and mismatched rows stay as they were.

## Rollback

- **From `all` back to `opt-in`.** Set `WALLET_KMS_WRITES=opt-in` and list the key in `WALLET_KMS_KEY_PREVIOUS` too, so env-key writes may take the binding back. Rows already under KMS keep opening.

      gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 --account nich@sperax.io \
        --update-env-vars WALLET_KMS_WRITES=opt-in,WALLET_KMS_KEY_PREVIOUS=$K

- **Before the re-seal.** Move the key to the previous list so rows already written under it keep opening, then stop sealing under it. The binding accepts the env key back because the KMS key is now retired.

      gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 --account nich@sperax.io \
        --update-env-vars WALLET_KMS_KEY_PREVIOUS=$K --remove-env-vars WALLET_KMS_KEY

  Do the same on `agent-sniper`.

- **After the re-seal.** Run `node scripts/reseal-custodial-wallets.mjs --rollback --apply` with `WALLET_KMS_KEY` or `WALLET_KMS_KEY_PREVIOUS` set to `$K` and `KMS_GCLOUD_ACCOUNT` set: the backups are KMS-sealed, so the rollback needs KMS to open them. It restores the backed-up ciphertexts, but only where a row still holds the value the re-seal wrote. Rows written after the re-seal stay under KMS, so keep `WALLET_KMS_KEY_PREVIOUS=$K` set.

- **Rolling a Cloud Run revision back past this change.** Once any process has written under KMS, the binding names the KMS key, and a revision with only `WALLET_ENCRYPTION_KEY` is refused every write (`secret_box_key_mismatch`), and code older than this change cannot read `kms1:` rows at all. Before routing traffic to an older revision, set `WALLET_KMS_KEY_PREVIOUS=$K` on the current service (the retire step above) so the binding accepts the env key back, and only roll back to a revision that runs this code. A revision from before this change cannot serve any wallet already under KMS.

- **Never** remove the key from both variables, or disable or destroy a key version, while any row names it. Every wallet sealed under it would stop opening.

## Rotating

- **Automatic version rotation needs nothing.** KMS keeps old versions for decrypt, and envelopes name the key, not the version.
- **Moving to a different key** (another project or location) uses the same mechanism as the rollback:
  1. Set `WALLET_KMS_KEY=<new>` and `WALLET_KMS_KEY_PREVIOUS=<old>` on every reader.
  2. Run the re-seal with `RESEAL_NEW_KMS_KEY=<new>`.
  3. Drop the old key from `WALLET_KMS_KEY_PREVIOUS` only after a dry run shows nothing left under it.
- **Moving the x402 wallet backups and the vanity vault to a different key.** Both open each row by the key its envelope names, so readers need only decrypt on the new key; no env pair is involved. Grant the readers first, then:
  1. x402 backups (`x402_ring_pool`, `x402_fresh_wallets`): set `X402_WALLET_BACKUP_KMS_KEY=<new>` on `three-ws-api`, then `npm run x402:wallet-custody -- --prod-env --rotate-backup` (dry run) and again with `--apply`. Each row is opened, proven to belong to its pubkey, re-sealed, reopened and proven again, then swapped with a compare-and-swap; the custody trigger archives the old copy in `x402_wallet_key_history`. When the old key cannot be reached (its project lost billing, as on 2026-12-07), the copy is rebuilt from the row's primary instead, still proven against the pubkey first; a primary that does not match leaves the row untouched and counts it as failed.
  2. Vanity inventory (`vanity_inventory` rows on the KMS scheme): `npm run vanity:kms-rotate -- --prod-env --target <new>` (dry run), then add `--apply --archive <private file>`. The archive receives every old and new ciphertext before the first write; keep it private.
  3. Point the vanity grinder's `VANITY_KMS_KEY` at the new key so new inventory lands there.
  4. Keep the old key enabled. It still opens the archived copies.

## Cost

- One HSM key version is $1 a month, and every version stays billed while it exists. Rotation adds one every 90 days, so about $5 a month after a year (five versions), growing by $4 a year.
- Operations cost $0.03 per 10,000. The data-key cache keeps that to about one call per wallet per 10 minutes of activity.

## Tests

- [tests/secret-box-kms.test.js](../../tests/secret-box-kms.test.js): seal and open, the key allowlist, outage classification, fail-closed writes, the data-key cache, the vanity vault dispatch, and the write-key binding moving and rolling back.
- [tests/secret-box-kms.test.js](../../tests/secret-box-kms.test.js) `opt-in KMS writes`: env-key writes continue while envelopes still open, a requested seal seals, a seal with no key refuses, `all` seals everything.
- [tests/agent-key-seal.test.js](../../tests/agent-key-seal.test.js): the per-agent seal against PGlite, address checks, the compare-and-swap, outages, and fresh keys for a sealed agent landing sealed.
- [tests/agent-key-protection-endpoint.test.js](../../tests/agent-key-protection-endpoint.test.js): the owner endpoint through the real dispatcher (ownership, CSRF, audit, outage and permission faults).
- [tests/reseal-custodial-wallets-kms.test.js](../../tests/reseal-custodial-wallets-kms.test.js): the re-seal into KMS against PGlite.
- [tests/agent-wallet-rekey-guard.test.js](../../tests/agent-wallet-rekey-guard.test.js), [tests/custodial-key-health.test.js](../../tests/custodial-key-health.test.js) and [tests/rekey-stale-launch-wallets.test.js](../../tests/rekey-stale-launch-wallets.test.js): an outage is never read as a lost key.
- [tests/x402-wallet-custody.test.js](../../tests/x402-wallet-custody.test.js) `rotateBackupKey` and [tests/vanity-kms-rotation.test.js](../../tests/vanity-kms-rotation.test.js): moving backups and vault rows to a new key never writes a copy that opens to a different wallet or that cannot be reopened, archives the old copy first, and a rerun is a no-op.
- [tests/robinhood-crypto-service.test.js](../../tests/robinhood-crypto-service.test.js), [tests/home-satellite-kms.test.js](../../tests/home-satellite-kms.test.js) and [tests/treasury-selfheal-visibility.test.js](../../tests/treasury-selfheal-visibility.test.js): an outage reaches users and operators as "retry", not as a lost credential or a failed send.

## Operator CLIs

Every CLI that opens custodial secrets (`reseal-custodial-wallets.mjs`, `audit-custodial-key-health.mjs`, `rekey-stale-launch-wallets.mjs`) installs a gcloud access token for KMS when `WALLET_KMS_KEY` or `WALLET_KMS_KEY_PREVIOUS` is set ([scripts/lib/operator-kms-token.mjs](../../scripts/lib/operator-kms-token.mjs)). Set `KMS_GCLOUD_ACCOUNT=nich@sperax.io` (the operator holding decrypt on the key); without the KMS variables a CLI cannot open `kms1:` rows, and the custody audit refuses to run rather than call every wallet lost. `vanity-kms-rotate.mjs` and `x402-wallet-custody.mjs --rotate-backup` call KMS as the operator's gcloud login and need no KMS variables.

## Known limits

- Envelopes carry no additional authenticated data, so a row's ciphertext could be copied onto another row and still open. The same was true of `v2:` rows. Binding each envelope to its table, column and row id is a follow-up that needs a format version bump and a re-seal.
