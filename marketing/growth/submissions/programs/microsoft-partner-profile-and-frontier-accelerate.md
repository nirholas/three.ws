# Microsoft AI Cloud Partner Program: business profile and Frontier Accelerate for Marketplace enrolment

Program: Microsoft AI Cloud Partner Program (membership confirmed by Microsoft's welcome email on 2026-12-09), then Frontier Accelerate for Marketplace (the offer that replaced ISV Success on 2026-09-04).
Plan item: [`docs/microsoft-marketplace-offer-plan.md`](../../../../docs/microsoft-marketplace-offer-plan.md) section 12, and row 19 of [`docs/partners/big-tech-programs.md`](../../../../docs/partners/big-tech-programs.md).
Partner ID: `d11c4453-6e12-499d-8dfe-48fcbaa22e2f`.
Drafted: 2026-12-10. **Status: ready for the owner to paste. Nothing here has been submitted.**
Sources read 2026-12-10: Microsoft Learn [Frontier Accelerate FAQ](https://learn.microsoft.com/en-us/partner-center/frontier-accelerate-marketplace/faq) (updated 2026-11-03) and [benefits](https://learn.microsoft.com/en-us/partner-center/frontier-accelerate-marketplace/benefits) (updated 2026-12-01). Not verified: both forms sit behind Partner Center sign-in and Microsoft changes them often. The fields below are the ones Microsoft documents for the partner directory profile and the enrolment questionnaire (company, contact and solution details). Match each answer to the field that asks for it, and re-read every question before pasting.

## Rules for every answer

- Claim only what is true today. three.ws holds **no** Solutions Partner designation, specialization, co-sell status or Azure IP co-sell eligibility. Leave those fields empty rather than guessing.
- **Never say three.ws runs on Azure.** Production runs on Google Cloud. Azure use is limited to the Microsoft integration pieces (Entra ID apps, the Azure Bot for Teams, Key Vault for the Copilot OAuth client).
- **OWNER CONFIRM** marks a value only the owner can supply (legal entity, address, headcount). It must match the Partner Center legal record exactly.
- Refresh usage numbers on the day you submit with `npm run partners:proof` (it needs production up). Until then, use no numbers at all rather than stale ones.

## 1. Business profile (partner directory)

Where: Partner Center, Account settings, the business profile page that publishes to the Microsoft partner directory (the menu name has moved between "Business profile" and "Partner profile"; it is the page with a "Publish to partner directory" switch). Microsoft uses this profile to match customer referrals, so the "Products" and "Solutions" fields matter more than the prose.

| Field | Answer |
| --- | --- |
| Organization name | three.ws. Legal entity name: **OWNER CONFIRM** (must match the verified legal record) |
| Website | `https://three.ws` |
| Logo | [`marketing/microsoft/media/marketplace/logo-300x300.png`](../../../microsoft/media/marketplace/logo-300x300.png) (300 x 300, already approved for the Marketplace listing) |
| Headquarters, locations served | **OWNER CONFIRM** for the address. Serves customers worldwide; the product is fully online |
| Organization size | **OWNER CONFIRM** |
| Languages | English (the site is also translated into 84 locales, but support is in English) |
| Industries | Software and technology; Media and entertainment; Retail and consumer goods (3D product models); Education (interactive 3D tutors) |
| Products (Microsoft products you work with) | Microsoft 365 and Microsoft Teams; Microsoft 365 Copilot and Copilot Studio; Power Platform (Power Automate, Power Apps); Microsoft Entra ID; Microsoft Edge; Windows (Microsoft Store) |
| Solution areas | Modern Work; Data and AI |
| Services offered | ISV (software). Also professional services: brand avatar implementation, custom 3D agent build, MCP integration for internal systems (the three professional service offers drafted in [`microsoft-marketplace-professional-services.md`](./microsoft-marketplace-professional-services.md)) |
| Designations, specializations, certifications | Leave empty. None held |
| Contact for referrals | `support@three.ws` (**OWNER CONFIRM** if referrals should go to a person instead) |

**Short description (paste, about 150 characters):**

```
three.ws gives AI agents a 3D body: generate rigged, animated 3D models and avatars from text or a photo, and embed them anywhere with one tag.
```

**Long description (paste):**

```
three.ws is an open-source platform for 3D AI agents. Teams turn a text prompt or a photo into a textured, rigged and animated 3D model or avatar, give it a persona and skills, and put it on any web page with a single <agent-3d> tag.

Every capability is also exposed as Model Context Protocol (MCP) tools, so AI assistants can generate, rig and inspect 3D models directly. For Microsoft customers, three.ws brings this into the tools they already use:

- A Microsoft 365 Copilot declarative agent and a Microsoft Teams app (bot, tab and meeting stage) built on the three.ws MCP server.
- A Power Platform connector for Power Automate, Power Apps, Logic Apps and Copilot Studio.
- Sign-in with Microsoft Entra ID and purchase through Microsoft Marketplace, billed on the customer's Microsoft invoice.
- Microsoft Edge add-ons and a Windows app from the Microsoft Store.

Typical uses: branded avatars for websites and intranets, 3D product models for retail and e-commerce, interactive tutors and guides, and game and XR asset pipelines.

three.ws is open source under the Apache 2.0 licence. Source: github.com/nirholas/three.ws.
```

Check before publishing: the long description lists the Copilot, Teams, Power Platform, Edge and Store packages as things three.ws *brings*. If the profile goes live before those listings are approved, change the bullet lead-in to "built and in Microsoft review" so no public copy describes an unapproved package as available ([`docs/microsoft-co-marketing.md`](../../../../docs/microsoft-co-marketing.md) rule).

## 2. Frontier Accelerate for Marketplace enrolment

ISV Success no longer takes new partners. On 2026-09-04 Microsoft merged ISV Success, Marketplace Rewards, Azure IP co-sell and certified software designations into **Frontier Accelerate for Marketplace**, with a single enrolment flow and two paths:

| | No-cost path | Premium |
| --- | --- | --- |
| Price | Free | List price USD 1,550 per year (exact amount at Partner Center checkout) |
| Build and Publish (where we are) | Self-service skilling, App Advisor listing optimization, access to partner incentives | Adds technical consultations with the Technical Presales and Deployment team, a named engagement manager, USD 30,000 Azure dev/test internal-use rights for new Premium partners, a Microsoft 365 E5 developer subscription, GitHub Enterprise Cloud and Copilot, Visual Studio Enterprise, Microsoft Foundry |
| Grow (unlocks at the first Marketplace sale) | Marketplace go-to-market benefits, co-sell participation as criteria are met, Azure sponsorship for customer deployments and free trials | Adds co-sell readiness guidance, demand-generation channels, Partner Marketing Center Pro |
| Term | 12 months; one USD 0 renewal, then automatic | Renew yearly; lapses to the no-cost path if not renewed |

Upgrading from no-cost to Premium is possible at any time and keeps the anniversary date, so starting on the no-cost path loses nothing. Enrolment is also the baseline requirement for any Microsoft partner incentive, co-sell listing or certified software designation, and it stacks with Microsoft for Startups.

**Recommendation:** enrol on the no-cost path now. Premium is an owner spend decision: its value to us is the technical consults (useful for Copilot MCP certification and SaaS metering review) and the Azure dev/test credits for the Microsoft-side services; the developer subscriptions overlap with tools we do not use.

Where: start from the Frontier Accelerate entry point in Partner Center (Membership, or the Join link on the [Microsoft Learn enrolment page](https://learn.microsoft.com/en-us/partner-center/enroll/enroll-isv-success)). **Sign in with the company's global admin account**; Microsoft refuses personal accounts and non-admin accounts. Legal vetting follows; if the publisher account already passed vetting, enrolment proceeds automatically.

Microsoft's eligibility checks and our answers:

| Check | Answer | Note |
| --- | --- | --- |
| Active AI Cloud Partner Program member | Yes | Partner ID `d11c4453-6e12-499d-8dfe-48fcbaa22e2f`, confirmed 2026-12-09 |
| Solution is B2B | Yes | Plans for teams and businesses (`data/plans.json`: Pro, Team, Enterprise) |
| Intended for repeatable sales | Yes | Monthly subscriptions with metered usage |
| Built on a Microsoft Cloud platform | Yes, as integrated with Microsoft 365, Teams, Copilot, Entra ID and Power Platform | **Hosting is Google Cloud, not Azure.** If the questionnaire asks specifically whether the solution is hosted on or consumes Azure, answer No. A false Yes would claim Azure IP co-sell and MACC eligibility we do not have. If the honest answer fails the check, stop and record it in row 19 of the tracker; do not change the answer |
| Intends to publish to and sell through Microsoft Marketplace | Yes | SaaS offer `three-ws` and the Microsoft 365 app offer |

Questionnaire answers:

| Field | Answer |
| --- | --- |
| Solution name | three.ws 3D Studio |
| Solution type | SaaS application, plus an AI agent and app for Microsoft 365 (Teams, Outlook, Copilot) |
| Marketplace offers, planned | Transactable SaaS offer, offer id `three-ws` (Fulfillment API v2, metered billing on two dimensions: MCP tool calls and agent messages). Apps and Agents for Microsoft 365 and Copilot offer. Three professional service offers |
| Stage | Build and Publish: built and deployed, Partner Center offer configuration in progress |
| AI app or agent | Yes. A Microsoft 365 Copilot declarative agent and an MCP server with 16 tools. Ask for the AI track ("Accelerated AI publisher") if the form offers it |
| Target customers | Businesses that want branded 3D AI agents in their sites, intranets and Teams; developers building 3D and XR experiences |
| Microsoft technologies used | Microsoft Entra ID (multitenant sign-in, Marketplace fulfillment app), Microsoft Graph, Teams platform and Azure Bot Service, Microsoft 365 Copilot declarative agents and API plugins, Power Platform custom connectors, Azure Key Vault, Marketplace SaaS Fulfillment and Metering APIs |
| Hosting | Google Cloud |
| Company details | Legal entity, address, headcount, revenue band: **OWNER CONFIRM**, from the Partner Center legal record |

After enrolment:

1. Open the Frontier Accelerate dashboard in Partner Center and run App Advisor on the SaaS listing as soon as the offer draft exists.
2. If you take Premium, activate the Azure dev/test credits only from the account that will own the Entra apps and Key Vaults, because step 4 of the [owner checklist](../../../../docs/microsoft-marketplace-offer-plan.md#owner-checklist-in-order) runs the provisioner against that subscription. Then send the partner manager email in [`docs/microsoft-co-marketing.md`](../../../../docs/microsoft-co-marketing.md#1-partner-manager-or-isv-success-contact) to the named engagement manager, after refreshing its model count with `npm run partners:proof`.
3. Record the enrolment date, the path taken and the term end (never a credit amount) in the `microsoft-microsoft-isv-success` entry of [`data/partner-programs.json`](../../../../data/partner-programs.json), then `npm run programs:build`.

## 3. Benefits packages (the paid bundles in the welcome email)

Decision: **skip for now.** The welcome email promotes the paid benefits packages. They are a separate purchase from Frontier Accelerate Premium and mostly bundle licences three.ws does not run (Dynamics 365, Microsoft 365 seats). Revisit only if a specific licence becomes necessary. Buying one is a spend, so it is the owner's call either way.

## Repo-side readiness (checked 2026-12-10)

Everything Partner Center will ask us to upload or point at, re-validated on this date:

| Item | Command | Result |
| --- | --- | --- |
| Microsoft 365 app (Teams, Outlook, Copilot agent) | `npm run package:microsoft-app -- --check` | Pass: manifest schema v1.30, 16 tools, declarative agent schema v1.9, plugin schema v2.4. The final zip needs the five owner values (`MS_APP_ID`, `MS_DEVELOPER_NAME`, `MS_KEYVAULT_URL`, `MS_TEAMS_BOT_APP_ID`, `MS_COPILOT_OAUTH_REFERENCE_ID`) |
| Power Platform connector | `npm run package:power-platform-connector -- --check` | Pass: Swagger 2.0, 5 operations, certification rules, PKCE, 5 templates |
| Edge add-ons | `npm run package:edge` | Built: `dist/edge/three-ws-walk-avatar-1.5.2.zip`, `dist/edge/three-ws-checkout-companion-1.0.0.zip` |
| Microsoft Store (PWA) | `npm run package:microsoft-store -- --check` | Not checkable today: it reads the live manifest and `https://three.ws` answers 503 while the Google Cloud billing account is closed. Rerun once the site is back |
| Microsoft test suites | `npx vitest run tests/microsoft-*.test.js tests/teams-*.test.js tests/entra-*.test.js ...` | 42 files, 797 tests, all pass |
