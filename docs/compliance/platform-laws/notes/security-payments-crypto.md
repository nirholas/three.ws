# Security standards, payment rules and crypto rules for online platforms (status as of 2026-12-15)

**How to read this file**
- Status tags: **[IN FORCE]** law that applies today. **[FINAL, NOT YET EFFECTIVE]**. **[PROPOSED]**. **[STAFF POSITION]** non-binding agency staff relief. **[CONTRACT]** binding only through a contract (card networks, customers). **[VOLUNTARY]**.
- "(primary)" = the official document was opened. "(secondary)" = law firm, trade press or vendor page, some seen only as a search excerpt. "(unverified)" = could not be confirmed.
- The shared web-search quota ran out partway through. Topics that could only be handled by opening known official URLs, or not at all, are listed under Gaps.
- Not legal advice. General privacy, accessibility, NIS2 and the Cyber Resilience Act are covered by other researchers.

---

# PART A: SECURITY BASELINE

## A1. What is legally mandatory, contractual, or voluntary?

### Takeaway
For an ordinary US website there is no single federal security statute. The binding duties come from "reasonable safeguards" laws such as New York's SHIELD Act, sector rules (FTC Safeguards Rule, NYDFS Part 500, SEC disclosure) and contracts (PCI DSS). SOC 2, ISO 27001, NIST CSF, CIS and OWASP are voluntary, but Texas law gives small firms a damages shield if they follow one of them. Becoming a money transmitter turns the FTC Safeguards Rule on.

### Cited Findings

**Summary table**

| Item | Class | Who it binds | Status |
|---|---|---|---|
| NY SHIELD Act, GBL 899-bb | Law | Anyone holding New York residents' private information | IN FORCE |
| FTC Safeguards Rule, 16 CFR 314 | Law | Non-bank "financial institutions", incl. firms that regularly wire money for consumers | IN FORCE |
| NYDFS 23 NYCRR 500 | Law | DFS licensees (incl. BitLicense and money transmitters) | IN FORCE, all phases live since 1 Nov 2025 |
| SEC Item 1.05 / Item 106 | Law | SEC-reporting public companies | IN FORCE; repeal requested, not proposed |
| CIRCIA | Law, rule pending | Critical-infrastructure entities | FINAL RULE UNDER WHITE HOUSE REVIEW; no reporting duty yet |
| DORA (EU) 2022/2554 | Law | EU financial entities incl. authorised crypto firms | IN FORCE since 17 Jan 2025 |
| PCI DSS v4.0.1 | Contract | Anyone who stores, processes or transmits card data | Fully effective since 31 Mar 2025 |
| CA/Browser Forum certificate limits | Industry rule on CAs, felt by every HTTPS site | All public TLS certificates | 200-day tier live; 100 days on 15 Mar 2027 |
| SOC 2, ISO 27001/27701/42001 | Voluntary (often demanded by customers) | - | - |
| NIST CSF 2.0, Privacy Framework 1.1, AI RMF, CIS, OWASP | Voluntary | - | - |

