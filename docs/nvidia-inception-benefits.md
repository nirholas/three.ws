# NVIDIA Inception benefits catalog

Every benefit in the NVIDIA Inception member portal, with what each one is good for at three.ws. The list is the portal's Benefits Catalog as the owner saw it on **2026-12-25**: 33 items, all regions, all types. (The 2026-12-15 list had 34; the VC Alliance funding item is gone.) What each benefit does for the product is in the [product map](#product-map). Membership itself is covered in [NVIDIA Inception membership](./nvidia-inception.md).

**How to claim:** sign in to the [Inception portal](https://programs.nvidia.com/phoenix/application), open **Benefits**, and open the item. Only the owner's login can do this.

**What this page knows.** The catalog list shows titles only. Amounts below come from those titles. Terms come from the vendor's public page where one is linked; everything else needs the item opened in the portal. The "Use at three.ws" notes are our own assessment, not NVIDIA's. No claim of any of these is recorded in this repo yet.

## High priority: GPU capacity for Forge

**Status: high priority since 2026-12-28.** Forge, our 3D generation, loses most requests because it has no GPU host of its own. The Modal credit is the first fix, with Lambda as backup.

Production on 2026-12-28 at 22:45 UTC, last 24 hours (`GET /api/forge?health=1`):

- **36.3% of 851 accepted requests became a model.** The target is 75%.
- **The engines work once a job starts:** 99.4% of 326 jobs finished.
- **540 requests ended before a job existed.** In 347 of them the 3D provider was throttled or busy, or every engine refused the job. Our own GPU host addresses that group.
- **One free service carries the load.** Free Hugging Face Spaces ran 288 of the 326 jobs. The free NVIDIA engine was paused after failures, and our own TRELLIS worker has no host.

| Step | Who | Action | Done when |
|---|---|---|---|
| 1 | Owner | Sign in to the [Inception portal](https://programs.nvidia.com/phoenix/application), open the **Modal** item and read its terms. Do not create a Modal account yet | Eligibility and expiry are recorded on this page |
| 2 | Owner | Open the **Lambda** item and apply, so the backup is in review | The application date is recorded here |
| 3 | Engineering | **Built 2026-12-28, not deployed:** [workers/modal-trellis](../workers/modal-trellis/README.md). It passes its unit tests. The image build and a real GPU job need the Modal account | The first job finishes on a Modal GPU |
| 4 | Owner | Claim the Modal credit and set the workspace budget the same day | The amount and expiry are recorded here |
| 5 | Engineering | Run 20 photos in a row on Modal, settle the [switch checklist](../workers/modal-trellis/README.md#before-production-is-switched-over) (engine licenses, privacy notice, keys), then ask the owner to approve the switch | Production uses the new host, and the [spending limits](#spending-limits) are in place |

## Claim these first

| Order | Benefit | Why | Before you claim |
|---|---|---|---|
| 1 | **$5,000 in Modal Credits for Serverless GPU Compute** | Pay-per-second GPUs suit our 3D workers, and it offers the L4 our main Forge engine is built for. It is the largest GPU-specific credit that looks open to us. | Read the item's terms first, and **do not create a Modal account before that**: [Modal's own startup program](https://modal.com/startups) takes only customers new to Modal, asks for venture funding, and its credits last one year. We do not know whether the Inception offer has the same rules. Claim it when the port is ready, so the clock does not run during the port. |
| 2 | **100k Free Tavily Credits** | The [fact checker](./fact-check.md) already supports Tavily. Setting `TAVILY_API_KEY` turns it on, with no code to write. | Check in the portal whether the credits are one-time or monthly. |
| 3 | **$1,000 in Lambda Cloud Credits** | On-demand GPUs for the TRELLIS and Hunyuan3D workers. | [Lambda's terms](https://lambda.com/nvidia-inception): one grant per company, a work email on the company domain, a credit card from an eligible country, valid 12 months. Lambda reviews each application. |
| 4 | **10B Nemotron Tokens from DeepInfra** | Nemotron is already in the [LLM failover chain](./free-llm-providers.md) through NVIDIA. DeepInfra would add a second host for it. | [DeepInfra's terms](https://deepinfra.com/blog/nvidia-inception-deepstart): Nemotron models only, worth about $1,000, valid one year from redemption. DeepInfra is not in the chain today, so it needs a new provider entry. |
| 5 | **AWS Cloud Credits** ($10,000, $25,000 or $100,000) | Bedrock for the agent brain and burst GPU capacity. | Open all three items and compare their terms **before** applying to AWS Activate Founders ($1,000 to $5,000). [AWS](https://aws.amazon.com/startups/credits) accepts startups that are new to Activate credits or asking for more than they already received, so the larger grant should decide the route. |
| 6 | **$5,000 in Microsoft Azure Cloud Credits** | Azure OpenAI and compute. three.ws already has a Microsoft Marketplace listing. | Check whether it can be combined with Microsoft for Startups. |
| 7 | **Marketing Assets (NVIDIA Co-Branded)** | Free, and needed for the Inception posts planned in the [visibility map](./nvidia-visibility-map.md). | Follow the brand guidelines in the kit. Say "member of NVIDIA Inception", never "NVIDIA partner". |

Set a spending cap or budget alert on every cloud account before using its credits. Usage keeps billing after credits run out or expire. Company facts and paste-ready descriptions for the forms are in [startup credit applications](./startup-credit-applications.md).

## Product map

What each benefit can do for three.ws: first the features it repairs or improves, then what it lets us build. Feature states were read from production on **2026-12-28** (`GET /api/forge?health=1`, `GET /api/forge?catalog=1`). Nothing here is claimed, built or deployed yet.

### Where the product stands

- **Forge loses most requests.** 36.3% of 851 accepted requests in 24 hours became a model, down from 55% of 478 on 2026-12-25. Of the 540 that ended before a job existed, 352 failed when handed to a 3D engine, 94 ended at the reference image step, 74 needed the user's own API key, and 20 had other causes.
- **Our best 3D engine can do more.** Our own TRELLIS worker finished 98.4% of its jobs in its 30-day stats. Free Hugging Face Spaces carry the load now.
- **8 of the 13 Forge tools are off:** remesh, stylize, split into parts, background removal, text to motion, retexture, HoloPart and Grok image.
- **The text AI behind Forge is degraded.** Three of the six providers the health check probed answered. OpenAI, Groq and Hugging Face returned errors.

### Improve what we have

| Order | Feature | Problem today | Benefit | What to do |
|---|---|---|---|---|
| 1 | [Forge](./forge.md) photo and text to 3D | Needs a GPU host for our own engine | **Modal**, with **Lambda** as backup | Run [workers/model-trellis](../workers/model-trellis/README.md) on a Modal L4 and point `MODEL_TRELLIS_URL` at it. Its NGC build also passed on an A100, one of the GPUs Lambda rents |
| 2 | Forge editing: optimize, stylize, split into parts, background removal | Workers need a host | **Modal** | These four run on CPU, so they are the cheapest tools to bring back: `workers/remesh`, `stylize`, `segment`, `rembg` |
| 3 | Forge retexture, text to motion | Workers need a host | **Modal** | Port `workers/texture` and `model-text2motion` once the TRELLIS port has proven the pattern |
| 4 | Agent web search (`/api/web-search` and the `web_search` tool) | Depends on a single search provider | **Tavily** | Add Tavily as a second provider in `api/_lib/web-search.js` |
| 5 | [Fact checker](./fact-check.md) | Runs on its keyless sources (Wikipedia and DuckDuckGo) | **Tavily** | Set `TAVILY_API_KEY`. No code |
| 6 | Chat, prompt help and other text AI | Several providers out of credit or throttled | **DeepInfra** | Add it to the [failover chain](./free-llm-providers.md#adding-the-next-provider) as a second Nemotron host with its own quota |
| 7 | [CAD Forge](./cad-forge.md) | Its code-writing models share one free NVIDIA key and lost test runs to rate limits | **DeepInfra** | Add a DeepInfra Nemotron rung to `api/_lib/cad/writer.js` and score it on the existing test parts |
| 8 | Forge reference images | Free image services throttle, and people leave the queue | **Bria** | Trial FIBO on the 40 prompts in `data/evals/ref-image-prompts.json`. It takes structured prompts and is [trained on licensed data](https://docs.bria.ai/). $100 covers a trial, not production |
| 9 | [Product Shots](./product-shots.md) | Its GPU worker needs a host | **Modal** | Port `workers/product-shot`. It took 22 to 28 seconds an image on an L4 |

None of these fixes the 74 requests a day that needed the user's own key. That is a routing and wording problem in Forge, not a GPU problem.

### Launch what is built but never went live

These workers exist in the repo and were waiting for a GPU host.

| Feature | What was missing | Benefit |
|---|---|---|
| [Talking avatar video](./talking-avatar-video.md) (`workers/longcat`) | An 80 GB A100. The API reports it unavailable | **Modal** rents one for about $2.69 an hour, or **Lambda** |
| Sharper Forge models with TRELLIS.2 (`workers/model-trellis2`) | More than 32 GiB of memory: the 1024 and 1536 settings ran out of it at that size | **Modal**, where memory is set separately, or **AWS**. Follow the [lane decision](./ops/trellis2-lane-decision.md): explicit opt-in first |
| "Match my photo", pre-rigged and editable-parts engines (`model-pixal3d`, `model-anigen`, `model-partcrafter`) | A GPU host. Pixal3D also failed 9 of its last 12 jobs, so fix it before offering it | **Modal**, scaled to zero |
| Physics check for [OpenUSD exports](./openusd-export.md) (`workers/sim-validate`) | A GPU host | **Modal** |
| Our own Audio2Face and backup motion engine (`model-a2f`, `model-kimodo`) | A GPU host | **Modal**, later: hosted versions or other engines cover these first |

### Build something new

IDs refer to the [3D studio roadmap](./3d-studio-roadmap.md).

| Idea | Why it is worth building | Benefit |
|---|---|---|
| **Instant draft preview** (G5): a rough mesh in seconds while the full model renders | People leave while they wait. `workers/model-triposr` needs about 3 seconds of GPU time and no feature uses it yet | **Modal** |
| **"More like this"** (G8): several variants of one model, side by side | Serverless GPUs run variants in parallel instead of in a line | **Modal** |
| **Phone video to 3D scene** (S2): an ordinary video becomes a walkable splat | Extends the 360 capture worker (`workers/model-pano2splat`) to the camera everyone has | **AWS** or **Lambda**: training runs are long, so hourly machines fit better |
| **Research agents that show their sources** | Agents answer with links a reader can open, and the avatar presents them | **Tavily** and **DeepInfra** |
| **Searchable gallery**: automatic titles, tags and descriptions for every public model | Better search, alt text and sharing. A one-off bulk job suits a token grant that expires | **DeepInfra** |
| **Licensed-image mode**: reference images only from a model trained on licensed data | A clear answer for business customers who ask where the images come from | **Bria**, if the trial wins |

### What the GPU credits buy

An estimate from [Modal's prices](https://modal.com/pricing) read on 2026-12-25, for the TRELLIS worker's shape (one L4, 8 vCPU, 32 GiB):

- **Per model: about $0.055.** $0.00033 a second for GPU, CPU and memory, times the 168 seconds a job took in our own measurements.
- **The whole $5,000:** up to about 90,000 models, or one worker running nonstop for about 175 days. Startup and idle time reduce both.
- Choosing a region costs 1.15 to 1.75 times more, and guaranteed (non-preemptible) machines 3 times more. Modal does not offer the guarantee for GPUs, so a job can be interrupted and restarted.

Measure the real cost on the first 20 jobs before relying on these numbers.

### Order of work

1. **Read the terms.** The owner opens the Modal item and records eligibility and expiry here.
2. **Host the main engine.** [workers/modal-trellis](../workers/modal-trellis/README.md) wraps `workers/model-trellis` without editing it, because that lane is [protected](./ops/forge-protected-lanes.md). It is built but not deployed. Its README has the setup commands and the 20-photo test.

   *Done when:* 20 photos in a row finish, with cost and time recorded, before production points at it. The switch needs the owner's yes.
3. **Turn on the quick wins.** Tavily for the fact checker and agent search, then DeepInfra in the failover chain. *Done when:* the health check shows a working text provider.
4. **Bring back the editing tools,** CPU workers first. *Done when:* each one reads `available: true` in the Forge catalog.
5. **Launch one new thing.** Instant draft preview is the best first pick, since it helps every Forge user.
6. **Plan for the end of the credits.** Compare the AWS offers as the longer-term host before the Modal credits run out.

### Spending limits

Every credit here can be drained by abuse or a leaked key, so none goes live without all of these:

- **A budget at the vendor.** Set Modal's workspace budget on the day the account opens. It needs a payment method on file, and usage bills after the credits end.
- **A hard daily cap in our code** that reserves the cost before the call and refuses when the cap is reached or the counter cannot be read. A health alert is not a cap: `XAI_DAILY_SPEND_CAP_USD` only reports.
- **Limits per account and per IP,** with sign-in for anything that costs real GPU time.
- **Keys on the server only,** a separate one per vendor, never sent to the browser and never committed.
- **The owner's approval for each new vendor.** Bria and DeepInfra are new paid APIs, even while the credits cover them.

## Full catalog

### Cloud credits and GPU compute

| Benefit | Use at three.ws |
|---|---|
| Up to 50K GPU Hours + AI Services for Accelerating European Startups | Unlikely: the title limits it to European startups |
| $100,000 in AWS Cloud Credits | Priority 5 |
| $25,000 in AWS Cloud Credits | Priority 5 |
| $10,000 in AWS Cloud Credits | Priority 5 |
| $2,000-$350,000 in Google Cloud Credits | Not part of this plan |
| $1,000 in Lambda Cloud Credits | Priority 3 |
| $5,000 in Microsoft Azure Cloud Credits | Priority 6 |
| $5,000 in Modal Credits for Serverless GPU Compute | Priority 1 |
| €40,000 in Scaleway Cloud Credits | Unlikely: our [growth register](../marketing/growth/opportunities.md#checked-and-ruled-out) recorded the Inception track as limited to EU-based startups. Recheck the terms in the portal, since the amount is large |
| 会员专享GPU 云资源福利 (member-only GPU cloud resources) | China-region item, see below |

### Inference, APIs and developer tools

| Benefit | Use at three.ws |
|---|---|
| 10B Nemotron Tokens from DeepInfra | Priority 4 |
| 100k Free Tavily Credits | Priority 2 |
| $100 in Bria API Credits for Fibo | Small trial of Bria's image model as a Forge reference-image source |
| 15% Off DigitalOcean Agent Starter Kit | Skip: three.ws does not use DigitalOcean ([memo](../marketing/growth/applications/digitalocean-startups-memo.md)) |
| 50% Off Lightning AI Enterprise Package | Skip: a discount on a paid plan for a tool three.ws does not use |

### NVIDIA hardware and software

| Benefit | Use at three.ws |
|---|---|
| Member Discount: NVIDIA Hardware | Worth a quote if three.ws buys its own GPUs for 3D generation |
| Member Discount: NVIDIA Software | Relevant only if we license NVIDIA AI Enterprise |
| NVAIE 免费90天试用 (NVIDIA AI Enterprise, free 90-day trial) | Could cover a trial of self-hosted NIM. China-region item, see below |
| 会员专享产品优惠 (member-only product discounts) | China-region item, see below |
| MathWorks × NVIDIA 初创加速计划赋能创新企业 (MathWorks and NVIDIA startup acceleration program) | Skip: MATLAB tooling that three.ws does not use |

### Training

| Benefit | Use at three.ws |
|---|---|
| Free Technical Courses (NVIDIA Training) | Free self-paced courses, useful for the GPU worker and TensorRT work |
| Member Discount: NVIDIA Training Workshops | Optional, paid instructor-led workshops |
| NVIDIA深度学习培训中心（DLI）免费在线自学课程 (Deep Learning Institute, free online self-paced courses) | China-region counterpart of the free courses |
| NVIDIA深度学习培训中心 (DLI) 会员专属 5 折福利 (Deep Learning Institute, 50% off for members) | China-region counterpart of the workshop discount |

### Marketing, events and funding

| Benefit | Use at three.ws |
|---|---|
| Marketing Assets (NVIDIA Co-Branded) | Priority 7 |
| NVIDIA Events and Insider Access | Open it to see which events have startup slots, a question still open in the [visibility map](./nvidia-visibility-map.md#member-benefits-and-current-disposition) |
| 招募开启 - 2025 NVIDIA 创业企业展示 (applications open: 2025 NVIDIA startup showcase) | China-region item, and the title names 2025, so it may be over |
| Enterprise Connect 英途计划 (Enterprise Connect program) | China-region item, see below |
| 初创加速周五宣传日 (startup acceleration Friday promotion day) | China-region item, see below |
| 免费宣传成功故事 (free promotion of success stories) | China-region item, see below |
| 媒体面对面：预约你的媒体专访 (meet the media: book your media interview) | China-region item, see below |
| 市场宣传素材包 (marketing asset pack) | China-region counterpart of the co-branded assets |

### Technical support

| Benefit | Use at three.ws |
|---|---|
| 技术赋能 - 问题反馈和诉求收集 (technical enablement: report issues and submit requests) | China-region item, see below |

## China-region items

Thirteen items have Chinese titles. The list covers all regions, and we read them as offers for members in China, judging by the language, not by a stated rule. The English translations are ours. To confirm what applies to us, set the portal's **Region** filter to our region and compare.

## Keeping this page current

Offers change without notice. When the catalog changes, or a claim is made, update the table, the date at the top, and the matching row in [startup credit applications](./startup-credit-applications.md). Record what was granted and when it expires, but never put coupon codes, account IDs or private portal links here: this repository is public.

## Related

- [NVIDIA Inception membership](./nvidia-inception.md): what membership is and what already runs on NVIDIA
- [NVIDIA visibility map](./nvidia-visibility-map.md): the marketing side of the membership
- [Startup credit applications](./startup-credit-applications.md): programs outside Inception, with paste-ready answers
- [Inception member perk](./nvidia-inception-perk.md): the credit three.ws offers to other Inception startups
