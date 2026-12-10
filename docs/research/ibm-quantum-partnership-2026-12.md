# IBM Quantum: landscape and partnership options for three.ws (December 2026)

Research date: 10 December 2026. Sources: a local scrape of ibm.com/quantum (324 pages), the Qiskit documentation repository, notes on the IBM Docs cryptography trees, a review of government, big-tech and research sources published between January 2025 and 10 December 2026, and our own repo. How to rebuild the IBM corpus is covered at the end of this doc. Every claim links to the page it came from. A claim marked *(secondary)* was seen only in press coverage, because the primary page was blocked or not found, so recheck it before quoting it externally.

Companion docs: [ibm-quantum-safe-guidance-2026-12.md](ibm-quantum-safe-guidance-2026-12.md) records IBM's cryptography guidance in IBM's own words. [docs/security/nsa-pqc-advisory-2026-12.md](../security/nsa-pqc-advisory-2026-12.md) maps the December 2026 NSA advisory, and the browser and agency moves that followed, onto three.ws. This doc covers the partnership itself.

## Bottom line

1. **The strongest fit is IBM Quantum Safe, not quantum compute.** IBM's security business is selling post-quantum migration (the [IBM Quantum Safe suite](https://www.ibm.com/new/announcements/what-s-new-ibm-quantum-safe-enables-confident-post-quantum-cryptography-migration), launched 27 Oct 2026). We have already done the migration IBM tells enterprises to start: ML-KEM hybrid TLS at the edge and ML-DSA-87 co-signatures on every attestation ([docs/post-quantum.md](../post-quantum.md), [docs/security/crypto-inventory.md](../security/crypto-inventory.md)). We also publish a CycloneDX CBOM, the inventory format IBM's tools produce ([docs/security/cbom-2026-12.cdx.json](../security/cbom-2026-12.cdx.json)). That makes three.ws a reference case IBM can point to, and the subject of the X post IBM already engaged with ([docs/x-posts/2026-12-03-ibm-post-quantum-reply.md](../x-posts/2026-12-03-ibm-post-quantum-reply.md)).
2. **The timing is now.**
   - On 2 Dec 2026 ONCD, NSA and CISA said frontier AI work had turned up findings affecting some cryptography in use, and the NSA told National Security System owners to accelerate post-quantum migration at once ([joint statement](https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities), [our analysis](../security/nsa-pqc-advisory-2026-12.md)).
   - Nine companies (Amazon, Anthropic, Apple, Cloudflare, Google, Meta, Microsoft, OpenAI and Oracle) signed a statement backing that guidance the same day. IBM was not among them and issued its own ([statement](https://www.anthropic.com/news/joint-statement-post-quantum-cryptography), [IBM CEO statement](https://newsroom.ibm.com/2026-12-03-ibm-ceo-urges-immediate-action-on-post-quantum-security,-points-to-technology-and-expertise-available-today)).
   - IBM's Quantum Safe sales motion needs outside proof points this quarter, and we have one ready.
3. **The door into IBM Quantum itself is the Startup Program.** It is the only path into the IBM Quantum Network that does not start with a Flex ($72/min, 400-minute yearly minimum) or Premium contract. It has an application form, and admission is by interview ([network page](https://www.ibm.com/quantum/ibm-quantum-network)). Startups that join announce it with a press release (Bloq, Applied Quantum Software and Zapata did in 2026), so admission is also a PR moment.
4. **IBM is betting on AI agents for quantum, in the same format we use.** At QDC 2026 IBM shipped [Qiskit agent skills](https://github.com/Qiskit/skills) (the SKILL.md format) and official [Qiskit MCP servers](https://github.com/Qiskit/mcp-servers) ([QDC 2026 developer recap](https://www.ibm.com/quantum/blog/dev-tools-qdc-2026), [AI for quantum code](https://www.ibm.com/quantum/blog/ai-for-quantum-code)). IBM's own agent story stops short of agents submitting real hardware jobs, and a trust layer for that is what we sell. We already run an IBM MCP sold per call over x402 ([api/_mcpibm/](../../api/_mcpibm/)). A quantum skill for three.ws agents is cheap to build on the free Open Plan.
5. **IBM's 2026 research story is "trusted quantum computation":** results that prove their own correctness ([quantum advantage blog, 30 Jul 2026](https://www.ibm.com/quantum/blog/quantum-advantage)). Verifiable output is also our product thesis, with signed receipts and post-quantum attestations. IBM's job API returns rich metadata but signs nothing, so asking IBM to sign job results is the concrete technical ask in a partnership (see [What a quantum job receipt can honestly claim](#what-a-quantum-job-receipt-can-honestly-claim)).
6. **Two things are out of reach for now.** IBM Quantum Credits go to tenure-track faculty and professional researchers ([credits page](https://www.ibm.com/quantum/quantum-credits)). Becoming an IBM Quantum Functions partner requires our own quantum algorithm IP and a paid plan.

## IBM Quantum today

### Hardware and roadmap

| Item | State (Dec 2026) | Source |
|---|---|---|
| Nighthawk r2 | 120 qubits, released 31 Aug 2026 as `ibm_phoenix`. Over 100,000 samples/sec (25x Heron), accurate on circuits over 7,500 two-qubit gates, 400 ns qubit reset, pulse-level access. Paid plans only | [roadmap](https://www.ibm.com/quantum/roadmap), [Nighthawk r2](https://www.ibm.com/quantum/blog/nighthawk-r2), [QDC 2026](https://www.ibm.com/quantum/blog/dev-tools-qdc-2026) |
| Heron r2 `ibm_kingston` | Opened to all free Open Plan users in March 2026 | [Open Plan update](https://www.ibm.com/quantum/blog/open-plan-updates) |
| Next milestone | Link two Nighthawk r3 QPUs with modular couplers to run 10,000 operations. Two Nighthawk r2 chips joined by l-couplers reached 99% average state-transfer fidelity | [roadmap](https://www.ibm.com/quantum/roadmap), [path to Starling](https://www.ibm.com/quantum/blog/path-to-ibm-quantum-starling) |
| Starling | Fault-tolerant system planned for 2029 in Poughkeepsie: 100M gates on 200 logical qubits, using a qLDPC ("gross") code | [roadmap](https://www.ibm.com/quantum/roadmap), [large-scale FTQC](https://www.ibm.com/quantum/blog/large-scale-ftqc) |
| Blue Jay | 1 billion operations on 2,000 logical qubits by 2033 | [$10B FAQ](https://www.ibm.com/quantum/blog/10-billion-investment-faq) |
| Kookaburra | Scheduled for 2026 in the June 2025 roadmap post. No delivery has been announced, and the current roadmap page no longer lists it. Do not promise it | [2025 FTQC post](https://www.ibm.com/quantum/blog/large-scale-ftqc) |
| DARPA QBI | IBM moved to Stage C on 7 Oct 2026, with Atom Computing, Diraq and IonQ. Stage C is hands-on testing by DARPA's independent verification team, with awards up to $300M per program (a ceiling, not IBM's award) | [DARPA QBI](https://www.darpa.mil/research/programs/quantum-benchmarking-initiative), [IBM release](https://newsroom.ibm.com/2026-10-07-ibm-advances-to-stage-c-of-darpa-quantum-benchmarking-initiative) |
| Quantum advantage | IBM calls 2026 the year of advantage. Community claims are tracked publicly in the Quantum Advantage Tracker (30+ submissions by Feb 2026) | [tracker post](https://www.ibm.com/quantum/blog/quantum-advantage-tracker) |

### IBM's commitment and capital

- **More than $10B over five years.** IBM's 8-K of 28 May 2026 covers R&D, capex, manufacturing scale-up, ecosystem partnerships and acquisitions. It reports over 90 quantum systems deployed ([8-K](https://www.sec.gov/Archives/edgar/data/0000051143/000005114326000047/ibm-20260528.htm), [FAQ](https://www.ibm.com/quantum/blog/10-billion-investment-faq)). Ecosystem partnerships and acquisitions are explicit budget lines.
- **Anderon, IBM's quantum chip foundry.** It is a new IBM subsidiary. Commerce finalized a CHIPS R&D award of up to $1B to it on 16 Sep 2026, after a letter of intent on 21 May 2026 ([NIST release](https://www.nist.gov/news-events/news/2026/09/department-commerce-announces-finalization-chips-rd-award-anderon)). Press reports a matching $1B from IBM, a 300mm fab in Albany, and foundry service for competing hardware vendors *(secondary)*. Whether the federal equity condition from the May program applies to Anderon is reported inconsistently.
- **Business.** IBM signed 16 enterprise quantum engagements in 2026, including AT&T and General Motors, per its Q3 call *(secondary)*. On 9 Dec 2026 Bank of America said post-quantum demand could add a point to IBM's 2027 revenue growth, consulting-led in 2027 and recurring software after ([CNBC](https://www.cnbc.com/2026/12/09/ibm-quantum-day-post-quantum-security.html)). IBM's investor Quantum Day is today, 10 Dec 2026 ([event](https://www.ibm.com/investor/events/ibm-quantum-day-2026)). Refresh this section from its coverage.

### Names that changed

- Qiskit Runtime is now **IBM Quantum Compute Service**, and Qiskit Functions is now **IBM Quantum Functions** ([QDC 2026](https://www.ibm.com/quantum/blog/qdc-2026)). Use the new names in anything sent to IBM.
- Billing is in **Resource Units**: 1 RU equals 1 QPU minute. `Executor.run(dry_run=True)` estimates usage before a run ([QDC 2026 dev tools](https://www.ibm.com/quantum/blog/dev-tools-qdc-2026)).
- Since qiskit-ibm-runtime 0.50.0 (Oct 2026), error mitigation runs client-side through the Executor primitive. The result IBM stores and the result the client post-processes can therefore differ ([directed execution](https://www.ibm.com/quantum/blog/directed-execution)).

### Plans and pricing

| Plan | Price | Notes |
|---|---|---|
| Open | Free | 10 minutes of runtime every 28 days. Top-up: use 20 minutes in a rolling 12 months, then request 180 more minutes over the next 12 months |
| Pay-As-You-Go | $96/min | No commitment |
| Flex | $72/min | 400-minute yearly minimum. Counts as joining the Network |
| Premium | $48/min | Large commitment (5,200 minutes). Includes Functions trials and a one-year Functions license offer that ran until 31 March |
| On-Prem | Contract | IBM Quantum System Two installs |

Sources: [pricing](https://www.ibm.com/quantum/pricing), [Open Plan update](https://www.ibm.com/quantum/blog/open-plan-updates), [Functions 2026](https://www.ibm.com/quantum/blog/functions-2026), [QDC 2026 dev tools](https://www.ibm.com/quantum/blog/dev-tools-qdc-2026).

### Programs

| Program | Who it is for | Fit for us |
|---|---|---|
| IBM Quantum Network | 340+ organizations, 65+ commercial partners and startups, 35+ Innovation Centers. You join with a paid plan or through the Startup Program | Through the Startup Program |
| Startup Program | Startups building software and services on IBM's quantum stack. Members get Slack, office hours, events and Demo Days, plus deeper hardware access for projects that need it. Admission is by interview | **Yes: apply** |
| Qiskit ecosystem registry | Any project, added by pull request to [Qiskit/ecosystem](https://github.com/Qiskit/ecosystem) ([ecosystem page](https://www.ibm.com/quantum/ecosystem)) | **Yes: list the quantum skill once it ships** |
| Qiskit Advocate Program | Individuals who contribute to Qiskit, tiered with mentorship ([post](https://www.ibm.com/quantum/blog/qiskit-advocate-program)) | An engineer, not the company |
| Qiskit Fall Fest | Community-hosted events in Oct and Nov. Host applications close in July ([2026 post](https://www.ibm.com/quantum/blog/qiskit-fall-fest-2026)) | A three.ws agent hackathon in 2027 |
| IBM Quantum Functions partner | Algorithm vendors who publish a function (error handling, chemistry, optimization, PDEs). New partners debut at the yearly IBM Quantum Partner Forum. Partners write their own EULA and trial terms | Not now. We have no quantum algorithm IP |
| IBM Quantum Credits | Tenure-track faculty or professional researchers, projects sized at 5 to 10 hours of QPU time ([recipients post](https://www.ibm.com/quantum/blog/credits-recipients)) | No |
| IBM Ventures | IBM's venture arm. Invests Series A and later in companies built on IBM Quantum (2026: BQP, SQK, QodeX Quantum) | Later, once a quantum product exists |
| IBM Quantum Safe (security business) | Enterprises migrating to PQC. Sold as software, Transformation Services and a Prioritization Offer. No startup or ISV program exists | **Yes: as a reference customer and ecosystem partner** |

Sources: [network](https://www.ibm.com/quantum/ibm-quantum-network), [$10B FAQ](https://www.ibm.com/quantum/blog/10-billion-investment-faq), [startup incubator post](https://www.ibm.com/quantum/blog/quantum-startup-ecosystem), [Partner Forum 2025 functions](https://www.ibm.com/quantum/blog/application-functions-pf2025), [quantum-safe](https://www.ibm.com/quantum/quantum-safe), [IBM Ventures and BQP](https://thequantuminsider.com/2026/09/02/ibm-ventures-invests-in-bqp-as-quantum-algorithm-physics-acceleration-reaches-production/) *(secondary)*.

## What IBM is pushing right now

### 1. IBM Quantum Safe, the enterprise PQC migration business

- **The suite (27 Oct 2026)** has three products.
  - **Quantum Safe Cryptography Manager** handles discovery and posture across IT operations. It evolved from Guardium Cryptography Manager.
  - **Quantum Safe Explorer** scans source code for cryptography and generates CBOMs.
  - **Quantum Safe Proxy** adds hybrid classical and PQC TLS without code changes.
  - IBM sells the suite as five stages: Strategy, Discovery, Assessment, Remediation and Continuous governance.
- **How to try and buy it.**
  - The software has a 90-day free trial, and it is sold on IBM Marketplace and AWS Marketplace ([product page](https://www.ibm.com/products/guardium-cryptography-manager), [quantum-safe page](https://www.ibm.com/quantum/quantum-safe)).
  - The **Prioritization Offer** is free discovery for qualified clients: a crypto asset inventory, risk-ranked applications and a migration plan, with no obligation ([solutions page](https://www.ibm.com/solutions/quantum-safe)).
  - The **Quantum Safe Academy** offers two free courses with IBM digital credentials ([services page](https://www.ibm.com/services/quantum-safe)).
- **IBM's own case study.** The IBM CIO Office ran Explorer across 47M+ lines of code in 5,815 repositories and found 3,900+ issues ([product blog](https://www.ibm.com/new/product-blog/empowering-cios-to-accelerate-crypto-agility-with-ibm-quantum-safe-explorer)). Apart from that and a space-edge pilot, IBM has announced no named 2026 customer. An outside reference is what is missing.
- **IBM's own migration dates.** IBM's CISO published a three-wave plan for IBM itself on 1 Dec 2026 ([IBM newsroom](https://newsroom.ibm.com/blog-ibm-advances-post-quantum-protections-for-clients)):
  - Post-quantum key exchange for TLS, IPsec and SSH in 2027.
  - Data at rest through 2028.
  - Authentication, PKI and signatures in 2028 to 2029.
  - Completion targeted for 2029.
  - three.ws already runs post-quantum key exchange at the edge and post-quantum co-signatures on attestations, which IBM schedules for 2027 and 2028 to 2029. Our open gaps are listed in [ibm-quantum-safe-guidance-2026-12.md](ibm-quantum-safe-guidance-2026-12.md).
- **Regulatory pressure** drives the pitch. The announcement cites US Executive Order 14412, the UK NCSC, the EU PQC Roadmap, Singapore, India and Australia, with deadlines as early as 2030.
- **Distribution through AWS.** On 9 Dec 2026 IBM and AWS launched a transformation group that sells certified AI agents in AWS Marketplace and Quantum Safe Transformation Services on AWS, aimed at quantum-vulnerable cryptography "across apps, data and AI agents" ([IBM release](https://newsroom.ibm.com/2026-12-09-ibm-and-aws-launch-new-transformation-group-to-help-enterprises-scale-certified-ai-agents-and-prepare-for-quantum-risks)). AI agents are now part of IBM's Quantum Safe scope in writing.
- **The CBOM** (Cryptography Bill of Materials, the [CycloneDX CBOM](https://cyclonedx.org/capabilities/cbom/) format) is IBM's inventory artifact. IBM also open-sourced the scanners behind it.
  - [sonar-cryptography](https://github.com/IBM/sonar-cryptography) is a SonarQube plugin. In 2024 it covered Java and Python.
  - CBOMkit is IBM's open CBOM toolset.
  - Both are mentioned in [Bringing quantum-safe security to IBM Quantum Platform](https://www.ibm.com/quantum/blog/iqp-quantum-safe). That post also records that IBM made its own quantum cloud's TLS quantum-safe in 2024, so a three.ws client calling IBM Quantum negotiates hybrid TLS.
- **Open source and consortia.** IBM co-founded the [Post-Quantum Cryptography Alliance](https://pqca.org/) (Linux Foundation) and is a premier member. IBM Research vice-chairs Open Quantum Safe and leads the PQ Code Package. The PQCA Technical Advisory Committee meets every two weeks, and anyone can join those calls. IBM is also a founding member of the MITRE-backed Post-Quantum Cryptography Coalition and works with the GSMA telco task force ([consortia post](https://www.ibm.com/quantum/blog/quantum-safe-consortia)).
- **IBM's research credentials.** IBM co-developed two of the first three NIST PQC standards (ML-KEM and ML-DSA). ML-DSA is the algorithm behind our ML-DSA-87 co-signature. IBM's 3 Dec 2026 statement words it as "three of the four" standards, so quote whichever page you cite exactly.

### 2. AI agents for quantum code

QDC 2026 (11 Nov 2026) shipped:

- **Qiskit agent skills** ([repo](https://github.com/Qiskit/skills)).
  - Install with `npx skills add Qiskit/skills`, or in Claude Code with `/plugin marketplace add Qiskit/skills`.
  - Skills available: `managed-workflows-quickstart`, `migrate-qiskit-ibm-runtime`, `select-error-mitigation`, `select-sqd-eigensolver` and `simulate-fermionic-systems`.
- **Official Qiskit MCP servers** ([repo](https://github.com/Qiskit/mcp-servers)).
  - Servers: Qiskit, IBM Runtime, transpiler, docs and the community gym server. The Code Assistant server was removed.
  - The Runtime server needs an IBM Quantum token. Its calls spend billable QPU time. The repo does not list the server's tools, so whether it can submit hardware jobs is unconfirmed.
- **Managed workflows on IBM Quantum Platform**, with GPU and high-memory classical compute billed per second in RUs, and an AI skill to deploy them.

IBM's guidance post of 2 Dec 2026 asks for human approval, small validated steps and the assumption that models hallucinate. It describes agents listing devices, reading job results and running simulators, not submitting to hardware ([AI for quantum code](https://www.ibm.com/quantum/blog/ai-for-quantum-code)). The one paper found that runs an LLM multi-agent workflow on IBM hardware is SQD-Agent (arXiv 2609.39302, on `ibm_kingston`) *(secondary)*.

The shared format is the main point. IBM now ships its quantum know-how as agent skills and MCP tools, which are the same building blocks three.ws agents use and sell. The step IBM has not taken, letting an agent spend QPU time on real hardware under a policy and with an audit trail, is the step three.ws is built for.

### 3. Trusted quantum computation

On 30 Jul 2026, IBM announced three papers showing advantage-scale computations that check their own results ([quantum advantage blog](https://www.ibm.com/quantum/blog/quantum-advantage)). None was peer-reviewed at announcement.

- **IBM with UChicago** (arXiv 2607.25941) certified a fidelity lower bound for classically hard sampling using doped Clifford circuits and spacetime codes. The current version reports a bound of 0.349 at 95% confidence on a 64-qubit, depth-73 circuit. The certificate depends on the device model.
- **Qedma with RIKEN and BlueQubit** (arXiv 2607.24937) ran a 74-qubit error-mitigated Floquet dynamics estimate on Heron r3 and cross-checked it on other hardware. The authors do not claim formal advantage.
- **Algorithmiq** (arXiv 2607.25998) validated the noise model on a 56-qubit run rather than a classical answer.

Context that matters for any claim we make:

- Verification claims decay. "Peaked circuit" advantage claims were broken by a classical algorithm that solved the largest instance in about an hour on one GPU (arXiv 2604.21908, April 2026).
- Google's Quantum Echoes result ([Nature, Oct 2025](https://www.nature.com/articles/s41586-025-09526-6)) defines "verifiable" as reproducible on another quantum computer.
- Fully classical verification of arbitrary quantum jobs (Mahadev-style protocols) has only been demonstrated at around 11 qubits.

IBM's message is that a quantum result is only worth something if someone can verify it. Our receipts carry the same idea for agent work, within the limits in the next section.

## What a quantum job receipt can honestly claim

This section sets the design for the receipt that paths 2 and 3 depend on.

**IBM returns metadata but signs nothing.** IBM's job API returns the following ([job API](https://quantum.cloud.ibm.com/docs/en/api/qiskit-ibm-runtime/runtime-job-v2), [REST jobs](https://quantum.cloud.ibm.com/docs/en/api/qiskit-runtime-rest/tags/jobs)):

- Job identity: id, backend, `calibration_id` and session.
- Version and timing: the Qiskit version string, UTC timestamps for created, running and finished, and circuit execution time.
- Usage in RUs.
- The result payload, with a schema version.

IBM's secure-data page describes encryption at rest and three-year retention for active users ([secure data](https://quantum.cloud.ibm.com/docs/en/guides/secure-data)). It describes no result signing, attestation or trust model. So a signature from three.ws attests what our runtime observed through IBM's API, not what the QPU did.

**Vocabulary.** The OWASP Quantum Security Project's draft evidence ladder ([issue 54](https://github.com/OWASP/quantum-security-project/issues/54)) has five levels:

1. Unverifiable assertion.
2. Signed assertion.
3. Bound assertion.
4. Hardware-attested claim.
5. Independently verifiable claim.

A three.ws receipt over IBM's API is level 2, signed by us, with level 3 content-digest bindings. Levels 4 and 5 need IBM or hardware cooperation.

**What the receipt binds:**

1. Job identity: job id, backend, a hash of the instance CRN, session id, primitive or function id.
2. Inputs: SHA-256 of the submitted circuits and parameters, hashed at submit time (private jobs hide parameters from IBM), plus the transpiled circuit, shots and mitigation options.
3. Software: the `qiskit_version` string and runtime image. These matter because mitigation now runs client-side.
4. Timing: IBM's timestamps and execution spans (IBM documents these as loose bounds), plus our own `observed_at`.
5. Calibration: `calibration_id` and a hash of the backend properties at job start.
6. Results: a hash of IBM's raw result bytes and a hash of the client's post-processed result. Both are needed because they can differ.
7. Cost: final status and RU usage, for agent spend accounting.
8. Claim class: one of `observed_run`, `observable_estimate_with_noise_model`, `fidelity_certified`, `cross_backend_reproduced` or `advantage_candidate`. The receipt also carries evidence pointers and the date of the classical baseline, so a claim can be marked stale.
9. Chaining: the previous receipt's hash, and a Merkle root for batches.
10. Signatures: canonical JSON signed with Ed25519 and co-signed with ML-DSA-87, as our attestations are today, plus the agent id and the spend policy that authorized the job.

The receipt must say "provenance observed", never "result verified correct".

**The partnership ask.** Ask IBM to sign job id, circuit hash, result hash and calibration id on the server side. That lifts the receipt to level 3 or 4 and is something only IBM can provide. No peer-reviewed work or standard for provider-signed quantum job receipts was found, so this would be new ground for both sides.

**Randomness.** IBM offers no certified randomness service, and a Sampler run is not certified randomness.

- **NIST's CURBy beacon** is the public certified source. It runs Bell tests and emits 512-bit pulses recorded in a hash-chained, signed Twine log ([NIST](https://www.nist.gov/news-events/news/2025/06/nist-and-partners-use-quantum-mechanics-make-factory-random-numbers), [beacon](https://random.colorado.edu/)).
- **A three.ws randomness receipt** should wrap a CURBy pulse and verify its record. Commercial QRNG APIs offer at most statistical testing, not attestation.
- **The best-known certified randomness experiment** is Quantinuum with JPMorganChase in Nature, March 2025. It certified 71,313 bits and needed about 1.1x10^18 FLOPs of classical verification.

## Government and industry context (December 2026)

### Policy

| Date | What | Why it matters here |
|---|---|---|
| 2026-06-22 | **EO 14412**, "Securing the Nation Against Advanced Cryptographic Attacks", and **EO 14413**, "Ushering in the Next Frontier of Quantum Innovation" ([EO 14413 text](https://www.whitehouse.gov/presidential-actions/2026/06/ushering-in-the-next-frontier-of-quantum-innovation/)) | EO 14413's 180-day actions fall due on **2026-12-19**. DOE is to explore private partnerships to deliver at least one science-enabling quantum computer to a DOE facility, and to stand up a center that assesses quantum system performance. Expect announcements next week. IBM's summary says the order calls for an operational quantum computer by 2028 ([IBM perspective](https://www.ibm.com/think/perspectives/americas-quantum-moment-two-new-executive-orders-signal-new-era)). The order text has no such deadline, so do not repeat it |
| 2026-10-06 | **GAO-27-108740** ([report](https://files.gao.gov/reports/GAO-27-108740/index.html)) | None of 24 agencies had tested PQC or fully assessed migration funding. 19 used no automated discovery tools, and 11 cited missing vendor cost data. Measured cost data from a live deployment (handshake overhead, ML-DSA-87 sign and verify cost per receipt) is what GAO says agencies lack |
| 2026-12-02 | **ONCD, NSA and CISA joint statement**, plus **NSA advisory PP-26-4956** | Inventory all cryptography, move to TLS 1.3 with hybrid key exchange, stand up post-quantum CAs. The CNSA 2.0 acquisition date of 2027-01-01 still applies. Full mapping: [nsa-pqc-advisory-2026-12.md](../security/nsa-pqc-advisory-2026-12.md) |
| 2026-12-03 | **NIST statement** ([NIST](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security)) | NIST stays confident in ML-KEM and ML-DSA, and says it will "soon" publish a "revised and more aggressive deprecation timeline" than IR 8547 (no date yet) |
| 2026-11-25 | **EU Quantum Act proposal** ([FAQ](https://digital-strategy.ec.europa.eu/en/faqs/quantum-act-explained)) | It is not law yet. PQC requirements would apply to NIS2 public-sector procurement six months after entry into force. Quantum technology purchases would be limited to Union-controlled suppliers, a headwind for IBM in EU public buying |

### Where the hardware money goes

- **Government-hosted IBM Quantum System Two installs.**
  - RIKEN, Kobe, beside Fugaku (2025).
  - The Basque Country, the first in Europe ([IBM](https://www.ibm.com/quantum/blog/basque-quantum-leadership)).
  - Chicago, on 6 Nov 2026, with Nighthawk r2. It anchors the Illinois National Quantum Algorithm Center ([IBM release](https://newsroom.ibm.com/2026-11-06-ibm-unveils-its-most-advanced-quantum-computer-in-chicago,-marking-a-milestone-for-illinoiss-quantum-future)).
  - ETH Zurich's CSCS in Lugano, operational by end of 2026, where IBM says startups can get access ([IBM](https://www.ibm.com/quantum/blog/swiss-innovation-hub)).
  - Amaravati, India, is announced but not confirmed installed.
- **Programs without IBM.** UK ProQure Phase 1 (7 Dec 2026) funded 11 UK-based firms and not IBM ([UKRI](https://www.ukri.org/news/proqure-drives-quantum-computing-towards-commercial-reality/)).
- **DARPA application workshops.** DARPA plans workshops with end users and algorithm experts before January 2027 *(secondary)*. Its QBI page lists a workshops notice, SN-27-14, due 2026-12-30 ([DARPA QBI](https://www.darpa.mil/research/programs/quantum-benchmarking-initiative)).

### Big tech on post-quantum cryptography

| Company | Position | Source |
|---|---|---|
| Google | Its own migration done by 2029, signatures first. From 2027-03-15 (Chrome 164) Chrome blocks TLS chains with any ECDSA P-256 CA key, and may move that date earlier. Our chain is RSA end to end and passes; `npm run check:tls` now fails a P-256 CA | [timeline](https://blog.google/innovation-and-ai/technology/safety-security/cryptography-migration-timeline/), [CCADB post](https://groups.google.com/a/ccadb.org/g/public/c/E4M_IG6VT_o), [Google Cloud](https://cloud.google.com/blog/products/identity-security/moving-to-post-quantum-cryptography-how-enterprises-can-prepare-now) |
| Microsoft | Products and services on PQC by 2029 (was 2033). Edge follows Chrome's P-256 date and tells site owners to "turn on hybrid ML-KEM key agreement with X25519MLKEM768 now", the group we already serve | [security blog](https://www.microsoft.com/en-us/security/blog/2026/06/30/microsoft-advances-quantum-safe-security-as-the-risk-timeline-shifts/), [Edge blog](https://blogs.windows.com/msedgedev/2026/12/04/post-quantum-certificate-changes-coming-to-microsoft-edge/) |
| Cloudflare | Fully post-quantum by end of 2027 (was 2029). Free post-quantum Merkle Tree Certificates ready by end of Q1 2027. 73% of human traffic to Cloudflare already uses post-quantum key agreement | [Project Quantum Leap](https://blog.cloudflare.com/project-quantum-leap/) |
| Apple | X25519MLKEM768 on by default in URLSession and Network on iOS 26. CryptoKit exposes ML-KEM-768/1024 and ML-DSA-65/87, so iOS apps can verify our ML-DSA-87 receipts natively | [Apple Platform Security](https://support.apple.com/guide/security/quantum-secure-cryptography-apple-devices-secc7c82e533/web) |
| Meta | Five migration levels (PQ-Unaware to PQ-Enabled), hybrid-first, prefers ML-KEM-768 and ML-DSA-65, HQC as a fallback if ML-KEM weakens | [Meta engineering](https://engineering.fb.com/2026/04/16/security/post-quantum-cryptography-migration-at-meta-framework-lessons-and-takeaways/) |
| AWS | KMS offers ML-DSA-44/65/87 and ML-KEM keys; public ACM certificates remain classical *(secondary)* | [AWS PQC plan](https://aws.amazon.com/blogs/security/aws-post-quantum-cryptography-migration-plan) |

2029 is now the common target for Google, Microsoft and IBM.

### The lattice episode and what it means for our algorithm choice

- **The papers.** On 30 Nov 2026 Anthropic published four theory papers, including a quantum algorithm for certain structured lattice problems, the family under ML-KEM and ML-DSA.
- **The panel's verdict.** The Cryptography Incident Review Group judged the attack vastly costlier than known attacks on the standards ([CIRG statement](https://cirg.org/statements/1/)). Its advice:
  - Keep migrating.
  - Choose the highest security level an application supports.
  - Use hybrids.
  - Build in crypto-agility.
  - Standardize diverse families.
- **Agencies.** Singapore's CSA kept its timelines and still recommends ML-KEM and ML-DSA ([AD-2026-020](https://www.csa.gov.sg/alerts-and-advisories/advisories/ad-2026-020/)).
- **What we already match.** Our design matches that advice:
  - ML-DSA-87 is the highest ML-DSA level and the CNSA 2.0 level.
  - It co-signs beside Ed25519 rather than replacing it.
  - X25519MLKEM768 keeps the classical X25519 leg.
- **The open item.** We have no hash-based (SLH-DSA) signature option, which is the non-lattice family. IBM Research co-designed the lattice standards and IBM's tools already allow SLH-DSA, so an SLH-DSA fallback is a natural joint item.

### Threat estimates worth citing

| Source | Estimate |
|---|---|
| [Global Risk Institute, 2025 report](https://globalriskinstitute.org/publication/quantum-threat-timeline-report-2025b/) (published March 2026, 26 experts) | A cryptographically relevant quantum computer is 28 to 49% likely within 10 years and 51 to 70% within 15 |
| GAO-27-108740 expert survey | Most of 32 experts put the probability above 50% by 2040 |
| [Gidney, May 2025](https://arxiv.org/abs/2505.15917) | RSA-2048 with under 1 million noisy qubits in under a week |
| [Google Quantum AI, March 2026](https://arxiv.org/abs/2603.28846) | 256-bit elliptic-curve discrete log with under 1,200 logical and under 500,000 physical qubits. Disclosed with a zero-knowledge proof instead of published circuits. This is the math under every Ed25519 and secp256k1 wallet key |
| [G7 Cyber Expert Group](https://home.treasury.gov/system/files/136/G7-CEG-Quantum-Roadmap.pdf) *(secondary)* | Financial-sector critical systems by 2030 to 2032, the rest around 2035. Payment receipts are financial records, so ML-DSA-87 receipts now are early, not excessive |

## Where three.ws already stands with IBM

| Asset | Status | Where |
|---|---|---|
| IBM Partner Plus | Build-track member. One marketing benefit is still unclaimed | [data/partner-programs.json](../../data/partner-programs.json), [docs/partners.md](../partners.md) |
| IBM Community user group and Champions | User group active. The Class of 2027 Champions window closed on 4 Dec 2026, and the registry has no submission recorded | [docs/partners.md](../partners.md) |
| watsonx and Granite x402 MCP | Live. The operator pays for IBM models, and callers pay per call over x402 | [api/_mcpibm/](../../api/_mcpibm/), [docs/ibm.md](../ibm.md) |
| Agent Connect (watsonx Orchestrate catalog) | Top IBM integration target in the registry | [docs/partners.md](../partners.md) |
| Post-quantum transport | X25519MLKEM768 hybrid TLS at the public edge and on outbound calls from Cloud Run | [crypto-inventory.md](../security/crypto-inventory.md) |
| Post-quantum identity | ML-DSA-87 co-signature on every attestation and on stored x402 receipts. Keys are published in did.json | [post-quantum.md](../post-quantum.md) |
| CBOM | CycloneDX 1.6 CBOM of every cryptographic asset, generated from our inventory | [cbom-2026-12.cdx.json](../security/cbom-2026-12.cdx.json) |
| Open-source PQ scanning | `pq-scan` checks every nirholas repository, and each one carries a post-quantum map in its SECURITY.md | [scripts/pq-scan.mjs](../../scripts/pq-scan.mjs) |
| IBM engagement on X | IBM replied to our post-quantum thread | [2026-12-03 reply note](../x-posts/2026-12-03-ibm-post-quantum-reply.md) |

The [docs/ibm.md](../ibm.md) caveat still applies: our public IBM tools are not official IBM partnership deliverables and are not endorsed by IBM. Nothing below should claim otherwise until IBM signs off in writing.

## Partnership paths, ranked

Ranking weighs four things: how well the path fits what we already ship, how cheap it is to start, how much IBM gains (which decides whether they say yes), and what it does for $THREE's platform story.

### 1. Become IBM Quantum Safe's agent-economy reference case (highest fit, starts this week)

- **What.** The CBOM is published ([cbom-2026-12.cdx.json](../security/cbom-2026-12.cdx.json)). Next, serve it at `/.well-known/cbom.json` and map our controls onto IBM's three waves:
  - Transit: X25519MLKEM768, live. IBM schedules this for itself in 2027.
  - Trust and identity: ML-DSA-87 co-signatures, live. IBM schedules this for 2028 to 2029.
  - At rest: still to be documented.
- **Who to pitch.** Put the CBOM and the mapping in front of the IBM Quantum Safe team as an outside proof point for "AI agents need post-quantum identity".
  - That framing fits IBM's own pitch that service, application and AI-agent identities need crypto-agility (the HashiCorp Vault line on the [quantum-safe page](https://www.ibm.com/quantum/quantum-safe)).
  - It also fits the IBM and AWS group's scope of cryptography "across apps, data and AI agents".
- **Why IBM says yes.**
  - IBM's Quantum Safe sales motion needs live examples, and it has announced none from outside IBM in 2026.
  - IBM sat out the nine-company statement of 2 Dec, so an enterprise-and-agents story it can tell on its own is worth more to it now.
  - An agent platform that signs every receipt with ML-DSA, the algorithm IBM co-authored, is an easy story for IBM to tell.
- **Tooling.** IBM's commercial scanner covers our stack only in part, and its open-source one does not.
  - Quantum Safe Explorer 2.x scans Node.js source (`.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`). Its documented library list is Node `crypto`, `jsonwebtoken` and `node-forge`, and it recognizes ML-KEM and ML-DSA in Node `crypto`. The @noble libraries we sign ML-DSA with are not on its list.
  - Explorer's REST API returns findings as JSON only. The CBOM comes from the CLI's API-discovery scan.
  - The open-source sonar-cryptography covered only Java and Python in the 2024 post.
  - Plan: run Explorer on the 90-day trial against three.ws and compare its CBOM with ours. Where it misses @noble ML-DSA, that is a concrete detection gap to report to IBM. An IBM-produced CBOM of three.ws is a stronger artifact than one we made ourselves.
  - Contributing JavaScript detection rules (including @noble) upstream to sonar-cryptography would be a real open-source contribution IBM Research would notice.
- **Feeding our data into IBM's product.** Guardium Cryptography Manager imports third-party scans through Import profiles: Explorer discovery, Explorer analysis, and a generic CBOM profile. Metadata such as `ci_pipeline`, `branch` and `revision_id` produces commit-pinned links. GCM also has a plug-in toolkit ([import profiles](https://www.ibm.com/docs/en/SSQQH4_2.0.0/discovery/gem_importing_discovery_profiles.html), from model summaries of IBM Docs, so recheck live). Our `pq-scan` and CBOM can therefore land in a customer's GCM without IBM building anything.
- **The agent angle in IBM's own product.** Guardium Cryptography Manager 2.0.1 and later ships a built-in MCP server.
  - It runs over streamable HTTP at `/ibm/mcp/mcp`, with 26 tools covering policies, violations, crypto assets and certificates.
  - From 2.0.1.1, a dynamic-tool server exposes any OpenAPI-described backend as MCP tools, with per-tag access control.
  - IBM's example agent runs on watsonx Granite.
  - IBM is wiring its crypto posture tooling for AI agents. A three.ws agent that connects to a customer's GCM over MCP and reports on their post-quantum posture fits IBM's direction, and we already run a watsonx-backed MCP.
- **Algorithm alignment.** Our signature choice matches what IBM ships to its largest customers.
  - ML-DSA-87, the parameter set we sign with, is on GCM's quantum-safe allow-list.
  - GCM 2.0.3 policies name FIPS 203, 204 and 205, CNSA 2.0 and the X25519MLKEM768 TLS group.
  - ML-DSA-87 is also supported in z/OS ICSF on Crypto Express8 (APAR OA66395).
- **Honest gap.** IBM's tools have no Solana or Ed25519 asset type. A CBOM of three.ws lists Ed25519 and secp256k1 wallet keys as quantum-vulnerable, which only a chain protocol change can fix. That is the honest reference story: everything we control is hybrid, and the chain-fixed part is documented.
- **Also.**
  - Join the PQCA Technical Advisory Committee calls, which are free and open, and ask whether a startup membership tier exists. Paid membership needs owner approval.
  - Take the two free Quantum Safe Academy courses for IBM credentials.
  - List a "Powered by IBM" quantum-safe entry in the Partner Plus directory once a tool of ours runs on IBM's stack ([directory](https://www.ibm.com/partnerplus/directory/solutions)).
- **First step.** Serve the CBOM at `/.well-known/cbom.json` with the three-wave mapping. Then send it to the IBM contacts who engaged on X, and to Partner Plus, with the Explorer comparison as the follow-up.

### 2. Apply to the IBM Quantum Startup Program (the formal door)

- **What.** Apply at the [Startup Program form](https://forms.monday.com/forms/f72f4253406545c3c49c764aa9f256db?r=use1), linked from the [network page](https://www.ibm.com/quantum/ibm-quantum-network). Admission is by interview, and IBM looks for teams "grounded in legitimate knowledge" with a quantum angle.
- **Our pitch.**
  - **Accountable quantum jobs for AI agents.** A three.ws agent runs an IBM Quantum Compute Service job under a spend policy. The platform returns the result inside a receipt that binds circuit, backend, calibration, raw and post-processed results, co-signed with ML-DSA-87 (design: [What a quantum job receipt can honestly claim](#what-a-quantum-job-receipt-can-honestly-claim)).
  - This carries IBM's "trusted quantum computation" idea into the agent economy. It fills the gap IBM's own agent guidance leaves open: approval, spend control and audit before an agent touches hardware.
  - The ask that makes it a partnership: an IBM server-side signature over job id, circuit hash, result hash and calibration id.
- **What we get.** Network membership, office hours with IBM researchers, a Demo Day slot, the Startup Program's software-and-services channel on IBM's stack, and a joint announcement on admission.
- **Proof before applying.** Ship path 3 first, so the application links to a working demo instead of a plan.

### 3. A Qiskit skill and quantum MCP for three.ws agents (build on the free plan)

- **What.**
  - Add a quantum capability to the three.ws agent runtime, based on IBM's own [Qiskit skills](https://github.com/Qiskit/skills) and [MCP servers](https://github.com/Qiskit/mcp-servers).
  - It covers circuit building and transpiling, simulator runs, and real-QPU runs on our Open Plan allocation. That is 10 minutes every 28 days, and 180 more minutes over 12 months once we have used 20.
  - Every QPU result comes back as a receipt (path 2), and `Executor.run(dry_run=True)` prices the run in RUs before the agent's spend policy approves it.
- **Language.** Qiskit is Python with a C API. IBM documents no JavaScript binding, so the quantum leg runs as a small Python service that calls `qiskit-ibm-runtime` directly. That avoids depending on the Runtime MCP server, whose hardware-submission tools are unconfirmed.
- **Visibility.** List the skill in the [Qiskit ecosystem registry](https://github.com/Qiskit/ecosystem) by pull request once it works.
- **Resale.** A paid "IBM Quantum x402 MCP" modeled on [api/_mcpibm/](../../api/_mcpibm/), reselling QPU minutes per call, is technically simple. It needs IBM's written okay first: Open Plan time is for the account holder, and reselling compute falls under IBM Cloud terms. Ask about resale during the Startup Program interview. Do not ship resale before that answer.
- **Cost.** Free on the Open Plan, which covers Heron r2 but not Nighthawk r2. A Flex plan ($28,800 a year at the 400-minute minimum) only makes sense once paid demand exists.
- **First step.** Install the Qiskit skills and the docs and transpiler MCP servers locally. Then prototype a three.ws agent skill bundle with a free simulator path and an Open Plan QPU path.

### 4. Use the IBM relationships we already have (no cost, immediate)

- **Partner Plus.** Claim the unclaimed marketing benefit for a post-quantum agent receipts story.
- **IBM Champions.** The Class of 2027 window closed on 4 Dec 2026. Confirm whether a nomination went in. If it did not, log qualifying activity now (the user group, the CBOM post, the IBM MCP) for the next window, which is expected around Sept to Nov 2027.
- **IBM TechXchange call for speakers.** The 2026 call closed on 22 May 2026. The 2027 call is expected in spring 2027. Submit "Post-quantum signatures on every AI agent receipt", which fits IBM's Quantum Safe track.
- **IBM's PQC event series.** It started on 9 Dec 2026 with Jay Gambetta and IBM's CISO ([coverage](https://finance.yahoo.com/technology/ai/articles/ibm-accelerates-efforts-help-businesses-120000609.html)). Attend the next one and ask the CBOM question in the Q&A.
- **X.** IBM already engaged once. A follow-up thread on the CBOM (path 1) gives IBM's accounts something concrete to share.
- **Agent Connect.** Getting three.ws agents into watsonx Orchestrate remains the top IBM product integration, independent of quantum.

### 5. IBM Quantum Functions partner (not now)

This path needs a quantum algorithm or service with demonstrated value at scale, such as error mitigation, chemistry or optimization. IBM onboards partners through the yearly Partner Forum. The Functions Catalog beta now bills per RU with no upfront commitment on Premium and Flex, but users still need one of those plans. IBM's open [function templates](https://github.com/qiskit-community/qiskit-function-templates) are the free way to learn the format. Revisit if path 3 grows a real quantum workload, for example quantum-assisted portfolio optimization behind an agent skill.

### 6. IBM Ventures (later)

Worth one conversation only once paths 2 and 3 show traction. IBM Ventures invests Series A and later in companies built on IBM Quantum or Qiskit (BQP in Sep 2026, SQK and QodeX Quantum in Feb 2026, *secondary*). IBM's $10B plan names acquisitions and ecosystem partnerships as budget lines. Today we are an AI agent platform with a quantum feature, not a quantum company.

### 7. Government programs beside IBM (opportunistic)

- **DOE SBIR/STTR Fall 2026 Phase I.** 25 topics and more than $200M across phases. Pitches are due **2026-12-16**. It is open to US for-profit small businesses. Whether a topic fits AI for quantum or PQC is unconfirmed, so read the topic list first ([DOE SBIR](https://www.energy.gov/technologycommercialization/doe-small-business-innovation-research-sbir-and-small-business)).
- **NIST NCCoE.** Since 12 Nov 2026, consortium calls post on SAM.gov and the NCCoE site, not the Federal Register ([notice](https://www.nist.gov/news-events/news/2026/11/nccoe-update-change-crada-consortium-announcements)). IBM sat in the original PQC migration project. When a PQC or agent-security consortium posts, a letter of interest offering our receipt and CBOM tooling puts us in the same room as IBM.
- **EO 14413 announcements (2026-12-19).** Watch for DOE partnership models and the performance-assessment center. A DOE-hosted IBM system is plausible but stated nowhere.
- **Illinois National Quantum Algorithm Center and the CSCS hub in Lugano.** These are the two IBM System Two sites with an explicit application or startup angle. Neither publishes an intake process, so the route is a direct approach.

## 30-day plan

| # | Action | Owner | Done when |
|---|---|---|---|
| 1 | Serve the published CBOM at `/.well-known/cbom.json` with a mapping to IBM's three PQC waves | Engineering | Endpoint live, doc linked from [post-quantum.md](../post-quantum.md) |
| 2 | Quantum skill prototype on the Open Plan, with receipts for QPU results per the receipt design above | Engineering | One real Open Plan QPU job returns an ML-DSA-87-signed receipt that binds raw and post-processed results |
| 3 | Quantum Safe 90-day trial: scan three.ws with Explorer and compare its CBOM with ours | Owner signs up (license acceptance), engineering runs it | Comparison written up, detection gaps listed |
| 4 | Startup Program application with links to items 1 to 3 | Owner | Form submitted; interview date set |
| 5 | Decide on the DOE SBIR Fall pitch (due 2026-12-16) | Owner | Pitch submitted, or a recorded no |
| 6 | Claim the Partner Plus marketing benefit; confirm whether the Champions Class of 2027 nomination went in | Owner | Benefit claimed; Champions status recorded in the registry |
| 7 | Publish measured PQC cost data: handshake overhead at the edge and ML-DSA-87 sign and verify time per receipt (the "vendor cost data" GAO says agencies lack) | Engineering | Numbers in [post-quantum.md](../post-quantum.md) |
| 8 | Draft the TechXchange 2027 talk on post-quantum agent receipts, ready for the spring call | Engineering drafts, owner submits | Draft in `docs/`; submitted when the call opens |
| 9 | Join the PQCA TAC calls; ask about startup membership; take the Quantum Safe Academy courses | Engineering | Attended one call; credentials earned |
| 10 | X thread on the CBOM, replying into the IBM thread | Owner (posting is owner-gated) | Posted |
| 11 | Ingest the IBM X scrape and the IBM Quantum Day and EO 14413 coverage into the corpus, and refresh this doc | Engineering | `datasets/ibm-quantum/x/` populated, doc updated |

## Risks and open questions

- **Brand use.** Never imply IBM endorsement. "Built on IBM Quantum" or "uses IBM Quantum Safe guidance" is factual. "IBM partner for quantum" is not true until a program admits us.
- **QPU resale terms.** Unknown until IBM answers. Path 3 ships without resale.
- **Open Plan capacity.** Ten minutes a month covers demos, not a paid product. A Flex plan is a spend decision for the owner.
- **CBOM provenance.** Our CBOM is generated from our own inventory, and the published page must say so. Quantum Safe Explorer covers JavaScript, but an IBM-run or trial scan is licensed per line scanned and needs the owner's license acceptance.
- **Receipt overclaiming.** A receipt over IBM's API proves what we observed, not that the QPU computed it. Advantage claims have been spoofed classically before. The receipt carries a claim class and a baseline date for this reason.
- **Lattice confidence.** ML-DSA-87 and ML-KEM-768 share one math family. The CIRG advice is hybrids plus agility, which we follow. An SLH-DSA option is the missing piece if NIST's revised timeline asks for diversity.
- **Wording traps.** IBM says "two of the first three" NIST standards in October and "three of the four" in December. IBM describes EO 14413 as calling for a computer by 2028, which the order text does not say. EO numbers are often misprinted in press: 14412 is cryptography and 14413 is quantum innovation.
- **Unverified items, not to be quoted.** These include a Reuters report of NSA limits on AI-lab cryptography research, a reported second Anthropic and OpenAI statement of 5 Dec, Kookaburra delivery, and AWS re:Invent PQC announcements.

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
| `datasets/ibm-quantum/research-notes/` | Source notes behind the government, big-tech, IBM-corporate and verifiable-computation sections of this doc, with each source marked as opened or secondary |
| `datasets/ibm-quantum/x/` | Drop the X exports here (JSON, JSONL or CSV) from @IBM, @IBMQuantum, @IBMResearch and @qiskit |
| `datasets/ibm-quantum/manifest.json` | Status for every URL: saved, blocked or empty |

**IBM Docs (ibm.com/docs) blocks datacenter IP addresses,** including our workstation. The scraper falls back to the Wayback Machine, but the cryptography trees were not archived there. So the docs pages exist here only as summary notes, not verbatim text. To get them verbatim, run `node scripts/scrape-ibm-quantum.mjs --only docs` from a residential connection. The script picks up where the manifest left off.
