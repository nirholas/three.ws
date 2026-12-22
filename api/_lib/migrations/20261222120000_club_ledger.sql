-- Migration: club_ledger, the public record of every Pole Club payment.
--
-- One row per settled payment into or out of the club: a cover charge at the
-- door, a tip, a token-scan job, and a payout from the club treasury to a
-- dancer. Rows are written the moment a payment settles (api/_lib/club/ledger.js,
-- called from each club route's onSettled hook and from the payout sweep), so
-- /club/ledger can show them live. x402_audit_log is not used for that: its
-- writes are buffered in Redis and flushed by a cron, so it lags by minutes.
--
-- Whether a payer is a platform agent is NOT stored here. It is computed when
-- the ledger is read, from the registered platform wallets, so a wallet added
-- to that registry later is labelled correctly on its old rows too.
--
-- `network` is the chain key ('solana' | 'base'), not the CAIP-2 id the x402
-- settlement carries. `status` is 'pending' when the transaction was broadcast
-- but its confirmation was still owed to the settlement reconcile cron.

begin;

create table if not exists club_ledger (
    id              uuid        primary key default gen_random_uuid(),
    kind            text        not null check (kind in ('cover', 'tip', 'scan', 'payout')),
    ref             text,
    dancer          text,
    dance           text,
    payer           text,
    payee           text,
    network         text        not null,
    asset           text,
    amount_atomics  numeric     not null check (amount_atomics >= 0),
    tx_hash         text,
    status          text        not null default 'settled' check (status in ('settled', 'pending')),
    created_at      timestamptz not null default now()
);

-- A paid retry re-runs the route's onSettled hook with the same settlement, and
-- the history backfill below may meet rows the live writer already inserted.
-- Both are absorbed here: one row per (kind, transaction).
create unique index if not exists club_ledger_kind_tx
    on club_ledger (kind, tx_hash)
    where tx_hash is not null;

create index if not exists club_ledger_created
    on club_ledger (created_at desc, id desc);

create index if not exists club_ledger_payer_created
    on club_ledger (lower(payer), created_at desc);

-- History: tips and scan jobs settled before this table existed. Their routes
-- are unambiguous in the settlement log. Cover charges are not backfilled: the
-- cover route also sells the membership report (POST), and the settlement log
-- does not record the HTTP method, so an old row cannot be told apart.
insert into club_ledger
    (kind, dancer, dance, payer, network, asset, amount_atomics, tx_hash, status, created_at)
select
    case route when '/api/x402/dance-tip' then 'tip' else 'scan' end,
    substring(resource_url from '[?&]dancer=([^&#]+)'),
    substring(resource_url from '[?&]dance=([^&#]+)'),
    payer,
    case
        when lower(network) = 'solana' or lower(network) like 'solana:%' then 'solana'
        when lower(network) in ('base', 'eip155:8453') then 'base'
        else lower(network)
    end,
    asset,
    amount_atomics::numeric,
    tx_hash,
    case settlement_status when 'pending' then 'pending' else 'settled' end,
    coalesce(created_at, now())
from x402_audit_log
where event_type = 'payment_settled'
  and route in ('/api/x402/dance-tip', '/api/x402/dancer-scan')
  and tx_hash is not null
  and amount_atomics ~ '^[0-9]+$'
on conflict do nothing;

-- History: payouts already swept from the club treasury to dancers.
insert into club_ledger
    (kind, ref, dancer, payee, network, asset, amount_atomics, tx_hash, created_at)
select
    'payout',
    p.id::text,
    p.dancer,
    case p.network when 'solana' then d.solana_address else d.evm_address end,
    p.network,
    p.asset,
    p.amount_atomics,
    p.tx,
    p.created_at
from club_payouts p
left join club_dancer_wallets d on d.dancer = p.dancer
on conflict do nothing;

commit;
