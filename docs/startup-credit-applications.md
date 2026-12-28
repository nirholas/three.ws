# Startup credit applications

Owner checklist and paste-ready answers for the startup credit programs three.ws has not joined yet. Programs three.ws already belongs to (Quicknode, xAI, Google Cloud for Web3 Startups, NVIDIA Inception) are in [listings.md](./listings.md#startup--credit-programs). When a program accepts three.ws, move it there. Credits offered through the NVIDIA Inception portal (AWS, Modal, Lambda, Azure, DeepInfra, Tavily and more) are in the [Inception benefits catalog](./nvidia-inception-benefits.md). **High priority since 2026-12-28:** claim [the Modal and Lambda GPU credits](./nvidia-inception-benefits.md#high-priority-gpu-capacity-for-forge) before anything on this page.

Terms were checked on each program's own page on 2026-12-15 unless marked **[3P]** (third-party source). Programs change terms often, so re-read the page before submitting.

## Before you apply

1. **Fill in the company facts below once.** Every form asks for them, and the answers must match across programs.
2. **Use `support@three.ws` or another @three.ws address.** Cloudflare, ElevenLabs, AWS and Notion reject free-mail addresses.
3. **Set a spending cap or budget alert on every account before using credits.** A founder got a $16,000 bill from an Azure Founders Hub balance bug. Credits run out or expire, and usage keeps billing after that.
4. **Never overstate.** Use only the description below. It does not claim the self-hosted GPU fleet, which went down with GCP on 2026-12-10.

### Company facts (owner fills in)

| Field | Value |
|---|---|
| Legal name | three.ws LLC |
| Website | https://three.ws |
| Business email | support@three.ws |
| Public profiles | https://x.com/trythreews, https://github.com/nirholas/three.ws |
| LinkedIn company page | _owner: URL, or create one (Cloudflare, MongoDB and Notion ask)_ |
| Incorporation date | _owner_ |
| HQ country and postal code | _owner_ |
| Employees | _owner_ |
| Total outside funding raised | _owner: "none, bootstrapped" if true_ |
| Last funding date | _owner (Cloudflare asks whether funding was in the last 12 months)_ |

### Company description (about 600 characters)

> three.ws gives AI agents a 3D body. Forge turns a sentence, photo, or sketch into a textured, auto-rigged GLB avatar. Each agent gets an LLM brain, a voice, a Solana wallet, and pay-per-call x402 APIs, then embeds on any website with one script tag. Developers reach the same features through an MCP server and more than 60 open npm SDKs. The code is open source on GitHub (300+ stars). three.ws is an NVIDIA Inception member and is listed on Microsoft Marketplace.

## Programs, in the order to apply

| # | Program | Gives | Fit | Status |
|---|---|---|---|---|
| 1 | Cloudflare for Startups | $10K, 1 year (Tier 3) | High | [ ] not applied |
| 2 | AWS Activate Founders | $1K to $5K | High | [ ] not applied |
| 3 | ElevenLabs Startup Grants | 33M characters, 12 months (about $5,500) | Medium | [ ] not applied |
| 4 | PostHog for Startups | $50K, 12 months | Medium | [ ] not applied |
| 5 | MongoDB for Startups | Up to $15K Atlas | Low | [ ] optional |
| 6 | Notion for Startups | 1 to 6 months of Business | Low | [ ] optional |
| 7 | Mixpanel for Startups | 1 year free | Skip if PostHog | [ ] skip |
| 8 | Google for Startups Cloud | Up to $2K (Start tier) | Not eligible | [x] skip |

### 1. Cloudflare for Startups

- **Apply:** https://www.cloudflare.com/lp/startups (from cloudflare.com/forstartups). Decision usually within 48 hours.
- **Gives:** Tier 3 is $10K for one year for bootstrapped or self-funded companies that raised under $1M. It covers Workers, Durable Objects, Workflows, KV, D1, Queues, Vectorize, Pages, Images and Stream, plus R2 up to $2,500. Every tier also gets Pro and Business plans, WAF and bot protection free. **Workers AI is not covered for startups joining after 2026-12-01**, and neither is AI Gateway.
- **Eligibility:** incorporated within 10 years, a live public website, a public LinkedIn, X or GitHub presence, a business email on the company domain, first-time applicants only. The page also says "funded within the last 12 months". A bootstrapped Tier 3 applicant may need to say so in the form.
- **Why it matters:** the Workers Free cap of 100k requests a day took the `three-ws-edge` Worker down on 2026-12-12 (error 1027). Workers Paid usage on credits lets the deleted `three.ws/*` and `www.three.ws/*` routes to the `three-ws-edge` Worker come back, so static pages are served without the origin.
- **Use of credits (paste):**
  > We will move three.ws's static frontend and 3D asset delivery to Cloudflare: Workers Static Assets in front of our origin, R2 for GLB models, and D1 and KV for edge state. Today we run on the Workers Free plan and hit its daily request cap during traffic spikes. Credits let us serve every page from the edge and keep the site up when our origin is busy.

### 2. AWS Activate Founders

- **Apply:** https://aws.amazon.com/startups/credits. Decision in 5 to 10 business days.
- **Gives:** starts at $1,000, up to $5,000 for selected applicants. (Portfolio, up to $200K, needs an Org ID from an Activate provider such as a VC or accelerator.) **Check the Inception portal first:** its catalog lists $10,000, $25,000 and $100,000 in AWS credits ([benefits catalog](./nvidia-inception-benefits.md#claim-these-first)). Use Founders only if none of those fit.
- **Eligibility:** self-funded, founded within 10 years, new to Activate Credits, an AWS account on a Paid Tier plan, an AWS Builder ID with a professional email.
- **Use of credits (paste):**
  > Credits fund LLM inference on Amazon Bedrock (Claude) for the agent brain, and GPU instances for burst 3D generation (image-to-3D and rigging) when demand exceeds our base capacity.
- **Note:** the AWS Marketplace listing needs the same AWS account. Apply after that account exists.

### 3. ElevenLabs Startup Grants

- **Apply:** https://elevenlabs.io/startup-grants. Rolling review, decision within one week.
- **Gives:** 33,000,000 characters and 12 months of the full platform (ElevenLabs puts it at "$5,500+", about 680 hours of Agents usage).
- **Eligibility:** fewer than 25 employees, a business email, a long-term product with a monetization plan. Agencies, consultancies and existing enterprise customers are excluded. One application per company.
- **Fit:** voices for three.ws agents, with lip-sync on the avatar. Keep it an optional lane. The in-browser Kokoro TTS path stays the free default, per the own-the-stack rule.
- **Application answers (paste):**
  > **What we build:** three.ws gives AI agents a 3D body: a rigged avatar, an LLM brain, a wallet and a one-tag embed. Agents talk to visitors on any website.
  > **How we would use ElevenLabs:** expressive voices for agent avatars, with streamed audio driving the avatar's lip-sync, plus ElevenLabs Agents for real-time spoken conversation with an embedded 3D agent.
  > **Growth:** every embed is a distribution point. Builders drop the avatar onto their site with one script tag, and the MCP server and npm SDKs bring in developers from AI assistants.

### 4. PostHog for Startups

- **Apply:** sign up at posthog.com on a usage-billed paid plan, then fill in the form at https://posthog.com/startups. Applications are approved automatically, then reviewed.
- **Gives:** $50,000 in credits for 12 months, plus partner perks. Since 2026-09-14 the credits do not cover PostHog AI products.
- **Eligibility [PostHog handbook]:** company under 2 years old, under $5M raised, not acquired, one claim per founder. **[3P]:** the PostHog account must have been created after 2023-01-01.
- **Fit:** product analytics and session replay for Forge and the agent builder. PostHog is open source and can be self-hosted later, which fits the own-the-stack rule better than Mixpanel. Add analytics only behind the Global Privacy Control rule all nirholas sites follow: no tracking when GPC is on.
- **Age check:** the GitHub repo dates from 2026-01-08. Confirm that the LLC's incorporation date is also under 2 years.

### 5. MongoDB for Startups (optional)

- **Apply:** https://www.mongodb.com/solutions/startups. If you hear nothing in five business days, email startups@mongodb.com.
- **Gives:** up to $15K in Atlas credits. Bootstrapped companies get the baseline "Inspire" tier, probably far less than $15K. Credits last 12 months (6 months for $500) and must be activated within 30 days of acceptance.
- **Eligibility:** 7 years old or younger, Series B or earlier, a single software product, an active website and LinkedIn.
- **Fit:** low. three.ws runs on Postgres. Apply only if a document or vector store is planned, and don't apply just for the sake of it: an unused acceptance blocks a bigger grant later.

### 6. Notion for Startups (optional)

- **Apply:** https://www.notion.com/startups
- **Gives:** Business plan with AI free for 6 months (partner-referred), 3 months (business website and domain email) or 1 month (under 10 employees, or incomplete information). Solo applicants may get only 1 month.
- **Eligibility:** not a paying Notion customer, no earlier Notion promotion, under 100 employees, a work email.
- **Fit:** internal docs only. Not product infrastructure.

### 7. Mixpanel for Startups (skip if PostHog)

- **Apply:** https://mixpanel.com/startups-apply
- **Gives:** one year free on the Startup plan (1B events, 1M session replays). Data must start flowing within 90 days.
- **Eligibility:** never on a paid Mixpanel plan, no earlier Mixpanel offer. Company age and funding limits are on the startups page.
- **Fit:** duplicates PostHog. Pick one.

### 8. Google for Startups Cloud Program (not eligible)

The Start tier (up to $2,000) is for startups with no Google Cloud credits beyond the free trial. three.ws already received credits as a Google Cloud for Web3 Startups member. The Scale and AI tiers (up to $200K and $350K) need institutional Pre-Seed to Series A funding. GCP billing is also closed. Revisit only after an institutional raise.

## GPU and LLM credit programs (from the 2026-12-14 hosting research)

The owner's free-hosting research (2026-12-14, kept outside the repo) also found these. Most figures are **[3P]**:

| Program | Gives | Notes |
|---|---|---|
| Microsoft for Startups | About $5K after verification; "up to $150K over time" | Review about 3 business days. three.ws already has a Microsoft Marketplace listing and partnership. Azure OpenAI is usable from the credits. |
| Lambda (via NVIDIA Inception portal) | $1K | In the member catalog on 2026-12-15. [Terms](https://lambda.com/nvidia-inception): company-domain email, credit card from an eligible country, one grant per company, valid 12 months. |
| Nebius AI Lift (via Inception) | Up to $150K plus $10K inference | Not in the Inception catalog on 2026-12-15. Trackers say it now requires $5M+ from a Nebius VC partner. Apply and expect a decline. |
| RunPod Starter | $1K | GPU for TRELLIS and Hunyuan3D workers. |
| Vast.ai migration credit | $2.5K | For workloads leaving another cloud, which matches leaving GCP. |
| Neon (via Databricks program) | $1K | For self-funded startups. |
| Oracle AI SMB Bundle | $12K a year, up to 3 years | Page not verified. Unknown whether a Free Trial tenancy qualifies. |

Anthropic's startup cohort is full, and OpenAI startup credits are VC-only.

## Sources

- Cloudflare for Startups: https://www.cloudflare.com/forstartups/
- AWS Activate: https://aws.amazon.com/startups/credits
- ElevenLabs Startup Grants: https://elevenlabs.io/startup-grants
- PostHog handbook, startups: https://posthog.com/handbook/marketing/startups
- Mixpanel startup program: https://docs.mixpanel.com/docs/pricing/startup-program
- MongoDB for Startups: https://www.mongodb.com/solutions/startups
- Notion for Startups: https://www.notion.com/startups
- Google for Startups Cloud Program: https://cloud.google.com/startup/apply
