# US platform law other than general privacy (status as of 2026-12-15)

Method note: statutes marked [P] were read in official or Cornell LII text. Items marked [S] rest on a law firm, tracker or other secondary page. The shared web-search budget ran out part-way, so some items could only be checked by opening known URLs. Anything not confirmed is in "Gaps" or marked **unverified**. California's leginfo site refused automated access, so California text was read through FindLaw or secondary summaries; leginfo links are given for the writer to cite but were not opened. This is research, not legal advice.

Status tags: LIVE, UPCOMING (enacted, date ahead), ENJOINED, VACATED, PENDING (bill or proposal), DEAD.

## Q0. Which laws reach a small operator, and what is the build list?

### Takeaway
Most federal duties here have no size threshold (CAN-SPAM, TCPA, ROSCA, TAKE IT DOWN Act, CyberTipline reporting, DMCA, FTC review rule). Several state social media and AI laws do have size or type thresholds that leave out small sites. January 1, 2027 is the next large start date.

### Cited Findings

**Trigger table (law → trigger → build)**

| If the site… | Law and status | Build | Size threshold |
|---|---|---|---|
| Is open to the public | ADA Title III, LIVE; Unruh (CA), LIVE | WCAG 2.1 AA as the working target | None |
| Sells to or is used by state or local government | ADA Title II web rule, UPCOMING Apr 26, 2027 / Apr 26, 2028 | WCAG 2.1 AA conformance; buyers will push this into contracts | Duty is on the public entity |
| Sells subscriptions or free trials | ROSCA, LIVE; state auto-renewal laws, LIVE | Terms next to the consent control, separate consent, receipt, renewal and price-change notices, online cancel button | None federally |
| Shows prices with mandatory fees | FTC fee rule (tickets and lodging only), LIVE; CA, MN, VA, MA, CO, OR, CT laws, LIVE | Show the total price first | None found |
| Shows reviews, testimonials, follower counts | 16 CFR 465, LIVE | No fake, bought or suppressed reviews; insider disclosure | None |
| Hosts third-party sellers of consumer goods | INFORM Consumers Act, LIVE | Verify sellers at 200 sales and $5,000; disclose identity at $20,000 | Based on the seller, not the platform |
| Sends marketing email | CAN-SPAM, LIVE | Opt-out link, postal address, 10-business-day removal | None |
| Sends marketing texts or calls | TCPA, LIVE; state mini-TCPAs, LIVE | Written consent record, STOP handling within 10 business days, quiet hours | None federally |
| Hosts user posts, messages, images or games | TAKE IT DOWN Act, LIVE since May 19, 2026 | Public request form, 48-hour removal, removal of known copies | None |
| Hosts user content at all | DMCA §512, LIVE; 18 USC 2258A, LIVE | Registered agent, repeat infringer policy; CyberTipline reporting and 1-year preservation | None |
| Has an AI chat persona or companion | CA SB 243 and NY Art. 47, LIVE; 9 more states from Jan 1 or Jul 1, 2027 | "AI, not human" notice at start and every 3 hours (hourly for minors in some states), self-harm protocol published on the site | Mostly none |
| Uses any bot to sell | CA bot law and Maine chatbot law, LIVE | Clear bot disclosure | None |
| Builds its own image, video or audio generator | CA AI Transparency Act, LIVE (user threshold removed Sept 30, 2026); WA and UT, UPCOMING 2027 | Embedded provenance data plus a free verification tool | CA none; UT 1M monthly users |
| Runs a personalized feed or autoplay | CA AB 1709, UPCOMING Jan 1, 2027 (injunction hearing Dec 17, 2026); NY SAFE, UPCOMING Jan 25, 2027; FL, MS, TN, LIVE | Non-personalized mode for minors; age assurance | Varies; NY exempts under 5M monthly users |
| Hosts adult content | 27 state age-verification laws, LIVE; 18 USC 2257, LIVE | Age check, performer records | Usually one-third of content |
| Ships a native mobile app | TX SB 2420, LIVE; CA AB 1043, AL, UPCOMING Jan 1, 2027 | Request and honor the store's or OS's age signal | None found |

Sources for each row are in the sections below.

**Calendar of scheduled dates**

