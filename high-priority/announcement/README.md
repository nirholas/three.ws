# Give your AI a body: the announcement video

A 45-second video that introduces three.ws. One AI agent steps out of a chat box, gets a body, goes to work on a website and then turns up everywhere else.

**Status, 2026-12-15:** first full cut done, with sound. It is a draft for feedback, not the final video.

[![Watch the first cut](stills/poster.jpg)](https://github.com/nirholas/three.ws/raw/04eb8bfb8aa03cf91b209e66b9e7d5d05f637bed/high-priority/announcement/give-your-ai-a-body-cut1.mp4)

**[Watch the first cut](https://github.com/nirholas/three.ws/raw/04eb8bfb8aa03cf91b209e66b9e7d5d05f637bed/high-priority/announcement/give-your-ai-a-body-cut1.mp4)** (45 seconds, 1920x1080)

**The message:** your AI is stuck in a chat box. Give it a body.
**For:** people building AI agents.
**What viewers should do next:** make a character at three.ws.

## Script

| # | Time | Picture | Words on screen | Sound |
| --- | --- | --- | --- | --- |
| 1 | 0-6 s | An empty chat box. Someone types "Can you show me how it works?" A robot climbs out of the box and waves | Your AI is stuck in a chat box. Give it a body. | Typing, then a thump as it lands. Music starts |
| 2 | 6-14 s | A description is typed, and the robot's body changes to match it | Describe it. | One soft note for each change |
| 3 | 14-24 s | Two lines of code go into a plant shop's website. The robot drops onto the page, greets a customer and points to the right plant | Put it on your website. | Keys, then the full beat |
| 4 | 24-29 s | The robot walks through the three.ws city | Or anywhere else. | Footsteps on the beat |
| 5 | 29-34 s | It keeps walking, now across a farm field. The camera pulls back, and the robot is standing in that field through a phone | Even right here. | Birds and wind |
| 6 | 34-40 s | A wall of three.ws pages lights up around it | 1,190 pages to explore. | The music opens up |
| 7 | 40-45 s | Thumbs up, logo | Give your AI a body. | One final chord |

The robot never leaves the screen after it arrives. There is no voice-over, so it works with the sound off.

## Stills

| | |
| --- | --- |
| ![The robot climbing out of a chat box](stills/1-chat.jpg) | ![The robot with a white shell and blue eyes next to the description that asked for it](stills/2-create.jpg) |
| ![The robot greeting a customer on a plant shop website](stills/3-shop.jpg) | ![The robot walking through a city](stills/4-city.jpg) |
| ![The robot standing in a field, seen through a phone](stills/5-phone.jpg) | ![The robot looking up at a wall of three.ws pages](stills/6-wall.jpg) |
| ![The robot giving a thumbs up beside the words Give your AI a body](stills/7-end.jpg) | |

## What is real in these stills

- **Real:** the chat box and description box are captures of the live site, the city is drawn by the code behind [three.ws/city](https://three.ws/city), and the wall uses 49 live page captures.
- **Staged:** the plant shop is made up. The phone scene is our robot over a 360-degree photo.
- **Before filming:** scene 2 must use a character that really came from that description, scene 3 must use the real embed, and scene 5 must be checked against what a phone shows.

## To fix before filming

- [ ] Scene 2 must show something every visitor can do. The describe-a-character page asked our test account for a paid provider key, so either that changes or the scene shows a tool that works for everyone.
- [ ] Record scene 3 with the real embed. It loads our robot, but plays several of its moves at once. An earlier note here said the robot lost its head and arms. That happened once and did not repeat in two more tests.
- [ ] Listen to the music properly. It was made in code and nobody has judged it by ear yet.
- [ ] Make a vertical version for phones.
- [ ] Recount the pages on the day of the final render.

## Credits

Robot by [Tomás Laulhé](https://www.patreon.com/quaternius), changed by [Don McCurdy](https://donmccurdy.com/), CC0. Plants and 360-degree photos from [Poly Haven](https://polyhaven.com), CC0. City map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), which the published video must credit.

The scenes are three.js, in [src/film/scenes.js](src/film/scenes.js). To render them again, put the Poly Haven files listed in that file and the robot model under `src/film/`, run `osm.py`, `cap.mjs` and `wall.mjs` to collect the rest, start `srv.mjs`, then run `node still.mjs chat` for a still or `node shoot.mjs chat 6 24 out/chat` for moving frames. [src/score.py](src/score.py) makes the soundtrack.
