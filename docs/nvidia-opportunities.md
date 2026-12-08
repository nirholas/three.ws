# NVIDIA opportunities tracker

Open and past NVIDIA contests, hackathons, challenges, calls for submissions and
startup slots that three.ws could enter, each with its dates and the source it
was read from. The watch cron ([runbook](./ops/nvidia-opportunity-watch.md))
pages ops once per new opportunity and links here; this page is where the
decision to enter, and what came of it, is recorded.

Last checked: 2026-12-08, against the live sources below.

## How to use it

1. An alert titled `NVIDIA opportunity: <title>` arrives in the ops channel.
2. Open the link and read the rules: eligibility, deadline, what entering costs.
3. Add a row under **Open** with the dates, the source link and the decision
   (entering, or skipping and why). Entering is the owner's call; registering
   for or submitting to anything is never done by an agent.
4. When the window closes, move the row under **Past** with the outcome.

## Open

| Opportunity | Kind | Dates | What it offers | Status | Source |
|---|---|---|---|---|---|
| GTC 2027, San Jose | conference | 2027-03-15 to 2027-03-18 | The next GTC. Its startup page carries the Inception startup and VC pitches; on 2026-12-08 that page still described GTC 2026 | Registration not open on 2026-12-08. The watch alerts when the GTC startup or call-for-submissions page changes | [nvidia.com/gtc](https://www.nvidia.com/gtc/), [GTC startups](https://www.nvidia.com/gtc/startups) |

## Past

| Opportunity | Kind | Dates | What it offered, and what winners got | Did we enter | Source |
|---|---|---|---|---|---|
| GTC Washington, D.C. Inception Startup Pavilion and Startup Pitch Session | startup pitch, pavilion | 2026-12-01 to 2026-12-03 | Inception startups pitched on stage; the Inception info desk ran through all Expo Hall hours | No | [GTC DC startups](https://www.nvidia.com/gtc/dc/startups/) |
| GTC 2027 Poster Call for Submissions | call for submissions | portal 2026-09-29, deadline 2026-11-10 5 p.m. PT | A poster at the GTC 2027 Poster Reception (March 14 to 18, 2027); notifications from mid-December 2026. Promotional or business-case posters are not considered | No | [GTC call for submissions](https://www.nvidia.com/gtc/call-for-submissions/) |
| NVIDIA Video to Data (V2D) Challenge | challenge | announced 2026-09-23, leaderboard frozen 2026-11-04 | $54K prize pool across tracks (DGX Spark, GPU credits); three winners per track announced at the CoRL 2026 tutorial, top teams invited to present | No | [forum](https://forums.developer.nvidia.com/t/nvidia-video-to-data-v2d-challenge-turn-videos-into-robot-skills/384031), [challenge page](https://nvidia-isaac.github.io/video_to_data/v2d_challenge/) |
| GTC Berlin Golden Ticket Developer Contest | contest | announced 2026-08-27, closed 2026-09-10 | A full in-person GTC Berlin pass with keynote seating and swag | No | [forum](https://forums.developer.nvidia.com/t/nvidia-gtc-berlin-golden-ticket-developer-contest/381506) |
| Physical AI Sprint Hackathon at Actuate 26 | hackathon | 2026-08-17 (Actuate 26 ran 2026-08-18 to 08-19, San Francisco) | An in-person one-day robotics hackathon run by NVIDIA before the conference | No | [forum](https://forums.developer.nvidia.com/t/nvidia-at-actuate-26-physical-ai-robotics-and-autonomous-systems/379576) |
| NVIDIA Cosmos Cookoff | contest | 2026-01-29 to 2026-03-05 (first announced to close 2026-02-26) | More than 1,600 participants. The three winning teams presented on an NVIDIA livestream on 2026-04-16 and were written up in a LinkedIn article by NVIDIA's Ming-Yu Liu | No | [announcement](https://forums.developer.nvidia.com/t/the-nvidia-cosmos-cookoff-is-here/358995), [winners](https://forums.developer.nvidia.com/t/the-results-are-in-meet-the-nvidia-cosmos-cookoff-winners-see-them-live-on-april-16/366130) |
| Project G-Assist Plug-In Hackathon ("Plug and Play") | hackathon | 2025, closed 2025-07-16 (extended to 2025-07-20); winners picked 2025-08-20 | First place a GeForce RTX 5090 laptop, second an RTX 5080 GPU, third an RTX 5070 GPU; the top three were featured on NVIDIA's social media channels | No | [NVIDIA blog](https://blogs.nvidia.com/blog/rtx-ai-garage-g-assist-hackathon-plug-in/) |

The Cosmos Cookoff and the G-Assist hackathon are the reason the watch exists:
both promised in advance to feature their winners on NVIDIA's own channels, and
both opened and closed without anyone here seeing them. The other four past rows
are what the watch found in the live feeds on its first run on 2026-12-08 (it
correctly did not alert on any of them, since each had closed or gone stale).

## Related

- [Watch runbook](./ops/nvidia-opportunity-watch.md): sources, rules, state, alerts, and how to run it by hand
- [NVIDIA visibility map](./nvidia-visibility-map.md): every NVIDIA surface where three.ws can be seen, ranked
- [NVIDIA showcases and co-marketing research](./nvidia-showcase-research.md): why contests are the surface that promises to feature winners
- [NVIDIA Inception membership](./nvidia-inception.md): what membership is and is not
