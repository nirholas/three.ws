# The live 3D home

`/smart-home/<home id>` is a live 3D model of your house, driven by your own
Home Assistant. Every room is lit the way the real room is lit, every door and
lock is drawn in the state it is really in, and your agent stands in it.

It is also, deliberately, a house you can operate: click anything, act on it,
and the physical-action gate asks before it opens anything. The same page in its
2D view does all of that without a GPU.

**Related:** [three.ws Home](https://three.ws/docs/smart-home) (why any of this exists),
[connecting a house](tutorials/connect-your-home.md),
[households and roles](home-households.md).

---

## Getting there

| URL | What it is |
|---|---|
| `/smart-home` | your connected homes, and the form that adds one |
| `/smart-home/<id>` | this page: the live house |
| `/smart-home/<id>/settings` | that home's grants, action log and disconnect |
| `/home/<id>` | the same live house, at a shorter address |

You need a connected home first. [The tutorial](tutorials/connect-your-home.md)
takes about three minutes.

## What you are looking at

Home Assistant does not store any geometry. It stores four flat registries:
floors, areas, devices and entities. Everything spatial on this page is derived
from those.

| What the house says | What the scene draws |
|---|---|
| a floor, with a level | a slab; floors stack in level order, 4.6 m apart |
| an area | a room on that slab, packed in a grid, ordered by name |
| the room's lights (how many on, mean brightness, mean colour) | that room's actual light: colour, intensity, and genuinely dark when they are all off |
| the room's temperature | a readable value on the room's label, and a warm or cool tint on its thermostat |
| the room's locks, covers and door sensors | the outline around the room: green when it is buttoned up, amber the moment something is unlocked or open |
| a light, lock, cover, climate, media player, fan, camera, vacuum, switch or alarm | an object placed on the ceiling, a wall or the floor, in that room |
| a numeric sensor | a line in the room's readout, not an object |
| `unavailable` | the object, drawn as a ghost of itself with a marker. Never omitted. |

### Why a room does not draw everything in it

A room with sixty entities is not sixty objects. What a person cares about is
ranked: lights, locks, covers, climate, alarms, media, fans, cameras, then
everything else. The room draws up to six ceiling objects, ten wall objects and
six floor objects, cutting from the bottom of that ranking, and reports the rest
as "N more devices in this room". Sensors never become objects at all; they
become numbers.

### A house where nothing is in a room

Very common, and it is a designed state rather than an empty screen. Every
unfiled entity goes into one room called "Everything", with the same lighting,
climate and security rollups a real room gets, and the page offers a link
straight to Home Assistant's own Areas screen. The house is fully usable before
anyone has filed a thing.

### Whose body stands in the house

Yours. The figure in the scene is your own agent, wearing the same avatar
[/play](https://three.ws/play) and the [voice satellite](home-satellite.md) show. Switch agents in another tab and the
body in the house changes with it, without a reload.

It is resolved after the first frame rather than before it, so the house never
waits on that round trip, and three ordinary situations end at the platform's
default body instead: you have not made an agent yet, your agent has no avatar
yet, or your avatar is private, which by design publishes no model URL for any
page to read. A model that fails to load at all leaves a lit capsule standing in
the room. The house is fully usable in every one of those cases; it just loses
the face.

The body is driven by the canonical clip library, so any rig that animates
elsewhere on three.ws animates here, and one that cannot be skeleton-driven
falls back rather than freezing in a T-pose.

## Reactivity

The page holds one Server-Sent Events subscription to
`GET /api/home/<id>/stream`. It never polls.

Nothing pops. Every visual quantity (a light's intensity and colour, a cover's
openness, a lock's colour, the stale fade) is a spring toward a target, damped
framerate-independently, so a light comes up rather than snapping on.

## When the house goes away

The rule that outranks everything else on this page: **the house never empties.**

A connection that drops greys the scene, keeps every room exactly as it was, and
says how old it is ("Last seen 28 seconds ago"). A person watching their home
should see it go grey, not watch it vanish.

The status pill has four states, and the distinction between the middle two is
deliberate:

| Pill | Means |
|---|---|
| Live | the stream is delivering |
| Stale | the house dropped and the platform is retrying. Nothing for you to do but read the age. |
| Disconnected | nobody is retrying: the token stopped working, or this browser's stream is gone. This is the state with a button. |
| Connecting | opening |

A house that is unplugged sends no goodbye, so the socket looks open until TCP
gives up. The bridge therefore pings the house every ten seconds with a five
second deadline, so a dead house is noticed within 15 seconds. When it comes
back, the page goes live again on its own.

### A home you disconnect stops the screens that are showing it

Disconnecting a home is the one drop that is not temporary, and it has to reach
every screen already showing that house. The moment you press Disconnect, on any
device, every open stream is handed a final frame before it closes:

```
event: status {"status":"revoked","stale":true,
               "detail":"This home was disconnected. Reconnect it to see it live again."}
```

The page shows the house it last saw, greyed and dated, with the Disconnected
pill, that sentence, and the Reconnect button. It does not try the stream again:
the record is gone, so a retry would come back as a bare failure and replace the
explanation with "we lost the connection", which is a different and less useful
thing to tell someone.

## Acting on the house

Click any object, or any row in the 2D view, and the panel offers what that
device can actually do. Reads are free. Writes that open the house stop and ask.

A guarded action answers `409` with the resolved entity, and the page renders
the question **on the thing it would move**, not in a toast in a corner:

> **OPENS YOUR HOME**
> unlock Front Door?
> "unlock" on lock.front_door cannot be safely undone remotely.
> [Yes, do it] [Cancel]  ☐ Do not ask again for Front Door

Ticking that box writes a standing allowance for that one entity, through
`POST /api/home/<id>/grants`. It is per entity and per direction, never per
domain: letting the agent open the office door has nothing to do with the front
door.

Locking up, closing a cover and arming an alarm never ask.

## The 2D house

Not a consolation prize. It renders the same scene model with real rows and real
buttons, it can read and operate the whole house, and it is the accessibility
path, the old-device path and the "WebGL is blocked by policy" path.

You reach it three ways:

1. The **2D** button in the top bar, or `?view=2d`. The choice is remembered.
   An explicit `?view=` outranks that memory: `?view=3d`, `?view=2d` and
   `?view=plan` all open the view they name, whatever this browser used last,
   which is what makes a shared link and a wall display's pinned address land
   where they say they will. Following such a link does not change the
   preference this browser chose for itself.
2. **Automatically**, when the browser has no WebGL at all. The page says so
   rather than showing a black canvas.
3. **Automatically**, when this device measurably cannot hold 18 frames a second
   after six seconds of trying. It says what it measured. If you asked for the
   3D view explicitly, it tells you the number and leaves your choice alone.

## Performance

Updates are diffed by entity id, so a burst of a hundred entity changes touches
a hundred numbers and rebuilds nothing. The frame rate is governed: 60 focused,
30 in a background tab, 30 under the site-wide power-saver switch.

## Keyboard and screen readers

The room rail is a list of real buttons, in floor order. Every action is a
button with an accessible name that includes the device and its room ("Turn off
Kitchen Lights in Kitchen"). The confirmation is an `alertdialog` that takes
focus, answers Escape, and is dismissed by Cancel. Every state change the person
did not cause is announced through one polite live region: a light that changed,
a stream that dropped, a device that stopped answering, a frame rate that forced
the 2D view.

## Motion, the screen, and the notch

**Reduced motion.** `prefers-reduced-motion: reduce` turns every transition in
the scene off without freezing it. The house is a live readout, so the values
keep updating; they stop travelling to their new state. The camera
also stops coasting after a drag. The preference is watched, not read once: turning it on
in the OS takes effect without a reload.

**The screen stays awake, and only here.** A kitchen tablet showing the house is
the surface this page was built for, and a display that blanks every thirty
seconds is not a display. `/home/:id` takes a [Screen Wake
Lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)
while it is visible. None of the other home pages do: they are read-and-leave
surfaces. The lock is released the moment the document is hidden and re-taken
when it comes back, so a phone is never held awake by a tab nobody is looking
at. Absent API, or a refusal on low battery, changes nothing about the scene and
is never surfaced.

**Right-to-left and the notch.** The stylesheet is direction-agnostic: the rail
and inspector dividers, list indents and notice accents are logical properties,
so an Arabic or Hebrew locale mirrors the whole layout from `dir` alone. The
page opts into `viewport-fit=cover` so the house can fill a notched phone edge
to edge, which means the bar, rail and inspector carry `env(safe-area-inset-*)`
padding through `max()`: full bleed on a notched device, ordinary padding
everywhere the inset is zero.
