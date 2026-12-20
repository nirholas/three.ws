# Coinbase Wallet MCP key sign-in: protocol notes

What the Coinbase Wallet MCP "local agent wallet" mode sends and expects, read from Coinbase's public client so three.ws could let an agent open its own account. The server API is **undocumented and marked Experimental** upstream. Whether third parties may call it is an open ask to Coinbase, so the code built from these notes is a [prototype](../../prototypes/wallet-mcp-byok/README.md), off by default and not shipped. Agents keep their Solana wallet as the home rail; this would add a Base wallet beside it.

**Sources read (2026-12-20):**

- `coinbase/agents` `skills/wallet-mcp/scripts/agent-wallet.mjs` at commit `ad70768f66758ec48854c90ad69b6d75b95c6a45` (a 9,290-line esbuild bundle with viem 2.58.7 inside; the app code starts at the `// agent-wallet.src.mjs` marker). Functions: `login`, `signIn`, `loginAndSetUp`, `mcpRequest`, `callTool`, `eip7702Hashes`, `selfPaidSetup`, `signRequests`, `verifyListedHashes`.
- `coinbase/agents` `skills/wallet-mcp/references/agent-key-mode.md` at commit `06b441d95fa9c112e60993191fcd5495025f8e2e` (the agent-facing guide; it opens with "Experimental").
- `base/eip-7702-proxy` README and `src/EIP7702Proxy.sol`, `src/NonceTracker.sol` at commit `80a4cd29f2ec38764d733e61e9c99923eb3230e5`.

[V] marks what the code shows directly; [I] marks an inference.

## Server

One host: `https://wallet-mcp.coinbase.com`. The client refuses any other origin and never follows a redirect [V]. Every URL may carry `?src=<source>` (at most 64 characters), naming which page sent the user [V].

## 1. Challenge

```
POST /byok/challenge
Content-Type: application/json

{ "address": "0x<the key's address>" }
```

Reply [V] (fields the client reads):

```json
{
  "challengeId": "…",
  "projectId": "<UUID>",
  "signingScheme": "domain_separated_v1",
  "message": "wallet-mcp.coinbase.com <rest of line 1>\n0x<address>\n…",
  "ownerInfo": { "ownerAddresses": ["0x<address>"], "encoded": "0x…" }
}
```

- The client refuses to sign unless line 1 of `message` starts with the server host and a space, and line 2 is this address [V]. The rest of the message is not checked, so its exact wording is unknown to us [I: it looks like a sign-in-with-Ethereum message].
- `signingScheme` must be `domain_separated_v1` [V].
- **`projectId` comes from the challenge.** The client never configures one; it signs over whatever project the server names [V]. It is Coinbase's CDP project for Wallet MCP [I]. Our prototype can pin an expected `projectId` and refuse any other.
- `ownerInfo` is optional. When present it must name exactly this one address and `encoded` must equal `abi.encode(bytes[] [abi.encode(address)])` [V].
- 404 means "Local Agent Wallet mode is currently disabled"; 429 means too many sign-ins from this network in the last minute; 502, 503, 504 are retried twice (after 1 s, 3 s) [V].

## 2. Verify

The signed hash [V]:

```
loginHash = keccak256( utf8("cdp-siwe-login-v1")
                     ‖ 16 raw bytes of projectId (dashes removed, read as hex)
                     ‖ keccak256(utf8(message)) )
signature = secp256k1 sign(loginHash), raw hash (no EIP-191 prefix), 65 bytes r‖s‖v as hex
```

```
POST /byok/verify
{ "challengeId": "…", "signature": "0x…",
  "ownerInfoSignature": "0x…",   // only with ownerInfo: EIP-191 personal_sign over the raw `encoded` bytes
  "walletLabel": "…",            // optional, 1 to 40 printable characters
  "buyHandoff": true }           // optional, asks for a one-time card/bank funding page
```

Reply [V]: `{ access_token, expires_in, delegation?, walletLabel?, buyPairing? }`. `access_token` is a bearer token for `/mcp`; the client refreshes it when less than 5 minutes remain, and signs in again on a 401 [V]. `delegation`, when present, is a smart-wallet setup request (step 3) for a key not yet set up on Base.

The prototype reproduces `loginHash`, `signature` and `ownerInfoSignature` byte for byte; the test vector was produced by running the upstream expression on a fixed key ([test/byok.test.mjs](../../prototypes/wallet-mcp-byok/test/byok.test.mjs)).

## 3. Smart-wallet setup (EIP-7702)

`delegation` (and any tool reply that needs a signature) has the shape [V]:

```json
{ "signature_required": true, "kind": "eip7702_delegation", "requestId": "…",
  "payload": {
    "chain": "base", "chainId": "8453", "address": "0x<key>",
    "authorization": { "chainId": "8453", "address": "0x7702cb554e6bFb442cb743A7dF23154544a7176C", "nonce": "…" },
    "setImplementation": { "proxy": "0x7702cb55…176C", "nonce": "…", "currentImplementation": "0x…",
      "newImplementation": "0x000100abaad02f1cfC8Bbe32bD5a564817339E72", "callData": "initialize([abi.encode(key)])",
      "validator": "0x79A33f950b90C7d07E66950daedf868BD0cDcF96", "expiry": "…" } },
  "hashes": [ { "purpose": "authorization", "hash": "0x…" }, { "purpose": "set_implementation", "hash": "0x…" } ],
  "summary": { "text": "…" } }
```

