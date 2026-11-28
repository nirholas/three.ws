# Account deletion, data export and the 30-day purge

What happens to an account after its owner deletes it, what is removed, what is
kept and why, and how an owner takes a full copy of their data first. The
user-facing promises are `/legal/privacy`, section 5 ("Deleted accounts are
soft-deleted for 30 days (for recovery), then permanently purged") and section 6
(self-serve access, export and deletion). Together these cover the GDPR rights
of access (Art. 15), erasure (Art. 17, including telling processors, 17(2)) and
data portability (Art. 20).

Both actions are self-serve under **Settings, Danger Zone** (`/settings#danger`):
"Download my data" and "Delete my account". The dashboard's Settings page
(`/dashboard/settings`, "Export all data") calls the same export.

## Timeline

| When | What runs | Effect |
| --- | --- | --- |
| Day 0 | `DELETE /api/auth/me` (`api/auth/[action].js`, `handleDeleteAccount`) | Soft delete. `users.deleted_at` is stamped, the username is released, avatars, agents and widgets are taken down, every session and credential is revoked, household access is removed. A confirmation email (`sendAccountDeletedEmail` in `api/_lib/email.js`) states the purge date, what is kept and how to restore the account; it is skipped for synthetic `.local` sign-in addresses and never blocks the delete. The response carries `purge_on`, `recovery_days` and `notified`. |
| Days 0 to 30 | Nothing | Recovery window. Every sign-in path refuses the account: password and session lookups filter `deleted_at is null`; wallet sign-in (SIWS and SIWE) answers `403 account_deleted`, both for a wallet still linked in `user_wallets` and for the synthetic wallet email. |
| After day 30 | `api/cron/purge-deleted-accounts.js`, daily at 04:17 UTC | Permanent purge by `api/_lib/account-purge.js` (below), then processor erasure (below). The same wallet can then sign in again and gets a brand-new account. |

## What the purge removes

1. **Object storage.** Every R2 object the account owns: avatar bodies,
   thumbnails, baked, USDZ and half-body variants, animation and mocap clips,
   avatar version GLBs, profile and banner images, agent images. A key that
   another account's row still references is left in place.
2. **The account and everything owned by it.** The `users` row is deleted, which
   removes every row declared `ON DELETE CASCADE` from it (sessions, wallet
   links, identities, API keys, OAuth tokens, avatars, agents, widgets, clips,
   subscriptions, credits, notifications, follows, messages, and the rest of the
   cascade tree). Records the account owns through a plain foreign key or no
   foreign key at all (strategies, listings and bids, sniper and launcher
   configs, regen jobs, drafts, pins and similar) are deleted explicitly first.
   The full classification is the header comment of `api/_lib/account-purge.js`
   (`EDGE_POLICY`, `OWNED_WITHOUT_FK`).
3. **Records keyed by email.** Pending household invites (`home_invites`) and
   the newsletter list (`newsletter_subscribers`) hold an address rather than
   an account id. Rows matching the account's email or any email on its linked
   sign-ins (`user_identities.email`) are deleted. The list is `EMAIL_KEYED`.
4. **Identifiers on retained rows.** See below.
5. **Data held by processors.** See "Processor erasure".

Storage is deleted before any row, because the rows are the only record of
which keys to delete. Rows are then removed in one transaction.

## What is kept, and how

| Record | Why it is kept | What the purge does to it |
| --- | --- | --- |
| Legal acceptance records (`legal_signatures`) | Policy section 5: kept to establish or defend legal claims | Left as written. |
| Financial and two-party records (withdrawals, payouts, skill earnings, payment-session executions, agent transfers, hires, jobs, bids, bounties, orders, vault positions, subscription and bundle payments, revenue events) | Accounting and tax | The link to the account (and to any agent it owned) is set to null. Any address, wallet, payer, recipient or email column that holds one of the account's own identifiers is cleared, or replaced with a random `purged-` token where the column is `NOT NULL`. Amounts and transaction signatures stay. |
| Security audit log (`audit_log`) | Policy section 5: 365-day security retention | `user_id` is nulled by its `ON DELETE SET NULL` key, and the released username is removed from the deletion event's metadata. |
| x402 and settlement logs (`x402_*`), public-chain indexes (wallet reputation, coin intel, agent registries) | Keyed by a public wallet address that paid an open endpoint or appears on-chain, not by the account | Left as written; pruned on their own windows by `api/cron/db-retention.js`. The full list is `RETAINED_TABLES` in `api/_lib/account-purge.js`. |
| Rows other people own that pointed at the account (a fork of one of its avatars, a referral) | They belong to someone else | Kept; only the pointer is cleared. |

On-chain data (transactions, token accounts, registry entries) cannot be changed
by anyone and is not affected.

## Processor erasure (Art. 17(2))

PostHog is the one processor holding data keyed by the account: once a visitor
accepts analytics, the browser identifies them by account id
(`src/analytics.js`), so events, person properties and session recordings sit
under that id. Inside the purge transaction, `account-purge.js` writes one
`processor_erasure_requests` row (`processor = 'posthog'`, `subject` = the
account id). Right after the purge, the same cron runs `processErasureQueue`
(`api/_lib/processor-erasure.js`), which calls PostHog's
`POST /api/projects/{id}/persons/bulk_delete/` with `delete_events` and
`delete_recordings`, 100 ids per call. An accepted request's row is deleted; a
refused one keeps its row with `attempts`, `last_error` and `last_attempt_at`
and is retried next run, oldest and least-attempted first.

The queue is the record that erasure is still owed, so the purge refuses to run
(`processor_queue_missing`) if the table does not exist. The table is in
`RETAINED_TABLES`: the queued id is the only link to the processor's copy.

Other processors hold nothing keyed by the account: Resend keeps delivery logs
of transactional mail on its own short window, Privy is only a sign-in
provider whose link is the identity row the purge deletes, and AI model
providers receive prompts without an account id (see the privacy policy,
section 10).

## Data export (Art. 15 and 20)

`GET /api/auth/export` (session only, 6 per hour per account) streams one JSON
file, `three-ws-account-YYYY-MM-DD.json`, built by `api/_lib/account-export.js`:

```json
{
  "format": "three.ws/account-export", "version": 1,
  "generated_at": "...", "account_id": "...",
  "notes": { "withheld": "...", "masked": "...", "files": "...", "...": "..." },
  "files": [{ "key": "u/.../avatar.glb", "url": "https://...signed..." }],
  "tables": { "users": [ ... ], "avatars": [ ... ], "...": [ ... ] },
  "summary": { "tables": 0, "rows": 0, "files": 0, "counts": { } },
  "complete": true
}
```

- **Coverage is the purge's.** The export reads from the same live
  `pg_catalog` ownership walk (`loadOwnershipPlan`), so every table the purge
  deletes from or anonymizes for an account is in its export, including the
  retained and email-keyed records. A new table is covered the day it is
  created. `tests/api/account-export.test.js` asserts the invariant by
  exporting an account and then purging it.
- **Credentials are withheld, not dropped.** Password and key hashes, session,
  refresh and API tokens, encrypted wallet keys, one-time codes and every
  binary column appear as `{"withheld":"credential"}` (`isCredentialColumn`).
- **Other people are masked.** An id of another account inside one of this
  account's rows (a comment author, a buyer) becomes `"another-account"`, and
  another person's own record that merely points at this account's content (a
  fork of one of its avatars) is left out.
- **Files** are every R2 object the account's rows reference, including ones
  another account also references, each with a presigned link valid for 7 days.
- **Streaming.** Tables are read 1,000 rows at a time and written with
  backpressure. If a read fails midway the file still ends as valid JSON with
  `"complete": false` and an `error` code; the settings page says so instead of
  reporting success.
- Each export is written to `audit_log` as `export_account`.

## Receipts and failures

- `account_purge_log`: one row per purged account with `user_hash` (SHA-256 hex
  of the user id), the soft-delete time, per-table counts and the number of R2
  objects removed. No email, wallet or username. Support can confirm that a
  known user id was purged by hashing it.
- `account_purge_failures`: an account whose purge fails stays soft-deleted and
  gets a row here with the attempt count and an error code (for example
  `storage_delete_failed`, or `unclassified_fk:<table>.<column>` when a new
  foreign key appears that nobody has classified). The next run retries it after
  the accounts that have never been attempted, and the cron sends an ops alert
  with counts and codes only.

Money in flight is never purged out from under someone. If the purge would
delete or unlink a bid that still holds a bidder's escrow (`awaiting_funds` or
`open`), a bid whose refund is still `pending` or `failed`, or a sale of the
account's agent that is not yet `completed`, the account waits with
`in_flight:agent_listing_bids` or `in_flight:agent_transfers`. The marketplace
escrow sweep (`api/_lib/agent-market/sweep.js`) settles those rows, and a later
tick purges the account. The list is `IN_FLIGHT` in `api/_lib/account-purge.js`.

