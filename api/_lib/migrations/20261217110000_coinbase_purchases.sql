-- Pay for a plan, a developer plan or a data pass with credits or through a
-- Coinbase checkout (api/_lib/purchases.js), and end paid plans when their time
-- is up (api/_lib/plan-lapse.js).

-- What a Coinbase checkout is for. Null means it only adds credits.
alter table coinbase_topups add column if not exists purchase jsonb;
alter table coinbase_topups add column if not exists purchase_status text
	check (purchase_status in ('pending', 'done', 'failed', 'undone'));
alter table coinbase_topups add column if not exists purchase_result jsonb;
-- The same checkout, payable by an agent over x402.
alter table coinbase_topups add column if not exists x402_url text;

-- Credits join the chains and assets a plan or pass can be paid with.
alter table plan_payment_intents drop constraint if exists plan_payment_intents_chain_type_check;
alter table plan_payment_intents add constraint plan_payment_intents_chain_type_check
	check (chain_type in ('evm', 'solana', 'credits'));
alter table plan_payment_intents drop constraint if exists plan_payment_intents_asset_check;
alter table plan_payment_intents add constraint plan_payment_intents_asset_check
	check (asset in ('USDC', 'SOL', 'THREE', 'credits'));

alter table subscriptions drop constraint if exists subscriptions_chain_type_check;
alter table subscriptions add constraint subscriptions_chain_type_check
	check (chain_type in ('evm', 'solana', 'credits'));
-- The end date the owner was last reminded about.
alter table subscriptions add column if not exists reminded_for timestamptz;

alter table premium_passes drop constraint if exists premium_passes_asset_check;
alter table premium_passes add constraint premium_passes_asset_check
	check (asset in ('THREE', 'SOL', 'USDC', 'credits'));
alter table premium_quotes drop constraint if exists premium_quotes_asset_check;
alter table premium_quotes add constraint premium_quotes_asset_check
	check (asset in ('THREE', 'SOL', 'USDC', 'credits'));