The client signs only if [V]: the address is this key; the chain ids agree and are positive; the implementation is one of `0x000100abaad02f1cfC8Bbe32bD5a564817339E72` or `0x00000110dcdedc9581cb5ecb8467282f2926534d`; the authorization and proxy are `0x7702cb554e6bFb442cb743A7dF23154544a7176C`; the validator is `0x79A33f950b90C7d07E66950daedf868BD0cDcF96`; `callData` makes this key the only owner; and both hashes it recomputes equal the server's list, with nothing extra.

- `authorization` = the EIP-7702 authorization hash `keccak256(0x05 ‖ rlp([chainId, proxy, nonce]))`.
- `set_implementation` = `keccak256(abi.encode(typehash, chainId, proxy, nonce, currentImplementation, newImplementation, keccak256(callData), validator, expiry))`, typehash `EIP7702ProxyImplementationSet(uint256 chainId,address proxy,uint256 nonce,address currentImplementation,address newImplementation,bytes callData,address validator,uint256 expiry)`. The proxy recovers the signer from this raw hash and requires it to be the account itself; the nonce comes from `NonceTracker` (`0xD0Ff13c28679FDd75Bc09c0a430a0089bf8b95a8`) [V, EIP7702Proxy.sol].

Both are signed as raw hashes and returned with `tools/call submit_signature { requestId, signatures: [{ purpose, signature }], wait: true }` [V]. The sponsored path ("Coinbase covered the setup fee") is a paymaster-sponsored operation [V, agent-key-mode.md]. A self-paid variant (`eip7702_self_paid_delegation`) returns a full type-4 transaction for the key to sign, capped at 1,000,000 gas and a per-chain fee ceiling (0.0003 ETH on Base and Base Sepolia), with the authorization nonce equal to the transaction nonce plus one [V].

Our fork proof ([fork-7702.mjs](../../prototypes/wallet-mcp-byok/fork-7702.mjs)) signs exactly these two hashes with a fresh key on an anvil fork of Base mainnet; the proxy accepts them, the key becomes the sole owner of a Coinbase Smart Wallet at its own address, and it runs a batched call.

## 4. Tools

```
POST /mcp
Authorization: Bearer <access_token>
Accept: application/json, text/event-stream
{ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "<tool>", "arguments": { … } } }
```

The reply is JSON or an event stream (the client reads the last `data:` line); the tool's result is JSON text in `result.content[].text`, with `result.isError` for failures [V]. `tools/list` lists them. Writes the client signs for: `send`, `send_calls`, `swap` (ERC-4337 operations on EntryPoint v0.6, `0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789`), `sign` (EIP-712 or personal_sign), `initiate_x402_request` (an x402 payment, checked against the caller's `maxPayment`), `claim_free_basename` (a sponsored operation), plus trading and prediction-market tool families [V]. `get_request_status { requestId }` reports `accepted`, `rejected` or `reverted` [V].

## Limits and replay protection

- **`idempotencyKey`.** User-operation writes require a caller-supplied key; retrying with the same key within 24 hours returns the pending request or the result and never runs the operation twice; after 24 hours the key expires [V].
- **Signature rounds.** At most 6 signature requests per call, fewer per tool (1 for `sign` and `initiate_x402_request`) [V].
- **Spending.** The current agent-key guide says "No spend limit applies to this wallet, so their confirmation is the only check" [V, agent-key-mode.md]. Our reference doc ([coinbase-open-source-reference.md](./coinbase-open-source-reference.md)) recorded a rolling 24-hour USD limit for headless mode on 2026-12-18; that line describes the hosted headless mode, not this key mode [I]. Ask Coinbase.
- **Key custody.** In Coinbase's client the key lives in the OS keychain and only signatures leave the machine [V]. For three.ws the key would be the agent's custodial EVM key, already held server-side.

## Open questions for Coinbase

1. May a third party (three.ws, server-side, many agents) call `/byok/challenge` and `/byok/verify`, and under which terms?
2. Is the `projectId` in the challenge fixed for Wallet MCP, and would a third party get its own?
3. Rate limits: the client sees 429 for "too many sign-ins from this network in the last minute". What are they for one platform creating many agents?
4. Is the sponsored Base setup free for every new key, or capped per project?
5. Which spending limits apply to a key-mode wallet, if any, and can an owner set one?
6. Stability: the client calls the mode Experimental and a 404 means "disabled". How much notice before the API changes?
7. May we show "Coinbase Smart Wallet" and the setup to our users, and in what words?

## What exists in three.ws

- [prototypes/wallet-mcp-byok/](../../prototypes/wallet-mcp-byok/README.md): the client (`signIn`, `withSession`), a dry-run CLI that prints every request and sends nothing, the byte-for-byte tests and the fork proof.
- No live call to Coinbase's server has been made. The CLI refuses without `--live`, and `--live` is the owner's step after Coinbase answers.
