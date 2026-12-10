# IBM Quantum: landscape and partnership options for three.ws (December 2026)

Research date: 10 December 2026. Sources: a local scrape of ibm.com/quantum (324 pages), the Qiskit documentation repository, notes on the IBM Docs cryptography trees, and our own repo. How to rebuild that corpus is covered at the end of this doc. Every IBM claim below links to the public page it came from.

## Bottom line

1. **The strongest fit is IBM Quantum Safe, not quantum compute.** IBM's security business is selling post-quantum migration (the [IBM Quantum Safe suite](https://www.ibm.com/new/announcements/what-s-new-ibm-quantum-safe-enables-confident-post-quantum-cryptography-migration), launched 27 Oct 2026). We have already done the migration IBM tells enterprises to start: ML-KEM hybrid TLS at the edge and ML-DSA-87 co-signatures on every attestation ([docs/post-quantum.md](../post-quantum.md), [docs/security/crypto-inventory.md](../security/crypto-inventory.md)). That makes three.ws a reference case IBM can point to, and the subject of the X post IBM already engaged with ([docs/x-posts/2026-12-03-ibm-post-quantum-reply.md](../x-posts/2026-12-03-ibm-post-quantum-reply.md)).
2. **The door into IBM Quantum itself is the Startup Program.** It is the only path into the IBM Quantum Network that does not start with a Flex ($72/min, 400-minute yearly minimum) or Premium contract. It has an application form, and admission is by interview ([network page](https://www.ibm.com/quantum/ibm-quantum-network)).
3. **IBM is betting on AI agents for quantum, in the same format we use.** At QDC 2026 IBM shipped [Qiskit agent skills](https://github.com/Qiskit/skills) (the SKILL.md format) and official [Qiskit MCP servers](https://github.com/Qiskit/mcp-servers) ([QDC 2026 developer recap](https://www.ibm.com/quantum/blog/dev-tools-qdc-2026), [AI for quantum code](https://www.ibm.com/quantum/blog/ai-for-quantum-code)). We already run an IBM MCP sold per call over x402 ([api/_mcpibm/](../../api/_mcpibm/)). A quantum skill for three.ws agents is cheap to build on the free Open Plan.
4. **IBM's 2026 research story is "trusted quantum computation":** results that prove their own correctness ([quantum advantage blog, 30 Jul 2026](https://www.ibm.com/quantum/blog/quantum-advantage)). Verifiable output is also our product thesis, with signed receipts and post-quantum attestations. That gives us a natural shared talk or joint post.
5. **Two things are out of reach for now.** IBM Quantum Credits go to academic researchers only ([credits page](https://www.ibm.com/quantum/quantum-credits)). Becoming a Qiskit Functions partner requires our own quantum algorithm IP and a paid plan.

## IBM Quantum today

### Hardware and roadmap

| Item | State (Dec 2026) | Source |
|---|---|---|
| Nighthawk r2 | 120 qubits, over 100,000 samples/sec (25x Heron), accurate on circuits over 7,500 two-qubit gates, pulse-level access | [roadmap](https://www.ibm.com/quantum/roadmap), [QDC 2026](https://www.ibm.com/quantum/blog/dev-tools-qdc-2026) |
| Heron r2 `ibm_kingston` | Opened to all free Open Plan users in March 2026 | [Open Plan update](https://www.ibm.com/quantum/blog/open-plan-updates) |
| Starling | Fault-tolerant system planned for 2029: 100M gates on 200 logical qubits | [roadmap](https://www.ibm.com/quantum/roadmap) |
| DARPA QBI | IBM advanced to Stage C, the independent test and evaluation phase | [roadmap](https://www.ibm.com/quantum/roadmap) |
| Kookaburra | Named in the 2025 roadmap posts. The current roadmap page no longer lists it | [2025 roadmap post](https://www.ibm.com/quantum/blog/ibm-quantum-roadmap-2025) |
| Quantum advantage | IBM calls 2026 the year of advantage. Community claims are tracked publicly in the Quantum Advantage Tracker | [tracker post](https://www.ibm.com/quantum/blog/quantum-advantage-tracker) |

### Plans and pricing

| Plan | Price | Notes |
|---|---|---|
| Open | Free | 10 minutes of runtime every 28 days. One-time promo: log 20 minutes in 12 months, then opt in to 180 minutes over the next 12 months |
| Pay-As-You-Go | $96/min | No commitment |
| Flex | $72/min | 400-minute yearly minimum. Counts as joining the Network |
| Premium | $48/min | Large commitment (5,200 minutes). Includes Functions trials and a one-year Functions license offer that ran until 31 March |
| On-Prem | Contract | IBM Quantum System Two installs |

Sources: [pricing](https://www.ibm.com/quantum/pricing), [Open Plan update](https://www.ibm.com/quantum/blog/open-plan-updates), [Functions 2026](https://www.ibm.com/quantum/blog/functions-2026).

### Programs

| Program | Who it is for | Fit for us |
|---|---|---|
| IBM Quantum Network | 325+ members, 65+ commercial partners and startups, 70+ industry clients, 35+ Innovation Centers. You join with a paid plan or through the Startup Program | Through the Startup Program |
| Startup Program | Startups building software and services on IBM's quantum stack. Members get Slack, office hours, events and Demo Days, plus deeper hardware access for projects that need it. Admission is by interview | **Yes: apply** |
| Qiskit Functions Catalog partner | Algorithm vendors who publish a function (error handling, chemistry, optimization, PDEs). New partners debut at the yearly IBM Quantum Partner Forum. Partners write their own EULA and trial terms | Not now. We have no quantum algorithm IP |
| IBM Quantum Credits | Academic, tenure-track researchers only | No |
| IBM Ventures | IBM's venture arm. It has backed quantum startups | Later, once a quantum product exists |
| IBM Quantum Safe (security business) | Enterprises migrating to PQC. Sold as software, Transformation Services and a Prioritization Offer | **Yes: as a reference customer and ecosystem partner** |

Sources: [network](https://www.ibm.com/quantum/ibm-quantum-network), [startup incubator post](https://www.ibm.com/quantum/blog/quantum-startup-ecosystem), [Partner Forum 2025 functions](https://www.ibm.com/quantum/blog/application-functions-pf2025), [credits](https://www.ibm.com/quantum/quantum-credits), [quantum-safe](https://www.ibm.com/quantum/quantum-safe).

## What IBM is pushing right now

### 1. IBM Quantum Safe, the enterprise PQC migration business

- **The suite (27 Oct 2026)** has three products.
  - **Quantum Safe Cryptography Manager** handles discovery and posture across IT operations. It evolved from Guardium Cryptography Manager.
  - **Quantum Safe Explorer** scans source code for cryptography and generates CBOMs.
  - **Quantum Safe Proxy** adds hybrid classical and PQC TLS without code changes.
  - IBM sells the suite as five stages: Strategy, Discovery, Assessment, Remediation and Continuous governance.
- **IBM's roadmap** migrates in three waves: data in transit, data at rest, and trust and identity ([quantum-safe page](https://www.ibm.com/quantum/quantum-safe)).
- **Regulatory pressure** drives the pitch. The announcement cites US Executive Order 14412, the UK NCSC, the EU PQC Roadmap, Singapore, India and Australia, with deadlines as early as 2030.
- **The CBOM** (Cryptography Bill of Materials, the [CycloneDX CBOM](https://cyclonedx.org/capabilities/cbom/) format) is IBM's inventory artifact. IBM also open-sourced the scanners behind it.
  - [sonar-cryptography](https://github.com/IBM/sonar-cryptography) is a SonarQube plugin. In 2024 it covered Java and Python.
  - CBOMkit is IBM's open CBOM toolset.
  - Both are mentioned in [Bringing quantum-safe security to IBM Quantum Platform](https://www.ibm.com/quantum/blog/iqp-quantum-safe).
- **Open source.** IBM co-founded the [Post-Quantum Cryptography Alliance](https://pqca.org/) (Linux Foundation) and is a premier member. IBM Research vice-chairs Open Quantum Safe and leads the PQ Code Package. The PQCA Technical Advisory Committee meets every two weeks, and anyone can join those calls ([consortia post](https://www.ibm.com/quantum/blog/quantum-safe-consortia)).
- **IBM's research credentials.** IBM co-developed two of the first three NIST PQC standards (ML-KEM and ML-DSA). ML-DSA is the algorithm behind our ML-DSA-87 co-signature.

### 2. AI agents for quantum code

QDC 2026 (11 Nov 2026) shipped:

- **Qiskit agent skills** ([repo](https://github.com/Qiskit/skills)).
  - Install with `npx skills add Qiskit/skills` or the Claude Code plugin marketplace.
  - Skills available: `migrate-qiskit-ibm-runtime`, `select-error-mitigation`, and a pair of fermionic-simulation skills.
- **Official Qiskit MCP servers** ([repo](https://github.com/Qiskit/mcp-servers)).
  - Servers: Qiskit, IBM Runtime, transpiler, docs and gym.
  - The Runtime server needs an IBM Quantum token. Its calls spend billable QPU time.
- **Managed workflows on IBM Quantum Platform**, with an AI skill to deploy them.

The shared format is the main point. IBM now ships its quantum know-how as agent skills and MCP tools, which are the same building blocks three.ws agents use and sell.

### 3. Trusted quantum computation

On 30 Jul 2026, three papers showed advantage computations that check their own results:

- **IBM with UChicago** certified classically hard sampling using doped Clifford circuits and spacetime codes.
- **Algorithmiq** validated the computation process rather than a classical answer.
- **Qedma** contributed the third paper.

Source: [quantum advantage blog](https://www.ibm.com/quantum/blog/quantum-advantage). IBM's message is that a quantum result is only worth something if someone can verify it. Our receipts carry the same idea for agent work.

## Where three.ws already stands with IBM

| Asset | Status | Where |
|---|---|---|
| IBM Partner Plus | Build-track member. One marketing benefit is still unclaimed | [data/partner-programs.json](../../data/partner-programs.json), [docs/partners.md](../partners.md) |
| IBM Community user group and Champions | User group active. The Class of 2027 Champions window closed on 4 Dec 2026, and the registry has no submission recorded | [docs/partners.md](../partners.md) |
| watsonx and Granite x402 MCP | Live. The operator pays for IBM models, and callers pay per call over x402 | [api/_mcpibm/](../../api/_mcpibm/), [docs/ibm.md](../ibm.md) |
| Agent Connect (watsonx Orchestrate catalog) | Top IBM integration target in the registry | [docs/partners.md](../partners.md) |
| Post-quantum transport | X25519MLKEM768 hybrid TLS at the public edge and on outbound calls from Cloud Run | [crypto-inventory.md](../security/crypto-inventory.md) |
| Post-quantum identity | ML-DSA-87 co-signature on every attestation and on stored x402 receipts. Keys are published in did.json | [post-quantum.md](../post-quantum.md) |
| IBM engagement on X | IBM replied to our post-quantum thread | [2026-12-03 reply note](../x-posts/2026-12-03-ibm-post-quantum-reply.md) |

The [docs/ibm.md](../ibm.md) caveat still applies: our public IBM tools are not official IBM partnership deliverables and are not endorsed by IBM. Nothing below should claim otherwise until IBM signs off in writing.

## Partnership paths, ranked

Ranking weighs four things: how well the path fits what we already ship, how cheap it is to start, how much IBM gains (which decides whether they say yes), and what it does for $THREE's platform story.

### 1. Become IBM Quantum Safe's agent-economy reference case (highest fit, starts this week)

- **What.** Publish a machine-readable CBOM for three.ws in CycloneDX format, generated from [docs/security/crypto-inventory.md](../security/crypto-inventory.md). Then map our controls onto IBM's three waves:
  - Transit: X25519MLKEM768, which is live.
  - Trust and identity: ML-DSA-87 co-signatures, which are live.
  - At rest: still to be documented.
- **Who to pitch.** Put the CBOM and the mapping in front of the IBM Quantum Safe team as an outside proof point for "AI agents need post-quantum identity". That framing fits their pitch that service, application and AI-agent identities need crypto-agility (the HashiCorp Vault line on the [quantum-safe page](https://www.ibm.com/quantum/quantum-safe)).
- **Why IBM says yes.** IBM's Quantum Safe sales motion needs live examples. An agent platform that signs every receipt with ML-DSA, the algorithm IBM co-authored, is an easy story for IBM to tell.
- **Tooling.** IBM's commercial scanner covers our stack, but its open-source one may not.
  - Quantum Safe Explorer 2.x scans Node.js source (`.js`, `.mjs`, `.cjs`, `.ts`). It runs crypto-agile, FIPS and quantum-safe compliance checks on JavaScript and TypeScript, and emits CycloneDX CBOM JSON.
  - The open-source sonar-cryptography covered only Java and Python in the 2024 post.
  - Best path: generate our own CBOM from the inventory with a small script. Then ask IBM, as part of the reference-case pitch, to run Quantum Safe Explorer on the repo so the two can be compared. An IBM-produced CBOM of three.ws is a stronger artifact than one we made ourselves.
  - Contributing JavaScript detection rules upstream to sonar-cryptography would be a real open-source contribution IBM Research would notice.
- **The agent angle in IBM's own product.** Guardium Cryptography Manager 2.0.1 and later ships a built-in MCP server: streamable HTTP at `/ibm/mcp/mcp`, with 26 tools covering policies, violations, crypto assets and certificates. IBM's own example agent runs on watsonx Granite. IBM is wiring its crypto posture tooling for AI agents. A three.ws agent that connects to a customer's GCM over MCP and reports on their post-quantum posture fits IBM's direction, and we already run a watsonx-backed MCP.
- **Algorithm alignment.** ML-DSA-87, the parameter set we sign with, is on GCM's quantum-safe allow-list. Its policies name FIPS 203, 204 and 205 and CNSA 2.0. ML-DSA-87 is also supported in z/OS ICSF on Crypto Express8 (APAR OA66395). Our signature choice matches what IBM ships to its largest customers.
- **Also.** Join the PQCA Technical Advisory Committee calls, which are free and open. Ask whether a startup membership tier exists. Paid membership needs owner approval.
- **First step.** Write `scripts/generate-cbom.mjs`, which outputs `public/.well-known/cbom.json`, plus a docs page. Then send it to the IBM contacts who engaged on X, and to Partner Plus.

### 2. Apply to the IBM Quantum Startup Program (the formal door)

- **What.** Apply at the [Startup Program form](https://forms.monday.com/forms/f72f4253406545c3c49c764aa9f256db?r=use1), linked from the [network page](https://www.ibm.com/quantum/ibm-quantum-network). Admission is by interview, and IBM looks for teams "grounded in legitimate knowledge" with a quantum angle.
- **Our pitch.**
  - **Verifiable quantum jobs for AI agents.** A three.ws agent runs a Qiskit Runtime job, and the platform returns the result inside a signed receipt with an ML-DSA-87 co-signature. The receipt binds the circuit hash, the backend, the job id and the result.
  - This carries IBM's "trusted quantum computation" idea into the agent economy, and it ties directly to IBM's research message for 2026.
- **What we get.** Network membership, office hours with IBM researchers, a Demo Day slot, and the Startup Program's software-and-services channel on IBM's stack.
- **Proof before applying.** Ship path 3 first, so the application links to a working demo instead of a plan.

### 3. A Qiskit skill and quantum MCP for three.ws agents (build on the free plan)

- **What.**
  - Add a quantum capability to the three.ws agent runtime, based on IBM's own [Qiskit skills](https://github.com/Qiskit/skills) and [MCP servers](https://github.com/Qiskit/mcp-servers).
  - It covers circuit building and transpiling, simulator runs, and real-QPU runs on our Open Plan allocation. That is 10 minutes every 28 days, and 180 minutes over 12 months once we qualify for the one-time promo.
  - Every QPU result comes back as a signed receipt (path 2).
- **Resale.** A paid "IBM Quantum x402 MCP" modeled on [api/_mcpibm/](../../api/_mcpibm/), reselling QPU minutes per call, is technically simple. It needs IBM's written okay first: Open Plan time is for the account holder, and reselling compute falls under IBM Cloud terms. Ask about resale during the Startup Program interview. Do not ship resale before that answer.
- **Cost.** Free on the Open Plan. A Flex plan ($28,800 a year at the 400-minute minimum) only makes sense once paid demand exists.
- **First step.** Install the Qiskit skills and the docs and transpiler MCP servers locally. Then prototype a three.ws agent skill bundle with a free simulator path and an Open Plan QPU path.

### 4. Use the IBM relationships we already have (no cost, immediate)

- **Partner Plus.** Claim the unclaimed marketing benefit for a post-quantum agent receipts story.
- **IBM Champions.** The Class of 2027 window closed on 4 Dec 2026. Confirm whether a nomination went in. If it did not, log qualifying activity now (the user group, the CBOM post, the IBM MCP) for the next window, which is expected around Sept to Nov 2027.
- **IBM TechXchange call for speakers.** The 2026 call closed on 22 May 2026. The 2027 call is expected in spring 2027. Submit "Post-quantum signatures on every AI agent receipt", which fits IBM's Quantum Safe track.
- **X.** IBM already engaged once. A follow-up thread on the CBOM (path 1) gives IBM's accounts something concrete to share.
- **Agent Connect.** Getting three.ws agents into watsonx Orchestrate remains the top IBM product integration, independent of quantum.

### 5. Qiskit Functions partner (not now)

This path needs a quantum algorithm or service with demonstrated value at scale, such as error mitigation, chemistry or optimization. IBM onboards partners through the yearly Partner Forum, and users need Premium or Flex plans to run functions. Revisit if path 3 grows a real quantum workload, for example quantum-assisted portfolio optimization behind an agent skill.

### 6. IBM Ventures (later)

Worth one conversation only once paths 2 and 3 show traction. IBM Ventures backs quantum startups that grow IBM's ecosystem. Today we are an AI agent platform with a quantum feature, not a quantum company.

## 30-day plan

| # | Action | Owner | Done when |
|---|---|---|---|
| 1 | CBOM generator and `/.well-known/cbom.json`, plus a mapping to IBM's three PQC waves | Engineering | Endpoint live, doc linked from [post-quantum.md](../post-quantum.md) |
| 2 | Quantum skill prototype on the Open Plan, with signed receipts for QPU results | Engineering | One real Open Plan QPU job returns an ML-DSA-87-signed receipt |
| 3 | Startup Program application with links to items 1 and 2 | Owner | Form submitted; interview date set |
| 4 | Claim the Partner Plus marketing benefit; confirm whether the Champions Class of 2027 nomination went in | Owner | Benefit claimed; Champions status recorded in the registry |
| 5 | Draft the TechXchange 2027 talk on post-quantum agent receipts, ready for the spring call | Engineering drafts, owner submits | Draft in `docs/`; submitted when the call opens |
| 6 | Join the PQCA TAC calls; ask about startup membership | Engineering | Attended one call |
| 7 | X thread on the CBOM, replying into the IBM thread | Owner (posting is owner-gated) | Posted |
| 8 | Ingest the IBM X scrape into the corpus and refresh this doc's "what IBM is pushing" section | Engineering | `datasets/ibm-quantum/x/` populated, doc updated |

## Risks and open questions

- **Brand use.** Never imply IBM endorsement. "Built on IBM Quantum" or "uses IBM Quantum Safe guidance" is factual. "IBM partner for quantum" is not true until a program admits us.
- **QPU resale terms.** Unknown until IBM answers. Path 3 ships without resale.
- **Open Plan capacity.** Ten minutes a month covers demos, not a paid product. A Flex plan is a spend decision for the owner.
- **CBOM provenance.** Our first CBOM is generated from our own inventory, and the published page must say so. Quantum Safe Explorer covers JavaScript, but it is a licensed IBM product, so an IBM-run scan depends on IBM agreeing to it.

## The research corpus

Raw IBM content is IBM copyright. It lives under `datasets/ibm-quantum/`, which is gitignored, and is never committed. Rebuild it with:

```bash
node scripts/scrape-ibm-quantum.mjs                # site + IBM Docs + Qiskit docs
node scripts/scrape-ibm-quantum.mjs --only docs    # just the IBM Docs cryptography trees
node scripts/scrape-ibm-quantum.mjs --refresh      # refetch pages already saved
```

| Path | Contents |
|---|---|
| `datasets/ibm-quantum/raw/site/` | 324 ibm.com/quantum, Quantum Safe, Guardium and Think pages as Markdown with source front matter |
| `datasets/ibm-quantum/corpus/ibm-site.md` | The same pages in one file, for grep and LLM context |
| `datasets/ibm-quantum/qiskit-documentation/` | Sparse clone of Qiskit/documentation (Apache-2.0): guides, tutorials, learning |
| `datasets/ibm-quantum/raw/docs-notes/` | Notes on 114 IBM Docs pages, with `INDEX.md`: IBM i 7.4 cryptography (30), Quantum Safe Explorer (28), Guardium Cryptography Manager (25), Guardium Quantum Safe (17), z/OS ICSF quantum-safe (14). They are model summaries, not verbatim text, so recheck any detail you rely on against the live page |
| `datasets/ibm-quantum/x/` | Drop the X exports here (JSON, JSONL or CSV) from @IBM, @IBMQuantum, @IBMResearch and @qiskit |
| `datasets/ibm-quantum/manifest.json` | Status for every URL: saved, blocked or empty |

**IBM Docs (ibm.com/docs) blocks datacenter IP addresses,** including our workstation. The scraper falls back to the Wayback Machine, but the cryptography trees were not archived there. So the docs pages exist here only as summary notes, not verbatim text. To get them verbatim, run `node scripts/scrape-ibm-quantum.mjs --only docs` from a residential connection. The script picks up where the manifest left off.
