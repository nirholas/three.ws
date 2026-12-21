-- Migration: let a first_claim sniper arm listen only to GitHub fee claims.
-- Apply: psql "$DATABASE_URL" -f api/_lib/migrations/20261220120000_sniper_github_claim.sql
-- Idempotent, additive.
--
-- pump.fun lets a coin direct its creator rewards to a GitHub account
-- (claim_social_fee_pda). The first time that GitHub developer withdraws a
-- coin's rewards is a public, on-chain "a real dev is here and taking fees"
-- signal. scanFirstClaims already surfaces these withdrawals with an
-- attribution label (docs/pump-claims-channel.md); these columns let one arm
-- trade on them alone:
--
--   claim_source              'github' = only GitHub fee-claim withdrawals whose
--                             paying coin is proven on-chain or by a matching
--                             repository, never held, never a mismatch.
--                             null / 'any' = the original behaviour (every
--                             first claim, any source).
--   claim_exclude_github_ids  GitHub numeric user ids this arm never buys on
--                             (the owner's own account, so the bot never buys a
--                             coin because its owner just claimed from it).

begin;

alter table agent_sniper_strategies
    add column if not exists claim_source text
        check (claim_source is null or claim_source in ('any', 'github')),
    add column if not exists claim_exclude_github_ids text[];

-- "First time this GitHub dev claimed this coin" is answered from the
-- listener's own history, keyed on (github_user_id, mint).
create index if not exists pump_fee_claims_github_mint
    on pump_fee_claims (github_user_id, mint, created_at)
    where github_user_id is not null;

commit;