| Date | What |
|---|---|
| 2026-12-17 | Hearing on motions to enjoin CA AB 1709 (N.D. Cal., Judge Davila) - [tracker](https://closednetwork.io/us-age-verification-laws-live-tracker/) |
| 2027-01-01 | CO SB 26-189 and HB 26-1263; CA AB 1043, AB 1709, AB 2246, AB 1609, SB 1050, AB 1946 and the platform part of the AI Transparency Act; WA, OR, CT, RI companion laws; NY GBL Arts. 48, 45-B and 44-B (RAISE); VT design code; UT HB 276; IL SB 315; AL app store act - [ailawsbystate 2027 list](https://www.ailawsbystate.com/new-ai-laws/2027), [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/), [privacyworld Dec 2026](https://www.privacyworld.blog/2026/12/making-sense-of-the-major-changes-for-minors-online/); LA Click to Cancel Act - [Kelley Drye](https://www.kelleydrye.com/viewpoints/blogs/ad-law-access/summer-2026-autorenewal-roundup-nyc-and-louisiana-enact-new-regulatory-requirements) |
| 2027-01-25 | NY SAFE for Kids Act and rules take effect; AG suits no earlier than 180 days later - [GBL §1508](https://www.nysenate.gov/legislation/laws/GBS/1508) [P] |
| 2027-02-01 | WA HB 1170 AI provenance law - [session law](https://lawfilesext.leg.wa.gov/biennium/2025-26/Htm/Bills/Session%20Laws/House/1170-S2.SL.htm) [P] |
| 2027-04-26 | ADA Title II web rule, population 50,000+ - [28 CFR 35.200](https://www.ecfr.gov/current/title-28/chapter-I/part-35/subpart-H/section-35.200) [P] |
| 2027-05-06 | UT app store act private suits begin - [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/) |
| 2027-05-11 | HHS Section 504 web rule, recipients with 15+ staff - [accessibilityscanner](https://accessibilityscanner.app/guides/ada-title-ii-deadline) [S] |
| 2027-07-01 | CA SB 1119 main duties; GA, ID, IA, NE chatbot laws; MN under-16 social media law; LA app store act - [ailawsbystate](https://www.ailawsbystate.com/new-ai-laws/2027), [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/) |
| 2027-09-01 | New Jersey Kids Code - [privacyworld](https://www.privacyworld.blog/2026/12/making-sense-of-the-major-changes-for-minors-online/) |
| 2028-01-01 | IL HB 5511 device/OS age signal; CA capture-device provenance; IL frontier audits - [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/), [ailawsbystate](https://www.ailawsbystate.com/blog/california-ai-transparency-act-sb-942), [IL page](https://artificialintelligenceregulations.com/jurisdictions/illinois.html) |
| 2028-04-26 | ADA Title II web rule, population under 50,000 and special districts - [91 FR 20902](https://www.federalregister.gov/documents/2026/04/20/2026-07663/extension-of-compliance-dates-for-nondiscrimination-on-the-basis-of-disability-accessibility-of-web) [P] |
| 2028-07-01 | CO SB 26-051 device age attestation - [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/) |

- The FTC civil penalty maximum is $53,088 per violation (rule and order violations). It was set January 17, 2025 - [16 CFR 1.98](https://www.ecfr.gov/current/title-16/section-1.98) [P]. The FTC made no 2026 increase - [91 FR 58446, Sept 15, 2026](https://www.govinfo.gov/content/pkg/FR-2026-09-15/html/2026-18853.htm).

### Inferences
- A small site with user posts, a subscription and an AI chat feature should first build five things: a TAKE IT DOWN form, a DMCA agent filing, an online cancel button, an AI notice, and an accessibility baseline. Those duties are live, have no size exemption, and carry per-violation penalties, private suits or loss of immunity.
- A single "AI disclosure" component that shows at session start, repeats every 3 hours (hourly for known minors) and stays visible would meet the timing rules in every companion law reviewed.

### Gaps
- Not every state statute was read in full. Coverage thresholds in the trigger table marked "none found" mean none appeared in the sources read.

## Q1. Accessibility: ADA Title III, ADA Title II, Section 508, Unruh, accessiBe

### Takeaway
The DOJ web rule (WCAG 2.1 AA) binds only state and local governments, and its dates were pushed back one year to April 26, 2027 and April 26, 2028. Private sites face no federal technical rule, but DOJ says the ADA covers their web content, and website suits rose 27% in 2025.

### Cited Findings

**ADA Title III - 42 U.S.C. 12181 et seq. - LIVE**
- DOJ guidance (March 18, 2022): the ADA's requirements apply to all goods and services offered by public accommodations, including on the web. DOJ has no regulation with detailed web standards for businesses and points to WCAG and Section 508 as helpful guidance. The guidance is not binding - [ada.gov](https://www.ada.gov/resources/web-guidance/) [P].
- Barriers DOJ lists: poor contrast, color-only information, missing alt text, uncaptioned video, unlabeled forms, no keyboard navigation - [ada.gov](https://www.ada.gov/resources/web-guidance/) [P].
- Ninth Circuit (*Robles v. Domino's*, No. 17-55504, Jan 15, 2019): the site and app are covered because their inaccessibility impedes access to the physical restaurants. The court called the nexus "critical to our analysis" and did not decide sites that do not impede access to a physical location - [opinion](https://cdn.ca9.uscourts.gov/datastore/opinions/2019/01/15/17-55504.pdf) [P].
- California federal and state appellate courts hold that online-only businesses are not covered by the ADA. The Second Circuit has not decided the point; most New York district courts that reached it found coverage - [Seyfarth, Mar 2026](https://www.adatitleiii.com/2026/03/federal-court-website-accessibility-lawsuit-filings-bounce-back-in-2025/) [S].
- Volume: 3,117 federal website suits in 2025, up from 2,452 in 2024 (+27%), and 36% of 8,667 Title III filings. New York 1,021; Florida 961; Illinois 585; California 4 - [Seyfarth](https://www.adatitleiii.com/2026/03/federal-court-website-accessibility-lawsuit-filings-bounce-back-in-2025/) [S]. Other trackers that add state courts report more (EcomBack 3,948; UsableNet 4,928) - figures from a search summary, **unverified at source**.
- First half of 2026: 5,006 Title III suits of all types (not only websites) - [adatitleiii.com](https://www.adatitleiii.com/) [S].
- About a quarter of sued sites ran an overlay widget: 983 (24.90%) in 2025 and 496 (24.25%) in the first half of 2026. Shopify sites were 46.55% of first-half 2026 cases - [Seviranta citing EcomBack](https://seviranta.com/en/blog/ada-website-lawsuit-statistics) [S].
- Documented accessibility work helps in court: *Jones v. Moscot.com* (N.Y. federal court, 2026) was dismissed as moot on an unrebutted declaration of ongoing efforts - [adatitleiii.com](https://www.adatitleiii.com/) [S].
- Missouri (effective Aug 28, 2026) lets defendants and the AG sue over abusive website-access litigation, with a presumption for defendants who make good-faith substantial fixes within 90 days of written notice - [adatitleiii.com](https://www.adatitleiii.com/) [S].
- Enforcer: DOJ and private plaintiffs. Title III relief is injunctive - [42 U.S.C. 12188](https://www.law.cornell.edu/uscode/text/42/12188) [P].

**ADA Title II web rule - 28 CFR 35.200 - UPCOMING**
- Extended by interim final rule 91 FR 20902, effective April 20, 2026: 50,000+ population moves from April 24, 2026 to April 26, 2027; smaller entities and special districts move from April 26, 2027 to April 26, 2028 - [Federal Register](https://www.federalregister.gov/documents/2026/04/20/2026-07663/extension-of-compliance-dates-for-nondiscrimination-on-the-basis-of-disability-accessibility-of-web) [P].
- The standard is still WCAG 2.1 Level A and AA. It covers web content and apps provided "directly or through contractual, licensing, or other arrangements", so vendors are reached through contracts - [28 CFR 35.200](https://www.ecfr.gov/current/title-28/chapter-I/part-35/subpart-H/section-35.200) [P].
- The National Federation of the Blind sued DOJ and HHS on May 21, 2026 (D. Md.) to vacate the extensions - [adatitleiii.com](https://www.adatitleiii.com/) [S]. No ruling found.
- The parallel HHS Section 504 web rule was also moved a year, to May 11, 2027 for recipients with 15 or more staff - [accessibilityscanner](https://accessibilityscanner.app/guides/ada-title-ii-deadline) [S].

**Section 508-29 U.S.C. 794d - LIVE**
- Applies to federal agencies' information technology, with standards that incorporate WCAG 2.0 - [section508.gov](https://www.section508.gov/manage/laws-and-policies/) [P]. A private site meets it only when it sells to federal agencies (they ask for conformance evidence).

**California Unruh Act - Civ. Code 51, 52 - LIVE**
- Minimum statutory damages of $4,000 for each offense, up to three times actual damages, plus attorney's fees. Private suits allowed - [Civ. Code 52 via FindLaw](https://codes.findlaw.com/ca/civil-code/civ-sect-52/).
- *Martinez v. Cot'n Wash* (Cal. Ct. App. 2022) held that Title III does not cover a retail website with no link to a physical place, which limits Unruh claims against online-only sites - [Seviranta](https://seviranta.com/en/blog/ada-website-lawsuit-statistics) [S].

**FTC v. accessiBe**
- Final order approved April 22, 2025 (3-0): accessiBe pays $1 million and may not claim its automated product can make any site WCAG compliant without evidence - [FTC](https://www.ftc.gov/news-events/news/press-releases/2025/04/ftc-approves-final-order-requiring-accessibe-pay-1-million).

### Inferences
- An overlay widget is not a defense. Sites with overlays are sued in volume and the main vendor was sanctioned for compliance claims.
- WCAG 2.1 AA is the practical target: it is the only level named in a US rule, and it is a superset of the WCAG 2.0 level used for Section 508.

### Gaps
- Circuit-by-circuit case citations beyond the Ninth and Second Circuits were not checked. The common account that the First and Seventh Circuits read "public accommodation" more broadly, and that the Eleventh Circuit's *Gil v. Winn-Dixie* was vacated as moot, is **unverified** in this session.
- No Title III rulemaking was found, and Seyfarth predicts none in the remaining two years of the administration.

## Q2. Consumer protection: subscriptions, reviews, endorsements, fees, dark patterns, INFORM, E-SIGN

### Takeaway
The FTC click-to-cancel rule was vacated in July 2025 and has only reached the ANPRM stage again. ROSCA and state law still require clear terms, consent and easy cancellation, and recent cases run from $7.5 million to $2.5 billion.

### Cited Findings

**FTC Negative Option Rule - 16 CFR 425-2024 amendments VACATED; new rulemaking PENDING**
- The Eighth Circuit vacated the 2024 rule on July 8, 2025 (*Custom Communications v. FTC*) on procedural grounds - [Goodwin](https://www.goodwinlaw.com/en/insights/publications/2026/02/alerts-practices-ba-ftcs-click-to-cancel-rule-gets-new-life) [S].
- The FTC opened a new ANPRM in March 2026 - [FTC](https://www.ftc.gov/news-events/news/press-releases/2026/03/ftc-seeks-public-comment-response-advance-notice-proposed-rulemaking-regarding-negative-option). No proposed rule was found.
- The text now in 16 CFR 425 is the older prenotification-plan rule - [eCFR](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-D/part-425) [P].

**ROSCA - 15 U.S.C. 8401-8405 - LIVE**
- For any online negative-option sale the seller must (1) clearly disclose all material terms before taking billing information, (2) get express informed consent before charging, and (3) provide simple mechanisms to stop recurring charges - [15 U.S.C. 8403](https://www.law.cornell.edu/uscode/text/15/8403) [P].
- Treated as an FTC rule violation, so penalties reach $53,088 each. Enforced by the FTC and states; the statute gives consumers no express private suit - [15 U.S.C. 8404](https://www.law.cornell.edu/uscode/text/15/8404) [P].

**State auto-renewal laws - LIVE unless noted**

| Place | Law | Site duties | Enforcement |
|---|---|---|---|
| California | [Bus. & Prof. Code 17600-17606](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-17602/), AB 2863 amendments in force Jul 1, 2025 | Terms near consent; express affirmative consent; retainable receipt; consent records for 3 years or 1 year after termination, whichever is longer; fee-change notice 7-30 days ahead; annual reminder; online cancel by prominent link or button; "click to cancel" shown beside any retention offer | Penalty terms not read |
| New York State | [GBL 527-a](https://www.nysenate.gov/legislation/laws/GBS/527-A) [P] | Terms beside the consent request; affirmative consent; for a price rise, new consent or a 14-day cancel window with pro rata refund; retainable notice; cancel as easily as sign-up | AG. Up to $100 per violation, $500 if knowing ($500 / $1,000 for multiple violations from one act), plus restitution. Bona fide error defense |
| New York City | 6 RCNY 5-110 et seq., in force Oct 1, 2026 - [city page](https://www.nyc.gov/main/click-to-cancel), [Kelley Drye](https://www.kelleydrye.com/viewpoints/blogs/ad-law-access/summer-2026-autorenewal-roundup-nyc-and-louisiana-enact-new-regulatory-requirements) [S] | Cancel as easily as sign-up in every medium used; online cancel even after in-person sign-up where practical; reminders | $525 / $1,050 / $3,500 plus refund of charges after the first cancel attempt |
| Massachusetts | 940 CMR 38.00, Sept 2, 2025 - [roundup](https://adaptivpayments.com/blog/automatic-renewal-laws-by-state) [S] | Notice 5-30 days before the cancellation deadline for plans over 31 days; cancel as easily as sign-up | AG regulation |
| Colorado | SB 25-145, Aug 6, 2025; business customers Feb 16, 2026 - [roundup](https://adaptivpayments.com/blog/automatic-renewal-laws-by-state) [S] | One-step online cancel link | Not stated |
| Maine (Jan 1, 2026), Maryland (Jun 1, 2026), Connecticut and Virginia (Jul 1, 2026) | [roundup](https://adaptivpayments.com/blog/automatic-renewal-laws-by-state) [S] | Online or prominent cancel path; Connecticut adds an annual reminder for every auto-renewing contract | Not stated |
| Louisiana | Act 830 of 2026 (HB 750), UPCOMING Jan 1, 2027 - [Kelley Drye](https://www.kelleydrye.com/viewpoints/blogs/ad-law-access/summer-2026-autorenewal-roundup-nyc-and-louisiana-enact-new-regulatory-requirements) [S] | Terms beside acceptance, consent, acknowledgment, 3-day pre-renewal notice for annual or trial plans, consent records 1 year. Online cancel not strictly required | AG; up to $500 per violation; 30-day cure. Exempts small firms (under 50 staff or $5M), but the text conflicts with itself on this |

**Fake reviews rule - 16 CFR 465 - LIVE since Oct 21, 2024**
- Bans writing, selling, buying or spreading fake reviews; paying for reviews of a set sentiment; undisclosed insider reviews; review suppression, including claiming that displayed reviews are all or most of those received when negative ones are held back; and fake followers or views - [eCFR Part 465](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-D/part-465) [P]. Effective date - [Benesch](https://www.beneschlaw.com/insight/five-stars-zero-tolerance-ftc-turns-up-enforcement-under-consumer-review-rule/) [S].
- Enforcer: FTC, up to $53,088 per violation. No private suit found.

**Endorsement Guides - 16 CFR 255 - LIVE guidance**
- The Guides lack the force of law but show how Section 5 applies. Material connections must be disclosed clearly, next to the endorsement. "Affiliate link" alone is generally not enough; "paid link" beside the link generally is. Platform disclosure tools are not a safe harbor. Do not default-sort reviews to bury negative ones - [FTC FAQ](https://www.ftc.gov/business-guidance/resources/ftcs-endorsement-guides-what-people-are-asking) [P].
- Advertisers should instruct and monitor endorsers and act on violations - [16 CFR 255](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-B/part-255) [P].

**Fees and total price**
- FTC Rule on Unfair or Deceptive Fees, 16 CFR 464, LIVE: applies only to live-event tickets and short-term lodging. The total price must be shown more prominently than other prices. Government charges, shipping and optional extras may be left out - [eCFR Part 464](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-D/part-464) [P].
- California SB 478, Civ. Code 1770(a)(29), LIVE since July 1, 2024: the advertised price must include all mandatory fees except government taxes and reasonable shipping. Handling charges must be included - [CA AG](https://oag.ca.gov/hiddenfees) [P].
- Comparable general laws: Minnesota (Minn. Stat. 325D.44), Virginia (59.1-608), Massachusetts (940 CMR 38), Colorado (HB25-1090), Oregon (SB 430, online sales), Connecticut (PA 25-44, Jul 1, 2026) - [Troutman](https://www.regulatoryoversight.com/2026/04/state-attorneys-general-and-continued-enforcement-against-junk-fees-in-2026/) [S].
- New York GBL 349-a, LIVE since Nov 10, 2025: a price set by an algorithm using personal data must carry "THIS PRICE WAS SET BY AN ALGORITHM USING YOUR PERSONAL DATA". Up to $1,000 per violation, AG. Appeal pending in the Second Circuit (No. 25-2818) - [NY tracker](https://artificialintelligenceregulations.com/jurisdictions/new-york.html) [S].

**Dark patterns**
- No single federal statute. The FTC uses Section 5 and ROSCA (cases below).

**INFORM Consumers Act - 15 U.S.C. 45f - LIVE**
- Covers online marketplaces for consumer products with "high-volume" sellers: 200+ sales and $5,000+ gross in a 12-month period in the last 24 months - [15 U.S.C. 45f](https://www.law.cornell.edu/uscode/text/15/45f) [P].
- Duties: collect bank, contact and tax data within 10 days and verify it; annual certification; show name, address and contact for sellers with $20,000+ annual revenue; put an electronic and telephone reporting tool on those listings; suspend sellers who do not comply - [same](https://www.law.cornell.edu/uscode/text/15/45f) [P].
- Enforced by the FTC ($53,088 per violation) and state AGs - [same](https://www.law.cornell.edu/uscode/text/15/45f) [P].

**E-SIGN - 15 U.S.C. 7001 - LIVE**
- Where a law requires written information, electronic delivery counts only if the consumer affirmatively consents after a clear statement of the right to paper, the right to withdraw, and how - [15 U.S.C. 7001(c)](https://www.law.cornell.edu/uscode/text/15/7001) [P].

### Inferences
- Build to the strictest mix: California terms and records, New York price-change consent, New York City "every medium" cancellation. That also satisfies ROSCA.

### Gaps
- California penalty and private-suit terms for auto-renewal were not read. SB 478 remedies were not stated on the AG page; the general understanding that it is enforced through the Consumers Legal Remedies Act, which allows private suits, is **unverified** here.
- Exact effective dates for some state fee laws come from secondary guides.

## Q3. Messaging: CAN-SPAM, TCPA, state mini-TCPAs

### Takeaway
One-to-one consent is dead. The FCC also replaced its "revoke-all" rule: since November 25, 2026, an opt-out from a marketing text ends all marketing from that sender, while an opt-out from an informational text can be limited to that category.

### Cited Findings

**CAN-SPAM - 15 U.S.C. 7701-7713; 16 CFR 316 - LIVE**
- Duties: truthful headers and subjects; identify the message as an ad; valid postal address; working opt-out; honor it within 10 business days - [15 U.S.C. 7704](https://www.law.cornell.edu/uscode/text/15/7704) [P].
- The opt-out may not need a fee, a login or more than an email address, and must be done by reply or a single web page - [16 CFR 316.5](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-316) [P].
- Up to $53,088 per email; the sender and the promoted company can both be liable - [FTC guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) [P].
- Private suits only for internet access providers, not recipients - [15 U.S.C. 7706](https://www.law.cornell.edu/uscode/text/15/7706) [P].

**TCPA - 47 U.S.C. 227; 47 CFR 64.1200 - LIVE**
- Private suits: $500 per violation, up to triple if willful - [47 U.S.C. 227(b)(3)](https://www.law.cornell.edu/uscode/text/47/227) [P].
- Marketing sent by autodialer or artificial/prerecorded voice needs prior express written consent: a signed agreement that names the number and says consent is not a condition of purchase. Solicitation hours are 8 a.m. to 9 p.m. in the recipient's time zone - [47 CFR 64.1200](https://www.ecfr.gov/current/title-47/chapter-I/subchapter-B/part-64/subpart-L/section-64.1200) [P].
- One-to-one consent rule: VACATED by the Eleventh Circuit on January 24, 2025 (*Insurance Marketing Coalition v. FCC*) before it took effect - [compliancehub](https://compliancehub.wiki/tcpa-2026-consent-revocation-one-to-one-rule-vacated-compliance/) [S].
- Revocation rule: FCC 26-67, adopted September 30, 2026, published at 91 FR 67214, effective **November 25, 2026** - [Federal Register text](https://www.govinfo.gov/content/pkg/FR-2026-10-26/html/2026-21821.htm) [P]. It supersedes the old "revoke-all" rule that had been waived until January 31, 2027. Key text:
  - Senders may name an exclusive opt-out method: key-press, text reply, or a website or phone number. It must be disclosed on the call or in the text.
  - Standard reply words: stop, quit, end, revoke, opt out, cancel, unsubscribe.
  - Opt-outs must be honored within 10 business days.
  - One confirmation text is allowed; if sent within 5 minutes it is presumed permitted.
  - Senders that name no exclusive method must honor any reasonable method.

**State mini-TCPAs - LIVE**

| State | Key points |
|---|---|
| Florida, [Fla. Stat. 501.059](https://www.flsenate.gov/Laws/Statutes/2026/501.059) [P] | For texts, the recipient must reply STOP and can sue only if texts continue 15 days later. Hours 8 a.m.-8 p.m., 3 contacts per 24 hours, $500 to $1,500 - [Tychron](https://www.tychron.com/guides/state-texting-laws/) [S] |
| Texas SB 140 (Sept 1, 2025) | Covers texts and images; registration and $10,000 security unless exempt; private suits under the DTPA. Opt-in-only programs are treated informally as outside registration - [Tychron](https://www.tychron.com/guides/state-texting-laws/) [S] |
| Virginia, [59.1-514](https://law.lis.virginia.gov/vacode/title59.1/chapter44/section59.1-514/) and [59.1-515](https://law.lis.virginia.gov/vacode/title59.1/chapter44/section59.1-515/) [P] | Replies of STOP or UNSUBSCRIBE must be honored for at least 10 years. Private suits: $500, $1,000, then $5,000 each, plus fees |
| Oklahoma, Washington, Maryland, Oregon, Connecticut, Tennessee (2026), Pennsylvania (Act 47 of 2026) | Narrower hours, caps or registration. Pennsylvania: 9 a.m.-7 p.m., none on Sundays or legal holidays, AG registration unless exempt - [Tychron](https://www.tychron.com/guides/state-texting-laws/) [S] |

### Inferences
- Safe national default: send 9 a.m.-7 p.m. recipient time, Monday to Saturday, at most 3 per 24 hours, with STOP language in every message and a suppression list kept 10 years or longer.

### Gaps
- Sources conflict on Texas quiet hours (8 a.m.-9 p.m. or 9 a.m.-9 p.m. with a noon Sunday start). The Texas Secretary of State FAQ could not be opened.
- Whether the FCC has ruled on petitions about quiet-hours suits was not checked.

## Q4. User content: Section 230, DMCA 512, TAKE IT DOWN, CSAM reporting, FOSTA, 2257, adult age verification

### Takeaway
Section 230 is unchanged, though sunset bills are pending. The newest live duty is the TAKE IT DOWN Act's 48-hour removal rule, which has applied since May 19, 2026 to any public site that mainly hosts user content, with no size exemption.

### Cited Findings

**Section 230-47 U.S.C. 230 - LIVE**
- Protects hosts from being treated as publisher of others' content and protects good-faith moderation. It does not cover federal crimes, intellectual property, or sex-trafficking claims - [47 U.S.C. 230](https://www.law.cornell.edu/uscode/text/47/230) [P].
- Small overlooked duty: when entering a customer agreement, a provider must tell customers that parental control tools are commercially available - [230(d)](https://www.law.cornell.edu/uscode/text/47/230) [P].
- Third Circuit (*Anderson v. TikTok*, Aug 27, 2024): a platform's own algorithmic recommendations are not protected. A 2026 Ninth Circuit ruling (*Doe v. Meta*) still applied the shield to harms from user content - [Wikipedia](https://en.wikipedia.org/wiki/Section_230) [S].
- Whether Section 230 covers generative AI output is unsettled - [Wikipedia](https://en.wikipedia.org/wiki/Section_230) [S].
- PENDING: [S. 3546](https://www.congress.gov/bill/119th-congress/senate-bill/3546/text) (repeal) and [H.R. 6746](https://www.congress.gov/bill/119th-congress/house-bill/6746/text) (sunset December 31, 2026). Neither was found to have passed either chamber. Unpassed bills die when the 119th Congress ends on January 3, 2027 - [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/).

**DMCA safe harbor - 17 U.S.C. 512 - LIVE**
- Conditions: adopt, implement and tell users about a repeat-infringer termination policy; do not interfere with standard technical measures; publish the agent's details on the site and file them with the Copyright Office - [17 U.S.C. 512](https://www.law.cornell.edu/uscode/text/17/512) [P].
- Agent filing costs **$6** for each designation, amendment or resubmission - [37 CFR 201.3](https://www.ecfr.gov/current/title-37/chapter-II/subchapter-A/part-201/section-201.3), [Copyright Office FAQ](https://www.copyright.gov/dmca-directory/faq.html) [P].
- It **expires after three years** unless amended or resubmitted; either restarts the clock - [37 CFR 201.38](https://www.ecfr.gov/current/title-37/chapter-II/subchapter-A/part-201/section-201.38) [P]. A street address is required for the provider, not a PO box - [FAQ](https://www.copyright.gov/dmca-directory/faq.html) [P].
- False notices or counter-notices create liability for damages - [512(f)](https://www.law.cornell.edu/uscode/text/17/512) [P].
- *Cox v. Sony* (S. Ct. No. 24-171, Mar 25, 2026) narrowed contributory liability to inducement or a service tailored to infringement - [opinion](https://www.supremecourt.gov/opinions/25pdf/24-171_bq7d.pdf); summary from [Berkeley Law](https://www.law.berkeley.edu/research/bclt/bclt-legal-analysis/cox-v-sonymusic/) [S]. Vicarious and direct liability were not changed, and practitioners expect providers to keep using the safe harbor - [Ballard Spahr](https://www.ballardspahr.com/insights/alerts-and-articles/2026/04/in-vacating-1b-judgment-the-supreme-court-narrows-contributory-copyright-infringement) [S].

**TAKE IT DOWN Act - 47 U.S.C. 223a - LIVE since May 19, 2026**
- Covered: any site, service or app that serves the public and primarily provides a forum for user-generated content (messages, video, images, games, audio), or that regularly hosts nonconsensual intimate images. Excluded: broadband providers, email, and sites of mainly preselected content where chat or comments are incidental - [47 U.S.C. 223a](https://www.law.cornell.edu/uscode/text/47/223a) [P].
- Duties: a clear, plain-language notice of the process; accept written requests with a signature, identification of the image, a good-faith statement of non-consent and contact details; remove within **48 hours**; make reasonable efforts to remove known identical copies - [same](https://www.law.cornell.edu/uscode/text/47/223a) [P].
- Good-faith removal is protected from liability - [same](https://www.law.cornell.edu/uscode/text/47/223a) [P].
- FTC advice: link the form from the home page, do not require an account, issue tracking numbers, tell the requester the outcome, use hashing and share hashes with NCMEC and StopNCII - [FTC guide](https://www.ftc.gov/business-guidance/resources/complying-take-it-down-act) [P].
- Enforcer: FTC, up to $53,088 per violation - [FTC](https://www.ftc.gov/business-guidance/blog/2026/05/take-it-down-act-enforcement-starts-now-what-know-about-ftc-tida) [P]. No private suit is in the platform section.
- On May 20, 2026 the FTC sent warning letters to 12 "nudify" services; the week before, letters went to 15 large platforms - [FTC](https://www.ftc.gov/news-events/news/press-releases/2026/05/ftc-sends-warning-letters-companies-about-compliance-take-it-down-act) [P]. No lawsuit or fine under the platform duty was found.

**CSAM reporting - 18 U.S.C. 2258A, as amended by the REPORT Act - LIVE**
- A provider with actual knowledge must report to NCMEC's CyberTipline as soon as reasonably possible. This covers apparent child sexual abuse material, child sex trafficking and online enticement - [18 U.S.C. 2258A](https://www.law.cornell.edu/uscode/text/18/2258A) [P].
- Preserve reported content for **1 year** in a secure location with limited access - [same](https://www.law.cornell.edu/uscode/text/18/2258A) [P].
- No duty to monitor, search or scan - [2258A(f)](https://www.law.cornell.edu/uscode/text/18/2258A) [P].
- Knowing and willful failure, for providers under 100 million monthly users: up to **$600,000** first, **$850,000** later. Larger providers: $850,000 and $1,000,000 - [2258A(e)](https://www.law.cornell.edu/uscode/text/18/2258A) [P].
- California AB 1946, UPCOMING Jan 1, 2027, adds reporting-mechanism duties for social media platforms (Civ. Code 3273.65-3273.67) - [tracker](https://www.ailawsbystate.com/new-ai-laws/2027), [bill](https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202520260AB1946). Details not read.

**FOSTA - 18 U.S.C. 2421A - LIVE**
- Operating a service with intent to promote or facilitate prostitution: up to 10 years. Aggravated (five or more people, or reckless disregard of trafficking): up to 25 years, with a private damages claim and mandatory restitution - [18 U.S.C. 2421A](https://www.law.cornell.edu/uscode/text/18/2421A) [P].

**18 U.S.C. 2257 and 2257A - LIVE**
- Producers of sexually explicit images must check performers' ID and keep records. Hosting or transmitting others' content without selecting or altering it is not "producing", and Section 230(c)-type deletions do not change that. Up to 5 years in prison - [18 U.S.C. 2257](https://www.law.cornell.edu/uscode/text/18/2257) [P]. DOJ page - [justice.gov](https://www.justice.gov/criminal/criminal-ceos/18-usc-2257-2257a-certifications).

**State adult-content age verification - LIVE in 27 states**
- *Free Speech Coalition v. Paxton* (S. Ct. No. 23-1122, June 27, 2025, 6-3) upheld Texas HB 1181 - [guide](https://www.stateofsurveillance.org/guides/basic/age-verification-laws-by-state/) [S].
- States: AL, AZ, AR, FL, GA, ID, IN, IA, KS, KY, LA, MS, MO, MT, NE, NC, ND, OH, OK, SC, SD, TN, TX, UT, VA, WV, WY. New in 2026: West Virginia (Jun 12), Iowa (Jul 1), Missouri statute (Aug 28) - [AVPA](https://avpassociation.com/us-state-age-verification-laws-for-adult-content/) [S].
- Most apply when about one-third of content is harmful to minors. Kansas uses 25%; Tennessee, West Virginia and Iowa say "substantial" - [AVPA](https://avpassociation.com/us-state-age-verification-laws-for-adult-content/) [S].
- Penalties: Texas up to $10,000 a day plus up to $250,000 if a minor gains access; Utah up to $2,500 per violation - [guide](https://www.stateofsurveillance.org/guides/basic/age-verification-laws-by-state/) [S]. Florida up to $50,000 per violation, threshold 33.3%, and sites must offer an anonymous verification option - [Fla. Stat. 501.1737](https://www.flsenate.gov/Laws/Statutes/2026/501.1737) [P; anonymous-option detail from AVPA].
- Many states allow private suits (LA, UT, MS, VA, AR, TX, MT, NC, WY, AZ, ND) - [AVPA](https://avpassociation.com/us-state-age-verification-laws-for-adult-content/) [S].
- Utah SB 73's VPN "actual location" clause is ENJOINED (Sept 24, 2026); the age checks remain in force - [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/) [S].
- In June 2026 a Texas court ordered Verisign to lock a non-complying adult site's domain - [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/) [S].

### Inferences
- A chat app, forum, game with user messages or image host is very likely a TAKE IT DOWN "covered platform". A shop or blog with comments likely fits the "incidental" exclusion.
- Registering a DMCA agent is the cheapest protection on this list: $6 every three years. Set a reminder at month 34.

### Gaps
- No confirmed search result on a pending Supreme Court Section 230 case; absence not verified.
- A secondary source says Indiana's suit against Aylo was dismissed on November 23, 2026; another tracker calls it unconfirmed.

## Q5. Minors: KOSA, design codes, social media laws, app store laws

### Takeaway
KOSA is not law. States are moving fast and courts shifted toward the states in late 2026: the Florida, Mississippi and Tennessee laws are now live, while several others stay blocked. Most penalties are per child or per violation.

### Cited Findings

**Federal - PENDING**
- KOSA (S. 1748) was reported and placed on the Senate calendar December 3, 2026, with no floor vote. The House passed the KIDS Act (H.R. 7757) 267-117 on June 29, 2026; it sits in Senate Commerce. All die January 3, 2027 if not passed - [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/) [S], [Axios](https://www.axios.com/2026/06/29/house-vote-senate-clash-kids-online-safety).

**Design codes**

| State | Status on 2026-12-15 | Key facts |
|---|---|---|
| California AADC (2022) | Largely ENJOINED, then repealed Sept 10, 2026 | Replaced by AB 2246 - [privacyworld](https://www.privacyworld.blog/2026/12/making-sense-of-the-major-changes-for-minors-online/) |
| California AB 2246 | UPCOMING Jan 1, 2027 | Estimate age or protect all users; high-privacy defaults; limits on profiling and dark patterns. $5,000 per child negligent, $15,000 intentional. AG and prosecutors; no private suit - [same](https://www.privacyworld.blog/2026/12/making-sense-of-the-major-changes-for-minors-online/). Applies to a CCPA "business" - [Kaamel](https://www.kaamel.com/blog/en-california-child-design-rules-2026/) |
| Maryland | LIVE since Oct 1, 2024; challenged, not enjoined | [Loeb](https://www.loeb.com/en/insights/publications/2026/06/childrens-online-privacy-2026-state-app-store-design-code-and-social-media-laws) |
| Nebraska (LB 504, amended by LB 838) | LIVE since Jan 1, 2026; amended Jul 17, 2026 | Actual-knowledge standard, up to $50,000 per violation, cure period - [privacyworld](https://www.privacyworld.blog/2026/12/making-sense-of-the-major-changes-for-minors-online/) |
| South Carolina (H 3431) | LIVE since Feb 5, 2026; injunction hearing January 2027 | Reasonable care duty, annual third-party audit filed with the AG, private suit for dark patterns - [privacyworld](https://www.privacyworld.blog/2026/12/making-sense-of-the-major-changes-for-minors-online/) |
| Vermont (9 V.S.A. 2449a-j) | UPCOMING Jan 1, 2027; NetChoice sued Nov 24, 2026; no injunction | Covers businesses with most revenue from online services, where at least **2%** of the audience is aged 2-17; no revenue floor. Violation is an unfair and deceptive act - [statute](https://legislature.vermont.gov/statutes/fullchapter/09/062) [P] |
| New Jersey | UPCOMING Sept 1, 2027 | Annual audit; private suits up to $5,000 per violation or triple damages - [privacyworld](https://www.privacyworld.blog/2026/12/making-sense-of-the-major-changes-for-minors-online/) |

**Social media and feed laws**

| Law | Status on 2026-12-15 |
|---|---|
| California AB 1709 (no addictive feed or autoplay for under-16s; parents cannot waive) | UPCOMING Jan 1, 2027. Meta, Google and TikTok sued; hearing Dec 17, 2026. Up to $25,000 negligent or $50,000 knowing per affected minor; AG or local prosecutors only. Excludes commerce-only or review-only services - [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/), [recordinglaw](https://www.recordinglaw.com/news/california-ab-1709-addictive-feeds-minors/), [bill](https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202520260AB1709) |
| California SB 976 | Partly ENJOINED. Ninth Circuit (Sept 9, 2025) left the feed limits standing; age assurance due from Dec 31, 2026 - [Wikipedia](https://en.wikipedia.org/wiki/Social_media_age_verification_laws_in_the_United_States) |
| New York SAFE for Kids (GBL Art. 45) | UPCOMING Jan 25, 2027; NetChoice sued Nov 23, 2026; no injunction. Covers services where 20% of user time is on addictive feeds. Exempt: under 5M monthly users **or** under 20,000 minor users, unless mainly for minors. Parental consent for feeds and for midnight-6 a.m. alerts. $5,000 per violation - [Hunton](https://www.hunton.com/privacy-and-cybersecurity-law-blog/new-york-attorney-general-releases-final-rules-for-safe-for-kids-act), [GBL 1508](https://www.nysenate.gov/legislation/laws/GBS/1508) |
| New York Safe by Design Act (GBL Art. 45-B) | UPCOMING Jan 1, 2027. Privacy by default for minors, age assurance (no self-declaration), limits on private messaging by strangers. $5,000 per violation, AG - [GBL 1540](https://www.nysenate.gov/legislation/laws/GBS/1540), [1547](https://www.nysenate.gov/legislation/laws/GBS/1547) [P] |
| Florida HB 3 (no accounts under 14; consent at 14-15) | LIVE. Eleventh Circuit reversed the injunction Oct 14, 2026 |
| Mississippi HB 1126 | LIVE. Fifth Circuit vacated the injunction Nov 19, 2026 |
| Tennessee HB 1891 | LIVE. Never enjoined |
| Indiana HEA 1408 | LIVE, challenged Nov 18, 2026 |
| Georgia SB 351 | BLOCKED until the Eleventh Circuit mandate issues (ruling for the state Oct 15, 2026) |
| Ohio | BLOCKED; state won in the Sixth Circuit, mandate stayed, Supreme Court petition due Jan 2, 2027 |
| Virginia SB 854 (1-hour limit under 16) | ENJOINED; Fourth Circuit argued Oct 28, 2026 |
| Louisiana Act 456; Arkansas SB 396 | Permanently ENJOINED (Louisiana as to named NetChoice members) |
| Utah SB 194 / HB 464 | ENJOINED at district level; Tenth Circuit appeal argued Nov 20, 2025 |
| Nebraska LB 383 | Verification and consent parts ENJOINED June 27, 2026; parent-control parts live |
| Texas SCOPE Act (HB 18) | Partly ENJOINED in the older Wikipedia account; a December 2026 source says the injunctions were vacated in 2026. **Conflict** |
| Minnesota HF 4138 (under 16) | UPCOMING Jul 1, 2027 |

Sources for rows without a link: [closednetwork tracker, Dec 8, 2026](https://closednetwork.io/us-age-verification-laws-live-tracker/), [privacyworld, Dec 2026](https://www.privacyworld.blog/2026/12/making-sense-of-the-major-changes-for-minors-online/), [Wikipedia](https://en.wikipedia.org/wiki/Social_media_age_verification_laws_in_the_United_States), [Loeb](https://www.loeb.com/en/insights/publications/2026/06/childrens-online-privacy-2026-state-app-store-design-code-and-social-media-laws). The [Eleventh Circuit Georgia opinion](https://media.ca11.uscourts.gov/opinions/pub/files/202512436.pdf) is primary.

**App store and device age laws**

| Law | Status | Developer duty |
|---|---|---|
| Texas SB 2420 | LIVE, enforceable since June 4, 2026. Fifth Circuit stayed the injunction; Supreme Court refused to step in July 6, 2026; merits undecided | Use store age and consent signals; notify of significant changes; delete store data after verification |
| California AB 1043 / AB 1856 | UPCOMING Jan 1, 2027; no suit found | Request the age signal at download and launch; a received signal is actual knowledge of age range; older apps by July 1, 2027. No ID and no parental consent. Reported to cover operating systems and app stores, not browsers or websites |
| Alabama HB 161 | UPCOMING Jan 1, 2027; CCIA sued Oct 28, 2026 | Request age category or consent at download, purchase or first launch |
| Utah SB 142 / HB 498 | No government enforcer; private suits from May 6, 2027 | Same model as Texas |
| Louisiana HB 977 (Act 185) | UPCOMING July 1, 2027 | May rely on the store's signal |

Source for the table: [Security Boulevard, Dec 2026](https://securityboulevard.com/2026/12/app-store-age-laws-what-changes-on-january-1-2027/) [S], [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/) [S]; Supreme Court action also in [Ashurst Perkins Coie](https://www.ashurstperkinscoie.com/en/insights/supreme-court-green-lights-the-texas-age-verification-law-for-app-stores/).

### Inferences
- A web-only site is outside the app store laws as described. Publishing a native app in Texas brings them in now.
- Once an app receives an age signal, the operator "knows" the user's age band. That knowledge can trigger other duties, such as minor rules in chatbot laws and COPPA (covered by another researcher).
- Vermont is the design code most likely to catch a small operator, because its 2% audience test has no revenue floor.

### Gaps
- Nebraska: one source ties the *NetChoice v. Hilgers* injunction to the design code, while two describe it as against LB 383. The LB 383 reading is better supported.
- Utah: one source lists provider duties as live now, another says May 6, 2027.
- Result of the December 14 hearing on California's social media warning-label law was not found.

## Q6. AI: federal picture, state laws, and what a chatbot or AI-media site must show

### Takeaway
No federal AI statute preempts state law. The December 2025 executive order has not displaced any state statute. A site with a companion-style chatbot already has duties in California, New York, Hawaii and (for any deceptive bot) Maine, and five more states (CO, WA, OR, CT, RI) start on January 1, 2027.

### Cited Findings

**Federal**
- EO 14365 (Dec 11, 2025) directs agencies to challenge state AI laws but preempts nothing by itself. The DOJ task force's one known court action is its intervention in xAI's Colorado suit. No Commerce list of "onerous" laws was found, and the FCC proceeding had not begun - [Fruggr, Dec 2026](https://www.fruggr.io/en/state-ai-law-preemption/) [S].
- FTC proposed policy statement (July 1, 2026, 2-0) on steering AI outputs and state-law preemption: comments closed July 31, PENDING - [FTC](https://www.ftc.gov/news-events/news/press-releases/2026/07/ftc-seeks-public-comment-policy-statement-addressing-ai-accuracy) [P].
- Federal chatbot bills (GUARD Act S. 3062, CHATBOT Act S. 4407) are PENDING - [closednetwork](https://closednetwork.io/us-age-verification-laws-live-tracker/) [S].

**Colorado**
- The 2024 AI Act (SB 24-205) was repealed and replaced by SB 26-189, signed May 14, 2026, duties from **January 1, 2027**. It covers automated technology that materially influences decisions on education, jobs, housing, lending, insurance, health care or government services. Duties: notice at the point of interaction, plain-language explanation within 30 days of an adverse outcome, data correction, human review, 3-year records. AG only, 60-day cure until 2030, no new private suit - [leg.colorado.gov](https://leg.colorado.gov/bills/sb26-189) [P].
- Enforcement is STAYED by a stipulated order in *X.AI v. Weiser* (D. Colo. 1:26-cv-01515). Rules (4 CCR 904-6) were adopted November 19, 2026, with no effective date found - [CO tracker](https://artificialintelligenceregulations.com/jurisdictions/colorado.html) [S], [agora](https://agora-intelligence.com/en/blog/colorado-ai-act-rules-enforcement-stay-obligations/) [S].
- HB 26-1263 (chatbots), from January 1, 2027: disclose AI; estimate age; protocol for self-harm prompts; annual report to the AG; no claims of licensed-professional equivalence; no engagement rewards or sexual content for minors - [leg.colorado.gov](https://leg.colorado.gov/bills/hb26-1263) [P].

**Companion and chatbot laws**

| State | Start | Notice | Other site duties | Enforcement |
|---|---|---|---|---|
| California SB 243, [B&P 22601](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-22601/)-[22602](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-22602/) | LIVE Jan 1, 2026 | Clear "artificially generated and not human" notice if a reasonable person could be misled; known minors: reminder every 3 hours (SB 1119 deletes this minors subdivision Jan 1, 2027) | Self-harm protocol **published on the website**; block sexual content for minors; annual reports from July 1, 2027 | **Private suit**: greater of actual damages or $1,000 per violation, plus fees - [recordinglaw](https://www.recordinglaw.com/us-laws/ai-laws/california-ai-laws/) |
| California SB 1119 | UPCOMING; age and enforcement parts Jan 1, 2027, main duties July 1, 2027 | Repeated AI notices for children | Risk assessment, parental controls, 1 hour/session and 2 hours/day defaults, audits from 2029 (firms under $500M exempt until 2032) | $5,000 / $15,000 per child; limited private suit - [recordinglaw](https://www.recordinglaw.com/us-laws/ai-laws/california-ai-laws/) |
| New York [GBL Art. 47](https://www.nysenate.gov/legislation/laws/GBS/1700) [P] | LIVE Nov 5, 2025 | At start (at most daily) and every 3 hours, verbal or written: user is not communicating with a human - [1702](https://www.nysenate.gov/legislation/laws/GBS/1702) | Detect self-harm and refer to 988 or similar - [1701](https://www.nysenate.gov/legislation/laws/GBS/1701) | AG, up to $15,000 a day - [tracker](https://artificialintelligenceregulations.com/jurisdictions/new-york.html) |
| New York [GBL Art. 48](https://www.nysenate.gov/legislation/laws/GBS/1801) [P] | UPCOMING Jan 1, 2027 | - | "Unsafe" features (human persona, claimed relationship, flattery, unprompted emotional questions, use of personal details from over 12 hours ago - [1800](https://www.nysenate.gov/legislation/laws/GBS/1800)) only after age assurance shows an adult; more than one method, one without government ID - [1804](https://www.nysenate.gov/legislation/laws/GBS/1804) | AG, up to $25,000 per violation - [tracker](https://artificialintelligenceregulations.com/jurisdictions/new-york.html) |
| Washington [RCW 19.440](https://app.leg.wa.gov/RCW/default.aspx?cite=19.440&full=true) [P] | UPCOMING Jan 1, 2027 | At start and every 3 hours; hourly for minors; the bot may never claim to be human | Self-harm protocol; no manipulative engagement with minors | Consumer Protection Act; private suit not expressly settled |
| Oregon SB 1546 | UPCOMING Jan 1, 2027 | If it could be mistaken for a person | Published protocol, annual report | **Private suit**, $1,000 per violation |
| Connecticut PA 26-15; Rhode Island S 2195 | UPCOMING Jan 1, 2027 | Start and every 3 hours | 988 referral, protocol | AG |
| Hawaii SB 3001 | LIVE July 14, 2026 | If mistakable for human; hourly for known minors | Crisis protocol | Unfair practices law; no private suit |
| Georgia SB 540, Idaho S 1297, Iowa SF 2417, Nebraska LB 525 | UPCOMING July 1, 2027 | Start and every 3 hours or persistent label | Crisis protocol | AG; $1,000 per violation up to $500,000 (ID, IA, NE); up to $10,000 (GA) |
| Maine [10 MRSA 1500-DD](https://legislature.maine.gov/statutes/10/title10sec1500-DD-1.html) [P] | LIVE Sept 24, 2025 | Any **commercial** chatbot that could mislead a consumer must say it is not human | - | Unfair Trade Practices Act |
| Utah (Title 13, ch. 72a and 77) | LIVE; general act repeals July 1, 2027 unless extended | Say it is AI when clearly asked; up front in high-risk regulated services; mental-health bots disclose before use | No sale of mental-health chat data | Up to $2,500 per violation - [tracker](https://artificialintelligenceregulations.com/jurisdictions/utah.html) |

Rows without their own link: [recordinglaw companion table](https://www.recordinglaw.com/us-laws/ai-laws/ai-companion-chatbot-laws/) [S], which links each statute.

- Typical exclusions: customer service bots, internal business tools, narrow game characters and voice assistants - [WA RCW 19.440.020](https://app.leg.wa.gov/RCW/default.aspx?cite=19.440&full=true) [P], [NY 1700](https://www.nysenate.gov/legislation/laws/GBS/1700) [P], [CA 22601](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-22601/). Idaho also excludes a chat feature inside software that is not itself a conversational AI service, and bots for "a narrow and discrete topic" - [Idaho 48-2202](https://legislature.idaho.gov/statutesrules/idstat/Title48/T48CH22/SECT48-2202/) [P].
- California bot law, [B&P 17941](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-17941/), LIVE: no undisclosed bot used to deceive a person in order to drive a sale or sway a vote. A clear, conspicuous disclosure is a defense.
- California AB 1609, UPCOMING Jan 1, 2027: customer-service bot disclosure and human hand-off within 15 minutes, only for businesses over **$500 million** revenue; $5,000 then $10,000 - [CA tracker](https://artificialintelligenceregulations.com/jurisdictions/california.html) [S].
- California AB 489, LIVE: AI may not imply it is a licensed health professional - [recordinglaw](https://www.recordinglaw.com/us-laws/ai-laws/california-ai-laws/) [S]. Illinois bans AI therapy, up to $10,000 - [IL tracker](https://artificialintelligenceregulations.com/jurisdictions/illinois.html) [S].

**AI-generated media**
- California AI Transparency Act (SB 942, as amended by AB 853, SB 1000, AB 2713), LIVE for AI providers since August 2, 2026. SB 1000 (urgency, Sept 30, 2026) **removed the 1-million-user threshold** and the visible-label option. Anyone who "creates, codes, or otherwise produces" a publicly accessible image, video or audio generator must embed hidden provenance data (provider, system, time, unique ID) and offer a free verification tool. Text is not covered. Licensees must keep the disclosure working - [ailawsbystate](https://www.ailawsbystate.com/blog/california-ai-transparency-act-sb-942) [S]; confirmed on threshold and date by [CA tracker](https://artificialintelligenceregulations.com/jurisdictions/california.html) [S]; [SB 1000](https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202520260SB1000).
- Penalty $5,000 per violation, each day separate; AG, city attorneys and county counsel; no private suit - [ailawsbystate](https://www.ailawsbystate.com/blog/california-ai-transparency-act-sb-942) [S].
- From January 1, 2027, platforms with over 2 million monthly users must detect and show provenance data and not strip it. Sites that host model downloads may not knowingly offer non-compliant generators - [same](https://www.ailawsbystate.com/blog/california-ai-transparency-act-sb-942) [S].
- Washington HB 1170, UPCOMING Feb 1, 2027: covered providers must include hard-to-remove provenance data; the C2PA standard counts as compliant; AG only - [session law](https://lawfilesext.leg.wa.gov/biennium/2025-26/Htm/Bills/Session%20Laws/House/1170-S2.SL.htm) [P].
- Utah HB 276, UPCOMING Jan 1, 2027: generators over 1M monthly users embed provenance; large platforms display it; no counterfeit intimate images without verified consent - [tracker](https://artificialintelligenceregulations.com/jurisdictions/utah.html) [S].
- Ads with AI performers: New York [GBL 396-b](https://www.nysenate.gov/legislation/laws/GBS/396-B) [P], LIVE since June 9, 2026. The advertiser must disclose if it has actual knowledge; $1,000 then $5,000. Publishers of the ad are exempt. California SB 1050 follows January 1, 2027 - [CA tracker](https://artificialintelligenceregulations.com/jurisdictions/california.html) [S].

**Laws aimed at model developers (mostly not small sites)**
- California SB 53, LIVE: models over 10^26 operations; up to $1M per violation for developers over $500M revenue. New York RAISE, UPCOMING Jan 1, 2027: same scale, $1M then $3M. Illinois SB 315, UPCOMING Jan 1, 2027: same scale - [CA](https://www.recordinglaw.com/us-laws/ai-laws/california-ai-laws/), [NY](https://artificialintelligenceregulations.com/jurisdictions/new-york.html), [IL](https://artificialintelligenceregulations.com/jurisdictions/illinois.html) [S].
- California AB 2013, LIVE since Jan 1, 2026: anyone who develops **or substantially modifies** a public generative AI system must post a 12-item training-data summary. No size threshold found. xAI's challenge lost at the preliminary stage (March 5, 2026); Ninth Circuit argued November 18, 2026, undecided - [recordinglaw](https://www.recordinglaw.com/us-laws/ai-laws/california-ai-laws/), [CA tracker](https://artificialintelligenceregulations.com/jurisdictions/california.html) [S].
- Texas TRAIGA (HB 149), LIVE since Jan 1, 2026: bans AI built with intent to incite self-harm, discriminate unlawfully or make CSAM. AG only; $10,000-$12,000 curable, $80,000-$200,000 uncurable. No general chatbot notice duty for private firms - [TX tracker](https://artificialintelligenceregulations.com/jurisdictions/texas.html), [Dotwork](https://dotwork.com/ai-governance/us-state-laws) [S].
- Illinois HB 3773, LIVE since Jan 1, 2026: notice of AI use in employment decisions - [IL tracker](https://artificialintelligenceregulations.com/jurisdictions/illinois.html) [S].

### Inferences
**What a site with an AI chatbot should show**
1. A label at the start of every chat: "You are chatting with AI, not a human." Keep it visible, and repeat it every 3 hours (hourly for known minors).
2. Never let the bot claim to be human, or to be a doctor, therapist or lawyer.
3. A published self-harm protocol page with 988 and crisis text options, plus detection in the chat.
4. For companion-style bots with New York users from January 1, 2027: age assurance, or switch off persona, relationship, flattery and long-term personal memory features.

**What a site with AI media should show**
1. Keep provenance metadata (C2PA) intact through upload, resize and download.
2. If the site builds or modifies its own generator, embed provenance and offer a checker. A site that only calls another company's API appears to be a licensee rather than the provider, but must not strip the data.
3. Label ads that use synthetic performers.

Many general assistants fall outside "companion" definitions, which turn on sustaining a relationship. Persona, memory and emotional features push a bot into scope.

### Gaps
- It is unclear whether the Colorado stay also covers the chatbot act (HB 26-1263). The sources describe it only for SB 24-205 and its replacement.
- California SB 1000, AB 2713 and SB 1119 were read only in secondary form.
- The exact Utah disclosure sections moved to chapter 77; text not read.

## Q7. Recent enforcement examples with amounts (2025-2026)

### Takeaway
Subscription cancellation is the most expensive issue by far. Fake or suppressed reviews came next in 2026.

### Cited Findings

| Date | Company | Amount | Issue |
|---|---|---|---|
| Dec 10, 2026 | Rocket Money (FTC + FL, MD, NC, PA, UT) | $27.5M | Cancellation flow of up to 15 screens, accidental enrollment, false savings claims - [FTC](https://www.ftc.gov/news-events/news/press-releases/2026/12/ftc-states-take-action-against-rocket-money-over-deceptive-savings-claims-hard-cancel-subscriptions) [P]. Proposed order |
| Nov 24, 2026 | SHEIN | $100M redress | Late shipping, suppressed negative reviews, origin claims - [FTC](https://www.ftc.gov/legal-library/browse/cases-proceedings/shein) [P]. Pending court approval |
| Jul 15, 2026 | TruHeight (Vanilla Chip LLC) | $4M judgment, $750,000 payable | Reviews by staff, incentives for five-star reviews, bot accounts - [blog](https://notordinaryblogger.com/ftc-consumer-review-rule/) [S], **FTC page not opened** |
| May 13, 2026 | Shutterstock | $35M | Hidden renewal and 50% cancellation fee, 8-screen cancel flow; Section 5 and ROSCA - [Troutman](https://www.consumerfinancialserviceslawmonitor.com/2026/05/ftc-targets-shutterstocks-negative-option-subscriptions-in-35-million-settlement/) [S] |
| Apr 9, 2026 | StubHub | $10M | First fee-rule case found: ticket prices shown without full fees, May 12-14, 2025 - [Troutman](https://www.regulatoryoversight.com/2026/04/state-attorneys-general-and-continued-enforcement-against-junk-fees-in-2026/) [S] |
| Mar 13, 2026 | Adobe (DOJ) | $150M: $75M penalty, $75M free services | Hidden early termination fee, hard cancellation; ROSCA - [DOJ](https://www.justice.gov/opa/pr/adobe-agrees-150-million-settlement-and-injunction-resolve-alleged-violations-restore-online) [P] |
| Sept 25, 2025 | Amazon Prime | $2.5B: $1B penalty, $1.5B refunds | Enrollment without consent, hard cancellation; ROSCA - [FTC](https://www.ftc.gov/news-events/news/press-releases/2025/09/ftc-secures-historic-25-billion-settlement-against-amazon) [P] |
| Sept 15, 2025 | Chegg | $7.5M | Hard cancellation - [Goodwin](https://www.goodwinlaw.com/en/insights/publications/2026/02/alerts-practices-ba-ftcs-click-to-cancel-rule-gets-new-life) [S] |
| Apr 22, 2025 | accessiBe | $1M | False WCAG claims, paid reviews shown as independent - [FTC](https://www.ftc.gov/news-events/news/press-releases/2025/04/ftc-approves-final-order-requiring-accessibe-pay-1-million) |

- Pending without amounts: FTC and states v. Uber and FTC v. LA Fitness (subscriptions) - [Goodwin](https://www.goodwinlaw.com/en/insights/publications/2026/02/alerts-practices-ba-ftcs-click-to-cancel-rule-gets-new-life) [S]; FTC and Illinois v. Premium Home Service (fake reviews, filed May 11, 2026) - [blog](https://notordinaryblogger.com/ftc-consumer-review-rule/) [S].
- AI: Texas sued OpenAI on October 23, 2026, seeking $10,000 per violation - [TX tracker](https://artificialintelligenceregulations.com/jurisdictions/texas.html) [S]. California sued OpenAI on November 16, 2026 - [CA tracker](https://artificialintelligenceregulations.com/jurisdictions/california.html) [S]. Both are allegations.
- Social media design: a Los Angeles jury found Meta and YouTube liable on March 25, 2026 (*K.G.M. v. Meta*) - [Wikipedia](https://en.wikipedia.org/wiki/Social_media_addiction) [S].
- INFORM: Temu's operator Whaleco settled for $2 million, described as the first INFORM case - from a search summary of [JD Supra](https://www.jdsupra.com/topics/settlement/e-commerce), **unverified**.

### Inferences
- FTC orders repeat the same cure: cancellation at least as easy as sign-up, terms before billing details, and separate express consent. Treat these as the working standard even though the rule was vacated.

### Gaps
- Verdict amount in *K.G.M.* and any settlement totals in the social media cases were not confirmed.
- No amounts were found for TAKE IT DOWN, companion chatbot, or CA AI Transparency Act enforcement. No such penalty has been confirmed.
- State AG fee settlements were described without dollar figures.
