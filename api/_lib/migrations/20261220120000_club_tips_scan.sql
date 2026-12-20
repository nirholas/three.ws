-- /club labor market: a dancer's token scan rides the tip ledger.
--
-- /api/x402/dancer-scan sells a routine plus a live Solana token scan. The
-- settled job is a club_tips row like any tip (so it counts for the stage
-- pile, the leaderboard and the dancer payout sweep) with the scan report in
-- this column. Plain tips leave it null. /api/club/scans reads the recent
-- reports back; the partial index keeps that read off the tip-only rows.
--
-- The tip feeds read the column as to_jsonb(club_tips)->'scan', so they keep
-- working on a database that has not run this migration yet.

begin;

alter table club_tips add column if not exists scan jsonb;

create index if not exists club_tips_scan_created
    on club_tips (created_at desc)
    where scan is not null;

commit;
