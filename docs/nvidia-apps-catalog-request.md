# NVIDIA Inception catalog request and response record

The outbound Accelerated Apps Catalog request, NVIDIA's 2026-09-14 disposition, the portal
work it requires, a focused reply for the two unanswered asks, and the assets behind each
claim.

The Inception portal has no "publish to the catalog" control. A product record makes the company eligible; the public [Accelerated Apps Catalog](https://marketplace.nvidia.com/en-us/enterprise/applications/) is curated and published by NVIDIA. This email is the request that asks for the listing, and it carries four other asks that have never been made. Per [nvidia-visibility-map.md](./nvidia-visibility-map.md), every Tier 1 ask routes to the same inbox, so they are batched here deliberately. **Do not split these into separate emails.** A program manager who receives one clear email with five asks answers it. Five separate emails read as noise.

- **To:** inceptionprogram@nvidia.com
- **Subject:** three.ws (Inception member): catalog listing, Showcase, and co-marketing
- **From:** the address on the Inception portal account
- **Sent:** 2026-09-04, 2:20 PM, from support@three.ws.
- **Answered:** 2026-09-14, 11:39 AM. NVIDIA confirmed the portal-record criteria for
  periodic catalog review, restored access to the co-branded asset benefit, supplied the
  technical-resource routes, and confirmed that the GTC Startup Pavilion is invite-only.
  The old 2026-09-25 no-response follow-up is cancelled.
- **Reply sent:** 2026-10-25, in the same thread. It confirmed the portal product record was
  updated to NVIDIA's stated criteria (saved 2026-10-25, see
  [nvidia-apps-catalog-listing.md](./nvidia-apps-catalog-listing.md)) and re-asked the three
  items NVIDIA left unanswered: a contact route for the ACE / Audio2Face-3D team, the
  Inception Startup Showcase route and format, and the timing for the next GTC Startup
  Pavilion conversation plus which other events carry startup slots.
