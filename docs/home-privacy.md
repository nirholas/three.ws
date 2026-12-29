# three.ws Home: what we store, for how long, and how to get rid of it

Connecting your home to three.ws hands us a key to a physical building. This page
is the complete answer to what we do with it: every piece of data three.ws Home
holds, why it exists, how long it stays, and what removes it. Nothing is left
out, and the parts we deliberately do **not** store are listed alongside the
parts we do, because those are the promises that matter most.

If you only read one thing: **we never store the display names of your devices,
and we never store their states.** What we do keep is a log of what your agent
did, and it names devices by your Home Assistant's own ids (`light.kitchen`),
which can carry the name a device was created with. There is no record of which
lights were on, or when. A log of that is a log of when you are home, and we do
not keep one.

Related reading: [three.ws Home](https://three.ws/docs/smart-home) for how the connection works,
and the [platform privacy policy](https://three.ws/legal/privacy) for everything outside this
lane.

---

## The inventory

Every durable thing this lane holds. `GET /api/home/privacy` returns the same
list, so you can read it for your own account.

| Data | Stored | Why it exists | How long | What removes it |
|---|---|---|---|---|
| The address of your home and the label you gave it | yes | To reach your Home Assistant at all | Until you delete the home | Delete the home, delete your account |
| Your Home Assistant access token, encrypted | yes | Home Assistant requires it on every connection, so we have to be able to replay it | Erased the moment you disconnect, before the row itself goes | Disconnect, delete the home, delete your account |
| What your instance turned out to be: version, entity and area **counts**, whether it exposes MCP | yes | So the connect screen and the agent can tell you what is available instead of guessing | Until the home is deleted | Delete the home, delete your account |
| **The display names of your devices and scenes** | **no** | To draw your home and understand what you ask for | **Never stored.** Read live and held in memory only while the connection is open | Nothing to delete |
| The names of your rooms | **no**, with one exception below | Same | **Not stored** as the label you see. If you draw a floorplan, the room identifier Home Assistant already derived from that name is kept as a map key | Delete the floorplan, delete the home, delete your account |
| **Whether a light is on, a door is locked, a room is warm** | **no** | To render your home live | **Never stored.** See the promise above | Nothing to delete |
| Who else you gave access to, and their role | yes | So a household or a building can share one home without sharing one login | Until the member is removed or the home is deleted | Remove the member, delete the home, delete your account |
| The email address of someone you invited | yes | To send and honour an invitation | An unaccepted invite is deleted a week after it expires or is revoked. An accepted one stays for your action-log window | Revoke the invite, delete the home, delete your account |
| Standing permissions: which specific door or alarm the agent may open without asking again | yes | You granted them, so the agent stops asking about the one thing you said yes to | Until revoked, until it expires, or until the home is deleted. Also removed when the person who granted it deletes their account | Revoke the grant, delete the home, delete your account |
| A short-lived pairing code (as a one-way digest) for a LAN-only home | yes | To introduce the add-on inside your house to your account, once | Ten minutes, single use. The record of it is deleted a day after it is used or expires | Redemption, expiry, deleting the home or your account |
| A voice satellite you set up: its name, the room you named, which agent appears on it, and the encrypted key that lets a browser in that room attach | yes | So a speaker in a room can carry your agent, and a screen on the same network can show it even when three.ws is unreachable | Until you remove the satellite | Remove the satellite, delete your account |
| A short-lived satellite setup code (as a one-way digest) | yes | To claim a satellite you are setting up, once | Until claimed or expired; expired unclaimed codes are swept daily | Claiming it, the sweep, deleting your account |
| A floorplan you drew: where each room sits and how big it is | yes | So your home renders as your home instead of a default grid, on every device you sign in from | Until you clear the floorplan or the home is deleted | Clear the floorplan, delete the home, delete your account |
| A per-account limit an administrator agreed with you, and the sentence explaining why | yes | So an operator whose numbers do not fit a published plan gets the numbers they were promised, on the record | Until removed or your account is deleted | Delete your account, or ask for the override to be removed |
| A pending request to open something, and the sentence you were shown: "Unlock the Front Door" | yes | So what a human approves and what actually runs cannot drift apart | The request is valid for seconds. The record rides your action-log window | The retention sweep, deleting the home or your account |
| Every action the agent took: what, to which devices (by Home Assistant id), whether it asked first, whether it worked | yes | So you can answer "what did my agent do in my house" without taking our word for it | **Your choice. 90 days by default** | The retention sweep, deleting the home or your account |
| **The sound of your voice** | **no** | Speech has to become words | **Never stored.** Discarded within the turn that produced it | Nothing to delete |
| **What you said, as text** | in the conversation only | The agent has to know what you asked for | Not stored by this lane. It lives in the conversation and goes with it | Clear the conversation |

### The one place a device name is written down

The confirmation record holds the sentence you are shown before you approve
something physical: *"Unlock the Front Door"*. It has to name the thing, because
approving "unlock entity 4f2a" is not approving anything. That sentence is
generated on our servers from the entities the safety gate actually resolved, it
is never model output, and it is the only persisted string in this lane that
carries a friendly name as you typed it. It is bounded by your action-log window
for exactly that reason.

Two other things we store are derived from a name. The action log holds the
device ids described above. A saved floorplan holds the area ids Home Assistant
itself makes from a room's name when the room is created, only so the floorplan
can say which room each rectangle belongs to. The
value under each key is four numbers (position and footprint) and nothing else,
so a floorplan records the shape of your home and never what is in it or what
state it is in.

### Why entity state is not stored, restated

The room graph and every entity's state are a live projection of a live
WebSocket. They are stale the moment a light changes, so a database copy would
always be out of date. The main reason is the one above: an occupancy record of a household is not a thing
we want to be holding, for anyone, for any length of time.

---

## Retention of the action log, and the decision behind it

The action log is the hard one. It is the audit trail an operator needs, and
read the other way round it is a behavioural record of a household: when someone
came home, which rooms they lit, what time the bedroom light went off. Those are
the same rows.

**The default is 90 days.** Long enough to answer "what happened last month",
short enough that the trail never becomes a history of someone's life. Keeping it
forever would make an audit feature into a surveillance archive; keeping it for a
day would make the audit useless.

**It is yours to change.** You can shorten it to a single day. You can lengthen
it, up to ten years, if you operate a building whose obligations are longer than
ours. Lengthening past the 90-day default requires a written reason, because "why does this building keep two
years of occupancy data" is a question somebody will eventually be asked and the
answer should already be on the record.

Shortening it never requires a reason. Keeping less of somebody's data is not the
decision that has to be justified.

Your plan also sets a ceiling on how long the log may be kept, and that ceiling
is one-way: it can refuse a request to keep more, and it never shortens what is
already kept. Retroactively truncating an audit trail because a plan changed
would destroy somebody's evidence, and the log's integrity is not a paid feature
on any tier. A request over the ceiling comes back as `retention_over_plan` with
the limit, which is a different answer from "tell us why" so nobody retypes a
justification that was never the problem.

Changing the window applies **immediately**, not at the next sweep. Setting it to
one day deletes everything older than a day before the request returns.

```bash
# Keep two weeks
curl -X PATCH https://three.ws/api/home/privacy \
  -H 'content-type: application/json' -H "x-csrf-token: $CSRF" --cookie "$COOKIE" \
  -d '{"homeId":"<your home id>","retentionDays":14}'

# A building operator keeping a year
curl -X PATCH https://three.ws/api/home/privacy \
  -H 'content-type: application/json' -H "x-csrf-token: $CSRF" --cookie "$COOKIE" \
  -d '{"homeId":"<home id>","retentionDays":365,"reason":"Building operator: incident records are kept for one year."}'
```

### The sweep

The purge runs every day and checks each log row against its own home's setting.
The same pass clears old confirmation records, which follow the home's own log
window, and expired unclaimed satellite pairing codes.

---

## Seeing it, exporting it, deleting it

One endpoint, `/api/home/privacy`, signed in.

| Call | What it does |
|---|---|
| `GET /api/home/privacy` | The inventory above, plus a live count of what we hold about you right now, plus your current retention setting |
| `GET /api/home/privacy?export=1` | All of it, as a JSON download |
| `PATCH /api/home/privacy` | `{ homeId, retentionDays, reason? }` |
| `DELETE /api/home/privacy` | `{ scope: "home", homeId }` or `{ scope: "all" }` |

The export contains every row of the inventory: `homes_you_own`, `members`,
`invites`, `grants`, `action_log`, `confirmations`, `relay_pairings`,
`satellites`, `satellite_codes`, `plan_override`, `layouts`, and `memberships`
(homes somebody else owns that you belong to). It deliberately does
**not** contain your access token in any form. A key to your front door does not
belong in a file that lands in a downloads folder. The export carries the token's
fingerprint instead, which proves which token is stored without being usable.

### Disconnect is not deletion, on purpose

Disconnecting a home erases the credential and keeps the record, so you can still
answer "what did my agent do in my house last Tuesday" about a house you have
since unplugged. That is the right default, and it is not deletion. `DELETE` with
`scope: "home"` is the other verb: the row and everything pointing at it are
gone, and there is nothing left to read.

### Deleting an account

[Deleting your three.ws account](./authentication.md#deleting-the-account) is a separate call.
The Home lane has its own complete deletion:
`DELETE /api/home/privacy` with `scope: "all"`. Calling it twice is the same as
calling it once.

It also removes three things that live outside your own homes:

- **Memberships and grants on homes you do not own.** Deleting your account
  removes your access to other people's houses, not just your own.
- **Your identity inside another household's action log.** The household keeps its
  own history; the pointer to you is scrubbed.
- **Invitations addressed to your email**, which live on somebody else's home.

---

## What reaches our logs

Application logs go to a different system, with a different retention, read by
different people. A home detail that leaks there has the longest tail of any leak
in three.ws Home, so the rule is strict:

- **No entity name, area name, scene name, base URL or token in any log line.**
- **Ids, never names.**
- **Error messages shown to you may name an entity**, because they have to be
  useful. Error messages sent to logs and alerts must not.
- The action log's free-form detail is checked for secrets before it is written,
  so a token that slips in is stored as `[redacted]`.

---

## What you are told, and when

Policy pages are not disclosure. The moment somebody is actually deciding whether
to trust us with their building is the moment they are looking at the connect
button, so the text is there, in front of them.

**On the connect screen**, next to the token field:

> A Home Assistant long-lived access token is a key to your building. Anyone
> holding it can turn on your lights and can also unlock your doors, open your
> garage and disarm your alarm.
>
> We encrypt it before it touches disk and we never show it again, not even to
> you. Deleting the home erases it.
>
> We store the address of your home, the name you give it, and a count of how
> many entities and areas it has. When your agent does something we record which
> devices it touched, by your Home Assistant's own id for them (light.kitchen).
> We never store their display names, and we never store their states: no record
> of which lights were on, or when.
>
> We keep a log of every action the agent takes in your home, so you can check
> it. It is yours: you choose how long it lives, ninety days by default, and you
> can delete it at any time.
>
> The agent asks you first, every time, before anything unlocks, opens or
> disarms. Locking up and closing never asks.

**At the voice opt-in**, before the microphone is ever enabled:

> The wake word is detected on this device. Nothing leaves it until you say the
> wake word or press the button.
>
> After that, the audio of your request is sent to be turned into text, and the
> text is sent to the agent so it can act. Both happen over an encrypted
> connection.
>
> We never store the audio. It is discarded as soon as it has been turned into
> words.
>
> The text of what you said lives in this conversation and goes when the
> conversation does. It is not added to your home's records.
>
> What the agent then does in your home is written to your action log, the same
> as any other action.

Both are served by `GET /api/home/privacy` under `disclosures`.
