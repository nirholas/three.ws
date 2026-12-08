-- 20261208120000_x402_batch_settlement.sql
--
-- Durable state for the x402 `batch-settlement` scheme on Solana
-- (api/_lib/x402/batch.js, api/_lib/x402/batch-store.js).
--
-- A batch-settlement buyer opens one payment channel with a deposit, then pays
-- each call with an off-chain voucher: an ed25519 signature over the channel id
-- and the new cumulative amount. Vouchers are worth nothing until the seller
-- claims them on-chain, so the newest voucher of every channel is revenue that
-- exists only in this table until /api/cron/x402-batch-redeem claims it. The
-- @x402/svm package ships in-memory stores only; Cloud Run runs several replicas
-- with no session affinity and restarts them at will, so every store the scheme
-- uses is a table here.
--
--   x402_batch_channels             one row per channel the resource server has
--                                   accepted a voucher on (the package's
--                                   ChannelStore). `state` is the complete
--                                   ChannelState, bigints as decimal strings; the
--                                   numeric columns mirror it so the redeem cron
--                                   and the monotonic guard can read them in SQL.
--                                   `version` is the compare-and-set token: every
--                                   write is UPDATE ... WHERE version = $read.
--   x402_batch_operations           per-request idempotency records (the
--                                   package's BatchOperationStore). A request id
--                                   is consumed for good once reserved.
--   x402_batch_pending_settlements  the facilitator's broadcast dedup records
--                                   (BatchPendingSettlementStore): an open, claim
--                                   or distribute in flight on one replica is
--                                   never rebroadcast by another.
--   x402_batch_facilitator_channels the facilitator's per-channel bindings and
--                                   activity clock (PaymentChannelStorage).
--   x402_batch_channel_locks        a short lease per channel. The package's
--                                   ChannelStore.update runs its updater exactly
--                                   once under a per-channel lock, and the
--                                   updater has side effects (it completes the
--                                   request's operation record), so replicas
--                                   take this lease instead of retrying a lost
--                                   compare-and-set. A crashed holder's lease
--                                   expires on its own.

CREATE TABLE IF NOT EXISTS x402_batch_channels (
	channel_id                text PRIMARY KEY,
	network                   text NOT NULL,
	payer                     text NOT NULL,
	receiver                  text NOT NULL,
	mint                      text NOT NULL,
	deposit                   numeric(39, 0) NOT NULL DEFAULT 0,
	charged_cumulative        numeric(39, 0) NOT NULL DEFAULT 0,   -- what the server has charged
	signed_max_claimable      numeric(39, 0) NOT NULL DEFAULT 0,   -- the newest voucher's cumulative amount
	settled                   numeric(39, 0) NOT NULL DEFAULT 0,   -- on-chain claimed watermark
	payout_watermark          numeric(39, 0) NOT NULL DEFAULT 0,   -- on-chain distributed watermark
	highest_voucher_signature text,
	withdraw_delay_seconds    integer NOT NULL,                    -- the forced-close grace period
	status                    text NOT NULL DEFAULT 'open'
	                          CHECK (status IN ('open', 'closing', 'distributed')),
	close_requested_at        timestamptz,                         -- payer's request_close, when one landed
	forced_close_at           timestamptz,                         -- close_requested_at + grace: unclaimed vouchers are lost after this
	open_signature            text,
	close_signature           text,
	state                     jsonb NOT NULL,
	version                   bigint NOT NULL DEFAULT 1,
	created_at                timestamptz NOT NULL DEFAULT now(),
	updated_at                timestamptz NOT NULL DEFAULT now()
);

-- The redeem cron reads live channels only; distributed rows are history.
CREATE INDEX IF NOT EXISTS x402_batch_channels_live_idx
	ON x402_batch_channels (status, forced_close_at)
	WHERE status <> 'distributed';
CREATE INDEX IF NOT EXISTS x402_batch_channels_payer_idx ON x402_batch_channels (payer);
CREATE INDEX IF NOT EXISTS x402_batch_channels_unclaimed_idx
	ON x402_batch_channels (updated_at)
	WHERE status <> 'distributed' AND signed_max_claimable > settled;

CREATE TABLE IF NOT EXISTS x402_batch_operations (
	channel_id   text NOT NULL,
	request_id   text NOT NULL,
	status       text NOT NULL CHECK (status IN ('reserved', 'completed')),
	ceiling      numeric(39, 0) NOT NULL,
	actual       numeric(39, 0),
	cumulative   numeric(39, 0),
	created_at   timestamptz NOT NULL DEFAULT now(),
	completed_at timestamptz,
	PRIMARY KEY (channel_id, request_id)
);

CREATE TABLE IF NOT EXISTS x402_batch_pending_settlements (
	key        text PRIMARY KEY,
	value      text NOT NULL,
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS x402_batch_facilitator_channels (
	network             text NOT NULL,
	channel_id          text NOT NULL,
	pay_to              text NOT NULL,
	token_program       text NOT NULL,
	expires_at          bigint NOT NULL,
	last_activity_at    bigint NOT NULL,
	receiver_authorizer text NOT NULL DEFAULT '',
	caller_identity     text NOT NULL DEFAULT '',
	revert_token        text NOT NULL DEFAULT '',
	created_at          timestamptz NOT NULL DEFAULT now(),
	PRIMARY KEY (network, channel_id)
);

CREATE TABLE IF NOT EXISTS x402_batch_channel_locks (
	channel_id  text PRIMARY KEY,
	token       text NOT NULL,
	expires_at  timestamptz NOT NULL
);
