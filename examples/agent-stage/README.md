# agent-stage

A 3D agent on a shared screen that an AI assistant can control. Several people open the same link and see the same thing.

Try it: https://agent-stage.nirholas-api.workers.dev

Ask for something on your phone or watch, and the agent on the big screen shows it. It can show a Coinbase payment link as a code to scan, put up a 3D object, or ask someone in the room to approve a payout before it is sent.

**It never moves money.** Your assistant does that through its own Coinbase connection. The stage has no account, no key and no wallet.

## Use it

1. Open the page. It makes a private stage with a random address.
2. Press **Invite someone** to share that stage.
3. Copy the address shown on the page into an assistant that accepts remote MCP servers.

In Claude Code:

```bash
claude mcp add --transport http stage https://agent-stage.nirholas-api.workers.dev/mcp/YOUR_STAGE
```

Then say: "Show a coffee cup on my stage and say hello."

| Tool | What it does |
| --- | --- |
| `show_checkout` | Shows a payment link as a code. Only coinbase.com links are accepted. |
| `ask_approval`, `check_approval` | Asks the people watching to approve a payout, and waits for the answer. |
| `show_payout` | Announces a payout. With a Base transaction hash, it checks the amount onchain first. |
| `show_3d` | Puts up a ready-made CC0 object from the three.ws library. It does not generate models. |
| `say` | Makes the agent speak. |

## What you can trust

- **"Amount checked with Coinbase"** means Coinbase itself named the amount. Otherwise the card says the assistant told us.
- **"Confirmed on Base"** means the transaction has a USDC transfer of that amount.
- **Approval is an instruction, not a lock.** The assistant is told to wait for a yes. Nothing stops an assistant that ignores it from using its own Coinbase connection.
- **The address is the key.** Anyone who has it can control that stage and approve. Share it only with people you trust.

## Tested

Unit tests run offline (`npm test`, 8 tests). The live site was checked with the official MCP client library, with Claude Code, and with several browsers on one stage. It has not been tried with a real Coinbase checkout, or from a watch.

## Run your own

It is one Cloudflare Worker with a Durable Object for each stage.

```bash
npm install
npm run dev       # http://localhost:8787
npm run deploy
```

`public/uqr.js` is an unmodified copy of [uqr](https://github.com/unjs/uqr) (MIT).

Coinbase is a trademark of Coinbase, Inc. This is an independent example and is not endorsed by Coinbase.
