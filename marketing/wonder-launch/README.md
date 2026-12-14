# Wonder launch kit

Paste-ready copy for announcing [/wonder](https://three.ws/wonder), the free 3D how-things-work explorer for kids aged 6 to 12. Nothing here has been posted.

## Before posting

1. Deploy: `/wonder` exists on `main` since commit 59961fb0b but is not on the live site until the next production deploy (`docs/ops/oracle-production.md`).
2. Open `https://three.ws/wonder` and `https://three.ws/wonder/rocket` on a phone and a laptop. Check that all six scenes draw, that the tour opens, that the quiz works to the end, and that Read to me speaks (it only appears where the device has an on-device voice).
3. Record the clip (see "Video" below) so the post shows the scenes moving.

## Claims we can make, and the ones we cannot

The tests in `tests/wonder.test.js` back these, so they are safe to say:

- Free, for ages 6 to 12, six scenes: rocket, volcano, heart, plant, bicycle, wind turbine.
- Read to me reads the tour and the quiz aloud using only voices that run on the device.
- Each scene has a guided tour and a three-question quiz.
- No accounts, no ads, no analytics. The page loads no tracking scripts and sends nothing about what a child does.
- Nothing on the page links off to the rest of the site.

Do not say "COPPA compliant", "kid-safe certified", "used in classrooms", or give any visitor or school numbers. None of those have been checked or measured. Do not say "no cookies": the page sets none itself, but that has not been checked for every server response.

## X post (single post with the clip)

> We built a 3D "how does it work?" explorer for kids.
>
> Open up a rocket, a volcano, a bicycle, a wind turbine, a heart or a plant. Spin it, pull it apart, follow the tour, then take the quiz. Younger kids can tap Read to me.
>
> Free, no sign-up, no ads, no tracking. Made for ages 6 to 12.
>
> three.ws/wonder

## Follow-up reply (the reason it exists)

> Every scene is built into the page, so a kid can explore without anything they do being sent anywhere. The analytics, chat and wallet features the rest of three.ws has are switched off on this page.

## Parent and teacher communities

Most parent and teacher communities ban self-promotion or allow it only in a weekly thread. Read each group's rules before posting, post once, and answer questions in the comments.

> **Free 3D "how it works" explorer for 6 to 12 year olds (no sign-up, no ads, no tracking)**
>
> I helped build this and would love feedback from people who teach or have kids this age. There are six scenes so far: a rocket, a volcano, a human heart, a plant, a bicycle and a wind turbine. Each one is a 3D cutaway you can rotate and pull apart, with a short guided tour written for kids and a three-question quiz at the end. Wrong answers light up the part to look at instead of just saying "wrong".
>
> There are no accounts, no ads and no analytics on the page. Everything runs in the browser.
>
> https://three.ws/wonder
>
> What should the next scene be?

The closing question gives commenters an easy reply, and the answers become the next scenes.

## Video

Fifteen to twenty seconds, 9:16 and 16:9, screen capture only:

1. (0 to 3 s) The scene cards on `/wonder`. Tap Rocket.
2. (3 to 9 s) The rocket explodes apart while the tour reads "Push down, go up".
3. (9 to 14 s) The quiz, first question: tap a wrong answer, the oxygen tank lights up, tap the right one.
4. (14 to 18 s) End card: "three.ws/wonder · free, no tracking, ages 6 to 12".

The repo's screencast tooling (`npm run demo:video`, `marketing/motion-studio`) needs a machine with working WebGL. The Cloud Shell used to build this kit has none, so record on a desktop browser.

## Candidate next scenes

Each scene is one file in `src/wonder/scenes/` plus a line in `src/wonder/scenes/index.js`, and the tests check every scene in that list. Candidates: toilet, eye, airplane wing, tooth, washing machine.
