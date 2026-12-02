# 3D agents on Elysium

Elysium is Kinetiq's Arbitrum Orbit rollup that settles to HyperEVM, with HYPE as
gas (chain ID 99901). pump.fun added Elysium trading at its mainnet launch. A
three.ws agent can be deployed to Elysium the same way it is deployed to Base or
BNB Chain: it gets an ERC-8004 identity there, an ERC-721 token whose URI is the
agent's card, with its 3D model, persona and services.

## What three.ws does and does not do on Elysium

- **Does:** lists Elysium in the register flow, registers agents from the owner's
  own wallet, reads Elysium identities and reputation, and proxies Elysium RPC
  reads through `/api/evm-rpc`.
- **Does not:** hold funds. Elysium is not part of the agent's custodial EVM
  wallet (that leg is Base, Robinhood Chain and BNB Chain, see
  `api/_lib/evm-leg/chains.js`). The owner signs and pays the HYPE gas from their
  own wallet, and three.ws never takes custody of anything on Elysium. Owner
  decision, 2026-12-02.

## Deploy an agent to Elysium

1. Open `/register?network=elysium`, or open `/register` and pick **Elysium**
   under *EVM Mainnets*.
2. Connect a wallet that holds a little HYPE on Elysium. The wallet is asked to
   add or switch to chain 99901 (RPC `https://rpc.elysium.kinetiq.xyz`, explorer
   `https://elysium.kinetiq.xyz`).
3. Fill in the agent and register. The token is minted to the connected wallet,
   which also becomes the agent's `agentWallet` on the registry.

The same chain id works everywhere else an ERC-8004 chain is accepted: the
dashboard's on-chain deploy, the batch tab, and `registerAgent({ chainId: 99901 })`
in `src/erc8004/agent-registry.js`.

## The registries

The canonical ERC-8004 addresses (`0x8004A169...`) do not exist on Elysium and
cannot be created there: reaching them takes an upgrade signed by the canonical
owner key. Elysium instead runs immutable ports of the canonical reference
contracts (v2.0.0, MIT), in `contracts/src/erc8004`:

- IdentityRegistry `0x0e500E8185b590aAF27883ED02a1B72Dd6128A77`
- ReputationRegistry `0x4E6b3A3e4832fb2678F6A1d23E9a80Af8C6C958A`
- No ValidationRegistry.

They keep the canonical interface, events and EIP-712 domain
(`ERC8004IdentityRegistry`, version `1`), so wallets, indexers and our own
clients use them unchanged. They differ in what they leave out:

- No owner, no proxy, no upgrade path. Nobody, three.ws included, can change or
  pause them.
- No payable function and no `receive()`. They cannot hold funds, and
  registering costs only gas. `test_neitherRegistryCanHoldFunds` pins this.

The addresses come from CREATE2 through the Arachnid deterministic deployment
proxy (`0x4e59b44847b379578588920cA78FbF26c0B4956C`, live on Elysium), with fixed
salts and the bytecode settings pinned in `[profile.erc8004]` of
`contracts/foundry.toml`. They are the same whoever sends the deploy.

## Safe before the registries are live

The addresses are known before the contracts exist, so the app is wired ahead of
the broadcast. A transaction sent to an address with no code succeeds and does
nothing, so a register sent too early would charge gas and mint nothing. To
prevent that, every browser write goes through `getLiveIdentityRegistry()`
(`src/erc8004/agent-registry.js`). It reads the bytecode first and refuses with
"not deployed on Elysium yet, so nothing was sent and no gas was spent" until the
code is there (`tests/erc8004-live-registry-guard.test.js`). Once code is found,
the check is cached for the session.

## Deploying the registries (one time)

```bash
cd contracts
FOUNDRY_PROFILE=erc8004 forge test
FOUNDRY_PROFILE=erc8004 forge script script/erc8004/DeployImmutableRegistries.s.sol \
  --rpc-url https://rpc.elysium.kinetiq.xyz --sender <deployer>
FOUNDRY_PROFILE=erc8004 forge script script/erc8004/DeployImmutableRegistries.s.sol \
  --rpc-url https://rpc.elysium.kinetiq.xyz --private-key $DEPLOYER_PRIVATE_KEY --broadcast
```

The dry run on 2026-12-02 against live Elysium predicted both addresses above and
estimated 6,569,098 gas: about 0.0033 HYPE at the 0.501 gwei base fee, with
0.0066 HYPE as the most the deployer has to hold at forge's 1.002 gwei fee cap.
The script is idempotent. Afterwards, check that code exists at both addresses:

```bash
cast code 0x0e500E8185b590aAF27883ED02a1B72Dd6128A77 --rpc-url https://rpc.elysium.kinetiq.xyz
```

## RPC

Server reads use the shared failover in `api/_lib/evm/rpc.js`:

1. `RPC_URL_99901`, if set.
2. Alchemy `elysium-mainnet`, with `ELYSIUM_ALCHEMY_KEY` or `ALCHEMY_API_KEY`.
   Kinetiq recommends Alchemy for production traffic.
3. `https://rpc.elysium.kinetiq.xyz`.
4. `https://elysium.drpc.org`.

The keyless rungs 3 and 4 both answered `eth_chainId` and an `eth_call` read
identically on 2026-12-02.

## Where Elysium is wired

- Browser registry table: `src/erc8004/abi.js` (`REGISTRY_DEPLOYMENTS[99901]`)
- SDK registry table: `sdk/src/erc8004/abi.js`
- Server chain table: `api/_lib/erc8004-chains.js` (`IDENTITY_REGISTRY_ELYSIUM`)
- Chain metadata: `src/erc8004/chains.js`, `src/erc8004/chain-meta-data.js`,
  `api/_lib/onchain.js`, `src/reputation-ui.js`
- Chain definition: `api/_lib/elysium.js`
- Tests: `tests/elysium.test.js`, `contracts/test/erc8004/ImmutableRegistries.t.sol`

The explorer serves `/address/<addr>` and `/tx/<hash>` at its root, but its
per-token page format is not verified. Agent token links therefore open the
registry's address page (`tokenPages: false` in `api/_lib/erc8004-chains.js`).
Elysium is not covered by the market-data upstreams or by Etherscan V2, so token
prices and Etherscan-based identity claims do not include it.
