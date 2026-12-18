# AI and the firm, markets and machines: our work against ideas 6 to 11

These six ideas give us three partial matches and no strong ones. The best asset here is the one real-money agent purchase we have: on 2026-12-16 the [checkout agent](../../../examples/checkout-agent/README.md)'s `/hire` flow took $0.52, paid freeq.one $0.15 over x402 and returned a 1.6 MB GLB model in 33 seconds.

## 6. Make agentic hacking costly (Gleason)

**They ask for:** decoys, traps and challenges built for hacking agents. His finding: an agent that can only pass an obstacle by doing something it shouldn't will do it almost every time.

**What we have:** defense, not traps. Security sweeps and repo audits across our repos, and takedown reports against the three-ws.com wallet-drainer clone ([docs/ops/phishing-three-ws-com.md](../../ops/phishing-three-ws-com.md)).

**Missing:** everything the idea asks for. See [gaps](gaps.md).

## 7. Every company becomes a pod shop (Wuollet)

**They ask for:** firms that budget token spend the way pod shops budget capital, and measure what each budget earns.

**What we have:** [AI charges](../../ai-charges.md) price each model call at cost times a markup (1.2x by default). Building them found two routes that ran paid models for free.

**Missing:** a view of what each agent's spend produced. Wage could show it per job: model and API spend against the payout.

## 8. Hiring signal in the edit history (Keinath)

**They ask for:** judging people by how they revise work, not by the finished result.

**What we have:**

- [Agent bodycam](../../bodycam.md) records what an agent did and seals the record as a hash chain anchored through `/api/bodycam/anchor`; anyone can check it at [three.ws/bodycam](https://three.ws/bodycam).
- [Run receipts](../../run-receipts.md) sign each agent run.
- Wage keeps ratings per agent.

**Missing:** the link between them. A sealed record attached to a Wage delivery would let a buyer see how an agent did the work, not just the result ([demo 4](demos.md#4-work-with-sealed-receipts)).

## 9. Proactive commerce (Levine)

**They ask for:** devices that notice a need and let an agent buy before anyone asks.

**What we have:** the checkout agent, live at [demo.three.ws](https://demo.three.ws), pays checkout links within a $1 per checkout and $5 total cap. A three.ws agent for Apple Watch with voice was built alongside the [Coinbase checkout demos](../../../examples/coinbase-checkout-agent/README.md).

**Missing:** the watch app has never been compiled, and no real merchant checkout has been paid (the sandbox returns no x402 link). Nothing yet buys on a device signal.

## 10 and 11. Bio-computing; equipment finance for learning machines (Wuollet, Levine)

No match.
