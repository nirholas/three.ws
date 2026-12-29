# Instant Agent Genesis: prompt or selfie to a living agent

Genesis is the one-minute on-ramp for the whole platform. You give it a text
prompt, a selfie, or a public avatar to remix. It returns a rigged 3D AI agent
with a synthesized persona and voice, and an optional verifiable on-chain identity.
Some older accounts also get a Solana and an EVM wallet held by
three.ws; other accounts connect their own wallet. In short: the 3D body comes off the same reconstruction pipeline `/create` uses, the
wallet addresses are real custodial addresses, and the on-chain record returns a
real transaction hash.

Page: [/genesis](https://three.ws/genesis) · APIs: `/api/avatars/reconstruct`, `/api/avatars/regenerate-status`, `/api/avatars/fork`, `/api/agents`, `/api/agents/:id/wallet/provision`, `/api/persona/extract`, `/api/agents/:id`

## Why it exists

Creating a usable agent used to mean stitching together five surfaces: generate a
model, rig it, mint a wallet, write a system prompt, pick a voice, register an
identity. Each one is its own page, its own wait, its own chance to give up.
Genesis collapses that into a single guided flow with a real progress bar driven by
real job state, so a first-time visitor goes from an idea to a wallet-holding,
animation-ready agent in under a minute of active work. It is the
front door: the artifact it produces is a first-class agent that plugs straight
into [Agent Studio](https://three.ws/docs/agent-studio) and every embed surface.

## How it works

Genesis is a state machine over the platform's existing production endpoints. It
never invents a shortcut path; it orchestrates the real ones.

- **Body.** The `text` and `selfie` modes both POST to `/api/avatars/reconstruct`
  (a prompt or a photo), then poll `/api/avatars/regenerate-status` with capped
  exponential backoff (1.5s first poll, 1.4x backoff, 12s ceiling, 8-minute
  deadline). The two inputs take different engines behind that one contract:
  - **Text** builds the whole character from your words. The prompt is painted as
    one full-body reference image (a single figure in a neutral A-pose, head to
    feet in frame, plain background), reconstructed into a textured mesh, then
    auto-rigged with a humanoid skeleton. Outfit, hair, build and style all come
    from the prompt, so "a silver-haired explorer in a teal flight jacket and brown
    boots" comes back wearing exactly that.
  - **Selfie** runs the face pipeline: it reconstructs your face from the photo
    and fits it to a rigged body, which is what a likeness needs.

  Either way the avatar is only surfaced once it has a skeleton, so it animates
  straight away. The `remix` mode instead POSTs to `/api/avatars/fork`, forking a
  public avatar into a fresh one you own.
- **Agent and wallets.** Reconstruct and fork auto-provision the agent record.
  Genesis resolves it via `GET /api/agents?avatar_id=...`, then calls
  `POST /api/agents/:id/wallet/provision` to make sure both a custodial Solana
  address and a custodial EVM address exist. This works only for some
  older accounts, and three.ws holds those keys (see [Agent Wallets](https://three.ws/docs/agent-wallets) and [Custody](https://three.ws/docs/custody)).
- **Persona and voice.** `POST /api/persona/extract` synthesizes a structured
  in-character system prompt from your description. Voices load from
  `/api/tts/voices`. Your chosen name, persona, and voice are persisted with
  `PATCH /api/agents/:id`.
- **On-chain identity (optional).** The final step mints a real
  [ERC-8004](https://three.ws/docs/erc8004) identity record for the agent and returns a real tx
  hash, defaulting to Base (chain id 8453) to match the rest of the platform's EVM
  identity layer. This step is optional: the agent is fully functional without it.

## Walkthrough

1. **Open [/genesis](https://three.ws/genesis).** Pick a mode: type a prompt, drop
   a selfie, or remix one of the featured public avatars loaded from
   `/api/avatars/featured`.
2. **Sign in.** Genesis claims the agent and its wallets to your account, so
   pressing Begin requires signing in first.
3. **Kick off generation.** The step bar tracks the real reconstruction job:
   queued, generating, rigging, ready. Progress reflects the job state, not a timer.
4. **Watch the agent resolve.** Once the avatar is ready, Genesis resolves the
   auto-provisioned agent. For some older accounts it also
   provisions both wallets, and the Solana and EVM addresses appear.
5. **Name it and give it a voice.** Persona extraction proposes a system prompt from
   your prompt; edit the name and pick a voice, then save.
6. **Optionally bind an on-chain identity.** One click registers the ERC-8004 record
   and shows the returned transaction hash.
7. **You now have a complete agent.** Open it in [Agent Studio](https://three.ws/docs/agent-studio) to
   keep authoring, or drop it on a site via [Integrations](./integrations.md).

## Examples

Genesis is a browser flow, but its endpoints are the public agent APIs. This drives
the same body-generation step from a script (see
[API reference](./api-reference.md) and [Authentication](./authentication.md) for
the session cookie or bearer token):

```bash
# 1. Start a text-to-avatar reconstruction
JOB=$(curl -s -X POST https://three.ws/api/avatars/reconstruct \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $THREEWS_TOKEN" \
  -d '{"name":"Silver Explorer","prompt":"A silver-haired explorer in a teal flight jacket"}')
echo "$JOB"

# 2. Poll status until the rigged model is ready
JOB_ID=$(echo "$JOB" | python3 -c 'import sys,json;print(json.load(sys.stdin)["jobId"])')
curl -s "https://three.ws/api/avatars/regenerate-status?jobId=$JOB_ID" \
  -H "authorization: Bearer $THREEWS_TOKEN"
```

```bash
# 3. Resolve the auto-provisioned agent. The second call provisions both wallets and
#    is refused for newer accounts
AVATAR_ID=... # from the finished status payload
AGENT=$(curl -s "https://three.ws/api/agents?avatar_id=$AVATAR_ID" \
  -H "authorization: Bearer $THREEWS_TOKEN")
AGENT_ID=$(echo "$AGENT" | python3 -c 'import sys,json;print(json.load(sys.stdin)["agents"][0]["id"])')

curl -s -X POST "https://three.ws/api/agents/$AGENT_ID/wallet/provision" \
  -H "authorization: Bearer $THREEWS_TOKEN"
# returns { solana_address, wallet_address (EVM), ... } with real custodial addresses
```

## States and limits

- **Signed out.** Pressing Begin while signed out shows "Sign in first" instead of
  starting a job: generation, wallet provisioning, and identity binding all require
  sign-in (`/api/avatars/reconstruct` returns 401 unauthenticated). The auth banner
  is always reachable.
- **Generation deadline.** Reconstruction has an 8-minute deadline and the
  agent-resolve step a 60-second deadline; both surface a designed error with a
  retry action rather than hanging.
- **Rigging fallback.** If no rig model is configured or rigging fails, the pipeline
  delivers the static mesh tagged `unrigged` so you are never left empty-handed. Any
  humanoid avatar drives the pre-baked clip library via bone-name canonicalization,
  so the rig is not limited to a curated allowlist.
- **On-chain identity is optional.** Skipping it leaves a fully working agent; you can
  bind an identity later. Once written on-chain, the record cannot be undone.
- **Selfie framing.** The selfie path is a face pipeline. A clean headshot
  reconstructs far more reliably than a full-body photo. Text prompts never use it.
- **Text prompts describe one humanoid.** The text path frames a single standing
  figure for rigging, so a prompt for an object or a crowd will not produce a
  useful avatar. Use [/forge](https://three.ws/forge) for props and scenes.
- **Ownership.** The agent belongs to your account, and three.ws holds the keys of any wallet it created. Remix forks a
  public avatar into a new agent you own; it never mutates the source. A
  VRoid Hub license travels with the fork: a license that bars public agents stays
  attached, and the fork comes back as a private copy without an agent, so Genesis
  cannot finish agent setup for that source.

## Related

- [Agent Studio](https://three.ws/docs/agent-studio): keep authoring the agent Genesis created
- [Selfie to avatar](./selfie-to-avatar.md): the photo to avatar pipeline
- [Agent Wallets](https://three.ws/docs/agent-wallets) and [Custody](https://three.ws/docs/custody): the custodial keys
- [ERC-8004](https://three.ws/docs/erc8004): the on-chain identity record
- [Persona Hub](https://three.ws/docs/persona-hub): how personas are synthesized
- Pages: [/genesis](https://three.ws/genesis), [/create](https://three.ws/create), [/agent-studio](https://three.ws/agent-studio)
