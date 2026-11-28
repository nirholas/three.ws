-- Migration: let a credential cutoff name a client that has no oauth_clients row.
-- Apply: node scripts/apply-migrations.mjs --apply --file 20261128200000_oauth_client_revocations_any_client.sql
-- Idempotent.
--
-- revokeAccountCredentials (api/_lib/auth.js) writes a cutoff for the Walk
-- Avatar extension ('walk-extension'), whose token is a stateless JWT minted by
-- api/auth/extension-token.js and never registered as an OAuth client. The
-- foreign key from client_id to oauth_clients rejected that row (23503), and
-- because account deletion and password reset both call it, DELETE
-- /api/auth/me and every password reset answered 500 from 2026-10-25 on.
--
-- A cutoff is "tokens for this client id issued before this moment are dead".
-- It must work for every client id that can appear in a token, registered or
-- not, so client_id is plain text here. Rows for a registered client that is
-- later deleted are harmless (its tokens can no longer be issued) and still
-- go when the user is deleted, through the user_id cascade that stays.
-- Registering the extension in oauth_clients instead was rejected: it would put
-- a first-party token issuer into the public authorize and token surface.

alter table oauth_client_revocations drop constraint if exists oauth_client_revocations_client_id_fkey;