**New York SHIELD Act [IN FORCE]** (primary)
- Any person or business that owns or licenses computerized private information of a New York resident must "develop, implement and maintain reasonable safeguards". The program covers administrative (security coordinator, risk assessment, training, vendor contracts), technical (detect, respond, test) and physical (disposal) safeguards. - [NY GBL 899-bb](https://www.nysenate.gov/legislation/laws/GBS/899-BB)
- Small business = any one of: fewer than 50 employees, under $3 million gross revenue in each of the last three years, or under $5 million year-end assets. These firms may scale safeguards to size. - [NY GBL 899-bb](https://www.nysenate.gov/legislation/laws/GBS/899-BB)
- Enforcer: NY Attorney General, with civil penalties under GBL 350-d. No private right of action. Firms compliant with GLBA, HIPAA or Part 500 are deemed compliant. - [NY GBL 899-bb](https://www.nysenate.gov/legislation/laws/GBS/899-BB)

**FTC Safeguards Rule, 16 CFR Part 314 [IN FORCE]** (primary)
- "A business that regularly wires money to and from consumers is a financial institution" under the rule, so a platform that becomes a money transmitter for consumers is in scope. - [16 CFR 314.2](https://www.law.cornell.edu/cfr/text/16/314.2)
- Duties: a named Qualified Individual, written risk assessment, access control, encryption of customer information in transit and at rest, secure development practices, MFA for anyone accessing any information system, disposal within two years of last use, change management, logging and monitoring of user activity, testing. - [16 CFR 314.4](https://www.law.cornell.edu/cfr/text/16/314.4)
- Some elements do not apply to institutions holding information on fewer than 5,000 consumers. - [16 CFR 314.6](https://www.law.cornell.edu/cfr/text/16/314.6)

**NYDFS cybersecurity rule, 23 NYCRR Part 500 [IN FORCE]**
- Covers anyone operating under, or required to operate under, a licence or similar authorisation under New York Banking, Insurance or Financial Services Law. (primary) - [NYDFS cybersecurity page](https://www.dfs.ny.gov/industry_guidance/cybersecurity)
- The last phase of the 2023 amendment took effect 1 November 2025. (secondary) - [Hogan Lovells](https://www.hlc.com/en/publications/nydfs-final-set-of-cybersecurity-requirements-under-amended-part-500-take-effect-november-1-2025)
- Incident notice: within 72 hours of determining an incident occurred, including at a third-party provider. Extortion payment: notice within 24 hours, written explanation within 30 days. Annual certification or acknowledgment of non-compliance by 15 April, signed by the top executive and CISO. (primary) - [23 NYCRR 500.17](https://www.law.cornell.edu/regulations/new-york/23-NYCRR-500.17)
- MFA is required for any individual accessing any information system. Firms with the limited exemption need it for remote access, third-party cloud apps holding nonpublic information, and all privileged accounts. (primary) - [23 NYCRR 500.12](https://www.law.cornell.edu/regulations/new-york/23-NYCRR-500.12)
- Limited exemption: fewer than 20 employees and contractors, or under $7.5 million gross annual revenue in each of three years, or under $15 million total assets. It removes sections such as CISO, penetration testing, audit trail, incident response and encryption (500.4, 500.5, 500.6, 500.8, 500.10, parts of 500.14, 500.15, 500.16), not the whole rule. (primary) - [23 NYCRR 500.19](https://www.law.cornell.edu/regulations/new-york/23-NYCRR-500.19)
- 2026 DFS guidance includes frontier-AI model risks (21 May 2026), risk assessment (10 Sep 2026) and a post-quantum transition advisory (3 Dec 2026). (primary) - [NYDFS cybersecurity page](https://www.dfs.ny.gov/industry_guidance/cybersecurity)

**SEC cyber disclosure [IN FORCE]**
- Form 8-K Item 1.05: disclose a material cyber incident within four business days of deciding it is material. Delay only if the US Attorney General certifies a national-security or public-safety risk in writing. Reg S-K Item 106: annual 10-K description of risk processes, board oversight and management role. Public companies only. (primary) - [SEC release 2023-139](https://www.sec.gov/newsroom/press-releases/2023-139)
- Bank and securities trade groups asked the SEC to rescind it (File 4-856; repeated April 2026). No SEC repeal proposal was found. (secondary) - [joint trades letter coverage](https://www.freewritings.law/2026/04/cybersecurity-focused-regulation-s-k-joint-trades-comment-letter/), [status explainer, Nov 2026](https://farhatlectures.com/sec-cybersecurity-disclosure-rules/)

**CIRCIA [NOT YET IN FORCE]**
- On 15 Dec 2026 the White House rule-review list shows "CIRCIA Reporting Requirements", RIN 1670-AA04, stage Final Rule, status Pending Review, received 1 Oct 2026. (primary) - [reginfo.gov EO 12866 review list](https://www.reginfo.gov/public/do/eoReviewSearch)
- Proposed duties: report covered incidents within 72 hours and ransom payments within 24 hours. (primary is the 2024 proposal) - [Federal Register NPRM](https://www.federalregister.gov/documents/2024/04/04/2024-06526/cyber-incident-reporting-for-critical-infrastructure-act-circia-reporting-requirements)
- Commentators expect an effective date in early 2027. This is an estimate, not a CISA date. (secondary) - [Lexology](https://www.lexology.com/library/detail.aspx?g=a2e7d6a0-1da2-41b6-be95-54a8f0af2fcd)

**Texas safe harbour, SB 2610, Bus. & Com. Code ch. 542 [IN FORCE]** (primary)
- A Texas business with fewer than 250 employees that had a conforming program at the time of a breach cannot be made to pay exemplary (punitive) damages. Under 20 employees: simplified requirements, including password policies and training. 20-99 employees: moderate requirements including CIS Controls Implementation Group 1. 100-249: a recognised framework (NIST CSF, 800-53, 800-171, FedRAMP, CIS, ISO 27000 series, HITRUST, SCF, SOC 2 Type 2), plus PCI DSS where relevant. - [SB 2610 enrolled text](https://capitol.texas.gov/tlodocs/89R/billtext/html/SB02610F.htm)

### Inferences
- A small site can treat "NY SHIELD + FTC-style safeguards" as its practical US legal floor, because almost any national site holds some New York resident data.
- The Safeguards Rule is the first security rule that switches on when a platform starts moving customer money.
- Texas's tiering is the clearest official signal on what "reasonable" means by headcount.

### Gaps
- FTC Act Section 5 "unfair security" enforcement, the 2026 FTC civil penalty amount, and other state safeguards laws (e.g. Massachusetts 201 CMR 17, Ohio and Utah safe harbours) were not re-verified here.
- The FTC Safeguards breach-notice rule (500+ consumers, 30 days) was not opened, so it is not stated as verified.
- California's cybersecurity-audit rules under the CCPA fall to the privacy researcher.

---

## A2. PCI DSS v4.0.1: payment page scripts, SAQ A, and hosted checkout

### Takeaway
PCI DSS is a contract duty, not a law. If Stripe (or similar) hosts the payment page by redirect, the merchant is usually on SAQ A and the script-attack eligibility question does not apply. If the payment form is embedded in the merchant's page by iframe, the merchant must either apply 6.4.3/11.6.1-style script controls or hold a written confirmation from the processor.

### Cited Findings
- Requirements 6.4.3 (inventory, authorise and check the integrity of payment page scripts), 11.6.1 (detect tampering with the page and headers) and 12.3.1 became effective 31 March 2025. (effective date primary) - [PCI SSC blog on SAQ A](https://blog.pcisecuritystandards.org/important-updates-announced-for-merchants-validating-to-self-assessment-questionnaire-a)
- SAQ A (January 2025 version, effective 31 March 2025) removed 6.4.3, 11.6.1 and 12.3.1, and added an eligibility criterion: confirm "their site is not susceptible to attacks from scripts that could affect the merchant's e-commerce system(s)". PCI SSC says this does not remove the underlying requirements from PCI DSS. (primary) - [PCI SSC blog on SAQ A](https://blog.pcisecuritystandards.org/important-updates-announced-for-merchants-validating-to-self-assessment-questionnaire-a)
- SAQ A covers merchants whose account data functions are completely outsourced to validated third parties and who do not store, process or transmit account data electronically. (primary) - [PCI SSC blog on SAQ A](https://blog.pcisecuritystandards.org/important-updates-announced-for-merchants-validating-to-self-assessment-questionnaire-a)
- FAQ 1588: the script criterion applies only to merchants embedding a provider's payment page or form (e.g. iframe). It does not apply to merchants who redirect to the provider or fully outsource. Two ways to meet it: use techniques like 6.4.3 and 11.6.1, or get confirmation from the compliant provider that its solution, used per its instructions, protects the page. (primary) - [PCI SSC FAQ 1588](https://www.pcisecuritystandards.org/faq/articles/Frequently_Asked_Question/how-does-an-e-commerce-merchant-meet-the-saq-a-eligibility-criteria-for-scripts/)
- Stripe: compliance "applies to both Stripe and your business"; merchants must "annually attest". Payment pages must use TLS 1.2 or above, webhook signatures must be verified, and Stripe publishes the exact CSP directives for Checkout and Stripe.js. Handling raw card numbers directly can bring in more than 300 controls. (primary) - [Stripe integration security guide](https://docs.stripe.com/security/guide)
- PCI SSC sets no validation duties itself. Card brands, acquirers and payment facilitators do. (primary) - [PCI SSC blog on SAQ A](https://blog.pcisecuritystandards.org/important-updates-announced-for-merchants-validating-to-self-assessment-questionnaire-a)
- Vendor management (Req. 12.8): list of third-party providers, written agreements, due diligence, annual check of their PCI status, and a split of who owns which requirement. New PCI SSC guidance on third-party providers was published 10 Nov 2026. (primary) - [PCI SSC TPSP guidance post](https://blog.pcisecuritystandards.org/pci-ssc-publishes-new-guidance-on-understanding-pci-dss-third-party-service-providers)
- v4.0.1 is still current: PCI SSC published a v4.0.1-to-DORA mapping on 14 Dec 2026, and its blog shows no new version. (primary) - [PCI SSC blog index](https://blog.pcisecuritystandards.org/)
- A feedback round for the next version ran 3 June to 20 July 2026. (secondary) - [DeepStrike](https://deepstrike.io/blog/pci-dss-6-4-3-11-6-1)
- 8 Dec 2026 PCI SSC statement: cryptographic minimums are unchanged, but the urgency of planning a post-quantum migration "has increased". (primary) - [PCI SSC cryptography statement](https://blog.pcisecuritystandards.org/pci-ssc-issues-statement-on-acceptable-cryptography)

### Inferences
- Cheapest compliant path for a small team: redirect to processor-hosted checkout, complete SAQ A each year, keep the processor's attestation on file, and keep third-party scripts off any page that starts checkout.
- With an embedded form, save the processor's script-protection confirmation in writing each year.

### Gaps
- Which SAQ Stripe assigns to each product was not stated on the page opened; check the Stripe Dashboard.
- Card-brand fine amounts for non-compliance are private contract terms; no reliable official figure was found.

---

## A3. Which frameworks are worth doing for a small team?

### Takeaway
Do now: CIS Controls IG1 plus OWASP ASVS Level 1 as the working checklist, with NIST CSF 2.0 as the one-page structure. Buy SOC 2 only when a customer asks. ISO 27001 matters mainly for European enterprise buyers. ISO 42001 and the NIST AI framework are optional extras for AI products.

### Cited Findings

| Framework | Current version and status | What it is | Value for a small team |
|---|---|---|---|
| CIS Controls IG1 | 56 safeguards that "every enterprise should apply"; aimed at small firms with limited security staff ([CIS IG1](https://www.cisecurity.org/controls/implementation-groups/ig1)) | Free, practical list | **High.** Named in the Texas safe harbour for 20-99 staff |
| OWASP ASVS | 5.0.0, published 30 May 2025, stable ([OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/)) | Testable web-app requirements in three levels, about 345 in total (count is secondary) | **High.** Use Level 1 as release gates |
| OWASP Top 10:2025 | Released; new A03 Software Supply Chain Failures and A10 Mishandling of Exceptional Conditions ([OWASP Top 10:2025](https://owasp.org/Top10/2025/)) | Awareness list, not a test standard | **High for training**, not as a compliance claim |
| NIST CSF 2.0 | Current, free, with quick-start guides ([NIST CSF](https://www.nist.gov/cyberframework)) | Govern, Identify, Protect, Detect, Respond, Recover | **Medium-high.** Good structure for one policy file |
| NIST Privacy Framework 1.1 | **Final, 8 December 2026**, NIST CSWP 40, voluntary ([NIST CSWP 40](https://nvlpubs.nist.gov/nistpubs/CSWP/NIST.CSWP.40.pdf)) | Privacy risk companion to the CSF; adds AI material | Medium |
| NIST AI RMF | 1.0 (2023) is still the final version. NIST has released a **draft 2.0**, now titled on NIST's page "Super Intelligence Risk Management Framework (SI RMF) 2.0", comments due 8 Feb 2027 ([NIST page](https://www.nist.gov/itl/ai-risk-management-framework)) | Voluntary AI risk process | Medium if the product runs AI agents |
| SOC 2 | Audit report under AICPA Trust Services Criteria. AICPA issued **exposure drafts for 2027 criteria on 16 Nov 2026** ([AICPA SOC 2](https://www.aicpa-cima.com/topic/audit-assurance/audit-and-assurance-greater-than-soc-2)) | CPA attestation, not a certificate | **Only when a buyer asks.** Check whether the 2027 criteria change scope before starting |
| ISO/IEC 27001:2022 | Current edition (ISO page blocked; not re-verified) ([ISO 27001](https://www.iso.org/standard/27001)) | Certifiable security management system | Low until EU or enterprise sales need it |
| ISO/IEC 27701:2025 | 2025 edition, understood to be certifiable on its own (**unverified**, ISO page blocked) ([ISO 27701](https://www.iso.org/standard/27701)) | Privacy management system | Low |
| ISO/IEC 42001 | AI management system (ISO page blocked; not re-verified) ([ISO 42001](https://www.iso.org/standard/42001)) | Certifiable AI governance | Low unless AI buyers ask |

- Companies relying on Tennessee's privacy-law defence reportedly must move to Privacy Framework 1.1 by about 8 Dec 2028. (secondary) - [PPC Land](https://ppc.land/nist-privacy-update-starts-a-2-year-clock-on-tennessees-legal-shield/)

### Inferences
- None of these is required by law for an ordinary site. Saying "SOC 2 compliant" or "ISO certified" without the report or certificate would be a false claim, and a deception risk.
- "OWASP Top 10 compliant" is a weak claim, since OWASP calls the list an awareness document.

### Gaps
- Costs and timelines for SOC 2 and ISO were not researched to a reliable source.

---

## A4. Concrete technical checklist with sources

### Takeaway
Most of this is configuration work that a small team can finish without an audit. The items with hard external deadlines are certificate automation (15 March 2027) and, further out, post-quantum key exchange.

### Cited Findings

| # | Control | Concrete setting | Source |
|---|---|---|---|
| 1 | TLS versions | Never negotiate TLS 1.1 or lower. Support TLS 1.2; enable TLS 1.3 | [RFC 9325](https://www.rfc-editor.org/rfc/rfc9325.html) |
| 2 | HSTS | `max-age` of at least 31536000. `includeSubDomains` and `preload` are needed only for the preload list. The list's own site says preloading is **not recommended**, and it covers internal subdomains too | [hstspreload.org](https://hstspreload.org/) |
| 3 | CSP | Strict policy: `script-src 'nonce-{RANDOM}' 'strict-dynamic'; object-src 'none'; base-uri 'none'` | [OWASP CSP cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html) |
| 4 | Other headers | `X-Content-Type-Options: nosniff`; `Referrer-Policy: strict-origin-when-cross-origin`; CSP `frame-ancestors` (replaces X-Frame-Options in supporting browsers); Permissions-Policy | [OWASP HTTP headers](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html) |
| 5 | Session cookies | `Set-Cookie: __Host-SessionID=...; Secure; HttpOnly; SameSite=Strict; Path=/`. SameSite is defence in depth, not a replacement for a CSRF token | [OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) |
| 6 | Password rules | Minimum 15 characters if password is the only factor, 8 if used with MFA. Allow at least 64. No composition rules. No periodic resets; force a change on evidence of compromise. Check against a blocklist of breached passwords | [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) |
| 7 | MFA and passkeys | AAL2 services must offer at least one phishing-resistant option. Synced passkeys are acceptable below AAL3 but must not be used at AAL3 | [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) |
| 8 | Password storage | Argon2id with at least 19 MiB memory, 2 iterations, parallelism 1. Alternatives: scrypt N=2^17; bcrypt work factor 10+ for legacy (72-byte limit); PBKDF2-HMAC-SHA-256 with 600,000+ iterations where FIPS is required | [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) |
| 9 | Logging | Log authentication successes and failures and input validation failures. Never log access tokens, passwords, encryption keys, connection strings, or card data | [OWASP logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) |
| 10 | Dependencies and build pipeline | Track direct and transitive versions, watch CVE/NVD/OSV, use official sources and signed packages, remove unused dependencies, stage rollouts, put MFA on and lock down the repository, CI/CD and artifact systems | [OWASP A03:2025](https://owasp.org/Top10/2025/A03_2025-Software_Supply_Chain_Failures/) |
| 11 | SBOM | Generate centrally, including transitive dependencies (OWASP). CISA's latest guidance is the **2026 Minimum Elements for an SBOM**, presented as guidance, not a duty | [OWASP A03:2025](https://owasp.org/Top10/2025/A03_2025-Software_Supply_Chain_Failures/), [CISA SBOM](https://www.cisa.gov/sbom) |
| 12 | security.txt | Serve at `/.well-known/security.txt` over HTTPS. `Contact` and `Expires` are both mandatory; keep `Expires` under one year ahead. Optional: Policy, Encryption, Canonical, Preferred-Languages | [RFC 9116](https://www.rfc-editor.org/rfc/rfc9116.html) |
| 13 | Vulnerability disclosure policy | Publish a policy page and link it from the security.txt `Policy` field | [RFC 9116](https://www.rfc-editor.org/rfc/rfc9116.html) |
| 14 | Payments | Hosted checkout, webhook signature verification, CSP per the processor | [Stripe guide](https://docs.stripe.com/security/guide) |
| 15 | Secure development | NIST SSDF (SP 800-218) v1.1 is final; a v1.2 draft (Rev. 1) is published | [SP 800-218](https://csrc.nist.gov/pubs/sp/800/218/final), [Rev. 1 draft](https://csrc.nist.gov/pubs/sp/800/218/r1/ipd) |

**Certificate lifetime cuts, CA/Browser Forum ballot SC-081v3** (ballot: [cabforum.org](https://cabforum.org/2025/04/11/ballot-sc081v3-introduce-schedule-of-reducing-validity-and-data-reuse-periods/), primary for the 398-to-47-day plan starting March 2026 and ending March 2029; date table from [NHI Governance](https://nhigovernance.com/learn/47-day-certificates.html) and [Sectigo](https://www.businesswire.com/news/home/20250414207334/en/CABrowser-Forum-Passes-Ballot-to-Reduce-SSLTLS-Certificates-to-47-Day-Maximum-Term), secondary)

| Issued on or after | Max validity | Domain-check reuse |
|---|---|---|
| 15 Mar 2026 (today's tier) | 200 days | 200 days |
| **15 Mar 2027** | **100 days** | **100 days** |
| 15 Mar 2029 | 47 days | 10 days |

Limits follow the issue date, so existing certificates keep their term.

**Post-quantum dates**

| Rule | Binds | Dates | Source |
|---|---|---|---|
| NIST IR 8547 (final) | Users of NIST crypto standards; federal agencies | RSA, ECDSA, ECDH and similar **deprecated after 2030, disallowed after 2035**, at all strengths | [NIST IR 8547](https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf) (primary) |
| OMB M-26-15 | US federal agencies | High-value systems: key exchange by 31 Dec 2030, signatures in 2031; full migration 2035; TLS 1.3 support by 2 Jan 2030 | [OMB M-26-15](https://www.whitehouse.gov/wp-content/uploads/2026/06/M-26-15-Execution-of-the-Migration-to-Post-Quantum-Cryptography.pdf) (primary) |
| CNSA 2.0 | National security systems | New purchases from 1 Jan 2027 | [tracker](https://www.postquantumsecurity.org/trackers/pqc-deadlines.html) (secondary) |

- A federal contractor rule was due by 19 Dec 2026 as a proposal. (secondary) - [quantanaut.io](https://quantanaut.io/quantum-deadlines/united-states/)

### Inferences
- No post-quantum date binds a private website today. The sensible step is hybrid key exchange on TLS 1.3, usually switched on at the CDN.
- Anyone still renewing certificates by hand should automate (ACME) before 15 March 2027, when renewals go to roughly four a year.

### Gaps
- Backups and secret scanning: no single official source was opened with a testable setting. NYDFS 500.16 and CIS IG1 are the places to look.
- CISA's vulnerability disclosure template (BOD 20-01) blocked automated access.

---

# PART B: PAYMENTS, CRYPTO AND AGENT PAYMENTS

## B1. US federal: when does a platform become a money transmitter?

### Takeaway
The test is control of other people's money, not the technology. Holding, pooling or forwarding customer funds or tokens generally makes a platform a FinCEN money services business (MSB). Software where only the user can move the funds generally does not. The 2019 FinCEN guidance is still the governing text, and unregistered transmission is a federal crime.

### Cited Findings

**Definition and exemptions, 31 CFR 1010.100(ff)(5) [IN FORCE]** (primary)
- Money transmission = "the acceptance of currency, funds, or other value that substitutes for currency from one person and the transmission ... to another location or person by any means". - [31 CFR 1010.100](https://www.law.cornell.edu/cfr/text/31/1010.100)
- Not a transmitter if the person **only**: (A) provides delivery, communication or network access services; (B) acts as a payment processor for goods or services through a clearance and settlement system, by agreement with the seller; (F) accepts and transmits funds "only integral to the sale of goods or the provision of services, other than money transmission services". - [31 CFR 1010.100](https://www.law.cornell.edu/cfr/text/31/1010.100)

**FinCEN 2019 guidance, FIN-2019-G001 [IN FORCE]** (primary) - [FIN-2019-G001](https://www.fincen.gov/system/files/2019-05/FinCEN%20Guidance%20CVC%20FINAL%20508.pdf)

| Model | FinCEN's answer |
|---|---|
| Hosted (custodial) wallet | Money transmitter. Four factors: who owns the value, where it is stored, whether the owner deals directly with the network, whether the intermediary has "total independent control" |
| Unhosted wallet software; user buying goods for themselves | Not a transmitter |
| Multi-signature provider holding only a second key | Not a transmitter, unless combined with hosting or with independent control |
| DApp that accepts and transmits value | Transmitter definition can apply to the DApp, its owners/operators, or both, even if not for profit |
| Crypto payment processor for merchants | **Generally a money transmitter**; the processor exemption usually fails because blockchains are not closed, regulated clearing systems |
| Trading board where users settle between themselves | Not a transmitter |
| Platform that buys from the seller and resells to the buyer | Transmitter |
| Token issuer selling its own convertible tokens | Transmitter (acts as "administrator") in the preferential-sale model |
| Anonymizing software provider / anonymizing service | Software provider: no. Service: yes |
| Gambling site taking crypto that is not a licensed casino | May be a transmitter |

**Duties once covered** (primary)
- Register on FinCEN Form 107 within 180 days of being established; renew every two years. - [FinCEN MSB registration](https://www.fincen.gov/resources/money-services-business-msb-registration)
- Run an AML programme, keep records, file suspicious activity and currency reports, and follow the funds travel rule. - [FIN-2019-G001](https://www.fincen.gov/system/files/2019-05/FinCEN%20Guidance%20CVC%20FINAL%20508.pdf)
- Civil penalty for not registering: $5,000 per violation, each day separate (statutory figure before inflation adjustment). - [31 USC 5330](https://www.law.cornell.edu/uscode/text/31/5330)

**18 USC 1960 [IN FORCE]** (primary)
- Up to 5 years in prison for knowingly running an unlicensed money transmitting business: (A) no state licence where the state makes that a crime, whether or not the defendant knew a licence was needed; (B) no FinCEN registration; or (C) moving funds known to be criminal. - [18 USC 1960](https://www.law.cornell.edu/uscode/text/18/1960)
- DOJ policy: the April 2025 Blanche memo tells prosecutors not to bring (b)(1)(A) or (B) charges without a knowing, willful violation. August 2025 remarks said no new (b)(1)(C) charges where software is truly decentralised, only automates peer-to-peer transactions, and no third party has custody or control. This is policy, not law. (secondary) - [WilmerHale](https://www.wilmerhale.com/en/insights/client-alerts/20250910-doj-signals-approach-to-digital-assets-what-it-means-for-developers-and-platforms), [Alston & Bird](https://www.alston.com/en/insights/publications/2025/09/doj-illicit-finance-enforcement-defi)

**2026 changes**
- FinCEN **withdrew** the 2020 unhosted-wallet rule proposal on 6 Oct 2026 and "will not take any further action" on it. (primary) - [91 FR 63514](https://www.govinfo.gov/content/pkg/FR-2026-10-06/html/2026-20430.htm). The 2023 crypto-mixing proposal was withdrawn the same day. - [FR Doc. 2026-20429](https://www.govinfo.gov/content/pkg/FR-2026-10-06/pdf/2026-20429.pdf)
- Treasury's March 2026 report to Congress says FinCEN should evaluate whether its 2013 and 2019 digital-asset guidance "should be rescinded, modified, or updated", pending legislation. (primary) - [Treasury report, p. 32](https://home.treasury.gov/system/files/246/GENIUS-Act-Illicit-Finance-Innovation-Congressional-Report-March-2026.pdf)
- A general FinCEN AML programme final rule (RIN 1506-AB72) is under White House review as of 15 Dec 2026. (primary) - [reginfo.gov](https://www.reginfo.gov/public/do/eoReviewSearch)

**Tornado Cash / Roman Storm**
- August 2025: convicted on the Section 1960 conspiracy count (5-year maximum). The jury deadlocked on money laundering and sanctions conspiracy. Retrial on those counts moved from 26 Oct 2026 to **26 April 2027**. His acquittal motion was argued 9 April 2026 and no ruling was found. (secondary) - [The Block, 26 Aug 2026](https://www.theblock.co/news/regulation/2026-08-26-tornado-cash-roman-storm-retrial-april-2027-412761), [CVJ](https://cryptovalleyjournal.com/focus/legal-and-compliance/tornado-cash-roman-storm-trial-delayed-to-april-2027/)
- One Yahoo bullet says the motion was granted; the same article and the other outlets contradict it. Treat it as an error.

**Developer-protection bills [PROPOSED]** (secondary)
- Blockchain Regulatory Certainty Act, S. 3611 (Jan 2026, Lummis and Wyden): coding or network upkeep alone is not money transmission. House bill: Promoting Innovation in Blockchain Development Act (26 Feb 2026), limiting Section 1960 to those who control others' currency. No enactment found. - [Baker McKenzie](https://blockchain.bakermckenzie.com/2026/03/11/the-code-is-not-a-crime-moment-brought-to-you-by-the-promoting-innovation-in-blockchain-development-act-of-2026/)

### Inferences
- The Storm conviction shows that "we never had custody" is a defence to argue, not a guarantee, even while DOJ policy is softer. Policy can change without legislation.

### Gaps
- Current committee status of S. 3611 and the House bill: congress.gov blocked access. Whether BRCA text sits inside the Senate market-structure draft is unconfirmed.
- Rule 29 ruling in the Storm case after August 2026: not found, could exist.

---

## B2. US states: money transmitter licences, BitLicense, California DFAL

### Takeaway
State licences are separate from FinCEN registration and are usually the bigger cost. California's crypto licensing law has applied since 1 July 2026 and catches out-of-state firms serving Californians, with a carve-out for expected activity under $50,000 a year.

### Cited Findings

**State money transmission laws [IN FORCE]**
- 31 states have enacted the model Money Transmission Modernization Act in full or part, and states interpret it unevenly. (primary) - [CSBS MTMA page](https://www.csbs.org/csbs-money-transmission-modernization-act-mtma)
- Common exemption: "agent of the payee", where the platform takes payment as the seller's agent under a written contract. Scope varies by state, and pooling or holding float can defeat it. (secondary) - [Astraea Law](https://astraea.law/insights/agentic-payments-money-transmitter-license)

**New York BitLicense, 23 NYCRR Part 200 [IN FORCE]** (primary)
- Covers activity involving New York or a New York resident: receiving or transmitting virtual currency (except non-financial, nominal amounts), holding custody for others, buying and selling as a customer business, exchange services, or "controlling, administering, or issuing" a virtual currency. "The development and dissemination of software in and of itself" is excluded. - [23 NYCRR 200.2](https://www.law.cornell.edu/regulations/new-york/23-NYCRR-200.2)
- Licensees also fall under Part 500 cybersecurity rules (see A1).
- DFS issued **guidance on advertising and marketing on 12 Nov 2026** and updated custody guidance on 30 Sep 2025. - [NYDFS virtual currency page](https://www.dfs.ny.gov/virtual_currency_businesses)

**California Digital Financial Assets Law (DFAL), Fin. Code 3101 et seq. [IN FORCE since 1 July 2026]**
- From 1 July 2026 a company must hold a DFPI licence, or have filed a completed application, to exchange, store or transfer digital financial assets with or for Californians. (primary) - [DFPI DFAL page](https://dfpi.ca.gov/regulated-industries/digital-financial-assets/)
- Exempt: certain banks, persons that only provide connectivity software or computing power to decentralised networks, and persons who reasonably expect less than $50,000 a year from covered activity. Another state's licence does not substitute. (primary) - [DFPI DFAL FAQ](https://dfpi.ca.gov/regulated-industries/digital-financial-assets/digital-financial-assets-law-frequently-asked-questions/)
- SB 97 (30 June 2026, urgency bill) repealed the separate stablecoin chapter, excluded in-game value and **rewards-programme tokens** from the definition, and required a *completed* application for the safe harbour. Merchants accepting digital assets as payment are also described as exempt. (secondary) - [Shipkevich](https://www.shipkevich.com/california-dfal-licensing-requirements-timeline/)
- DFPI regulations took effect 29 June 2026 and give DFAL firms carve-outs from the state money transmission act. (secondary) - [ComplyFactor](https://complyfactor.com/insights/california-dfal-vs-money-transmitter-license)

### Inferences
- A platform that merely accepts stablecoins for its own goods is in a much safer position than one that receives them for third-party sellers.
- The SB 97 rewards-token exclusion may help loyalty tokens, but its wording must be read before relying on it, especially if the token trades on a market.

### Gaps
- DFAL daily penalty amounts: statute page blocked; not verified.
- Illinois Digital Assets and Consumer Protection Act (2025): the registration date (believed to be 1 July 2027) and rules could **not** be verified; search quota and site access failed. Check [IDFPR](https://idfpr.illinois.gov/).
- Pending New York bills on criminal penalties for unlicensed crypto business: not checked.
- 50-state licence map, bond and net-worth figures: not compiled.

---

## B3. Stablecoins: GENIUS Act

### Takeaway
The GENIUS Act takes effect on **18 January 2027**. It regulates issuers, not sites that merely accept stablecoins. For platforms, the date to plan for is **18 July 2028**, after which a business exchanging, transferring or holding digital assets for others may offer only compliant stablecoins to people in the US.

### Cited Findings

**Statute, Pub. L. 119-27, signed 18 July 2025 [FINAL, EFFECTIVE 18 JAN 2027]** (primary) - [GENIUS Act text](https://www.congress.gov/119/plaws/publ27/PLAW-119publ27.htm)
- Effective on the earlier of 18 months after enactment or 120 days after final regulations (s. 20).
- Only a permitted issuer may issue a payment stablecoin in the US. Knowingly participating in a violation: up to $1,000,000 per violation, 5 years in prison, or both.
- From **three years after enactment** (18 July 2028) it is unlawful for a "digital asset service provider" to offer or sell a payment stablecoin to a person in the US unless it comes from a permitted issuer. Foreign issuers must be technically able to comply, and comply, with lawful orders.
- "Digital asset service provider" = a business that for compensation exchanges, transfers to a third party, or holds digital assets, or takes part in issuance-related financial services. **Excluded:** a ledger protocol, developing or operating protocols or **self-custodial software interfaces**, and validating transactions.
- Issuers may not pay holders interest or yield "solely in connection with the holding, use, or retention" of the stablecoin.
- Issuers are treated as financial institutions under the Bank Secrecy Act, with AML, customer identification and block/freeze capability.

**Implementing rules as of 15 Dec 2026**

| Rule | Status | Source |
|---|---|---|
| OCC issuer rule (12 CFR Part 15) | **Final** (21 Oct 2026; 91 FR 67000). Effective 18 Jan 2027. Excludes AML and sanctions | [OCC release](https://www.occ.gov/news-issuances/news-releases/2026/nr-occ-2026-92.html) (primary); [date](https://www.globalfinregblog.com/2026/11/occ-finalizes-rule-implementing-the-genius-act/) (secondary) |
| FDIC issuer and custody rule | **Final**, Board approved 10 Dec 2026. Effective 18 Jan 2027. No pass-through deposit insurance for stablecoin holders | [FDIC release](https://www.fdic.gov/news/press-releases/2026/fdic-board-approves-final-rule-implementing-genius-act) (primary) |
| FinCEN/OFAC issuer AML and sanctions (RIN 1506-AB73) | Proposed 10 Apr 2026; **final version under White House review** | [NPRM](https://www.federalregister.gov/documents/2026/04/10/2026-06963/permitted-payment-stablecoin-issuer-anti-money-launderingcountering-the-financing-of-terrorism), [reginfo.gov](https://www.reginfo.gov/public/do/eoReviewSearch) (primary) |
| NCUA standards (3133-AG10) | Final version under White House review | [reginfo.gov](https://www.reginfo.gov/public/do/eoReviewSearch) (primary) |
| Treasury state-regime principles (1505-AC90) | Final version under White House review | [reginfo.gov](https://www.reginfo.gov/public/do/eoReviewSearch) (primary) |
| Treasury rule on issuance, offer and sale (1505-AC95) | **Proposed**; comments closed 19 Oct 2026 | [OneSafe tracker](https://www.onesafe.io/blog/genius-rules-oira-status-treasury-fdic-fincen) (secondary) |
| Federal Reserve rules | **Proposed**, not final as of 11 Dec 2026 | [Davis Polk](https://www.davispolk.com/insights/client-update/occ-finalizes-regulatory-framework-implement-genius-act) (secondary) |

- The FinCEN proposal would take permitted issuers **out** of the MSB definition and regulate them as their own category. (primary) - [FinCEN NPRM](https://www.fincen.gov/system/files/2026-04/PPSI-AMLCFT-NPRM.pdf)

### Inferences
- A platform accepting USDC for its own services issues nothing and is not exchanging or holding for others, so the Act mostly affects *which* stablecoins it should support by mid-2028.
- A platform issuing its own redeemable dollar token or "credit" should get advice before 18 January 2027.
- Treasury's pending "offer and sale" rule will define how far the 2028 limit reaches. Watch it.

### Gaps
- Whether the GENIUS limits reach a marketplace that settles seller payouts in stablecoin is not addressed by any source found.

---

## B4. US tokens: SEC, CFTC and the market-structure bill

### Takeaway
There is still no market-structure statute: the CLARITY Act failed a Senate procedural vote 49-50 on 15 September 2026. The working rulebook is the 17 March 2026 SEC/CFTC interpretation, which says most crypto assets are not securities themselves, but that selling a token with profit promises can still be a securities offering. A tailored exemption rule is only proposed.

### Cited Findings

**CLARITY Act, H.R. 3633 [PROPOSED, stalled]** (secondary)
- House passed 294-134 on 17 July 2025. Senate Banking reported it 15-9 on 14 May 2026. Cloture on the motion to proceed failed 49-50 on 15 Sep 2026; a motion to reconsider is pending. No later action on the record as of 15 Dec 2026. - [DeFi Rate tracker](https://defirate.com/odds/clarity-act/), [Forbes](https://www.forbes.com/sites/digital-assets/2026/11/11/the-clarity-act-is-effectively-tabled-until-january-after-a-49-50-senate-defeat-and-a-democratic-midterm-sweep/)
- Bills die when the Congress ends on 3 January 2027, so it would have to be reintroduced.

**SEC/CFTC interpretation, Rel. 33-11412, 17 March 2026 [IN FORCE as agency interpretation]** (primary) - [SEC release](https://www.sec.gov/files/rules/interp/2026/33-11412.pdf), [CFTC 9198-26, 91 FR 13714](https://www.cftc.gov/PressRoom/PressReleases/9198-26)
- Five groups: digital commodities, digital collectibles (including meme coins with little function), digital tools (memberships, tickets, badges), stablecoins, and digital securities. The first three are not securities in themselves. GENIUS payment stablecoins are excluded by statute. Detail summary: [Sullivan & Cromwell](https://www.sullcrom.com/insights/memo/2026/March/SEC-Clarifies-Application-Securities-Laws-Crypto-Assets)
- A non-security token becomes part of an "investment contract" when the issuer sells it with promises of essential managerial work that lead buyers to expect profit. Marketing, roadmaps and social posts count. It can later separate, once promises are kept or publicly abandoned.
- **Airdrops:** not an investment of money only if recipients give nothing in exchange. The interpretation does **not** cover airdrops where, after the announcement, people must buy something or "perform[] a specific task (whether or not related to a crypto asset)" (footnote 141, pp. 60-62).

**Regulation Crypto Assets, Rel. 33-11434, 18 Aug 2026 [PROPOSED]**
- One-time startup exemption up to $5 million over four years; a second exemption up to $75 million per 12 months with financial statements and ongoing reports; a safe harbour ending investment-contract status; state registration pre-empted. (primary) - [SEC release 2026-76](https://www.sec.gov/newsroom/press-releases/2026-76-sec-proposes-new-regulation-crypto-assets)
- Comments closed 20 Oct 2026. No final rule found. (secondary) - [Blockchainposts](https://www.blockchainposts.com/en/blog/sec-regulation-crypto-assets-comment-period-closes-s7-2026-27)

**Wallet and interface relief [STAFF POSITIONS]** (primary)
- SEC staff, 13 April 2026: no objection to unregistered interfaces for crypto asset *securities* if they work with the user's self-custodial wallet, do not solicit specific trades, let users change defaults, avoid "best price" commentary, charge a fixed and neutral fee, and make the listed disclosures (including that they are not SEC-registered). Lapses after five years. - [SEC staff statement](https://www.sec.gov/newsroom/speeches-statements/staff-statement-regarding-broker-dealer-registration-certain-user-interfaces-utilized-prepare-staff-statement-regarding-broker-dealer-registration-certain-user-interfaces-utilized)
- CFTC Letter 26-25 extends the Phantom relief (Letter 26-09, 17 Mar 2026) to all "passive software providers" linking users to registered exchanges and brokers. Ten conditions, including a notice filing, risk disclosures, and joint liability with the registered partner. It does not cover holding user assets, signals, or discretion. - [CFTC Letter 26-25](https://www.cftc.gov/csl/26-25/download), [CFTC Letter 26-09](https://www.cftc.gov/csl/26-09/download)

### Inferences
- **Points and quest programmes are the trap.** "Complete these tasks, get tokens later" falls outside the SEC airdrop interpretation. That does not make it a security, but the safe statement no longer applies.
- Any platform with its own token should review all public statements for profit language, buyback promises and price talk.

### Gaps
- Year-end 2026 action in a must-pass bill: no evidence that crypto market-structure text was included, but the final texts were not read.

---

## B5. US sanctions (OFAC)

### Takeaway
OFAC rules apply to every US person and platform, licensed or not, on strict liability. OFAC's own crypto guidance expects IP geo-blocking, VPN checks and wallet-address screening, and it has penalised firms that had location data and did not use it.

### Cited Findings
- OFAC "may impose civil penalties ... based on a strict liability legal standard". The 50 Percent Rule extends blocking to entities owned 50% or more by blocked persons. (primary) - [OFAC virtual currency guidance](https://ofac.treasury.gov/media/913571/download?inline)
- Recommended controls: geolocation tools and IP blocking for sanctioned places, checks for known VPN addresses and improbable logins, screening customers and wallet addresses against the SDN list at onboarding and on an ongoing basis, look-back reviews. (primary) - [OFAC virtual currency guidance](https://ofac.treasury.gov/media/913571/download?inline)
- Statutory maximum under IEEPA: the greater of $250,000 (before inflation adjustment) or twice the transaction. Willful violations: up to $1,000,000 and 20 years. (primary) - [50 USC 1705](https://www.law.cornell.edu/uscode/text/50/1705)
- Records must now be kept **10 years**. The 2021 brochure's "five years" is out of date. (primary) - [31 CFR 501.601](https://www.law.cornell.edu/cfr/text/31/501.601)
- Recent cases: Exodus (wallet software) $3,103,360, where support staff steered users toward VPNs; ShapeShift $750,000 (Sept 2025). (secondary) - [DLA Piper](https://www.dlapiper.com/en/insights/publications/2026/02/ofac-sanctions-enforcement-in-fintech-and-crypto). TradeStation $1,110,661 (17 March 2026), where weak testing of IP controls counted against it. - [OFAC release](https://ofac.treasury.gov/media/935351/download?inline=)
- OFAC lists 10 actions totalling $297,513,285 in 2026 to date; no crypto-native platform is on the 2026 list. (primary) - [OFAC enforcement list](https://ofac.treasury.gov/civil-penalties-and-enforcement-information)

### Inferences
- The Exodus case matters for non-custodial products: not being a money transmitter does not remove sanctions duties.
- Minimum for a small platform: block comprehensively sanctioned places at the edge, screen payer addresses against the SDN list (or use a payment facilitator that does), log the result, never tell users to use a VPN.

### Gaps
- 2026 inflation-adjusted IEEPA maximum not verified.

---

## B6. US tax reporting: Form 1099-DA

### Takeaway
Brokers that take possession of customers' digital assets must report on Form 1099-DA. Non-custodial front ends are out, because Congress repealed the DeFi broker rule in 2025. A custodial payment processor is a "broker" too, with a $600 threshold.

### Cited Findings (primary: [IRS 2026 instructions for Form 1099-DA](https://www.irs.gov/instructions/i1099da))
- "Processor of digital asset payments" = a broker who regularly receives digital assets from one party and pays digital assets or cash to a second party. No report needed if a customer's such sales are $600 or less for the year; above $600, all must be reported.
- Optional stablecoin method: no reporting if a customer's designated sales are $10,000 or less for the year. Specified NFTs: $600.
- Basis reporting is mandatory for assets acquired after 2025 and held in the same broker's custodial account until sale ("covered securities").
- Not brokers: those who only validate, or who only provide hardware or software that lets users control their own private keys.
- The DeFi broker rule was repealed by Congress in April 2025. (secondary) - [The Tax Adviser](https://www.thetaxadviser.com/issues/2026/mar/navigating-the-form-1099-da-reporting-maze/)
- Backup withholding relief continues under Notice 2025-33 (IRS instructions refer to it; detail in [TokenTax](https://tokentax.co/blog/irs-new-crypto-tax-guidance), secondary).

### Inferences
- A pay-per-call stablecoin service settling wallet-to-wallet, where the platform never receives the funds, does not match the processor definition. A platform wallet that collects and then pays sellers does.

### Gaps
- US adoption of the OECD crypto reporting framework (CARF): first US exchange expected 2029 per secondary sources; proposed-rule details not confirmed.

---

## B7. European Union

### Takeaway
Since 1 July 2026, serving EU customers with custody, exchange, transfer or order-handling services for crypto requires MiCA authorisation, and a disclaimer does not help if the firm solicits EU users. Stablecoin transfers for clients may also need a payments licence. The next hard date is 10 July 2027 (new AML Regulation), then about late 2028 for the new Payment Services Regulation.

### Cited Findings

**MiCA, Regulation (EU) 2023/1114 [IN FORCE]** (primary)
- Ten covered services: custody, trading platform, exchange for funds, exchange for other crypto, executing orders, placing, receiving and transmitting orders, advice, portfolio management, and transfer services for clients. Custody includes holding clients' private keys. - [MiCA, Art. 3](https://eur-lex.europa.eu/eli/reg/2023/1114/oj)
- Services provided "in a fully decentralised manner without any intermediary" fall outside (recital 22). - [MiCA](https://eur-lex.europa.eu/eli/reg/2023/1114/oj)
- Transition ended 1 July 2026 at the latest (Art. 143(3)). ESMA, 23 June 2026: unauthorised firms must stop onboarding, stop marketing and wind down; non-EU firms may not serve or solicit EU clients, including business clients, except under narrow reverse solicitation. - [ESMA statement 23 June 2026](https://www.esma.europa.eu/sites/default/files/2026-06/ESMA75-113276571-1710_Public_Statement_MiCA_transitional_period_ends.pdf)
- Reverse solicitation fails if the firm solicits by any means, "notwithstanding any contractual clause or disclaimer" (Art. 61). - [MiCA](https://eur-lex.europa.eu/eli/reg/2023/1114/oj)
- Token issuers: white paper and marketing rules apply to public offers and listings. Exchanges must ensure white papers for older listed tokens by **31 December 2027** (Art. 143(2)). - [MiCA](https://eur-lex.europa.eu/eli/reg/2023/1114/oj)
- Enforcers: national regulators. Penalties are set nationally under Art. 111. - [MiCA](https://eur-lex.europa.eu/eli/reg/2023/1114/oj)

**Stablecoin transfers and payment law** (primary)
- EBA No Action letter, 10 June 2025: regulators should treat transferring e-money tokens for clients, and custody of them, as a payment service, and require a PSD2 authorisation from **2 March 2026**. A custodial wallet that sends and receives these tokens to third parties can be a "payment account", with strong customer authentication. - [EBA](https://www.eba.europa.eu/publications-and-media/press-releases/eba-publishes-no-action-letter-interplay-between-payment-services-directive-psd23-and-markets-crypto)

**Travel rule, Regulation (EU) 2023/1113 [IN FORCE since 30 Dec 2024]** (primary)
- Providers must send originator and beneficiary data with every crypto transfer, with **no minimum amount**. For transfers above EUR 1,000 to or from a self-hosted wallet, check that the client controls that wallet. Person-to-person transfers without a provider are exempt. E-money tokens count as crypto-assets here. - [Regulation 2023/1113](https://eur-lex.europa.eu/eli/reg/2023/1113/oj)

**DORA, Regulation (EU) 2022/2554 [IN FORCE since 17 Jan 2025]** (primary)
- Covers authorised crypto-asset service providers: ICT risk management, incident reporting, testing, third-party ICT contracts. Lighter regime for microenterprises (fewer than 10 staff and no more than EUR 2 million turnover or balance sheet). - [DORA](https://eur-lex.europa.eu/eli/reg/2022/2554/oj)

**AML Regulation (EU) 2024/1624 [FINAL, APPLIES 10 JULY 2027]** (primary)
- Art. 79: crypto providers may not keep anonymous accounts or accounts allowing "increased obfuscation of transactions, including through anonymity-enhancing coins". - [AMLR](https://eur-lex.europa.eu/eli/reg/2024/1624/oj)
- Art. 40: risk-based measures for transfers with self-hosted wallets; AMLA guidelines due by 10 July 2027. - [AMLR](https://eur-lex.europa.eu/eli/reg/2024/1624/oj)

**PSD3 and Payment Services Regulation [ADOPTED OR ABOUT TO BE; NOT YET PUBLISHED]** (secondary)
- The Parliament committee backed both on 1 Dec 2026. A company blog reports the plenary vote passed on **15 December 2026**; Parliament's own release blocked automated access, so treat as reported, not confirmed. - [The Paypers](https://thepaypers.com/regulations/news/eu-parliament-committee-backs-psd3-and-psr-ahead-of-plenary-vote), [OneSafe](https://www.onesafe.io/blog/eu-adopts-psd3-psr-what-changes-for-companies-paying-in-euros), [Parliament release](https://www.europarl.europa.eu/news/en/press-room/20261210IPR49330/new-eu-payment-rules-for-better-protection-against-fraud-and-hidden-fees)
- Most rules apply 21 months after entry into force (about late 2028); payee-name checks at 27 months. Older pages saying 18 months or 2027 are out of date.

**DAC8 [IN FORCE since 1 Jan 2026]** (primary)
- Crypto providers must collect data on all EU-resident users' reportable transactions from 1 Jan 2026. First reports due between 1 January and **30 September 2027**. Providers outside MiCA must register once in a member state. - [European Commission DAC8](https://taxation-customs.ec.europa.eu/taxation/tax-transparency-cooperation/administrative-co-operation-and-mutual-assistance/directive-administrative-cooperation-dac/dac8_en)

### Inferences
- Any custodial escrow or "platform balance" in USDC or another e-money token for EU users risks needing both MiCA and payment authorisation. User-controlled wallets paying sellers directly avoid most of it.

### Gaps
- MiCA maximum fine figures by article were not extracted. National enforcement cases since July 2026 were not found.
- A December 2025 Commission proposal would move crypto supervision to ESMA; not adopted. (secondary) - [Coinstori](https://coinstori.com/knowledge/crypto-regulation-2027/)

---

## B8. United Kingdom

### Takeaway
UK marketing rules for crypto already reach overseas websites and ban refer-a-friend and sign-up bonuses. Full licensing starts 25 October 2027, and firms that want transitional protection must apply by 28 February 2027.

### Cited Findings

**Financial promotions [IN FORCE since 8 Oct 2023]**
- Applies to all firms marketing cryptoassets to UK consumers "regardless of whether the firm is based overseas". (primary) - [FCA PS23/6](https://www.fca.org.uk/publication/policy/ps23-6.pdf)
- Four lawful routes: made by an authorised person, approved by one, made by a firm registered with the FCA for money laundering, or an exemption. Breach is a crime: up to 2 years in prison, unlimited fine, or both. (secondary) - [Freeths](https://www.freeths.co.uk/insights-events/legal-articles/2026/crypto-promotions-under-fire-fca-takes-high-court-action-against-htx-as-uk-clampdown-intensifies/)
- Incentives to invest such as "refer a friend" or new joiner bonuses are banned. (primary) - [FCA PS23/6, ch. 3](https://www.fca.org.uk/publication/policy/ps23-6.pdf)
- First enforcement against an overseas exchange: FCA v HTX (Huobi Global, Panama), court permission to serve abroad 4 Feb 2026, announced 10 Feb 2026; FCA sought app store removal and UK blocking of social accounts. (secondary) - [Freeths](https://www.freeths.co.uk/insights-events/legal-articles/2026/crypto-promotions-under-fire-fca-takes-high-court-action-against-htx-as-uk-clampdown-intensifies/)

**Full regime [FINAL, STARTS 25 OCT 2027]** (primary)
- Final rules published 30 June 2026; perimeter guidance PS26/18 on 16 Sept 2026. Covers stablecoin issuance, trading platforms, dealing and arranging, safeguarding, staking. - [FCA regime page](https://www.fca.org.uk/firms/new-regime-cryptoasset-regulation), [FCA release](https://www.fca.org.uk/news/press-releases/crypto-firms-get-guidance-how-new-regime-applies)
- Application window 30 Sept 2026 to 28 Feb 2027. - [FCA gateway page](https://www.fca.org.uk/firms/new-regime-cryptoasset-regulation/how-gateway-will-operate). Existing money-laundering registrations do not convert. (secondary) - [Lexology](https://www.lexology.com/library/detail.aspx?g=f5c5aede-2992-458e-a001-be556bd5dd0f)
- **Self-custody test:** not safeguarding if the firm has "no means to bring about the transfer" of the asset. A contractual promise not to use control is **not enough** if the firm could override the customer. Firms must be able to show this from the engineering. - [FCA PS26/18, Q6.3](https://www.fca.org.uk/publication/policy/ps26-18.pdf)

### Inferences
- A token referral programme open to UK users is a clear breach risk today. Geo-block UK users from it, or route promotions through an approved firm.
- The FCA self-custody wording is the most concrete regulator test found for "non-custodial" claims and is useful as a design standard everywhere.

### Gaps
- FCA October 2026 follow-up consultation on targeted perimeter changes: announced, publication not confirmed.

---

## B9. Other countries (short notes)

### Takeaway
Most major hubs now license by activity and by customer location. Singapore and the UAE also reach firms that only serve foreigners or only provide technology.

### Cited Findings

| Country | Status | Key point | Source |
|---|---|---|---|
| Singapore | IN FORCE since 30 June 2025 | Firms in Singapore serving only overseas clients need a licence, and MAS "will generally not issue" one. Serving Singapore customers was already regulated | [MAS](https://www.mas.gov.sg/news/media-releases/2025/mas-clarifies-regulatory-regime-for-digital-token-service-providers) (primary) |
| Hong Kong, stablecoins | IN FORCE since 1 Aug 2025 | Issuing fiat-referenced stablecoins needs an HKMA licence; first two licences 10 Apr 2026 (secondary) | [HKMA](https://www.hkma.gov.hk/eng/key-functions/international-financial-centre/stablecoin-issuers/) (primary) |
| Hong Kong, services | PROPOSED | Bill gazetted 20 Nov 2026 to license dealing, advice, management and custody; first reading set for 2 Dec 2026 | [HK Government](https://www.info.gov.hk/gia/general/202611/20/P2026112000582.htm) (primary) |
| UAE, federal | IN FORCE | Federal Decree-Law 6 of 2025: licensing test extends to those who facilitate, whatever the technology. One-year window closed **16 Sept 2026**. Fines up to AED 1 billion. Scope for pure software is disputed | [Muhami](https://muhami.ae/articles/do-you-need-a-cbuae-licence-before-16-september-2026-a-simple-guide-to-the-new-uae-central-bank-law/), [Lexology](https://www.lexology.com/library/detail.aspx?g=d58fa7ec-6047-4a76-8ac0-6bab99aa55c2) (secondary) |
| Dubai VARA | IN FORCE | Separate licence and marketing rules; 19 firms fined in Oct 2025, AED 100,000-600,000 each (secondary). 2026 rulebook changes not verified | [VARA rulebooks](https://rulebooks.vara.ae/) |
| Japan | FINAL, NOT YET EFFECTIVE | Amendments moving crypto under securities-type law, with insider trading bans, passed 15 July 2026; start by about July 2027, date not set | [So & Sato](https://innovationlaw.jp/en/japan-crypto-regulation-guide/) (secondary) |
| Switzerland | IN FORCE, reform PROPOSED | FinTech licence for public deposits up to CHF 100 million or collective custody of crypto; individually segregated on-chain custody needs no banking licence. New stablecoin-issuer and crypto-firm licences proposed; status after mid-2026 not verified | [FINMA](https://www.finma.ch/en/authorisation/fintech/) (primary); [Yirifi](https://app.yirifi.ai/app/regulations/research/deep-research/stablecoin-regulations/guidance-document/issuance-licensing-frameworks/) (secondary) |
| Canada, MSB | IN FORCE | FINTRAC registration covers both Canadian and **foreign** money services businesses | [FINTRAC](https://fintrac-canafe.canada.ca/msb-esm/msb-eng) (primary) |
| Canada, stablecoins | ENACTED, NOT IN FORCE | Stablecoin Act (assent 26 Mar 2026, secondary). Draft regulations published 24 Oct 2026, comments to 23 Dec 2026 | [Canada Gazette](https://gazette.gc.ca/rp-pr/p1/2026/2026-10-24/html/reg1-eng.html) (primary) |

### Inferences
- Where the operator lives matters as much as where users are. Singapore and Hong Kong rules attach to carrying on business from there.

### Gaps
- Japan, UAE and Switzerland entries rest mainly on secondary sources.

---

## B10. Token promotion, endorsements, rewards, prizes and gambling

### Takeaway
Paid token posts must disclose the payment, and for anything that is a security the **amount** must be disclosed as well. Rewards programmes raise four separate questions: securities law, prize and lottery law, money transmission, and UK/EU marketing bans.

### Cited Findings
- **Securities Act s. 17(b), 15 USC 77q(b) [IN FORCE]:** unlawful to publicise a security for payment from an issuer, underwriter or dealer without "fully disclosing the receipt ... and the amount thereof". (primary) - [15 USC 77q](https://www.law.cornell.edu/uscode/text/15/77q)
- **FTC Endorsement Guides, 16 CFR 255 [IN FORCE, guides interpreting the FTC Act]:** any connection that could affect credibility must be disclosed "clearly and conspicuously". This includes payment, free products, early access, and "the possibility of being paid, of winning a prize". It applies whether or not the advertiser asked for the post. (primary) - [16 CFR 255.5](https://www.law.cornell.edu/cfr/text/16/255.5)
- Advertisers should guide endorsers, monitor them and act on breaches. Advertisers and endorsers can each be liable. (primary) - [16 CFR 255.1](https://www.law.cornell.edu/cfr/text/16/255.1)
- **CFTC condition:** passive software providers relying on Letter 26-25 must run communications policies as if registered, and may use social media promotion by staff only under supervision. (primary) - [CFTC Letter 26-25](https://www.cftc.gov/csl/26-25/download)
- **New York:** DFS guidance on advertising and marketing for virtual currency businesses, 12 Nov 2026. (primary, title only) - [NYDFS](https://www.dfs.ny.gov/virtual_currency_businesses)
- **UK:** incentives such as referral and joining bonuses are banned (see B8).
- **Task-based token rewards** sit outside the SEC's airdrop interpretation (see B4).
- **Gambling and prediction sites:** an operator that is not a licensed casino but accepts and transmits crypto "may still be regulated under the BSA as a money transmitter", even when the payout is conditional. (primary) - [FIN-2019-G001, s. 4.7](https://www.fincen.gov/system/files/2019-05/FinCEN%20Guidance%20CVC%20FINAL%20508.pdf)

### Inferences
- Anyone paid in tokens to post about a token should say so in the post itself and state the amount. That satisfies both tests without having to decide whether the token is a security.
- A holder who posts about a token they own has a material connection in the FTC sense.
- General US principle (not re-verified in this pass): prize + chance + payment to enter = illegal lottery. Free entry with equal odds, or a pure skill contest, removes one element.

### Gaps
- State sweepstakes rules (registration and bonding in New York and Florida), the wave of state bans on dual-currency sweepstakes casinos, and 2026 SEC or FTC crypto-promotion enforcement **were not researched**: the search quota ran out. The report should flag this as open.

---

## B11. Marketplaces, escrow and agent-to-agent payments (x402)

### Takeaway
**No regulator statement on x402 was found, and a vendor claim that FinCEN issued agent guidance in March 2026 is not supported by FinCEN's own lists.** Existing control-based rules apply. A buyer's wallet paying a seller's wallet directly is the lowest-risk design. A platform wallet that collects and then pays out is the highest-risk one. FinCEN has cleared genuine escrow at federal level, but states can still require licences.

### Cited Findings

**Regulator statements on agent payments**
- **US, none found.** A vendor blog says FinCEN guidance in March 2026 exempts agents paying for services by stablecoin. It gives no document number or link. - [eSIMx402](https://esimx402.com/blog/crypto-infrastructure-for-autonomous-agent-payments-reaches). **Contradicted by** FinCEN's guidance list, which shows nothing between 9 Oct 2025 and 8 Sep 2026, and by its rulings list, whose newest entry is 15 March 2024. (primary, checked 15 Dec 2026) - [FinCEN guidance](https://www.fincen.gov/resources/statutes-regulations/guidance), [FinCEN rulings](https://www.fincen.gov/resources/statutes-regulations/administrative-rulings)
- Treasury's March 2026 report to Congress on digital assets and illicit finance does not mention AI-agent payments in the searched text. (primary) - [Treasury report](https://home.treasury.gov/system/files/246/GENIUS-Act-Illicit-Finance-Innovation-Congressional-Report-March-2026.pdf)
- **UK, the only direct statement found.** The FCA's 2026 payments priorities include "considering whether change or development of regulation is needed to support agentic AI payments". A plan to consider, not a rule. (primary) - [FCA payments priorities report, p. 7](https://www.fca.org.uk/publication/regulatory-priorities/payments-report.pdf)
- Consumer liability when an agent overspends is unsettled under US Regulation E. (secondary) - [Astraea Law](https://astraea.law/insights/agentic-payments-money-transmitter-license), [Consumer Bankers Association paper](https://consumerbankers.com/wp-content/uploads/2026/01/CBA-Agentic-Symposium-White-Paper-2026-01v2.pdf)
- FinCEN's 30 Oct 2026 alert on "Foreign Agent-Directed Transactions" concerns human MSB agents, not AI. Do not cite it for AI. - [FIN-2026-Alert009](https://www.fincen.gov/system/files/2026-10/FinCEN-Alert-Foreign-Agent-Directed-Transactions.pdf)

**How x402 works, for the legal analysis**
- The project's documentation says the facilitator "does not hold funds or act as a custodian": it verifies and submits payments the client already signed. Sellers can also verify and settle themselves. (primary for the protocol's own description, not a legal finding) - [x402 docs](https://docs.x402.org/core-concepts/facilitator)
- Coinbase's hosted facilitator runs OFAC and transaction-risk checks and declines flagged payers. (primary) - [Coinbase CDP docs](https://docs.cdp.coinbase.com/x402/core-concepts/facilitator)
- One law firm sees the facilitator as the main MSB exposure and says open-source code is no shield. (secondary) - [BIIA citing Braumiller Law](https://www.biia.com/visa-mastercard-and-stripe-back-open-standard-letting-ai-agents-pay-autonomously/)

**Escrow and marketplaces, federal** (primary)
- **FIN-2014-R004 (29 April 2014):** a company holding buyers' money in escrow for internet sales was **not** a money transmitter. Holding and releasing funds was "a necessary and integral part" of its transaction-management service. Facts that mattered: segregated bank account, both parties registered and agreed terms, inspection period, conditions checked before release. Rulings cover only similar facts. - [FIN-2014-R004](https://www.fincen.gov/system/files/administrative_ruling/FIN-2014-R004.pdf)
- The same ruling contrasts FIN-2008-R007: a service that took any buyer and any merchant and "played no active part in arranging, monitoring, verifying or endorsing" the deals **was** a transmitter. - [FIN-2014-R004](https://www.fincen.gov/system/files/administrative_ruling/FIN-2014-R004.pdf)
- **FIN-2014-R012** and the 2019 guidance: a processor that takes money or crypto from buyers and pays merchants in crypto is generally a transmitter. - [FIN-2014-R012](https://www.fincen.gov/system/files/administrative_ruling/FIN-2014-R012.pdf), [FIN-2019-G001, s. 4.6](https://www.fincen.gov/system/files/2019-05/FinCEN%20Guidance%20CVC%20FINAL%20508.pdf)

**Design options ranked by exposure** (analysis based on the sources above)

| Design | Likely US federal position | Other flags |
|---|---|---|
| 1. Platform sells its own API or service and is paid in stablecoin | Not transmission: it is the seller | Sanctions, tax, GENIUS stablecoin choice by July 2028 |
| 2. Buyer's self-custodied wallet pays the seller's wallet; platform only lists | Closest to the communications/network exemption and the non-custodial examples | Sanctions still apply. FCA-style "no means to transfer" test |
| 3. Platform runs a facilitator that only submits signed payments | Arguable: no control of value, but no official ruling | Screen addresses, cannot change amount or payee, get a legal opinion |
| 4. Smart-contract escrow with no admin key | Arguable | Any upgrade, pause or arbiter key moves it toward control; DApp language in the 2019 guidance |
| 5. Platform-held escrow tied to work delivery | Federal: escrow ruling helps if it truly verifies delivery | State escrow and transmitter licences; crypto version untested; EU and California custody rules |
| 6. Platform wallet or balance collects from buyers and pays sellers, or users top up | **Likely money transmitter** | State licences, DFAL, BitLicense, MiCA, Safeguards Rule, 1099-DA |
| 7. Platform holds keys for users' agents | **Likely hosted wallet provider** | Same as 6 |

### Inferences
- For wallets given to AI agents, the key question is who can move the funds. Spending limits enforced on-chain, with the user holding the revocation key and the platform unable to sign alone, map best to FinCEN's multi-signature example and the FCA's engineering test.
- Taking a fee out of the payment flow in one split payment is cleaner when the fee and the seller's share leave the buyer's wallet separately and never land in a platform wallet. No regulator has confirmed this view.
- Using a licensed partner (Stripe Connect, a licensed custodian or facilitator) for designs 5 to 7 is the practical option for a small team.

### Gaps
- No official US ruling addresses facilitators, gas sponsors, relayers or smart-contract escrow for x402.
- California Internet escrow licensing and the statutory agent-of-payee wording: California's code site blocked access. **Check with counsel**, because California licenses escrow agents that operate over the internet (not re-verified).
- MAS, HKMA and central-bank statements on agent payments: not found, and not searched exhaustively.

---

## C. Date calendar, next 24 months

### Takeaway
The nearest dates are 18 January 2027 (GENIUS Act), 28 February 2027 (UK applications close) and 15 March 2027 (100-day certificates).

### Cited Findings

| Date | Event | Status |
|---|---|---|
| Any day | CIRCIA final rule; FinCEN, NCUA and Treasury stablecoin rules | Under [White House review](https://www.reginfo.gov/public/do/eoReviewSearch) |
| 18 Jan 2027 | [GENIUS Act](https://www.congress.gov/119/plaws/publ27/PLAW-119publ27.htm), OCC and [FDIC](https://www.fdic.gov/news/press-releases/2026/fdic-board-approves-final-rule-implementing-genius-act) rules take effect | Final |
| 8 Feb 2027 | Comments close on [NIST's AI framework 2.0 draft](https://www.nist.gov/itl/ai-risk-management-framework) | Draft |
| 28 Feb 2027 | [UK crypto application window](https://www.fca.org.uk/firms/new-regime-cryptoasset-regulation/how-gateway-will-operate) closes | Final |
| 15 Mar 2027 | TLS certificates capped at [100 days](https://nhigovernance.com/learn/47-day-certificates.html) | Final |
| 15 Apr 2027 | [NYDFS annual certification](https://www.law.cornell.edu/regulations/new-york/23-NYCRR-500.17) | In force |
| 26 Apr 2027 | [Roman Storm retrial](https://www.theblock.co/news/regulation/2026-08-26-tornado-cash-roman-storm-retrial-april-2027-412761) | Scheduled |
| 10 Jul 2027 | [EU AML Regulation](https://eur-lex.europa.eu/eli/reg/2024/1624/oj) applies | Final |
| By about Jul 2027 | [Japan's](https://innovationlaw.jp/en/japan-crypto-regulation-guide/) crypto amendments start | Enacted |
| 30 Sep 2027 | First [DAC8](https://taxation-customs.ec.europa.eu/taxation/tax-transparency-cooperation/administrative-co-operation-and-mutual-assistance/directive-administrative-cooperation-dac/dac8_en) reports for 2026 | In force |
| 25 Oct 2027 | [UK crypto regime](https://www.fca.org.uk/firms/new-regime-cryptoasset-regulation) starts | Final |
| 31 Dec 2027 | [MiCA](https://eur-lex.europa.eu/eli/reg/2023/1114/oj) white papers needed for older listed tokens | In force |
| 18 Jul 2028 | [GENIUS](https://www.congress.gov/119/plaws/publ27/PLAW-119publ27.htm) limit on offering non-permitted stablecoins to people in the US | Final |
| About late 2028 | EU [Payment Services Regulation](https://thepaypers.com/regulations/news/eu-parliament-committee-backs-psd3-and-psr-ahead-of-plenary-vote) applies | Adoption reported, unpublished |
| 15 Mar 2029 | TLS certificates capped at 47 days | Final |

### Inferences
- 18 July 2028 is calculated from the statute's "3 years after the date of enactment" and the 18 July 2025 signing.

### Gaps
- Illinois crypto registration date (believed 1 July 2027) is unverified and left out of the table.