A new foreign key to `users` (or to anything that cascades from it) that is not
`CASCADE` or `SET NULL` must get an entry in `EDGE_POLICY`. Until it does, a
`NOT NULL` one fails the affected accounts closed with `unclassified_fk:...`
rather than guessing, and a nullable one is unlinked as `SET NULL` would.

## Operating it

- Schema: `api/_lib/migrations/20261104180000_account_purge.sql` and
  `20261104220000_account_purge_transfer_links.sql` (a retained sale outlives
  the deleted listing and bid it came from).
- Read-only count of what the next run would take:
  `countPurgeable({ olderThanDays: 30 })` from `api/_lib/account-purge.js`
  returns `{ purgeable, pending }`.
- Read-only dry run: `previewPurge({ olderThanDays: 30 })` builds the plan from
  the live catalog and runs only its guard query for each account past the
  window. It returns the counts, how many accounts are `ready`, every `blocked`
  account with its code (hashed reference only), and the plan's statement
  count and guard codes. It deletes and writes nothing. Run it after any schema
  change that adds a foreign key to `users` or to anything below it.
- Schema for processor erasure:
  `api/_lib/migrations/20261128190000_processor_erasure_requests.sql`. The
  deploy gate (`npm run db:check`) refuses to ship until it is applied, and the
  purge fails closed without it.
