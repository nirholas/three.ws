# Custodial wallet keys under Cloud KMS

Every custodial secret the platform holds goes through one primitive,
[api/_lib/secret-box.js](../../api/_lib/secret-box.js). Examples: agent wallets on every chain, master wallets, x402 ring and fresh wallets, vaults, IRL drops, signers, launch intents, MCP connection credentials, and home satellites.

With only `WALLET_ENCRYPTION_KEY`, whoever holds that env var and a copy of the database can decrypt every wallet offline, forever. Setting `WALLET_KMS_KEY` changes that. Every secret written from then on is sealed under a Cloud KMS key that never leaves Google's HSMs. The re-seal tool lifts the existing rows the same way.

## What it protects against, and what it does not

**Closed:**
- A leaked database dump, backup or replica. It holds only envelopes.
- A leaked env file, Cloud Run env export or `.env.local`. `WALLET_ENCRYPTION_KEY` opens nothing sealed under KMS.
- Both leaked together. Neither half can unwrap a data key; only an authenticated KMS call can.
- A row rewritten by someone with database write access to name a key they control. An envelope opens only when it names `WALLET_KMS_KEY` or a key listed in `WALLET_KMS_KEY_PREVIOUS`.
- Silent bulk theft. Every unwrap is an IAM-checked call recorded in Cloud Audit Logs (data-access logging for `cloudkms.googleapis.com`, enabled on project `three-ws` 2026-12-02 by the setup script), and access ends the moment a binding is removed.

**Not closed, and what limits it:**
- **A compromised running service** (code execution inside the API or sniper) can still ask KMS to unwrap, because it is the identity KMS trusts, and nothing in the application stops it from signing whatever it likes. What KMS changes is the shape of that theft: the attacker has to keep the service compromised while unwrapping, every unwrap lands in the audit log, and removing the service account's binding ends it at once. Offline theft from a copied dump is no longer possible.
- **Abuse through product paths** (a hijacked session or agent driving the real endpoints) is bounded by the per-agent spend policy ([api/_lib/agent-spend-policy.js](../../api/_lib/agent-spend-policy.js)): at most 1 SOL per transaction and 5 SOL per day by default, reserved under a per-agent advisory lock. That policy runs inside the service, so it does not bound the compromised-service case above.
- **A GCP principal with decrypt rights on the key** (project owners included) can unwrap. Keep the key's IAM list to the identities below.
- **Rows not yet re-sealed** still open with the env key until the re-seal tool has run with `--apply`.
- **Account takeover and phishing** of a user's own login are a separate problem. KMS protects keys at rest, not sessions.

`WALLET_ENCRYPTION_KEY` stays in the service env after the switch. It still opens rows written before the re-seal, and other secrets derive from it when their own variable is unset (`WALLET_CAPABILITY_SECRET`, `PERSONA_WALLET_SECRET`, `AGENT_MARKET_ESCROW_SECRET`), so treat it as sensitive.

## The key

    WALLET_KMS_KEY=projects/three-ws/locations/us-central1/keyRings/wallet-custody/cryptoKeys/secret-box

- HSM protection level. Symmetric encryption, automatic rotation every 90 days.
- Destroy hold of 120 days, the maximum. A scheduled destroy of a version can be cancelled for four months before any wallet sealed under it is lost.
- Lives in project `three-ws`, not `aerial-vehicle-466722-p5`. The old project's billing account refuses Vertex calls (seen 2026-11-28), and production must not depend on that account for wallet access. KMS IAM is cross-project, so services in the old project use the key directly.

`roles/cloudkms.cryptoKeyEncrypterDecrypter` is granted to exactly these identities:

- `three-ws@aerial-vehicle-466722-p5.iam.gserviceaccount.com`: the production API `three-ws-api`.
- `agent-sniper-sa@aerial-vehicle-466722-p5.iam.gserviceaccount.com`: the sniper worker, which signs with agent wallets.
- `three-ws@three-ws.iam.gserviceaccount.com`: the API in the new project.
- `user:nich@three.ws`: the operator running the re-seal CLI.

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

**The write-key binding moves with it.** The database records which key it was written under (`app_settings.secret_box_write_key`). The first KMS write moves that binding from the env key to the KMS key. From then on, a process still configured with only the env key is refused with `secret_box_key_mismatch` instead of writing weaker records. This is why every writer needs `WALLET_KMS_KEY` before the API gets it.

