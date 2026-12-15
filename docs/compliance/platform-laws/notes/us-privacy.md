# US privacy, data-security and breach-notification law for websites and platforms (status: 2026-12-15)

Reading key: **[P]** = I opened the primary text or the regulator's own page. **[S]** = secondary source only (law firm, tracker, search extract). "PRA" = private right of action. Not legal advice. The shared web-search quota ran out part-way; later checks were direct fetches of known pages, so the Gaps sections matter.

## 1. Federal law: what applies to a website, and is a comprehensive federal law coming?

### Takeaway
There is still no comprehensive federal privacy law. The live bill (SECURE Data Act, H.R. 8413) would preempt state law broadly, but I found no movement after a June 2026 hearing, and it dies on 2027-01-03 if not enacted. The federal rules a small site can trip over now are FTC Act section 5 (everyone), the amended COPPA Rule (full compliance since 2026-04-22), and the health, finance and foreign-adversary data rules if it handles that data.

### Cited Findings

**Comprehensive bill and preemption (PENDING, not law)**
- SECURE Data Act, H.R. 8413: covers businesses with data of 200,000+ consumers AND $25M+ revenue, or 100,000+ consumers and 25%+ of revenue from selling data; FTC and state AG enforcement. Section 15 bars any state law that "relates to the provisions of this Act". It only orders a *study* of universal opt-out mechanisms. Effective 2 years after enactment (some sections 1 year). **[P]** - [govinfo bill text](https://www.govinfo.gov/content/pkg/BILLS-119hr8413ih/html/BILLS-119hr8413ih.htm)
- Status: introduced 2026-04-21, House subcommittee hearing 2026-06-03, no later action. Companion GUARD Financial Data Act (H.R. 8398) pending in House Financial Services. All unenacted bills die when the 119th Congress ends 2027-01-03. **[S]**, tracker updated 2026-12-03 - [MARK37 tracker](https://mark37.com/privacy-bill-tracker/)
- The June hearing split on party lines over preemption. **[S]** - [StateScoop](https://statescoop.com/house-subcommittee-secure-data-act-preempts-state-privacy-laws-2026/)
- COPPA 2.0 (S. 836) passed the Senate 2026-03-05 and has been held at the House desk since 2026-03-16: pending, not law. **[S]** - [MARK37 tracker](https://mark37.com/privacy-bill-tracker/)

**FTC Act section 5 (15 U.S.C. 45)**
- Covers: nearly all commercial sites, with no size threshold. Bars "unfair or deceptive acts or practices". A false privacy policy or an untrue security claim is the classic case. - [15 U.S.C. 45](https://www.law.cornell.edu/uscode/text/15/45)
- Enforcer: FTC. Money is limited: after *AMG Capital* (U.S. 2021) the FTC cannot get restitution under section 13(b), so outcomes are mostly 10-20 year orders, deletion and audits. Breaching an order or a trade rule brings civil penalties. The FTC reports 90+ data-security actions. **[S]** - [Nov 2026 FTC enforcement slides](https://www.privacysecurityacademy.com/wp-content/uploads/2026/11/Update-on-FTC-Privacy-Enforcement-and-Policy-Development-PS-Forum-Nov-2026_Updated.pdf)
- Maximum civil penalty: **$53,088 per violation** (amount set January 2025, still the figure in the eCFR on 2026-12-01). **[P]** - [16 CFR 1.98](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-A/part-1/subpart-L/section-1.98)
- Quietly and retroactively changing privacy terms (e.g. for AI use) was flagged by the FTC as potentially unfair or deceptive (Feb 2024 guidance). **[S]** - [same slides](https://www.privacysecurityacademy.com/wp-content/uploads/2026/11/Update-on-FTC-Privacy-Enforcement-and-Policy-Development-PS-Forum-Nov-2026_Updated.pdf)

**COPPA and the amended COPPA Rule (15 U.S.C. 6501 et seq.; 16 CFR part 312)**
- Covers: operators of sites or services directed to children under 13, and general-audience operators with actual knowledge of under-13 data. No size threshold. Amendments effective 2025-06-23; **full compliance was due 2026-04-22**. **[S]** for dates - [Davis Polk](https://www.davispolk.com/insights/client-update/ftc-prioritizes-coppa-enforcement-new-compliance-obligations-take-effect)
- Duties in the current rule **[P]** - [16 CFR part 312](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-312):
  - Posted notice plus direct notice to parents, including third-party recipients and the purposes of disclosure (312.4).
  - Verifiable parental consent, with **separate** consent for third-party disclosure unless integral to the service (312.5(a)(2)).
  - **Written** information security program: named coordinator, annual risk assessment, safeguards, testing, annual review; written assurances from vendors (312.8).
  - Retention limited to what is reasonably necessary, and the retention policy must be in the online notice (312.4, 312.10).
  - "Personal information" now includes biometric identifiers such as voiceprints and facial templates (312.2).
  - A mixed-audience site must age-screen before collecting data (312.2).
- The FTC has said advertising, monetization and AI training are not "integral". **[S]** - [Davis Polk](https://www.davispolk.com/insights/client-update/ftc-prioritizes-coppa-enforcement-new-compliance-obligations-take-effect)
- Age-check safe zone: a 2026-02-25 FTC policy statement says no COPPA enforcement for data used solely for age verification, if it is deleted afterwards, disclosed, secured, and vendors give written assurances. Enforcement discretion only; does not cover sites primarily directed to children. **[S]** - [Davis Polk](https://www.davispolk.com/insights/client-update/ftc-prioritizes-coppa-enforcement-new-compliance-obligations-take-effect)
- A bare "I am over 13" checkbox is treated as ineffective. **[S]** - [slides](https://www.privacysecurityacademy.com/wp-content/uploads/2026/11/Update-on-FTC-Privacy-Enforcement-and-Policy-Development-PS-Forum-Nov-2026_Updated.pdf)
- Enforcer: FTC/DOJ (and state AGs). Penalty up to $53,088 per violation. No PRA in the rule.

**GLBA Safeguards Rule (16 CFR part 314)** **[P]** - [eCFR](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-314)
- Covers: non-bank "financial institutions" under FTC jurisdiction, read by *activity*. It expressly includes "finders" that bring buyers and sellers together for transactions the parties negotiate themselves, so lending, payment and some marketplace sites should check.
- Duties: written security program, Qualified Individual, risk assessment, MFA for anyone accessing any information system (or an approved equivalent), vendor oversight.
- Breach: notify the FTC online within **30 days** of discovery if 500+ consumers are involved (314.4(j)).
- Exception: under 5,000 consumers' information, some written-assessment, testing, incident-plan and board-report duties drop away (314.6).

**HIPAA (45 CFR parts 160, 164)**
- Covers: health plans, clearinghouses, most providers, and their business associates (including SaaS vendors handling PHI). Not ordinary wellness sites.
- Breach notice: without unreasonable delay and within **60 calendar days**. **[P]** - [45 CFR part 164](https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-C/part-164)
- Security Rule overhaul: **not final**. On 2026-12-01 the eCFR still had the old "required/addressable" text, and no 2025-2026 amendment to the security sections was listed. **[P]** - [45 CFR part 164](https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-C/part-164)
- NEW: a HIPAA *Privacy* Rule final rule on care coordination and patient access was published 2026-11-19 and is **effective 2027-01-19**. **[P]** - [Federal Register 2026-23429](https://www.federalregister.gov/documents/2026/11/19/2026-23429/hipaa-privacy-rule-changes-to-support-coordinated-care-and-individual-engagement-and-reduce)

**FTC Health Breach Notification Rule (16 CFR part 318)** **[P]** - [eCFR](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-318)
- Covers: vendors of personal health records and related entities outside HIPAA (health and fitness apps and sites that can draw data from multiple sources).
- "Breach" means acquisition of unsecured data *without the individual's authorization*, so unauthorized sharing counts, not just hacking.
- Duties: notify individuals within 60 days; FTC at the same time if 500+ people; media if 500+ residents of a state; annual log for smaller breaches.
- In September 2026 the FTC rescinded its 2021 health-app policy statement because the 2024 amendments already cover the point. **[S]** - [slides](https://www.privacysecurityacademy.com/wp-content/uploads/2026/11/Update-on-FTC-Privacy-Enforcement-and-Policy-Development-PS-Forum-Nov-2026_Updated.pdf)

**FCRA (15 U.S.C. 1681 et seq.)**
- Matters if you use or supply "consumer reports" (background, tenant, credit screening); reports may be furnished only for listed permissible purposes. - [15 U.S.C. 1681b](https://www.law.cornell.edu/uscode/text/15/1681b)
- 2026 example: RentGrow, $2.25M civil penalty (Aug 2026) for inaccurate tenant reports. **[S]** - [slides](https://www.privacysecurityacademy.com/wp-content/uploads/2026/11/Update-on-FTC-Privacy-Enforcement-and-Policy-Development-PS-Forum-Nov-2026_Updated.pdf)

**DOJ bulk sensitive data rule (28 CFR part 202)** **[P]** - [eCFR](https://www.ecfr.gov/current/title-28/chapter-I/part-202)
- Covers: any US person giving a "country of concern" (including China with Hong Kong and Macau) or a "covered person" access to bulk US data. No company-size threshold.
- Bulk thresholds over 12 months: 1,000 people for biometrics; 1,000 devices for precise geolocation; 10,000 people for health or financial data; **100,000 people for covered identifiers (IP address plus advertising ID)**; 100 for human genomic data. Applies even if data is anonymized or encrypted.
- Site-level trap, from the rule's own examples: selling ad space that passes 100,000+ users' IPs and ad IDs to an exchange based in a country of concern is prohibited, and so is knowingly installing a pixel or SDK that sends bulk data to a covered-person-owned social media app for targeted ads (202.214, Examples 4 and 7).
- Audit and compliance-program duties for restricted transactions since 2025-10-06. Civil penalty: greater of $368,136 or twice the transaction; willful violations up to $1M and 20 years.
- No PRA, but plaintiffs use it to support wiretap claims (*Christy v. Lenovo*, early stage). **[S]** - [Mayer Brown](https://www.mayerbrown.com/en/insights/publications/2026/03/cross-border-transfers-of-american-personal-information-carry-heightened-regulatory-litigation-risks)

**PADFA / PADFAA (15 U.S.C. 9901 note)** **[P]** - [statute](https://www.law.cornell.edu/uscode/text/15/9901)
- Bars "data brokers" from giving sensitive data on Americans to China, Russia, Iran, North Korea or entities they control. A broker is one who provides, for consideration, data it did **not** collect directly from the individual.
- "Sensitive data" is very broad: log-in credentials, precise location, private messages, video choices, data on under-17s, and cross-site browsing activity.
- Enforcer FTC, up to $53,088 per violation; 13 warning letters sent February 2026. **[P]** - [FTC release](https://www.ftc.gov/news-events/news/press-releases/2026/02/ftc-reminds-data-brokers-their-obligations-comply-padfaa)
- No FTC case brought under it as of October 2026. **[S]** - [slides](https://www.privacysecurityacademy.com/wp-content/uploads/2026/11/Update-on-FTC-Privacy-Enforcement-and-Policy-Development-PS-Forum-Nov-2026_Updated.pdf)

**CIRCIA (critical-infrastructure incident reporting)**: rule submitted for review 2026-10-01, expected 72-hour reports; not final. **[S]** - [Ashurst Perkins Coie](https://www.ashurstperkinscoie.com/en/insights/2026-us-data-security-law-recap/)

### Inferences
- For a typical small site the federal checklist is: make the privacy policy true, do not overclaim security, age-screen if children are a likely audience, and check the ownership of every pixel and SDK vendor against the DOJ rule.

### Gaps
- No source dated after 2026-12-03 on H.R. 8413; lame-duck action not ruled out.
- I found no DOJ enforcement action under part 202, but could not run a dedicated search.
- HHS's online-tracking bulletin page returned an error. My recollection is that a Texas federal court vacated the key part in June 2024; **unverified here**.

## 2. Which states have a comprehensive privacy law, and who is covered?

### Takeaway
**24 states have enacted one if Florida's narrow law is counted (23 without it). 20 are in force today; four were enacted in 2026 and start in 2027-2028** (Oklahoma, Louisiana, Alabama, Vermont). Only California has a partial PRA (data breaches). The low bars that catch small sites: Connecticut and New Jersey conduct-based rules with no volume floor, Delaware at 10,000 people from 2027-01-01, and Montana at 25,000. Texas and Nebraska have no volume test but exempt SBA small businesses, except for selling sensitive data without consent.

### Cited Findings
- Count of 24 "depending on whether Florida's law is included"; Massachusetts not enacted. **[S]**, 2026-10-28 - [MultiState](https://www.multistate.us/insider/2026/10/28/twenty-four-states-now-have-comprehensive-consumer-privacy-laws). Same count and state list - [Recording Law comparison](https://www.recordinglaw.com/us-laws/data-privacy-laws/us-state-privacy-laws-comparison/)

Thresholds below count state residents in a year. "S%" = share of gross revenue from selling personal data. Most states exclude payment-only data. Unless a row cites another source, date and threshold come from [Trustable](https://trytrustable.com/us-state-privacy-laws) **[S]**, and cure and penalty from [Recording Law](https://www.recordinglaw.com/us-laws/data-privacy-laws/us-state-privacy-laws-comparison/) and [Enzuzo](https://www.enzuzo.com/blog/us-state-privacy-laws) **[S]**.

| State | In force | Applies if | Cure period | Max penalty per violation | Checked against |
|---|---|---|---|---|---|
| California (CCPA/CPRA) | 2020-01-01; CPRA 2023-01-01 | Revenue over $26,625,000 (**$28,488,750 from 2027-01-01**); or 100,000 consumers/households; or 50%+ revenue from selling/sharing | None for regulators | $2,663 / $7,988 (2027: $2,849 / $8,547) | [CalPrivacy](https://privacy.ca.gov/2026/12/california-privacy-protection-agency-announces-2027-increases-for-ccpa-fines-and-penalties/) **[P]** |
| Virginia | 2023-01-01 | 100,000; or 25,000 + S 50%+ | 30 days, permanent | $7,500 | [§59.1-576](https://law.lis.virginia.gov/vacode/title59.1/chapter53/section59.1-576/), [§59.1-584](https://law.lis.virginia.gov/vacode/title59.1/chapter53/section59.1-584/) **[P]** |
| Colorado | 2023-07-01 | 100,000; or 25,000 + any sale revenue | Ended 2025-01-01 | $20,000 | [SB 21-190](https://leg.colorado.gov/bills/sb21-190) **[P]** |
| Connecticut | 2023-07-01 | **Since 2026-07-01: 35,000; or any sensitive data; or offers personal data for sale** | Ended 2024-12-31 | $5,000 | [CT AG](https://portal.ct.gov/ag/sections/privacy/the-connecticut-data-privacy-act) **[P]** |
| Utah | 2023-12-31 | Revenue $25M+ AND (100,000; or 25,000 + S 50%+) | 30 days | $7,500 | **[S]** |
| Texas | 2024-07-01 | **No volume test**; SBA small business exempt, except no sale of sensitive data without consent | 30 days | $7,500 | [HB 4](https://capitol.texas.gov/tlodocs/88R/billtext/html/HB00004F.htm) **[P]** |
| Oregon | 2024-07-01 (nonprofits 2025-07-01) | 100,000; or 25,000 + S 25%+ | Ended 2026-01-01 | $7,500 | [OR DOJ FAQ](https://www.doj.state.or.us/consumer-protection/for-businesses/privacy-law-faqs-for-businesses/) **[P]** |
| Florida (FDBR) | 2024-07-01 | $1B+ global revenue plus ad, smart-speaker or app-store test | 45 days, discretionary | $50,000 | [§501.702](https://www.flsenate.gov/Laws/Statutes/2025/501.702) **[P]** |
| Montana | 2024-10-01 | **25,000; or 15,000 + S 25%+** (lowered 2025-10-01) | Removed 2025-10-01 | $7,500 | [§30-14-2803](https://archive.legmt.gov/bills/mca/title_0300/chapter_0140/part_0280/section_0030/0300-0140-0280-0030.html) **[P]** |
| Delaware | 2025-01-01 | 35,000; or 10,000 + S 20%+. **From 2027-01-01: 10,000; or 5,000 + S 20%+** | Discretionary since 2026 | $10,000 | [6 Del. C. ch. 12D](https://delcode.delaware.gov/title6/c012d/index.html) **[P]** |
| Iowa | 2025-01-01 | 100,000; or 25,000 + S 50%+ | 90 days | $7,500 | **[S]** |
| Nebraska | 2025-01-01 | **No volume test**; same SBA carve-out and sensitive-data rule as Texas | 30 days | $7,500 | [§87-1103](https://nebraskalegislature.gov/laws/statutes.php?statute=87-1103), [§87-1118](https://nebraskalegislature.gov/laws/statutes.php?statute=87-1118) **[P]** |
| New Hampshire | 2025-01-01 | 35,000; or 10,000 + S 25%+ | Discretionary since 2026 | $10,000 | **[S]** |
| New Jersey | 2025-01-15 | 100,000; or 25,000 + any sale revenue. **Sensitive-data sale ban: everyone, no threshold** | Ended 2026-07-01 | $10,000 / $20,000 | [Policy & Compliance](https://policyandcompliance.com/articles/state-privacy-laws-2026-effective-dates/) **[S]** |
| Tennessee | 2025-07-01 | Revenue $25M+ AND (175,000; or 25,000 + S 50%+) | 60 days | $7,500 (treble if willful) | **[S]** |
| Minnesota | 2025-07-31 | 100,000; or 25,000 + S 25%+; SBA small businesses mostly exempt | Expired 2026-01-31 | $7,500 | [§325M.12](https://www.revisor.mn.gov/statutes/cite/325M.12), [§325M.20](https://www.revisor.mn.gov/statutes/cite/325M.20) **[P]** |
| Maryland | 2025-10-01 (processing from 2026-04-01) | 35,000; or 10,000 + S 20%+ | Discretionary until 2027-04-01 | $10,000 / $25,000 | **[S]** |
| Indiana | 2026-01-01 | 100,000; or 25,000 + S 50%+ | 30 days | $7,500 | [Policy & Compliance](https://policyandcompliance.com/articles/state-privacy-laws-2026-effective-dates/) **[S]** |
| Kentucky | 2026-01-01 | 100,000; or 25,000 + S 50%+ | 30 days | $7,500 | same **[S]** |
| Rhode Island | 2026-01-01 | 35,000; or 10,000 + S 20%+. **Separate notice rule for any commercial website, no threshold** | None | $10,000, plus $100-$500 per intentional disclosure | [§6-48.1-3](https://webserver.rilegislature.gov/Statutes/TITLE6/6-48.1/6-48.1-3.htm), [§6-48.1-4](https://webserver.rilegislature.gov/Statutes/TITLE6/6-48.1/6-48.1-4.htm) **[P]** |
| **Oklahoma** SB 546 | **2027-01-01** | 100,000; or 25,000 + S 50%+ | 30 days | $7,500 | [enrolled bill](http://webserver1.lsb.state.ok.us/cf_pdf/2025-26%20ENR/SB/SB546%20ENR.PDF) **[P]** |
| **Louisiana** SB 386, Act 502 | **2027-01-01** | Revenue over $25M; or 75,000 consumers, households **or devices**; or 50%+ revenue from selling | 30 days, only to 2027-07-31 | No separate cap (state unfair trade practices law) | [Act 502](https://legis.la.gov/legis/ViewDocument.aspx?d=1480202) **[P]** |
| **Alabama** HB 351 | **2027-05-01** | Over 25,000; or S over 25% at any volume. Exempt if under 500 employees and no data sales | 45 days, permanent | $15,000 | [enrolled bill](https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2026RS/HB351-enr.pdf) **[P]** |
| **Vermont** S.71, Act 145 | **2028-01-01** | 35,000; or sensitive data of 3,000; or sells data of 3,000. Health-data rules: no threshold | 60 days if curable, to 2029-06-30 | $10,000 | [Act 145](https://legislature.vermont.gov/Documents/2026/Docs/ACTS/ACT145/ACT145%20As%20Enacted.pdf) **[P]** |

**2026-2027 amendments that change what you may do**
- **Bans on selling precise geolocation**: Oregon (2026-01-01, also bans selling under-16 data), Virginia (2026-07-01), Connecticut (2026-10-01). **New Jersey A5328** (in force 2026-06-30) bans sale of *all* sensitive data by anyone, whatever the size. **[S]**, drawn from primary texts - [Policy & Compliance](https://policyandcompliance.com/articles/state-privacy-laws-2026-effective-dates/). Virginia text **[P]** - [§59.1-578](https://law.lis.virginia.gov/vacode/title59.1/chapter53/section59.1-578/)
- Maryland HB 711 (2026-07-01): inferred data can be sensitive data. New Hampshire HB 1460 (2027-01-01): no sale of under-13 data, even with consent. Kentucky HB 692 (2027-07-01): consent for smart-TV viewing data. **[S]** - [Captain Compliance tracker, 2026-12-14](https://captaincompliance.com/education/state-privacy-law-amendments-2026-2027-tracker/)
- **Delaware HB 380** (2027-01-01): third parties that receive data are covered at any volume; binding third-party contracts and diligence; access responses must name specific third parties; stop processing within 15 days of revoked consent; opt-out links in apps as well as sites. **[S]** - [Troutman](https://www.troutmanprivacy.com/2026/09/delaware-significantly-amends-its-consumer-data-privacy-law-what-businesses-need-to-know/)
- **Connecticut SB 1295** (2026-07-01): right to a list of third parties that received your data, rights over inferences and profiling; financial credentials and government ID numbers are now sensitive. **[S]** - [WilmerHale](https://www.wilmerhale.com/en/insights/blogs/wilmerhale-privacy-and-cybersecurity-law/20260731-connecticut-amends-its-data-privacy-act-to-increase-data-protections)

**The shared core duties** (Connecticut AG's list is representative): privacy notice, opt-out link for targeted ads and sale, consent before processing sensitive data, data protection assessments, reasonable security. **[P]** - [CT AG](https://portal.ct.gov/ag/sections/privacy/the-connecticut-data-privacy-act)
- Requests are generally answered in 45 days, extendable by 45 (confirmed for IN, KY, RI). - [Policy & Compliance](https://policyandcompliance.com/articles/state-privacy-laws-2026-effective-dates/)

**Rhode Island's site-wide rule (easy to miss)** **[P]**: any commercial website with RI customers that collects, stores *and sells* PII must list the categories collected, **all third parties it has sold or may sell to**, and a working contact address. - [§6-48.1-3](https://webserver.rilegislature.gov/Statutes/TITLE6/6-48.1/6-48.1-3.htm)

**Pending, not law**
- Massachusetts S.2619: Senate 40-0, House 146-0, in conference since 2026-06-17 with no later action listed. **[P]** - [malegislature.gov](https://malegislature.gov/Bills/194/S2619)
- Pennsylvania HB 78: passed the House 2025-10-01; last action 2026-10-06 in the Senate; not enacted. **[P]** - [palegis.us](https://www.palegis.us/legislation/bills/2025/hb78)
- Maine's LD 1822 was rejected in April 2026; Georgia's SB 111 was gutted and became an unrelated tax bill, so ignore trackers that list it as enacted. **[S]** - [Codamail directory](https://codamail.com/articles/privacy-law-directory/us/states-overview.html)

### Inferences
- Rough scale, if US users are spread by population (my arithmetic, using approximate state populations, counting unique people or devices per year): about 0.9M US users reaches California's 100,000; about 1.7M reaches Alabama's 25,000; about 3.2M reaches Connecticut's 35,000 and Delaware's 2027 level of 10,000; about 7.5M reaches Montana's 25,000. Cookie and device IDs generally count as personal data, so anonymous traffic can count. Smaller sites avoid the volume tests, so the size-independent rules matter most to them: the New Jersey sensitive-data ban, Connecticut's sensitive-data/sale triggers, Rhode Island's site notice, and the Texas and Nebraska sensitive-data consent rule.
- Building once to the strictest common set (opt-out link, GPC, consent for sensitive data, no sale of sensitive or location data, 45-day requests, vendor contracts) covers every state on the list.

### Gaps
- Utah, Iowa, Tennessee, Indiana, Kentucky, Maryland and New Hampshire thresholds rest on secondary sources.
- Several sources disagree on Nebraska/Texas/Maryland signal duties; see section 4.

## 3. California in depth

### Takeaway
California is the strictest and most active enforcer. On 2027-01-01 the money thresholds rise, browsers must ship an opt-out signal, data-broker rules tighten and ADMT duties begin. First risk assessments for existing processing are due by 2027-12-31, with filings by 2028-04-01.

### Cited Findings

**CCPA/CPRA thresholds and penalties (CPI-adjusted)** **[P]** - [CalPrivacy, 2026-12-08](https://privacy.ca.gov/2026/12/california-privacy-protection-agency-announces-2027-increases-for-ccpa-fines-and-penalties/)

| Item | Through 2026-12-31 | From 2027-01-01 |
|---|---|---|
| Revenue test | $26,625,000 | **$28,488,750** |
| Fine per violation | $2,663 | **$2,849** |
| Intentional, or known under-16 | $7,988 | **$8,547** |
| Breach damages per consumer per incident (PRA) | $107-$799 | **$114-$855** |

- The AG's own FAQ still shows the old $25 million figure. - [oag.ca.gov](https://oag.ca.gov/privacy/ccpa)
- Enforcers: CalPrivacy (the CPPA) and the AG. PRA only for certain data breaches (Civ. Code 1798.150).
- Site duties: notice at collection, privacy policy, a "Do Not Sell or Share" link if you sell or share, honor GPC. **[P]** - [AG FAQ](https://oag.ca.gov/privacy/ccpa)
- Clocks: confirm delete/correct/know requests within 10 business days, answer in 45 calendar days (+45); opt-outs within 15 business days. **[P]** - [CCPA regulations](https://cppa.ca.gov/regulations/pdf/ccpa_updates_cyber_risk_admt_appr_text.pdf)
- From 2027-01-01 (SB 923), online-only businesses must offer an online request method such as a **web form or portal**, not just an email address. **[P]** - [CCPA text effective 2027-01-01](https://cppa.ca.gov/regulations/pdf/20270101_ccpa_statute.pdf)

**CalPrivacy regulations on ADMT, risk assessments and audits** (effective 2026-01-01) **[P]** - [approved text](https://cppa.ca.gov/regulations/pdf/ccpa_updates_cyber_risk_admt_appr_text.pdf), [rulemaking page](https://cppa.ca.gov/regulations/ccpa_updates.html)
- **Risk assessment** (7150-7157): needed before selling or **sharing** personal information, processing sensitive personal information, using ADMT for significant decisions, some profiling, and some AI training. So ordinary retargeting pixels trigger it for a covered business.
  - New processing: before it starts. Existing processing: by **2027-12-31**.
  - File summary and executive attestation under penalty of perjury by **2028-04-01** for 2026-2027 assessments, then yearly. Full reports on request within 30 days.
- **ADMT** (7200 et seq.): businesses using it for significant decisions must comply by **2027-01-01** (pre-use notice, opt-out, access).
- **Cybersecurity audit** (7120-7121): applies if 50%+ of revenue comes from selling/sharing, or if over the revenue test AND (250,000+ consumers/households or 50,000+ consumers' sensitive data). First report: **2028-04-01** (revenue over $100M), **2029-04-01** ($50M-$100M), **2030-04-01** (under $50M).

**Proposed rules (PENDING)**
- Opt-out preference signals: proposed 2026-12-04, comments to 2027-01-20. Would name GPC expressly, cover cookie syncing and pseudonymous profiles, and require honoring the signal **before** deploying sale/share trackers. **[P]** - [CalPrivacy](https://privacy.ca.gov/2026/12/calprivacy-releases-notice-of-proposed-regulatory-action-for-opt-out-preference-signals-oops/)
- Data-broker and DROP audit rules: proposed 2026-11-13, comments to 2027-01-06. **[P]** - [CalPrivacy](https://privacy.ca.gov/2026/11/calprivacy-releases-notice-of-proposed-regulatory-action-for-delete-request-and-opt-out-platform-audits/)

**Delete Act and DROP** (only if you sell data on people you have no direct relationship with)
- Register each January; process DROP deletions since 2026-08-01. Interval was 45 days; **AB 883 cuts it to every 30 days from 2027-01-01**. Fines: $200 per day unregistered, and $200 per day per unprocessed deletion request. **[P]** - [privacy.ca.gov](https://privacy.ca.gov/data-brokers/), [Delete Act text 2027](https://cppa.ca.gov/regulations/pdf/data_broker_reg_delete_act_statute_eff_20270101.pdf)
- 2027 fee: **$9,500** (was $6,000). **[P]** - [regulations effective 2027-01-01](https://cppa.ca.gov/regulations/pdf/data_broker_drop_reg_eff_20270101.pdf)
- Independent audits every three years from 2028-01-01. **[P]** - [Delete Act text 2027](https://cppa.ca.gov/regulations/pdf/data_broker_reg_delete_act_statute_eff_20270101.pdf)

**AB 566, Opt Me Out Act (Civ. Code 1798.136), effective 2027-01-01**: bars developing or maintaining a *browser* without an easy opt-out-signal setting. It binds browser makers, not sites, but signal volume will rise. **[P]** - [CCPA text 2027](https://cppa.ca.gov/regulations/pdf/20270101_ccpa_statute.pdf), [CalPrivacy](https://privacy.ca.gov/2026/12/calprivacy-nationwide-partners-announce-bipartisan-privacy-sweep-opt-out-preference-signals/)

**CalOPPA (Bus. & Prof. Code 22575-22579)**: **no size threshold**; any commercial site collecting PII from Californians. Must post a policy listing categories collected, third-party types, review/change process, how changes are notified, effective date, how it responds to do-not-track signals (if it tracks across sites), and whether third parties track users there. Violation only after 30 days' notice of not posting. - [§22575](https://california.public.law/codes/business_and_professions_code_section_22575)

**Shine the Light (Civ. Code 1798.83)**: businesses with **20+ employees** that disclosed customer data for third parties' direct marketing must, on request, list categories and recipients within 30 days, or publish an opt-out policy instead. - [§1798.83](https://california.public.law/codes/civil_code_section_1798.83)

### Inferences
- A small site under the CCPA tests still needs a CalOPPA policy. That makes a compliant privacy policy the one universal US website deliverable.

### Gaps
- I did not verify Shine the Light remedies (section 1798.84), which I recall include a PRA.

## 4. Who must honor Global Privacy Control, and how?

### Takeaway
**Nine states plainly require it now**: CA, CO, CT, DE, MN, MT, NH, NJ, OR. Maryland is arguable on the text, but its AG joined the enforcement sweep, so treat it as required. Texas and Nebraska (and Louisiana from 2027-01-01) require it only conditionally. Vermont follows 2028-01-01. The practical answer is to honor it for every US visitor.

### Cited Findings

| State | Duty since | Source |
|---|---|---|
| California | In force (regulations §7025) | **[P]** [regulations](https://cppa.ca.gov/regulations/pdf/ccpa_updates_cyber_risk_admt_appr_text.pdf) |
| Colorado | 2024-07-01 | **[S]** [Recording Law](https://www.recordinglaw.com/us-laws/data-privacy-laws/us-cookie-laws-by-state/) |
| Connecticut | 2025-01-01 | **[P]** [CT AG](https://portal.ct.gov/ag/sections/privacy/the-connecticut-data-privacy-act) |
| Montana | 2025-01-01 | **[S]** [Recording Law](https://www.recordinglaw.com/us-laws/data-privacy-laws/us-cookie-laws-by-state/) |
| New Hampshire | 2025-01-01 | **[P]** [RSA 507-H:6](https://www.gencourt.state.nh.us/rsa/html/LII/507-H/507-H-6.htm) |
| New Jersey | Six months after the 2025-01-15 effective date (2025-07-15) | **[P]** [P.L.2023 c.266](https://pub.njleg.state.nj.us/Bills/2022/PL23/266_.PDF) |
| Minnesota | 2025-07-31 | **[P]** [§325M.14 subd. 3](https://www.revisor.mn.gov/statutes/cite/325M.14) |
| Delaware | 2026-01-01 | **[P]** [ch. 12D](https://delcode.delaware.gov/title6/c012d/index.html) |
| Oregon | 2026-01-01 | **[P]** [OR DOJ](https://www.doj.state.or.us/consumer-protection/for-businesses/privacy-law-faqs-for-businesses/) |
| Maryland (arguable) | 2025-10-01: text says a controller "**may** utilize" an opt-out link **or** a signal | **[P]** [§14-4707](https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gcl&section=14-4707) |
| Texas (conditional) | 2025-01-01: browser setting counts as an authorized agent, if residency and authority can be verified; excused if you do not process such requests for other states | [§541.055](https://texas.public.law/statutes/tex._bus._and_com._code_section_541.055) |
| Nebraska (conditional) | Same wording as Texas | **[P]** [§87-1111](https://nebraskalegislature.gov/laws/statutes.php?statute=87-1111) |
| Louisiana (conditional) | 2027-01-01, same wording | **[P]** [Act 502](https://legis.la.gov/legis/ViewDocument.aspx?d=1480202) |
| Vermont | 2028-01-01 | **[P]** [Act 145](https://legislature.vermont.gov/Documents/2026/Docs/ACTS/ACT145/ACT145%20As%20Enacted.pdf) |

- Conflict: many trackers say "12 states" by counting MD, TX and NE. The stricter count is nine. - [Privacyterms](https://privacyterms.io/universal-opt-out-mechanisms-adoption-2026) vs [Recording Law](https://www.recordinglaw.com/us-laws/data-privacy-laws/us-cookie-laws-by-state/)
- No duty found: VA, UT, IA, TN, IN, KY, RI, FL, OK, AL. - [Recording Law](https://www.recordinglaw.com/us-laws/data-privacy-laws/us-cookie-laws-by-state/)
- **Active sweep**: announced 2026-12-10 by CalPrivacy and the AGs of CA, CT, DE, MD, MN, NJ, NH and OR, who are contacting businesses that appear to ignore GPC. **[P]** - [CalPrivacy](https://privacy.ca.gov/2026/12/calprivacy-nationwide-partners-announce-bipartisan-privacy-sweep-opt-out-preference-signals/)

**What a site must technically do** (California §7025, the most detailed rule) **[P]** - [regulations](https://cppa.ca.gov/regulations/pdf/ccpa_updates_cyber_risk_admt_appr_text.pdf)
1. Detect the signal as an HTTP header or JavaScript object.
2. Treat it as a valid opt-out of sale/sharing for that browser or device **and any linked profile, including pseudonymous ones**; if the user is logged in, for the account and offline sales too.
3. Ask for nothing extra. Do not treat a later visit without the signal as opting back in. Wait 12 months before asking the user to opt in again.
4. Signal beats a conflicting site setting (you may tell the user and ask for consent).
5. **Display that the signal was honored**, e.g. "Opt-Out Request Honored" plus a toggle state (mandatory since 2026-01-01; earlier text said "may").
6. Posting a "Do Not Sell" link does not replace honoring the signal.
- Sites that do not sell or share need not act on the signal. Regulators count ad-tech pixels as sharing.

**What enforcement orders add** **[S]** - [Privacy World on the Oct-Nov 2026 orders](https://www.privacyworld.blog/2026/12/no-opt-out-november-calprivacy-and-california-oag-lodge-7-5-million-in-fines-for-opt-out-failures-over-three-week-span/)
- Check GPC **before** loading trackers; cover server-side as well as client-side tags; test quarterly and after every new tracker, across browsers and mobile; do not rely on the consent vendor's word; closing the banner with "X" must not switch ads on; "Decline All" must really stop the pixel.

### Inferences
- The Texas/Nebraska/Louisiana excuse (you do not process similar requests for another state) disappears once you honor GPC for California, so in practice a site doing GPC for any state owes it there too.

### Gaps
- Colorado and Montana statutory text for the signal was not opened.

## 5. Special laws: health, biometrics, data brokers

### Takeaway
Washington's health-data law and Illinois BIPA are the two most dangerous for a small site: no meaningful size threshold and a PRA. Data-broker registration matters only if you sell data about people who are not your own users.

### Cited Findings

| Law | Who | Site-level duties | Enforcer / PRA | Penalty |
|---|---|---|---|---|
| **WA My Health My Data Act**, [RCW 19.373](https://app.leg.wa.gov/RCW/default.aspx?cite=19.373&full=true) **[P]** | Any business serving WA consumers that handles "consumer health data", including **inferred** data. No minimum size ("small business" only got a later start, 2024-06-30) | Separate health-data privacy policy **linked from the homepage**; consent to collect or share beyond what the service needs; signed authorization to sell; deletion; no health-facility geofencing | AG and **PRA** through the Consumer Protection Act | CPA remedies |
| **NV SB 370**, [NRS 603A.400-.550](https://www.leg.state.nv.us/nrs/nrs-603a.html) **[P]** | Any entity serving NV consumers that controls health data; no size threshold | Health-data policy linked on main site; consent; no geofence within 1,750 ft of medical facilities | State; **no PRA** | Deceptive trade practice |
| **NV online privacy**, [NRS 603A.300-.360](https://www.leg.state.nv.us/nrs/nrs-603a.html) **[P]** | Commercial site operators; narrow exemption for NV-located, mainly offline firms with under 20,000 visitors a year | Posted notice; address for do-not-sell requests; answer in 60 days | State; no PRA against operators | State injunction/penalty |
| **IL BIPA**, 740 ILCS 14 | Any private entity collecting face or finger geometry, voiceprints etc. No size threshold | Written public retention policy; written notice and release **before** collection; no sale | **PRA** | $1,000 negligent / $5,000 reckless or intentional |
| **TX CUBI**, [§503.001](https://texas.public.law/statutes/tex._bus._and_com._code_section_503.001) | Anyone capturing biometrics for a commercial purpose | Inform and get consent; destroy within 1 year after the purpose ends | AG only | $25,000 per violation |

- **BIPA after the 2024 amendment**: one recovery per person, not per scan. The Seventh Circuit held this applies to pending cases (*Clay v. Union Pacific*, 2026-04-01). **[P]** - [opinion](https://www.uschamber.com/assets/documents/Opinion-Clay-v.-Union-Pacific-Railroad-Company-Seventh-Circuit.pdf). It predicts Illinois law; some state courts had disagreed. **[S]** - [Sidley](https://datamatters.sidley.com/2026/04/08/seventh-circuit-limits-potential-damages-under-bipa-holds-2024-amendment-applies-retroactively/)
- The first MHMDA class action (*Maxwell v. Amazon*, W.D. Wash., filed Feb 2025) has conflicting status reports (dismissed vs pending); no published opinion interpreting key terms as of October 2026. **[S]** - [VertiComply](https://verticomply.com/blog/washington-my-health-my-data-act-apps)
- Vermont's 2028 law adds similar health-data rules with no threshold. **[P]** - [Act 145](https://legislature.vermont.gov/Documents/2026/Docs/ACTS/ACT145/ACT145%20As%20Enacted.pdf)

**Data broker registration**

| State | Trigger | Duties and cost |
|---|---|---|
| California | Sells data on consumers with no direct relationship | See section 3: $9,500 fee, DROP every 30 days from 2027 |
| Vermont | Data brokers | Act 138: fee now $900; $200/day unregistered; $25,000 for false filings; verify buyers; new broker breach-notice law from 2027-01-01. **[P]** [act summary](https://legislature.vermont.gov/Documents/2026/Docs/ACTS/ACT138/ACT138%20Act%20Summary.pdf), date **[S]** [Ashurst Perkins Coie](https://www.ashurstperkinscoie.com/en/insights/2026-us-data-security-law-recap/) |
| Texas | Over 50% of revenue from data not collected directly, **or** any revenue from such data on 50,000+ people | Register with Secretary of State, $300; conspicuous notice on site; security program; $100/day penalty, $10,000 yearly cap. **[P]** [SB 2105](https://capitol.texas.gov/tlodocs/88R/billtext/html/SB02105F.htm) |
| Oregon | Collects, sells or licenses brokered data | Register with DCBS; $500 per violation or day, $10,000 yearly cap. **[P]** [ORS 646A](https://www.oregonlegislature.gov/bills_laws/ors/ors646A.html) |
| **Connecticut (new)** | Sells or licenses brokered data | Register by 2027-01-01, $2,500 a year; state deletion tool by 2028-07-01, checked every 45 days from 2028-10-01. **[S]** [Venable](https://www.venable.com/insights/publications/2026/07/2026-mid-year-state-privacy-law-update) |
| **New Jersey (new)** | Brokers **and "data collectors" that sell to brokers**, i.e. first-party sites | First registration window reported as 2027-04-01 to 06-30; fees can reach $1.5M. **[S]** [Captain Compliance](https://captaincompliance.com/education/state-privacy-law-amendments-2026-2027-tracker/), [Venable](https://www.venable.com/insights/publications/2026/07/2026-mid-year-state-privacy-law-update) |

### Inferences
- "Face login", selfie age checks and voice features are the usual way a small platform walks into BIPA and CUBI.

### Gaps
- BIPA statute page would not load (certificate error); damages confirmed through the Seventh Circuit opinion, the notice/release duties are from general knowledge.
- Conflict on NJ timing: statute date 2027-03-27 vs reported first window opening 2027-04-01; confirm with the NJ Division of Consumer Affairs.

## 6. State breach notification and "reasonable security"

### Takeaway
All 50 states and DC have a breach law, and it follows the *resident*, not your location or size. Plan for **30 days to individuals**; six states set that limit (CA, CO, FL, ME, NY, WA). Some regulators must be told sooner or first (NJ State Police and Maryland AG before customers; Vermont within 14 business days).

### Cited Findings

**Overview** **[S]** - [Privacy Rights Clearinghouse 2026 survey, laws as of 2026-01-01](https://privacyrights.org/sites/default/files/2026-01/PrivacyRightsClearinghouse_DataBreachNotificationLaws_2026.pdf)
- 36 jurisdictions require notice to the AG or another agency.
- 24 allow some PRA: AK, AR, CA, CT, DC, HI, IL, LA, MD, MA, MN, MT, NV, NH, NJ, NC, ND, OR, SC, SD, TN, VT, VA, WA.
- Free credit monitoring required in CA, CT, DC, DE, MA, PA.

**All 51 jurisdictions** **[S]** - compiled by [ClauseAudit, updated 2026-10-18](https://clauseaudit.com/data/data-breach-notification-laws-by-state) from that survey and statutes. "WUD" = without unreasonable delay, no day count. "All" = every notifiable breach.

| State | Individuals | AG / agency | Statute |
|---|---|---|---|
| AL | 45 days | 45 days if >1,000 | Ala. Code 8-38-1 |
| AK | WUD | Only if you decide no notice is needed | AS 45.48.010 |
| AZ | 45 days | If >1,000 | ARS 18-551 |
| AR | WUD | If >1,000; 45 days | Ark. Code 4-110-101 |
| **CA** | **30 days** | If >500; 15 days after consumer notice | Civ. Code 1798.82 |
| **CO** | **30 days** | If 500+; 30 days | CRS 6-1-716 |
| CT | 60 days | All, no later than residents | CGS 36a-701b |
| DE | 60 days | If >500; or 60 days if residents cannot be identified | 6 Del. C. 12B |
| DC | WUD | If 50+ | DC Code 28-3851 |
| **FL** | **30 days** | If 500+; 30 days | Fla. Stat. 501.171 |
| GA | WUD | None | OCGA 10-1-910 |
| HI | WUD | If >1,000 | HRS 487N |
| ID | WUD | None for businesses | Idaho Code 28-51-104 |
| IL | WUD | If >500 | 815 ILCS 530 |
| IN | 45 days | All | IC 24-4.9 |
| IA | WUD | If >500; 5 business days after consumers | Iowa Code 715C |
| KS | WUD | None | KSA 50-7a01 |
| KY | WUD | None for businesses | KRS 365.732 |
| LA | 60 days | All; within 10 days of resident notice | RS 51:3074 |
| **ME** | **30 days** | All | 10 MRS 1346 |
| MD | 45 days | All, **before** individuals | Com. Law 14-3501 |
| MA | WUD | All (AG and OCABR) | MGL 93H |
| MI | WUD | None | MCL 445.61 |
| MN | WUD | None | Minn. Stat. 325E.61 |
| MS | WUD | None | 75-24-29 |
| MO | WUD | If >1,000 | RSMo 407.1500 |
| MT | WUD | All, same time | MCA 30-14-1701 |
| NE | WUD | All, same time | 87-801 |
| NV | WUD | None | NRS 603A.010 |
| NH | ASAP | All | RSA 359-C:19 |
| NJ | WUD | All, State Police **before** customers | 56:8-161 |
| NM | 45 days | If >1,000; 45 days | 57-12C-1 |
| **NY** | **30 days** | All (AG, Dept of State, State Police) | GBL 899-aa |
| NC | WUD | All | 75-60 |
| ND | WUD | If >250 | 51-30-01 |
| OH | 45 days | None | ORC 1349.19 |
| OK | WUD | If 500+; 60 days after residents | 24 OS 161 |
| OR | 45 days | If >250 | ORS 646A.600 |
| PA | WUD | If >500 | 73 PS 2301 |
| RI | 45 days | If >500 | 11-49.3-1 |
| SC | WUD | If >1,000 | 39-1-90 |
| SD | 60 days | If >250 | 22-40-19 |
| TN | 45 days | None | 47-18-2107 |
| TX | 60 days | If 250+; **30 days** | B&C 521.053 |
| UT | WUD | If 500+ (also Cyber Center) | 13-44-201 |
| VT | 45 days | All; **14 business days** preliminary | 9 VSA 2435 |
| VA | WUD | All | 18.2-186.6 |
| **WA** | **30 days** | If >500; 30 days | RCW 19.255.010 |
| WV | WUD | None | 46A-2A-101 |
| WI | 45 days | None | 134.98 |
| WY | WUD | None | 40-12-501 |

- Primary checks I made: NY 30 days and penalties up to $20 per missed notice, capped at $250,000 - [GBL 899-aa](https://www.nysenate.gov/legislation/laws/GBS/899-AA); FL 30 days, up to $500,000, no PRA - [§501.171](https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0501/Sections/0501.171.html); TX 250+ Texans within 30 days - [TX AG](https://www.texasattorneygeneral.gov/consumer-protection/data-breach-reporting).
- 2026 changes: CA SB 446 (2026-01-01), OK SB 626 (2026-01-01, up to $150,000 per breach, safeguards defense), DE HB 381 (2026-09-02). **[S]** - [Ashurst Perkins Coie](https://www.ashurstperkinscoie.com/en/insights/2026-us-data-security-law-recap/)
- A username or email address plus password counts as personal information in many states, so an account database leak can trigger notice. **[S]** - [ClauseAudit](https://clauseaudit.com/data/data-breach-notification-laws-by-state)

**Security mandates that apply at any size**
- **New York SHIELD Act, GBL 899-bb** **[P]**: anyone holding NY residents' private information needs reasonable administrative, technical and physical safeguards: named coordinator, risk assessment, training, vendor contracts, monitoring, disposal. Small businesses (under 50 staff, or under $3M revenue, or under $5M assets) may scale it. AG only, no PRA. - [899-bb](https://www.nysenate.gov/legislation/laws/GBS/899-BB)
- **Massachusetts 201 CMR 17.00** **[P]**: anyone holding MA residents' personal information needs a **written** information security program, plus encryption of personal information in transit over public networks and on laptops/portable devices, unique IDs, lockout, patched firewalled systems, malware protection, training, annual review, vendor contracts. - [mass.gov](https://www.mass.gov/regulations/201-CMR-1700-standards-for-the-protection-of-personal-information-of-ma-residents)
- Florida also requires "reasonable measures" for electronic personal information. **[P]** - [§501.171](https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0501/Sections/0501.171.html)

### Inferences
- One written security program built to the Massachusetts list should satisfy New York, the state comprehensive laws and the COPPA program requirement with small additions. Holding less data, and encrypting it, is the cheapest breach-law compliance.

### Gaps
- Most rows of the 51-row table were not checked against each statute. Known source conflicts: Indiana and New Mexico AG triggers.

## 7. The lawsuits that hit small sites: CIPA, VPPA, chat and session replay

### Takeaway
**SB 690 is now law, but in a narrowed form.** Signed 2026-09-30, effective 2027-01-01, it ends *private* pen-register suits (Penal Code 638.51) over websites and apps. The proposed "commercial business purpose" exemption was dropped, so wiretap (631) and eavesdropping (632, 632.7) claims at $5,000 per violation continue. Meanwhile the US Supreme Court **widened** the VPPA on 2026-12-09.

### Cited Findings

**SB 690** **[S]** (official bill page blocked automated access)
- Chapter 976, Statutes of 2026; amends Penal Code 637.2. - [Peekwell](https://peekwell.org/blog/cipa-lawsuit/)
- 638.51 claims over sites or apps may be brought "only by the Attorney General"; reaches pending claims in suits filed on or after 2025-01-01. The conduct stays unlawful without consent or a court order. Retroactivity is expected to be challenged. - [Baker Donelson, 2026-10-02](https://www.bakerdonelson.com/sb-690-signed-into-law-what-it-means-for-cipa/web-tracking-litigation), [Privacy World, Nov 2026](https://www.privacyworld.blog/2026/11/california-shuts-the-door-on-private-cipa-pen-register-suits-over-websites-leaving-the-closely-watched-variety-media-appeal-in-limbo/)
- An industry coalition estimated it fully relieves only 27% of affected organizations. - [Baker Donelson](https://www.bakerdonelson.com/sb-690-and-the-narrowing-of-cipa-what-californias-pen-register-carve-out-does-and-what-it-leaves-behind)
- Damages section: greater of $5,000 per violation or three times actual damages; no actual harm needed. - [§637.2](https://california.public.law/codes/penal_code_section_637.2) (page shows pre-amendment text)
- Many web pages still describe the bill as stalled or as containing the broad exemption. They are out of date.

**CIPA rulings** **[S]**

| Case | Result | Source |
|---|---|---|
| *Variety Media v. Superior Court* (Cal. Ct. App., B350578) | Tentative 2026-08-21: pen-register law is not phone-only, but collecting an IP address alone is not enough. Court then asked if SB 690 moots it; no decision yet, due about mid-January 2027 | [Privacy World](https://www.privacyworld.blog/2026/11/california-shuts-the-door-on-private-cipa-pen-register-suits-over-websites-leaving-the-closely-watched-variety-media-appeal-in-limbo/) |
| *Torres v. SeatGeek* (N.D. Cal. 2026-10-28) | Dismissed, no standing; amending the pen-register claim futile after SB 690 | same |
| *Popa v. Microsoft* (9th Cir. 2025-08-26, published) | **Session replay** plaintiff lacked concrete injury | [Peekwell](https://peekwell.org/blog/cipa-lawsuit/) |
| *Gutierrez v. Converse* (9th Cir. 2025-07-09, unpublished) | **Chat** claim failed for lack of evidence | same |
| *Frasco v. Flo Health* (N.D. Cal. jury, 2025-08-01) | Meta found liable under 632 for health-app data | same |
| *Javier v. Assurance IQ* (9th Cir. 2022, unpublished) | Consent must come **before** recording | same |
| *Podraza v. Nourish* (2026-04-20) | 631 and federal wiretap claims survived; browsewrap consent inadequate | [Fisher Phillips](https://www.fisherphillips.com/en/insights/insights/what-7-recent-court-decisions-tell-you-about-todays-website-privacy-liability) |
| *Garcia v. Anschutz* (2026-05-05) | Claim survived because tracking began before the banner choice | same |

**VPPA (18 U.S.C. 2710)**
- Covers "video tape service providers"; bars disclosing what identifiable people watched without separate written consent. Consent must be in a form distinct from other legal terms, and lasts up to 2 years. PRA: **$2,500 minimum per person**; 2-year limit. **[P]** - [18 U.S.C. 2710](https://www.law.cornell.edu/uscode/text/18/2710)
- *Salazar v. Paramount Global*, No. 25-459 (U.S. 2026-12-09), 9-0, Gorsuch: anyone who subscribes to **any** goods or services of a video provider, even a free newsletter, is a "consumer". Still open: who is a video provider, and what is "personally identifiable information". **[S]** - [SCOTUSblog](https://www.scotusblog.com/2026/12/supreme-court-allows-suit-over-data-sharing-based-on-decades-old-video-privacy-law-to-proceed/)
- The main remaining defense is the identifiability split: the 2nd, 3rd and 9th Circuits use an "ordinary person" test (defendant-friendly); the 1st Circuit uses "reasonably foreseeable" but ruled for the defendant in *Therrien v. Hearst* (2026-11-25). **[S]** - [Privacy World VPPA review](https://www.privacyworld.blog/2026/12/making-a-list-checking-it-twice-2026-vppa-year-in-review/)
- Filings: 137 in 2023, 116 in 2024, fewer in 2025. **[S]** - same

**Other fronts**
- Federal Wiretap Act, Pennsylvania WESCA and Florida FSCA claims are unaffected by SB 690. **[S]** - [Baker Donelson](https://www.bakerdonelson.com/sb-690-signed-into-law-what-it-means-for-cipa/web-tracking-litigation)
- New in 2026: at least five class actions against retailers under Virginia's 1992 Personal Information Privacy Act ($100 per violation plus fees). No rulings yet. **[S]** - [Privacy World](https://www.privacyworld.blog/2026/11/buyer-beware-virginia-positioned-as-the-new-privacy-litigation-battleground/)
- Arbitration clauses fail on weak sign-up design: *Nader v. LendingTree* (9th Cir. 2026-11-04) and *Morrison v. Yippee* (2026-11-05), both unpublished. Use a prominent notice and name the exact button that means agreement. **[S]** - [Privacy World](https://www.privacyworld.blog/2026/11/notice-and-assent-ninth-circuit-rejects-availability-of-mandatory-consumer-arbitration-in-back-to-back-privacy-class-actions/)

### Inferences
- The strongest single defense: load **no** third-party tags, chat or replay for US visitors until they consent, and keep proof. CCPA does not require that opt-in, but wiretap law effectively rewards it. [Coblentz](https://www.coblentzlaw.com/news/cipa-litigation-and-reform-variety-media-sb-690-and-the-future-of-website-tracking-claims/) reports the approach seems to deter demand letters.
- Any site with video plus a Meta-style pixel plus accounts or a newsletter should remove the pixel from video pages or strip titles and URLs.
- Self-hosted analytics, chat and replay with no third-party access removes the "third-party eavesdropper" theory behind most claims.

### Gaps
- I could not open SB 690's chaptered text; the two-year look-back wording comes from law firm quotations.
- No 2026 published Ninth Circuit decision on section 631 was found; not ruled out.

## 8. What regulators look for: enforcement 2025-2026

### Takeaway
Regulators test the site itself. The repeated failures are: ignored GPC, no working opt-out link, cookie banners that do not stop trackers, privacy policies that deny sharing, extra identity checks for opt-outs, and missing ad-tech contracts. FTC cases focus on broken promises, children, location and health data, and weak security.

### Cited Findings

**California**

| Target | Date | Amount | Failure |
|---|---|---|---|
| General Motors (AG, DAs, CalPrivacy) | 2026-05-08 | **$12.75M** | Sold driving/location data |
| 23andMe successor (AG) | 2026-10-19 | $6.01M | Breach and genetic data |
| Illuminate Education (AG) | 2025-11-06 | $3.25M | Student-data breach |
| FedEx (CalPrivacy) | 2026-11-10 | $2.975M | Policy denied sharing; no opt-out link; ignored GPC; cookie toggles did not work |
| Disney (AG) | 2026-02-11 | $2.75M | Opt-outs not applied across devices and accounts |
| Lyft (AG) | 2026-10-29 | $1.8M | No in-app opt-out; login and ID checks |
| Hertz (CalPrivacy) | 2026-11-17 | $1.55M | Ignored GPC; closing cookie window re-enabled ads |
| Healthline (AG) | 2025-07-01 | $1.55M | Opt-outs ignored; health-related sharing |
| Jam City (AG) | 2025-11-21 | $1.4M | No opt-out in games; sold data of ages 13-15 |
| Tractor Supply (CalPrivacy) | 2025-09-30 | $1.35M | Notice, contract and opt-out gaps |
| PlayOn Sports (CalPrivacy) | 2026-03-03 | $1.1M | Inadequate opt-out from ad tracking of student ticket buyers |
| Polaris (CalPrivacy with Minnesota) | 2026-11-19 | $910,986 + $150,000 to MN | Email check for opt-outs; "Decline All" still fired the pixel |
| Honda (CalPrivacy) | 2025-03-12 | $632,500 | Excess verification; lopsided choices; no contracts |
| Sling TV (AG) | 2025-10-30 | $530,000 | Hard opt-out |
| Ford (CalPrivacy) | 2026-03-05 | $375,703 | Opt-out friction |
| **C.C. Filson** (CalPrivacy; retailer) | 2026-11-17 | $217,987 | No opt-out link; ignored GPC; broken request channels. Ordered to stop all ad-tech sharing in 30 days. Fine cut only because it could not pay a multi-million fine |

- Sources: **[P]** [California AG list](https://oag.ca.gov/privacy/privacy-enforcement-actions); **[P]** [CalPrivacy 2026-12-15](https://privacy.ca.gov/2026/12/calprivacy-continues-trend-of-strong-enforcement-against-data-brokers/) (GM, Polaris, Hertz, FedEx, Tractor Supply, PlayOn); **[P]** [Hertz/Filson release](https://privacy.ca.gov/2026/11/vehicle-rental-services-company-hertz-to-pay-1-55-million-ccpa-fine-adjust-privacy-practices/); **[S]** details from [Privacy World](https://www.privacyworld.blog/2026/12/no-opt-out-november-calprivacy-and-california-oag-lodge-7-5-million-in-fines-for-opt-out-failures-over-three-week-span/), and Honda, Ford and dates from [PrivacyLawMap](https://privacylawmap.com/penalties)
- Data brokers: 19 registration cases so far. On 2026-12-15 AmeriList was ordered out of the California market and Spectrum Mailing Lists fined $92,400 (part suspended). **[P]** - [CalPrivacy](https://privacy.ca.gov/2026/12/calprivacy-continues-trend-of-strong-enforcement-against-data-brokers/)

**Other states** **[S]** - [PrivacyLawMap](https://privacylawmap.com/penalties)
- Connecticut: TicketNetwork $85,000 (2025-07-15; unreadable notice, broken opt-outs); TaxAct $275,000 (2026-08-19; trackers leaking tax data).
- Massachusetts and Connecticut: Comstar $515,000 (2026-01-28; weak security).
- Texas: Google $1.375B (2025-05-09, under the consumer-protection law, not the TDPSA). Allstate/Arity TDPSA suit still pending.

**FTC / DOJ** **[S]** - [FTC enforcement list, updated 2026-12-08](https://hawridger.com/enforcement/ftc/), [Nov 2026 slides](https://www.privacysecurityacademy.com/wp-content/uploads/2026/11/Update-on-FTC-Privacy-Enforcement-and-Policy-Development-PS-Forum-Nov-2026_Updated.pdf)
- TikTok/ByteDance (COPPA): $400M settlement announced 2026-08-21 ($300M now, $100M contingent).
- Disney (COPPA): $10M, order approved 2025-12-31; videos not marked "Made for Kids". Apitor: $500,000 (2025) for a third-party SDK collecting children's location.
- Hims & Hers: sued 2026-07-29, health data sent to ad platforms by trackers; **pending**.
- Match/OkCupid (2026-03-30): shared users' photos and location contrary to its policy; no money.
- Kochava (announced [2026-05-04](https://www.ftc.gov/news-events/news/press-releases/2026/05/ftc-ban-kochava-subsidiary-selling-sensitive-location-data-settle-charges-they-sold-location-data)): no sale of sensitive location data without express consent.
- Illuminate Education (final 2026-06-05): ex-employee credentials exposed 10.1M students; 10 years of outside assessments.
- Illusory Systems/Nomad (Dec 2025): crypto bridge advertised "security-first" but lacked secure coding and incident handling; $186M hack. Relevant to any platform making security claims.

### Inferences
- **Minimum build list for a small US platform**, in priority order:
  1. Accurate privacy policy covering CalOPPA items, with a separate health-data policy if relevant.
  2. Tracker inventory; block third-party tags until consent, and always when GPC is on (client and server side).
  3. Footer "Your Privacy Choices" link that works without login or ID checks, in apps too, with visible "opt-out honored" status.
  4. Web form for access, delete, correct and opt-out requests; 45-day and 15-business-day clocks.
  5. No sale of sensitive, location or minors' data.
  6. Contracts with every vendor receiving personal data; check foreign-adversary ownership.
  7. Written security program (Massachusetts list), MFA, encryption, retention schedule.
  8. Breach plan built on 30 days, with regulator order (NJ, MD, VT first).
  9. Neutral age screen if children may use the site; no biometrics without written release.
  10. Quarterly test of banner, GPC and opt-outs with saved evidence.

**Dates to diarize**

| Date | Event |
|---|---|
| 2027-01-01 | OK and LA laws start; DE threshold 10,000; NH child-data sale ban; CA new amounts, ADMT duties, AB 566 browsers, AB 883 30-day DROP, SB 923 web form, SB 690; CT broker registration |
| 2027-01-03 | Pending federal bills expire |
| 2027-01-06 / 01-20 | CA comment deadlines: DROP audits / opt-out signals |
| 2027-01-19 | HIPAA Privacy Rule changes effective |
| 2027-01-31 | CA data-broker registration window closes |
| 2027-04 to 06 | NJ first broker/collector registration (reported) |
| 2027-05-01 | Alabama law starts |
| 2027-07-01 | Kentucky smart-TV consent rule |
| 2027-12-31 | CA risk assessments due for existing processing |
| 2028-01-01 | Vermont law starts; CA broker audits begin |
| 2028-04-01 | CA risk-assessment filing; first cybersecurity audits (over $100M revenue) |
| 2028-07-01 / 10-01 | CT broker deletion tool live / brokers must check it |

### Gaps
- Amounts in the "Other states" and FTC lists come from trackers, not the orders themselves.
- I found no reported 2026 TDPSA penalty for website tracking; one search only.
- AI-specific, accessibility, content-moderation, subscription and design-code laws are left to the other researcher, as instructed.