- **Follow-up sent:** 2026-11-02, in the same thread, after the public catalog still did not
  list three.ws one week after the record was saved. Text in
  [Follow-up, 2026-11-02](#follow-up-2026-11-02). It asks NVIDIA to confirm the record is
  complete and when the next review runs, reports the SimReady library and the site-wide
  Inception badge, and repeats the Showcase and ACE questions. Announced to the community in
  the changelog the same day. No further email is due until NVIDIA answers.
- **NVIDIA App Publishing asked two questions:** 2026-11-25 (email dated 2026-11-24, from
  Jiyeon on the AppPublishingRequests team, after the program forwarded our 2026-10-25
  reply). Are we asking for a catalog listing, and what exact product name should show,
  with a page that uses it? The record said "three.ws 3D AI Studio", but /forge only said
  "Forge". Answer and send steps in
  [App Publishing reply, 2026-11-25](#app-publishing-reply-2026-11-25).
- **App Publishing reply sent:** 2026-11-27, reply-all from support@three.ws on Jiyeon's
  message (received 2026-11-25, 1:03 PM, from inceptionprogram@nvidia.com with
  AppPublishingRequests copied; the 2026-11-24 date is Cassandra's forward to that team).
  It answers yes to the listing and names the product "Forge: AI 3D Model Generator" at
  https://three.ws/forge. The text as sent is under
  [Sent, 2026-11-27](#sent-2026-11-27). No further email is due until NVIDIA answers.
- **Portal record renamed:** 2026-11-27, after the reply went out. The portal confirmed
  `Forge: AI 3D Model Generator saved.` Both of our steps are complete; the listing itself
  is NVIDIA's decision and three.ws is not in the public catalog yet.
- **Check-in sent:** 2026-12-09, 8:34 AM, from support@three.ws. As sent, it replied to
  Jiyeon's 2026-11-25 message (not to our 2026-11-27 reply) and opened "Hi there", so the
  quoted thread under it did not show our answers. See
  [Check-in to Jiyeon, sent 2026-12-09](#check-in-to-jiyeon-sent-2026-12-09).
- **Answers restated:** 2026-12-14, reply to Jiyeon's 2026-11-25 message, addressed to her
  by name, with both answers in the body. Text in
  [Answers restated, sent 2026-12-14](#answers-restated-sent-2026-12-14). This is the last
  catalog email until NVIDIA answers.

## What the reply changed

NVIDIA did not supply another catalog application. It said the periodically reviewed
product record must show runtime NVIDIA use, Development Stage **Shipping**, accurate
Currently Used and Considering selections, supporting Product Description and Technical
Details, a product logo, and a brand color. All copy and assets are now mapped field by
field in [nvidia-apps-catalog-listing.md](./nvidia-apps-catalog-listing.md).

The co-marketing page is available at
`Inception portal > Benefits > Co-Branded Marketing Assets`. Downloading its current badge,
social kits, event assets, and guidelines is now an owner action rather than something
pending on NVIDIA.

NVIDIA also confirmed that the GTC Startup Pavilion is exclusive and invite-only. A current
profile, a demo that makes the NVIDIA acceleration obvious, and active NVIDIA connections
are the selection signals. Stop looking for a Pavilion form; the public CFP remains a
separate speaking/poster route.

Two original asks were not directly answered: Startup Showcase routing and an ACE /
digital-human introduction. A focused reply for only those two points is below.

---

## Step 1: fix the portal record now (about 5 minutes)

This should have preceded the request and remains the one catalog blocker on our side. The
email's first two asks are judged against the record, and the authenticated snapshot supplied
on 2026-10-17 still reads as a CUDA consumer rather than a digital-human app. NVIDIA's
2026-09-14 reply explicitly asked for this evidence in the product record. The exact
field-by-field edit, including the company profile and sharing control, is in
[nvidia-apps-catalog-listing.md](./nvidia-apps-catalog-listing.md).

Go to the Inception portal, Products, then Edit on the `three.ws` row. Ensure `Do not share
information about this product with NVIDIA's customers or partners` is unchecked. A product
cannot be shared into the customer-facing catalog while that opt-out is selected.

**Move these from Considering to Technologies Used:**

| Toggle | Evidence it is shipping |
|---|---|
| **Riva** | [api/_lib/asr-nvidia.js](../api/_lib/asr-nvidia.js) (ASR) and [api/_lib/tts-nvidia.js](../api/_lib/tts-nvidia.js) (Magpie TTS), both Riva gRPC over NVCF |
| **Audio2Face** | [api/_lib/a2f-nvidia.js](../api/_lib/a2f-nvidia.js) against `grpc.nvcf.nvidia.com`, browser playback in [src/voice/a2f-player.js](../src/voice/a2f-player.js), live at [/demos/audio2face](https://three.ws/demos/audio2face) |
| **NIM microservices** (if the form offers it as hosted APIs) | `integrate.api.nvidia.com`: Nemotron 3 Super and Nano, Nemotron Nano VL, NV-EmbedQA-E5-v5, NemoGuard 8B |

**Uncheck entirely: DeepVariant NIM.** It is genomics variant calling. It has nothing to do with this product and it weakens category fit with a curator who reads the record.

**Leave under Considering: TensorRT, Triton Inference Server, Omniverse Kit.** The GPU workers are PyTorch plus CUDA today and OpenUSD interop is roadmap. Do not claim them.

**Keep under Used, and add if the form offers them:** CUDA Toolkit, cuDNN, cuBLAS, CUDA Python, NVIDIA Kaolin, nvdiffrast, L4 GPUs, RTX PRO 6000 Blackwell.

Replace the stale company description and taxonomy at Profile > Company using the listing
kit. Save both records, reopen them to verify the changes persisted, then send the focused
reply for the two unanswered asks below.

## Step 2: the five asks, and why each one is in this email

| # | Ask | Basis |
|---|---|---|
| 1 | Accelerated Apps Catalog listing | Curated by NVIDIA; no self-serve route exists |
| 2 | Inception Startup Showcase feature | Member benefit: "member spotlights and story opportunities" |
| 3 | Co-marketing kit and official badge | Member benefit: "official badges, co-branded social content, and customizable assets for events" |
| 4 | Redirect to the ACE / digital-human team | No public intake form found for ACE |
| 5 | GTC Startup Pavilion and other event slots | Pavilion placement is negotiated with the program team, not a CFP submission |

Asks 2 and 3 are entitlements listed on NVIDIA's own [program page](https://www.nvidia.com/en-us/startups/), not favors. Ask 3 is the specific unlock for social amplification: NVIDIA's social team can only reshare a post carrying the official badge and `#NVIDIAInception`. Without the kit there is no mechanism for them to amplify anything.

## Step 3: paste this

Plain text, no formatting needed. Every link in it was checked and answered 200 on 2026-09-04.

```
Hello,

three.ws is an NVIDIA Inception member (accepted July 2026). Our product
record is filed in the portal as Shipping / GPU Accelerated. I have five
requests, batched into one email rather than five.


1. ACCELERATED APPS CATALOG

I would like to request consideration for the Accelerated Apps Catalog.

What it is: three.ws is a browser-native platform for generating 3D avatars
and AI agents from a prompt. Text, image, or sketch input becomes a textured,
auto-rigged GLB in seconds, and the resulting agent can talk, lip-sync, and be
embedded on any site with one script tag. Free text-to-3D at
https://three.ws/forge, no signup.

Why it belongs in the catalog: the whole product is NVIDIA accelerated
computing end to end, in two layers.

Self-hosted: eight GPU workers on Google Cloud Run, twelve service deployments
across two regions, eleven on NVIDIA L4 and one on RTX PRO 6000 Blackwell.
They are built on nvidia/cuda 12.1 to 12.8 images with custom-compiled CUDA
extensions (nvdiffrast, diffoctreerast, diff-gaussian-rasterization,
torchmcubes) and NVIDIA Kaolin, and they run Hunyuan3D 2.1 and TRELLIS for
image-to-3D, TripoSG for sketch-to-3D, TripoSR for fast drafts,
Make-It-Animatable for auto-rigging, and Motion Diffusion Model for
text-to-motion. The heavy image-to-3D lane is validated on RTX PRO 6000
Blackwell with sm_120 kernel builds.

NVIDIA-hosted: TRELLIS on NVCF is our default free text-to-3D lane. Nemotron 3
Super and Nano power agent reasoning, Nemotron Nano VL handles vision,
NV-EmbedQA-E5-v5 and Mistral reranking power agent memory, NemoGuard 8B gates
every public publish, Riva Magpie TTS and Riva ASR give agents a voice, and
Audio2Face-3D drives real-time ARKit blendshape facial animation in the
browser (live demo: https://three.ws/demos/audio2face).

Public engineering work on the stack:

- Image-to-3D on NVIDIA L4 and Blackwell (memory ceilings, sm_120 kernels,
  regional GPU quota):
  https://three.ws/blog/image-to-3d-on-nvidia-l4-and-blackwell
- How Nemotron made our text-to-3D pipeline usable, posted to the NVIDIA
  Developer Forums:
  https://forums.developer.nvidia.com/t/how-nemotron-made-three-ws-text-to-3d-pipeline-usable/376445
- How we translate the app into 100 languages with NVIDIA NIM, also on the
  Developer Forums:
  https://forums.developer.nvidia.com/t/how-three-ws-translates-a-web-app-into-100-languages-with-nvidia-nim-an-llm-powered-i18n-pipeline/377379
- Our full NVIDIA integration map, model by model:
  https://three.ws/docs/nvidia-models

Suggested categorization: Industry, Media and Entertainment. Workload,
Generative AI and Digital Humans. Type, SaaS web application.

If anything else is needed for the listing (logo, screenshots, a longer
description, a specific form), tell me the format and I will send it the same
day. Brand assets and a press kit are ready at
https://three.ws/brand/three-ws-press-kit.zip and I can supply 1920x1080
captures of the generation flow on request.


2. INCEPTION STARTUP SHOWCASE

The program page describes member spotlights and story opportunities through
the Inception Startup Showcase. I would like to put three.ws forward for
consideration.

The story we would tell is the one in the engineering posts above: a small team
running a self-hosted NVIDIA GPU fleet plus NVIDIA-hosted models to make 3D
agent generation fast enough and cheap enough to give away for free in a
browser, with no signup. If a written profile, a founder interview, or a
specific template is the format you need, tell me which and I will turn it
around the same week.


3. CO-MARKETING ASSETS

The program page lists official badges, co-branded social content, and
customizable event assets as a member benefit. We have never requested the kit,
and as a result our Inception membership has never been announced on our own
channels, because we would rather announce it correctly the first time.

Please send the current co-marketing kit and the badge usage guidelines. I want
to confirm the correct badge lockup, the required attribution wording, and
which handle to tag for digital-human content before we post anything.


4. A REDIRECT TO THE ACE / DIGITAL-HUMAN TEAM

I could not find a public intake route for the ACE team, so I am asking here
for a redirect.

We are running Audio2Face-3D in a browser tab. The client streams 16 kHz mono
16-bit PCM into the ACE A2FControllerService over NVCF gRPC and renders the
returned ARKit blendshape track against a WebGL avatar, mapping ARKit-52 onto
whatever morph convention the user's own model ships (ARKit, VRM vowels,
Oculus visemes), alongside Riva ASR in and Magpie TTS out. Live and public, no
install and no signup: https://three.ws/demos/audio2face

To be precise about what we are claiming: we consume ACE microservices as
hosted APIs. We do not self-host NIM. Most A2F work we have seen lives in
Unreal or Omniverse, so a browser-native implementation seemed worth putting in
front of the team that owns it, whether that is useful as a reference
integration, a feedback channel, or neither.


5. GTC STARTUP PAVILION AND OTHER EVENTS

I understand the GTC 2026 call for submissions has closed, and that Pavilion
placement is arranged with the program team rather than through the CFP. Two
questions:

- Is there a route to the Inception Startup Pavilion for the next GTC in San
  Jose, and when does that conversation normally start? I would also like to
  know when the call for submissions is expected to open so we do not miss it.
- The program materials mention Inception exposure at Oracle AI World, KubeCon,
  Supercomputing, Microsoft Ignite, AWS re:Invent, and NeurIPS. Which of those
  carry startup slots we would be eligible for, and what are their lead times?

I would rather ask now and plan around the real dates than miss a window by a
month.


Thank you,

Nicholas
three.ws
https://three.ws
```

## Attachments

None are required; every asset is linked in the body and the links are live. Attach only if you prefer the curator not to have to click:

- Logo mark: [public/brand/three-ws-mark.png](../public/brand/three-ws-mark.png)
- Lockups: [three-ws-lockup-on-dark.png](../public/brand/three-ws-lockup-on-dark.png), [three-ws-lockup-on-light.png](../public/brand/three-ws-lockup-on-light.png)
- Press kit (6.3 MB, may trip attachment limits; the link in the body is safer): [public/brand/three-ws-press-kit.zip](../public/brand/three-ws-press-kit.zip)

Screenshots were deliberately not attached to the original email. Catalog-ready 1920x1080
captures were prepared on 2026-09-14 for the next touch:

- [`marketing/nvidia-inception/assets/three-ws-nvidia-1920x1080.png`](../marketing/nvidia-inception/assets/three-ws-nvidia-1920x1080.png)
- [`marketing/nvidia-inception/assets/three-ws-audio2face-1920x1080.png`](../marketing/nvidia-inception/assets/three-ws-audio2face-1920x1080.png)
- [`marketing/nvidia-inception/assets/three-ws-forge-1920x1080.png`](../marketing/nvidia-inception/assets/three-ws-forge-1920x1080.png)

Lead with the NVIDIA product page and Audio2Face images. The Forge capture includes token
holder controls and is supporting product evidence rather than the lead NVIDIA image.

## Focused reply for the two unanswered asks

Send this in the existing thread after the portal record is corrected. Do not send the old
no-response follow-up and do not repeat questions NVIDIA already answered.

```text
Hello,

Thank you. This clarifies the catalog review path, the restored co-branded asset
benefit, and the invite-only GTC Pavilion process. We are updating the Shipping
product record with the runtime technologies, supporting Product Description and
Technical Details, logo, and brand color, and will keep the record and demo current.

Two questions from my original note remain:

1. Is Inception Startup Showcase consideration also driven by the product record,
or is there a separate nomination step?
2. Could you point me to the appropriate ACE / digital-human contact for our
browser-native Audio2Face-3D and Riva implementation?

The live, no-install demo is https://three.ws/demos/audio2face and the complete
runtime map is https://three.ws/docs/nvidia-models.

Thank you,

Nicholas
three.ws
https://three.ws
```

## Follow-up, 2026-11-02

**Sent 2026-11-02.** Kept here verbatim as the record of what NVIDIA received.

Reply in the existing `inceptionprogram@nvidia.com` thread from support@three.ws, so it
keeps the subject `Re: three.ws (Inception member): catalog listing, Showcase, and
co-marketing`. It does three things: asks NVIDIA to confirm the saved record has nothing
missing and when it will next be reviewed, reports the two NVIDIA-relevant changes since the
2026-10-25 note, and repeats the two open questions in one line each.

Before sending, finish section 2 of
[nvidia-apps-catalog-listing.md](./nvidia-apps-catalog-listing.md) (company description and
taxonomy) and confirm the "Do not share" box is unchecked. The email asks NVIDIA whether the
record is complete. A company profile that still says we are applying would invite "fix your
profile" as the whole answer.

Every link below answered 200 on 2026-11-02.

```text
Hello,

A short follow-up on the catalog thread.

Our product record, "three.ws 3D AI Studio", was saved on October 25 to the
criteria you described: Development Stage Shipping, GPU Accelerated, runtime
technologies (CUDA Toolkit, cuDNN, cuBLAS, CUDA Python, Kaolin, Riva,
Audio2Face) with TensorRT, Triton, and Omniverse Kit kept under Considering,
plus Product Description, Technical Details, logo, and brand color.

Could you confirm the record has everything the catalog review needs, or tell
me what is missing? And is there an approximate date for the next review
cycle? I want to make sure the record is not sitting incomplete in a way I
cannot see from our side.

Two NVIDIA-related updates since my last note:

- All 2,575 NVIDIA SimReady assets are now converted from OpenUSD to web GLB
  and searchable in our Object Library, each carrying the CC BY 4.0 NVIDIA
  credit: https://three.ws/objects (pipeline: https://three.ws/docs/simready-assets)
- The Inception member badge is now on every page of three.ws, including the
  homepage, linking to our NVIDIA page: https://three.ws/nvidia

The two questions from my October 25 note are still open, whenever someone
has a moment:

1. Is Inception Startup Showcase consideration driven by the product record,
   or is there a separate nomination step?
2. Who is the right ACE / digital-human contact for our browser-native
   Audio2Face-3D and Riva implementation? Live, no install:
   https://three.ws/demos/audio2face

Thank you,

Nicholas
three.ws
https://three.ws
```

## App Publishing reply, 2026-11-25

NVIDIA's App Publishing team (Jiyeon, AppPublishingRequests@exchange.nvidia.com) is reviewing
the record for the catalog. They asked two things:

1. Are we asking them to list three.ws in the Accelerated Apps Catalog?
2. The record names the product "three.ws 3D AI Studio" and points to
   `https://three.ws/forge`, but that page calls the product "Forge" and never says
   "3D AI Studio". What exact name should they show, and which page on our site uses it?

**Decision: the product name is "Forge: AI 3D Model Generator".** That is the product's
brand, Forge, plus the phrase people search for. Why this and not the alternatives:

- **No "three.ws" in the title.** Every catalog card prints the company name on its own line
  above the product title (`Aircards Ltd` / `3D Interactive Display Platform`, `QT Imaging
  Inc` / `3D Ultrasound Tomography/Volography`). A title that repeats the company reads
  "three.ws LLC / three.ws Forge...". In the 2026-11-26 pull, 601 of 932 Inception titles
  leave the company out ([nvidia-apps-catalog/README.md](./nvidia-apps-catalog/README.md)).
- **Not "three.ws 3D AI Studio".** It was a label used only in the portal, and "3D AI
  Studio" is another company's brand (3daistudio.com, an AI 3D generator).
- **Not "Forge" alone.** It is the name the page already used and NVIDIA noticed, but on its
  own it says nothing to a buyer scanning the catalog or a searcher, and Autodesk used
  "Forge" for years for its developer platform. The descriptor makes it unambiguous.

`/forge` now uses the exact string. Its heading reads **Forge: AI 3D Model Generator** (the
descriptor in a lighter weight), and `og:title`, `twitter:title`, the JSON-LD `name` and the
share-image text match it. The browser title follows the site's `Name · three.ws` pattern:
`Forge: AI 3D Model Generator · three.ws`. The meta description opens "Forge is a free AI 3D
model generator from three.ws" (`pages/forge.html` plus the `forge.*` keys in
`public/locales/en.json`). The desktop build keeps its own name, three.ws Forge for desktop.

Update 2026-11-27: the verified pre-send checklist, a long and a short reply, and the claim
check behind them are in [nvidia-reply-2026-11-jiyeon.md](./nvidia-reply-2026-11-jiyeon.md).
Step 1 below is already satisfied: production serves the new name without another deploy.

### Send steps (in order)

1. **Deploy** so the live `/forge` shows the new name (`npm run deploy:gcp:full`, owner
   approval). Before you send, check it:
   `curl -s https://three.ws/forge | grep -o "<title[^>]*>[^<]*"` should print
   `Forge: AI 3D Model Generator · three.ws`, and the page heading should read
   **Forge: AI 3D Model Generator**. Reviewers read the rendered page in English, and the
   runtime English catalog comes from `/api/locale`, so the new name only shows once the
   deploy is live.
2. **Edit the portal record** (Portal > Profile > Products > Edit on `three.ws 3D AI
   Studio`):
   - Product/Service Name: **Forge: AI 3D Model Generator**
   - Product/Service Webpage: unchanged, `https://three.ws/forge`
   - Description: paste the 489-character version in
     [nvidia-apps-catalog-listing.md](./nvidia-apps-catalog-listing.md#product-description-489-characters),
     which opens with the product name.
   - Brand Color: confirm it reads `0B0D0C`. A fresh form defaults to NVIDIA green
     (`76B900`), so do not let it reset.
   - Every other field stays as saved on 2026-10-25 (Application, Shipping, GPU
     Accelerated, the technology lists, the logo). Leave "Do not share" unchecked. Save.
3. **Reply all** in the same thread, so the reply reaches AppPublishingRequests and the
   Inception program together:

> Hi Jiyeon,
>
> Thank you for reviewing the record.
>
> 1. Yes. Please consider three.ws for listing in the NVIDIA Accelerated Apps Catalog.
>
> 2. The product name is **Forge: AI 3D Model Generator**. "three.ws 3D AI Studio" was a
> descriptive label I used only in the portal. I have renamed the portal record so the two
> match.
>
> The name is the heading of the product page in the record, https://three.ws/forge, and
> it is also in that page's title.
>
> Please let me know if you need anything else for the listing.
>
> Best regards,
>
> Nicholas Resendez
> nich@three.ws
> three.ws

4. Record the send date in the header bullets at the top of this doc. Then, once a month,
   run `node scripts/nvidia-apps-catalog-pull.mjs --inception --find three.ws` to see
   whether the entry is live.

### Sent, 2026-11-27

The owner sent a shorter reply than the draft above: the two answers, a note that making a
model needs a free account (the 2026-09-04 email in the same thread says "no signup"), and
an offer of a test login. If NVIDIA takes up that offer, create the login the same day.

```text
Hi Jiyeon,

Thank you for reviewing our record, and for the careful read of the page.

1. Yes, we would be glad to be listed in the NVIDIA Accelerated Apps Catalog.

2. The exact product name is "Forge: AI 3D Model Generator". You were right that the old
portal name did not appear on the site. The name is now the heading and browser title of
https://three.ws/forge, and I have renamed the portal record to match.

One note for your reviewer: making a model on that page needs a free account. I am happy to
set up a test login if that would help.

Thank you again for your time. Please let me know if you need anything else from us.

Best regards,

Nicholas Resendez
nich@three.ws
three.ws
```

Two things the full thread showed that this record did not have before:

- The thread lives in the support@three.ws mailbox, so replies go from there.
- Cassandra's 2026-11-24 forward to App Publishing says "see the highlighted request below",
  and the highlight is on the Inception Startup Showcase question from the 2026-10-25 reply,
  not on the catalog. That is the likely reason Jiyeon first asked whether we want a catalog
  listing at all. The Showcase question is still unanswered. It was left out of this reply on
  purpose, to keep it on her two questions; raise it again only in answer to a later NVIDIA
  message.

### Portal record renamed, 2026-11-27

The reply says the portal record is renamed, and the owner made that true the same day,
after sending: Portal > Profile > Products > Edit, with the new name, the 489-character
description and the 803-character Technical Details from
[nvidia-apps-catalog-listing.md](./nvidia-apps-catalog-listing.md#1-save-this-product-record).
The portal confirmed `Forge: AI 3D Model Generator saved.` and the Products list shows the
row as `Forge: AI 3D Model Generator | Shipping | GPU Accelerated | cuBLAS;CUDA Python;CUDA Toolkit;cuDNN;Kaolin;Riva;Audio2Face | TensorRT;Triton Inference Server;Omniverse Kit`.
The list view does not display the description, the Technical Details or the "Do not
share" checkbox.

That closes send steps 2 and 3 above. Nothing more is owed from our side before the
listing. Next check: once a month, run the catalog pull above.

### Reviewer test login, ready 2026-12-02

The 2026-11-27 reply offered NVIDIA a test login. It exists, so it can go out the same day
they ask:

- Account `nvidia-catalog-review`, a normal free-plan member created through the real
  `/register` page by `scripts/provision-audit-account.mjs`.
- Credentials: Secret Manager secret `nvidia-reviewer-login` in project
  `aerial-vehicle-466722-p5` (JSON with `username` and `password`; read it with
  `gcloud secrets versions access latest --secret nvidia-reviewer-login --project aerial-vehicle-466722-p5`),
  mirrored as `NVIDIA_REVIEWER_USERNAME` and `NVIDIA_REVIEWER_PASSWORD` in the local `.env`
  (gitignored). They are never committed. Send them only in reply to an NVIDIA request, from
  support@three.ws, in the same thread.
- Password reset 2026-12-09: the local `.env` was rewritten on 2026-12-08 and lost both
  lines, and the old password was stored nowhere else. Nothing had been sent to NVIDIA, so
  the account kept its id and got a new random password (bcrypt, same rounds as the app).
  Secret Manager is now the copy of record so a local `.env` rewrite cannot lose it again.
- Proven 2026-12-02 and again 2026-12-09: signed in through `/api/auth/login` with the
  username, made "a small wooden chair" on `/api/forge` (served by `trellis_selfhost`), and
  the GLB downloaded (HTTP 200, 7.2 MB on 2026-12-09).
- How the reviewer signs in: https://three.ws/login, then use the username (not an email)
  and the password, then open https://three.ws/forge.

An earlier attempt the same day left an unused free account, `nvidia-reviewer`, whose
password was never recorded. It was soft-deleted on 2026-12-02 the same way
`DELETE /api/auth/me` does it (sessions and credentials revoked, audit row written), so
the purge cron removes it after the 30-day window. Only `nvidia-catalog-review` is live.

### Check-in to Jiyeon, sent 2026-12-09

**Sent 2026-12-09** by the owner from support@three.ws, as the text below. Nothing more is
owed from our side: wait for NVIDIA's answer, and keep the monthly catalog pull.

Eleven days (seven business days, over the US Thanksgiving week) after the 2026-11-27 reply,
NVIDIA has not answered and the catalog does not list us. Checked 2026-12-08 before drafting:

- `node scripts/nvidia-apps-catalog-pull.mjs --inception --find three.ws` and `--find forge`
  both return 0 matches in 932 Inception entries.
- `https://three.ws/forge` answers 200 with the title `Forge: AI 3D Model Generator · three.ws`.
- `/api/forge?health=1`: 12 of 12 jobs succeeded in the last 24 hours (`trellis_selfhost` 10,
  `nvidia` 2), and the NVIDIA NIM backend is in rotation. Health reads "degraded" only because
  the chat LLM chain is failing, which is not on the model-making path a reviewer walks.
  The paid LLM rungs fail on billing, not code. Each provider was called directly on
  2026-12-08: Vertex Gemini answers 403 "issues with your billing account, please resolve /
  pay your outstanding balance" for project 93741856042 (billing account
  01B467-A61905-9A97D2, open and enabled); OpenAI answers `billing_not_active`; OpenRouter
  answers 402, with $38.40 used of $38 bought. The free rungs (Groq, NVIDIA Nemotron) answer,
  so chat still works. The x402 LLM proxy uses only the paid rungs and is down until billing
  is fixed. It settles payment only after an answer, so no buyer is charged.

A named reviewer has the record open, so one short check-in is normal at this point. It does
not restart the five-ask thread. It keeps to the catalog, tells her the test login is ready
so she does not have to ask twice, and leaves the Showcase question out for the reason given
under "Sent, 2026-11-27". The credentials are not in the email: send them only if she asks.

How to send it (checked against a PDF of the thread the owner exported on 2026-12-07):

- **Reply to our own 2026-11-27 reply** in the support@three.ws Sent folder, not to Jiyeon's
  2026-11-25 message. Jiyeon's message quotes only the older history (Sept 4, Sept 14,
  Oct 25, Cassandra's Nov 24 forward), so a reply to it would leave our answer out of the
  quoted text and make her look for it. Replying to ours quotes the full exchange.
- **Recipients:** To `inceptionprogram@nvidia.com`, Cc
  `AppPublishingRequests@exchange.nvidia.com`. Jiyeon writes from the shared Inception
  mailbox, not from a personal address, so App Publishing only sees the message if it is on
  cc. Address her by name anyway: the shared mailbox is signed by different people
  (Cassandra, Jiyeon).
- Before sending, confirm the 2026-11-27 reply is really in Sent. The exported PDF is a
  print of Jiyeon's message, so it cannot show later mail.

```text
Subject: Re: three.ws (Inception member): catalog listing, Showcase, and co-marketing

Hi Jiyeon,

I hope you had a good week. I wanted to check in on the Accelerated Apps Catalog review for
"Forge: AI 3D Model Generator" (https://three.ws/forge).

The portal record is renamed to match the page, and a reviewer test account is ready. If it
would help, reply here and I will send the login the same day.

Is there anything else you need from us, or a rough idea of when the next review round runs?

Best regards,

Nicholas Resendez
nich@three.ws
three.ws
```

**As actually sent (from the owner's PDF export of the Sent message, 2026-12-13):** the
body matches the text above except the greeting, which reads "Hi there," instead of "Hi
Jiyeon,". It went To `inceptionprogram@nvidia.com`, Cc `inceptionprogram@nvidia.com` and
`AppPublishingRequests@exchange.nvidia.com`, as a reply to Jiyeon's 2026-11-25 message
rather than to our 2026-11-27 reply, so the quoted text below it ends at her two questions
and does not show our answers. The 2026-12-14 email below fixes that.

The send date is recorded above and in the status block of
[nvidia-apps-catalog-listing.md](./nvidia-apps-catalog-listing.md). If this goes unanswered
too, do not send a third catalog email: keep the monthly catalog pull and route any later
NVIDIA message through the table below.

The same day, every public page that still promised generation "with no account" (press,
press kit, OpenAI page, Workbench, AR Forge, watch page, privacy policy section 10a, the
NVIDIA tutorial description) was corrected to match what the reply told NVIDIA. The test
`tests/public-copy-account-truth.test.js` keeps them honest.

### Answers restated, sent 2026-12-14

Five days after the check-in, still no answer and still not in the public catalog (the
[Apps From Startups](https://www.nvidia.com/en-gb/accelerated-applications/inception/) page
does not list three.ws or Forge, checked 2026-12-14). Because the 2026-12-09 check-in quoted
Jiyeon's questions without our answers, the owner sent the two answers again, in the body,
addressed to her by name. It adds nothing else: no test-login offer, no timing question, no
Showcase or event asks.

Sent from support@three.ws as a reply to Jiyeon's 2026-11-25 message (To
`inceptionprogram@nvidia.com`, AppPublishingRequests on cc, same subject):

```text
Hi Jiyeon,

Thank you for checking. To answer your two questions:

1. Yes. We are asking you to list three.ws in the NVIDIA Accelerated Apps Catalog.
2. The product name is "Forge: AI 3D Model Generator". It is used on this page:
   https://three.ws/forge. I have updated the portal record to use the same name.

Best regards,
Nicholas Resendez
nich@three.ws
```

Checked 2026-12-14 before recording: `https://three.ws/forge` serves `og:title`
`Forge: AI 3D Model Generator`, and `/api/forge?catalog` lists the NVIDIA NIM TRELLIS
backend (`nvidia`) as the default image-to-3D backend for every tier.

**What happens next.** Nothing more is owed from our side. Do not send another catalog email
before NVIDIA answers; if there is still no answer and no listing, one check-in no earlier
than 2026-01-12 (after NVIDIA's end-of-year shutdown) is the limit. Keep the monthly
`node scripts/nvidia-apps-catalog-pull.mjs --inception --find three.ws`.

**Open risks before a reviewer looks:**

- **The self-hosted GPU fleet is gone.** GCP billing closed on 2026-12-10, which took down
  the Cloud Run GPU services (11 on L4, 1 on RTX PRO 6000) and the `trellis_selfhost`
  backend that served the 2026-12-02 and 2026-12-09 reviewer test runs. The portal record's
  Technical Details still describe that fleet, and its "currently used" list (CUDA Toolkit,
  cuDNN, cuBLAS, CUDA Python, Kaolin) rests on it. What still runs on NVIDIA at runtime is the
  hosted layer: TRELLIS on NIM/NVCF, Nemotron, Riva, Audio2Face-3D. Before a reviewer tests
  the product, edit the portal record so it claims only what serves today, or bring a GPU
  lane back.
- **The reviewer test login's copy of record was in GCP Secret Manager** (project
  `aerial-vehicle-466722-p5`), which is no longer reachable. If NVIDIA asks for the login and
  no other copy exists, reset the `nvidia-catalog-review` password again (same method as
  2026-12-09), store it where the current production env lives, and make one model with it
  on `/forge` before sending.

## After you send

1. Send date recorded in the **Sent** field at the top of this doc.
2. Correct the main product record with every field NVIDIA named, then file the second
   product record, the `<agent-3d>` digital-human embed. Copy is ready in
   [nvidia-apps-catalog-listing.md](./nvidia-apps-catalog-listing.md) under "Second product
   record".
3. Download and review the current kit from
   `Portal > Benefits > Co-Branded Marketing Assets` before posting.
4. Send the focused two-question reply above.
5. Route each later reply:

| Reply | Where it goes next |
|---|---|
| Catalog information or asset request | Answer same day. Everything is in [nvidia-apps-catalog-listing.md](./nvidia-apps-catalog-listing.md). |
| Showcase interest | Draft the profile against the engineering posts, not marketing copy. |
| Co-marketing kit changes | Reconcile the current badge/guidelines, then use the owner-gated copy in [marketing/nvidia-inception/social-copy.md](../marketing/nvidia-inception/social-copy.md). |
| ACE redirect | The forum post 3 draft, [nvidia-forum-browser-digital-human.md](./nvidia-forum-browser-digital-human.md), is the technical brief to send them. |
| GTC invitation or CFP dates | Record the invitation directly; keep public CFP dates in [nvidia-visibility-map.md](./nvidia-visibility-map.md) without conflating the two routes. |
| No reply to the two focused questions | Keep building public technical proof; do not restart the five-ask thread. |

## Verification log

Checked 2026-09-04 before this packet was finalized:

- Every URL in the email body returned HTTP 200, including both Developer Forums posts, the blog post, the demo, the docs pages, and the press kit.
- The Riva, Audio2Face, and NIM claims were re-read against the code they cite. A2F still targets `nvidia_ace.services.a2f_controller.v1.A2FControllerService` on `grpc.nvcf.nvidia.com:443` at 16 kHz mono, matching the wording in ask 4.
- The text-to-image lane is FLUX.1-dev, not schnell (the hosted schnell preview was retired). FLUX is not claimed in this email, so no change was needed here.
- The GPU fleet count (eight workers, twelve deployments, eleven L4, one RTX PRO 6000) is carried over from the 2026-09-02 live recount. `gcloud` credentials in the dev container had expired, so it was not re-run today. To refresh before sending: `gcloud run services list --project aerial-vehicle-466722-p5 --format="csv[no-heading](metadata.name,spec.template.spec.nodeSelector)" | grep -i accelerator`