- Schema for the credential cutoff:
  `api/_lib/migrations/20261128200000_oauth_client_revocations_any_client.sql`
  drops the foreign key from `oauth_client_revocations.client_id` to
  `oauth_clients`. Deleting an account (and resetting a password) records a
  cutoff for the walk extension, a first-party client that is deliberately not
  registered in `oauth_clients`, so with the key in place every such request
  failed with a 500 from 2026-10-25 until this migration. Apply it with the
  processor-erasure migration at the next deploy; `db:check` gates both.
- `api/_lib/schema.sql` matches production for `agent_identities.user_id`
  (`ON DELETE CASCADE`, read from `pg_constraint` on 2026-11-28). The export
  walks cascading edges, so drift there silently dropped agents from the file.
  Run the read-only `previewPurge` against production after changing any
  foreign key below `users` to confirm the plan still has no blocking guard.
- PostHog credentials, set on `three-ws-api`: `POSTHOG_PERSONAL_API_KEY` (a
  personal API key with the `person:write` scope, `phx_...`) and
  `POSTHOG_PROJECT_ID` (numeric). `POSTHOG_API_HOST` defaults to
  `https://us.posthog.com`. Use
  `gcloud run services update three-ws-api --region us-central1 --update-env-vars ...`
  (never `--set-env-vars`, which replaces the whole set). Until both are set,
  requests stay queued, nothing is lost, the cron response reports
  `processors.posthog.pending`, and a deduplicated ops alert names the missing
  variables.
- Backlog: `select processor, count(*), max(attempts), max(last_error) from processor_erasure_requests group by 1`.
- Tests: `tests/api/purge-deleted-accounts.test.js` (the purge against a real
  Postgres, email-keyed erasure and processor queueing),
  `tests/api/account-export.test.js` (export coverage, withholding, masking,
  files, paging, mid-stream failure), `tests/processor-erasure.test.js` (the
  PostHog queue) and `tests/api/wallet-signin-deleted-account.test.js` (SIWS
  and SIWE sign-in on both sides of the purge),
  `tests/auth-delete-account.test.js` (the delete endpoint's gates and the
  confirmation email), `tests/revoke-account-credentials-schema.test.js` (the
  credential cutoff against the full schema, walk extension included) and
  `tests/pglite-sql-helper.test.js` (the test database helper the full-schema
  suites rely on).
- End-to-end check on the full production schema, no production data touched:
  `node scripts/account-rights-live-check.mjs` exports a seeded account,
  purges it and confirms every purged table was in the export and the PostHog
  erasure was queued. Add `--serve --cookie-file <path>` to drive `/settings`
  in a browser against the same database (usage in the script header).