## Rollout

The order matters. Code older than this change cannot read `kms1:` rows, and a writer without `WALLET_KMS_KEY` is refused once the binding has moved.

1. **Key and IAM** (done 2026-12-02): `scripts/gcp/wallet-kms-setup.sh` with the identities above.

2. **Deploy the code everywhere that reads these columns.** Each deploy is owner-gated.

       CLOUDSDK_CORE_ACCOUNT=nich@sperax.io npm run deploy:gcp:full   # three-ws-api, rebuilds the shared image
       npm run deploy:sniper                                          # agent-sniper

3. **Give every reader the key, the API last.** Config-only updates are pre-approved. `--update-env-vars` keeps the rest of the env.

       K=projects/three-ws/locations/us-central1/keyRings/wallet-custody/cryptoKeys/secret-box
       gcloud run services update agent-sniper --region us-central1 --project aerial-vehicle-466722-p5 --account nich@sperax.io --update-env-vars WALLET_KMS_KEY=$K
       gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 --account nich@sperax.io --update-env-vars WALLET_KMS_KEY=$K

4. **Prove new writes land under KMS.** Create an agent wallet, then check its row starts with `kms1:`. Also, the health canary in `api/_lib/health-probes.js` seals and opens through the same path on every probe.

5. **Re-seal the existing rows.** Run a dry run first; it is read-only and prints only table names and counts.

       export DATABASE_URL="$(node scripts/read-service-env.mjs '^DATABASE_URL$' --raw)"
       export WALLET_ENCRYPTION_KEY="$(node scripts/read-service-env.mjs '^WALLET_ENCRYPTION_KEY$' --raw)"
       export JWT_SECRET="$(node scripts/read-service-env.mjs '^JWT_SECRET$' --raw)"
       export KMS_GCLOUD_ACCOUNT=nich@three.ws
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

6. **Confirm** with a second dry run. Every target should report zero `resealable`, and `current` should equal the resealable count of the first run. The undecryptable and mismatched rows stay as they were.

## Rollback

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

## Cost

- One HSM key version is $1 a month, and every version stays billed while it exists. Rotation adds one every 90 days, so about $5 a month after a year (five versions), growing by $4 a year.
- Operations cost $0.03 per 10,000. The data-key cache keeps that to about one call per wallet per 10 minutes of activity.

## Tests

- [tests/secret-box-kms.test.js](../../tests/secret-box-kms.test.js): seal and open, the key allowlist, outage classification, fail-closed writes, the data-key cache, the vanity vault dispatch, and the write-key binding moving and rolling back.
- [tests/reseal-custodial-wallets-kms.test.js](../../tests/reseal-custodial-wallets-kms.test.js): the re-seal into KMS against PGlite.
- [tests/agent-wallet-rekey-guard.test.js](../../tests/agent-wallet-rekey-guard.test.js), [tests/custodial-key-health.test.js](../../tests/custodial-key-health.test.js) and [tests/rekey-stale-launch-wallets.test.js](../../tests/rekey-stale-launch-wallets.test.js): an outage is never read as a lost key.
- [tests/robinhood-crypto-service.test.js](../../tests/robinhood-crypto-service.test.js), [tests/home-satellite-kms.test.js](../../tests/home-satellite-kms.test.js) and [tests/treasury-selfheal-visibility.test.js](../../tests/treasury-selfheal-visibility.test.js): an outage reaches users and operators as "retry", not as a lost credential or a failed send.

## Operator CLIs

Every CLI that opens custodial secrets (`reseal-custodial-wallets.mjs`, `audit-custodial-key-health.mjs`, `rekey-stale-launch-wallets.mjs`) installs a gcloud access token for KMS when `WALLET_KMS_KEY` or `WALLET_KMS_KEY_PREVIOUS` is set ([scripts/lib/operator-kms-token.mjs](../../scripts/lib/operator-kms-token.mjs)). Set `KMS_GCLOUD_ACCOUNT=nich@three.ws` (the operator holding decrypt on the key); without the KMS variables a CLI cannot open `kms1:` rows, and the custody audit refuses to run rather than call every wallet lost.

## Known limits

- Envelopes carry no additional authenticated data, so a row's ciphertext could be copied onto another row and still open. The same was true of `v2:` rows. Binding each envelope to its table, column and row id is a follow-up that needs a format version bump and a re-seal.
