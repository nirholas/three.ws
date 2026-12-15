# Give your AI a body: the announcement video

A 45-second video that introduces three.ws. One AI agent steps out of a chat box, gets a body, goes to work on a website and then turns up everywhere else.

**Status, 2026-12-15:** script and first stills done, waiting for approval. Nothing is animated yet.

**The message:** your AI is stuck in a chat box. Give it a body.
**For:** people building AI agents.
**What viewers should do next:** make a character at three.ws.

## Script

| # | Time | Picture | Words on screen | Sound |
| --- | --- | --- | --- | --- |
| 1 | 0-6 s | An empty chat box. Someone types "Can you show me how it works?" A robot climbs out of the box and waves | Your AI is stuck in a chat box. | Typing, then a thump as it lands. Music starts |
| 2 | 6-14 s | A description is typed, and the robot's body changes to match it | Describe it. | One soft note for each change |
| 3 | 14-25 s | Two lines of code go into a plant shop's website. The robot drops onto the page, greets a customer and points to the right plant | Put it on your website. | Keys, then the full beat |
| 4 | 25-30 s | The robot walks through the three.ws city | Or anywhere else. | Footsteps on the beat |
| 5 | 30-34 s | It keeps walking, now across a farm field. The camera pulls back, and the robot is standing in that field through a phone | Even right here. | Birds and wind |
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

- [ ] The two-line embed shows this robot without its head and arms. The three human characters we tested load correctly.
- [ ] Generate the scene 2 character on three.ws. It needs a signed-in account.
- [ ] Recount the pages on the day of the final render.

## Credits

Robot by [Tomás Laulhé](https://www.patreon.com/quaternius), changed by [Don McCurdy](https://donmccurdy.com/), CC0. Plants and 360-degree photos from [Poly Haven](https://polyhaven.com), CC0. City map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), which the published video must credit.

The scenes are three.js, in [src/film/scenes.js](src/film/scenes.js). To render them again, put the Poly Haven files listed in that file and the robot model under `src/film/`, run `osm.py`, `cap.mjs` and `wall.mjs` to collect the rest, start `srv.mjs`, then run `node still.mjs chat`.
