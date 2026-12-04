//! Invariant tests for the `event_markets_stake` program.
//!
//! Every test runs the REAL compiled SBF bytecode in LiteSVM against the real
//! SPL Token and Associated Token Account programs.
//!
//!   EM-1  Nobody can block a pool id by creating its vault token account
//!         before the pool exists. The vault address is predictable, so a
//!         front-run vault must be adopted, not rejected, and the adopted
//!         vault is still owned by the pool and holds the pool's mint.
//!
//! Build the bytecode before running:
//!
//! ```text
//! cd contracts/event-markets-stake && cargo-build-sbf
//! cd contracts/program-tests && cargo test --test event_markets_stake
//! ```

use litesvm::LiteSVM;
use program_tests::*;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_system_interface::program as system_program;

const EVENT_MARKETS_STAKE_ID: &str = "6DsLYSQcYZSegSKgRkRMP93L7uHxvV1cQhm6YoXa9xXU";
const CONFIG_SEED: &[u8] = b"config";
const POOL_SEED: &[u8] = b"pool";

const DECIMALS: u8 = 6;
const FEE_BPS: u16 = 200;
const LOCK_IN: i64 = 60 * 60;
const VOID_AFTER: i64 = 60 * 60 * 24;

struct Harness {
    svm: LiteSVM,
    program_id: Pubkey,
    resolver: Keypair,
    attacker: Keypair,
    mint: Pubkey,
    config: Pubkey,
}

impl Harness {
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        set_realistic_clock(&mut svm);
        let program_id = pk(EVENT_MARKETS_STAKE_ID);
        load_program(
            &mut svm,
            program_id,
            "event-markets-stake",
            "event_markets_stake.so",
        );

        let resolver = Keypair::new();
        let attacker = Keypair::new();
        for kp in [&resolver, &attacker] {
            svm.airdrop(&kp.pubkey(), 100_000_000_000).unwrap();
        }
        let mint = create_mint(&mut svm, &resolver, &resolver.pubkey(), DECIMALS);
        let config = Pubkey::find_program_address(&[CONFIG_SEED], &program_id).0;

        let mut h = Self {
            svm,
            program_id,
            resolver,
            attacker,
            mint,
            config,
        };
        h.initialize().expect("initialize must succeed");
        h
    }

    fn initialize(&mut self) -> Result<Vec<String>, Vec<String>> {
        let treasury = Pubkey::new_unique();
        let buyback = Pubkey::new_unique();
        let mut args = self.resolver.pubkey().to_bytes().to_vec();
        args.extend_from_slice(treasury.as_ref());
        args.extend_from_slice(buyback.as_ref());
        args.extend_from_slice(&FEE_BPS.to_le_bytes());
        args.extend_from_slice(&5_000u16.to_le_bytes());
        let ix = Instruction {
            program_id: self.program_id,
            accounts: vec![
                AccountMeta::new(self.config, false),
                AccountMeta::new(self.resolver.pubkey(), true),
                AccountMeta::new_readonly(system_program::id(), false),
            ],
            data: ix_data("initialize", &args),
        };
        let resolver = self.resolver.insecure_clone();
        send_ix(&mut self.svm, ix, &resolver, &[&resolver])
    }

    fn pool_pda(&self, pool_id: &[u8; 32]) -> Pubkey {
        Pubkey::find_program_address(&[POOL_SEED, pool_id.as_ref()], &self.program_id).0
    }

    fn create_pool(&mut self, pool_id: [u8; 32]) -> Result<Vec<String>, Vec<String>> {
        let pool = self.pool_pda(&pool_id);
        let vault = associated_token_address(&pool, &self.mint);
        let mut args = pool_id.to_vec();
        args.push(2); // outcome_count
        args.extend_from_slice(&1_000u64.to_le_bytes()); // min_stake
        args.extend_from_slice(&1_000_000u64.to_le_bytes()); // max_stake
        args.extend_from_slice(&10_000_000u64.to_le_bytes()); // max_pool
        args.extend_from_slice(&(TEST_UNIX_TIMESTAMP + LOCK_IN).to_le_bytes());
        args.extend_from_slice(&(TEST_UNIX_TIMESTAMP + VOID_AFTER).to_le_bytes());
        let ix = Instruction {
            program_id: self.program_id,
            accounts: vec![
                AccountMeta::new_readonly(self.config, false),
                AccountMeta::new(pool, false),
                AccountMeta::new_readonly(self.mint, false),
                AccountMeta::new(vault, false),
                AccountMeta::new(self.resolver.pubkey(), true),
                AccountMeta::new_readonly(pk(TOKEN_PROGRAM_ID), false),
                AccountMeta::new_readonly(pk(ASSOCIATED_TOKEN_PROGRAM_ID), false),
                AccountMeta::new_readonly(system_program::id(), false),
            ],
            data: ix_data("create_pool", &args),
        };
        let resolver = self.resolver.insecure_clone();
        send_ix(&mut self.svm, ix, &resolver, &[&resolver])
    }
}

// ── EM-1: a front-run vault cannot block a pool id ──────────────────────────

#[test]
fn em1_a_pool_can_be_created_when_nothing_front_ran_its_vault() {
    let mut h = Harness::new();
    let id = sha256(b"market-clean");
    h.create_pool(id).expect("a plain create_pool must succeed");

    let pool = h.pool_pda(&id);
    let vault = associated_token_address(&pool, &h.mint);
    let v = decode_token_account(&h.svm.get_account(&vault).unwrap().data);
    assert_eq!((v.owner, v.mint), (pool, h.mint));
}

#[test]
fn em1_an_attacker_creating_the_vault_first_cannot_block_the_pool() {
    let mut h = Harness::new();
    let id = sha256(b"market-front-run");
    let pool = h.pool_pda(&id);

    // Anyone can create the pool's ATA before the pool exists.
    let attacker = h.attacker.insecure_clone();
    let mint = h.mint;
    let vault = create_ata(&mut h.svm, &attacker, &pool, &mint);

    h.create_pool(id)
        .expect("a front-run vault must not make create_pool fail");

    let p = h.svm.get_account(&pool).expect("the pool exists");
    assert_eq!(p.owner, h.program_id);
    let v = decode_token_account(&h.svm.get_account(&vault).unwrap().data);
    assert_eq!(
        (v.owner, v.mint, v.amount),
        (pool, h.mint, 0),
        "the adopted vault is owned by the pool and empty"
    );
}
