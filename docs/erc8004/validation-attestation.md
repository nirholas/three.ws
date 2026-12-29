# ERC-8004 Validation Attestation

three.ws runs an agent's GLB through the platform's glTF validator and records the
verdict on the ERC-8004 **ValidationRegistry**. This is what makes
`supportedTrust: ["validation"]` in the 3D Agent Card real: the agent carries an
on-chain, independently verifiable proof that its model passed validation.

## The registry is request/response, and that shapes everything

The deployed registry is the ERC-8004 reference `ValidationRegistryUpgradeable`
(the same 0x8004-vanity address family as the Identity Registry). It has no
validator allow-list and no single-call "record". It has two legs:

| Call | Who may send it | What it does |
| ---- | --------------- | ------------ |
| `validationRequest(validator, agentId, requestURI, requestHash)` | the agent's ERC-721 owner, a per-token approved operator, or an operator approved for all | opens a request under an id the caller chooses, addressed to one validator |
| `validationResponse(requestHash, response, responseURI, responseHash, tag)` | only the validator named in that request | answers it with a 0..100 score, a proof hash, and a tag |

Consequences worth knowing before reading the code:

- **A validator cannot attest unilaterally.** The platform validator can only
  answer a request that exists and names it. When it holds no operator authority
  over the agent, the owner has to open the request first.
- **`responseURI` is emitted, never stored.** The pinned report URL cannot be read
  back from registry storage, so the badge takes it from the platform index and
  only trusts it when its hash matches the on-chain `responseHash`.
- **Score, not a boolean.** A glTF check is binary, so we write 100 for a pass and
  0 for a fail and read back through a midpoint threshold.
- **An unanswered request is visible on-chain.** Its `tag` is empty until the
  validator answers, which is how "pending" is distinguished from "no verdict".

## Flow

```
register/bind ──▶ POST /api/erc8004/validate
                                                   │
                  1. fetch GLB (pinned SSRF guard) │  the same glTF validator
                  2. sha256 the bytes (byte-check) │  as /api/x402/model-check
                  3. validate -> report            │
                  4. find or open the request      │
                  5. pin the report JSON           │
                  6. validationResponse(...) signed▼
                     by the platform validator ──▶ ValidationRegistry (on-chain)

profile badge ◀── GET /api/erc8004/validation ◀── getAgentValidations(agentId)
                  (walletless)                     + getValidationStatus(hash)
```

`POST /api/erc8004/validate` needs a signed-in session. The `GET` is public.

Step 4 resolves one of three ways:

1. **A request for the platform validator already exists** (same GLB re-validated,
   or the owner just opened one): answer it. Answering again updates that record
   in place, so re-validation never piles up duplicates.
2. **No request, but the platform validator is the owner or an approved operator**:
   open the request, then answer it. Two transactions, one call.
3. **No request and no authority**: return `409 validation_request_required` with
   the exact call the owner must sign (`registry`, `validatorAddress`, `agentId`,
   `requestURI`, `requestHash`). The badge prompts for it, then retries `POST /api/erc8004/validate` with that `requestHash` so the
   platform answers it. Registration is never blocked either way.

The `requestHash` is derived, not random:
`keccak256(abi.encode(chainId, agentId, kind, glbSha256))`. The same model always
maps to the same request, and a new model always gets its own.

- **The GLB fetch is pinned.** Every redirect hop is re-validated, the socket
  connects to the address that was checked, and the byte cap is enforced while
  streaming. A blocked host returns `invalid_glb_url`, an oversized model
  `glb_too_large`, so a public URL answering 302 to an internal address cannot
  leak bytes into the publicly pinned report.
- **Pass/fail** = zero parse/schema errors. Optimization suggestions are recorded
  as warnings/infos and never fail a model.
- **Byte-check vs schema-check are independent.** A passing schema validation
  never overrides the sha256 byte identity; both are surfaced in the report
  (`byteCheck.sha256` and `issues`).
- **Best-effort.** A validation failure, a missing validator key, an undeployed
  registry, or a missing request never blocks or reverts the registration. The
  agent is registered; it is just unvalidated, and the badge says so.
- **Verifying a proof.** The hash is the keccak of the report's compact JSON. Fetch
  the pinned file, `JSON.stringify(JSON.parse(bytes))`, keccak it, and compare
  against the chain's `responseHash`.

## Badge states

The badge renders five designed states from the on-chain read: **validated** (green, links to the proof report + validator), **validation
failed** (red, shows the failure reason from the pinned report), **validation
pending** (a request is open, no verdict yet), **not validated** (registry
deployed, nothing requested, and owners get a Validate action), and **pending**
(while fetching / attesting). When the ValidationRegistry is not deployed on the
agent's chain the badge renders nothing.

## Where it works

To let the platform attest without prompting the owner, the owner approves the
validator as an operator on the Identity Registry (`approve(validator, agentId)` or
`setApprovalForAll(validator, true)`).

Where validation is not available, `/api/erc8004/validate` returns a clear error
(`validator_key_not_configured`,
`validation_registry_not_deployed`, or `validation_request_required`), never a
silent skip. **Testnet** (Base Sepolia 84532 and six sibling testnets) has the
registry deployed; **mainnet** has no reference deployment yet, so the badge renders
nothing there. Elysium (chain 99901, which runs the immutable Identity and Reputation
ports) has no ValidationRegistry either, so agents there show no badge.
