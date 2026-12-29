# Households: members, roles and per-member scopes

A house has more than one person in it. Households let several people use one connected home, each
with their own account and their own role, instead of sharing one login.

This guide covers the five roles, what each one may do, how a scoped member sees a narrowed house,
how invitations work, and what happens to somebody's access when they leave.

Related: [Connect your home](./tutorials/connect-your-home.md) and [Home
privacy](./home-privacy.md).

---

## The rule everything else hangs off

**A guest can never confirm a guarded action.**

Home Assistant's published description of its own `intent__HassTurnOff` tool reads: *"Turns
off/closes a device or entity. For locks, this performs an 'unlock' action."* An agent told to turn
something off really does open the front door, and nothing in the tool name says so.

So "turn the lights off" and "open the building" are the same call with different targets, and the
only thing separating them is who is allowed to say yes. A house sitter should be able to turn the
lights on. A house sitter should not be able to authorise unlocking the front door. That distinction
is enforced on the server.

## The five roles

| Role | Read state | Ungated actions | Confirm a guarded action | Grant standing allowances | Edit layout | Invite | Manage connection | Disconnect |
|---|---|---|---|---|---|---|---|---|
| `owner` | whole house | yes | yes | yes | yes | yes | yes | yes |
| `admin` | whole house | yes | yes | yes | yes | yes | yes | no |
| `member` | whole house | yes | yes | no | yes | no | no | no |
| `guest` | scoped | scoped | **no** | no | no | no | no | no |
| `viewer` | scoped | no | no | no | no | no | no | no |

Read it as the product decision it is:

- **`owner`** connected the house. Exactly one per home. Ownership is never assignable and never
  invitable.
- **`admin`** runs the household and cannot take the house off the platform. An admin may add a
  peer admin and may not remove one; only the owner can. You can hire, you cannot fire your equals.
- **`member`** lives here. Acts, confirms, arranges the layout. Cannot hand out access and cannot
  leave a standing allowance behind, because a permanent yes to unlocking something should come
  from the person who owns the risk.
- **`guest`** is visiting. Scoped, and never a confirmation.
- **`viewer`** is a wall display or a monitoring seat. Scoped, and reads only.

There are no custom roles.

## Capabilities

Every route needs one capability. They are `read`, `act`, `confirm`, `grant`, `layout`, `invite`,
`manage`, `disconnect`.

A request answers in one of two ways when it is refused:

| Code | Status | Meaning |
|---|---|---|
| `home_not_found` | 404 | not a member, or no such home, or the home was revoked |
| `role_forbidden` | 403 | a member, but this role may not do this |

**404 and never 403 for a non-member.** A stranger must not be able to learn that a home id is
real, so "you are not in this household" and "that home does not exist" are the same answer. A
member who lacks a capability gets 403 naming their role, because a guest refused an unlock
deserves to be told it is their role and not a broken door.

## Entity scope

`guest` and `viewer` carry an allowlist of areas and entities:

```json
{ "mode": "allow", "areas": ["kitchen"], "entities": ["light.hall_lamp"] }
```

`{"mode":"all"}` is the whole house, and it is what every non-scoped role gets. Promoting a guest to
a member sets their scope to `{"mode":"all"}`.

There is no domain form (`"all locks"`): a user who let the agent open the office door has not let
it open the front door.

### Scope is enforced on the server

The house is narrowed before it is sent to a scoped member:

1. **Rooms the member was not given are removed, not marked.**
2. **In a room reached through a single entity grant, the room's rollups are recomputed.** The
   unfiltered hall reports two lights with one on; a guest who was given one lamp sees one light
   with none on.
3. **Floors with no visible room are removed**, because the floor list is the shape of the building.

For actions rather than reads, every device a request resolves to is checked against the scope, so
an area name or a device id is expanded to the entities it touches first.

A scoped member may call only these domains: `light`, `switch`, `fan`, `cover`, `lock`, `climate`,
`media_player`, `vacuum`, `humidifier`, `water_heater`, `valve`, `siren`, `input_boolean` and
`alarm_control_panel`. Scenes, scripts, automations and notifications are refused, because they can
reach devices outside the scope. A call that names no entity ("every light") is refused too.
A `floor_id` is never allowed, an `area_id` must be an area the scope names, and a `device_id` must
resolve to at least one entity.

Each refusal is a 403 and is written to the home log. The reason is `out_of_scope` for a device
outside the scope, `service_not_scopable` for a domain not on the list above, and `no_named_entity`
for a call that names nothing.

## What each route needs

| Route | Capability |
|---|---|
| `GET /api/home` | membership list (every home this account is in, each with its role) |
| `GET /api/home/:id` | `read` |
| `DELETE /api/home/:id` | `disconnect` |
| `GET /api/home/:id/stream` | `read` |
| `GET /api/home/:id/log`, `/macros` | `read` (the log is session-only, and a scoped member sees only actions on devices inside their scope, without who confirmed them or why) |
| `POST /api/home/:id/call`, `/activate` | `act`, plus `confirm` when the body carries `confirmed: true` |
| `POST /api/home/:id/confirm` | `confirm` |
| `GET /api/home/:id/grants` | `read` |
| `POST`, `DELETE /api/home/:id/grants` | `grant`, from a signed-in session only (a grant is a standing yes, so a bearer token is refused) |
| `/api/home/pair` on an existing home | `manage` |
| `GET /api/home/:id/members` | `read` |
| `POST`, `PATCH`, `DELETE /api/home/:id/members` | `invite` |

## Invitations

An invite is an email address plus a link: single use, expiring (7 days by default), and bound to
one home and one role.

- **The link is shown once**, in the `invite_url` of the creating response, and in the email that
  response also sends. The server keeps only a hash of it.
- **The `emailed` flag says whether the mail was sent.** If it was not, the row is already written and
  the link in the response still works.
- **Single use.** Two people opening the same link at the same moment cannot both become members.
- **Accepting requires an account, and this endpoint does not create one.** An unauthenticated POST
  answers 401 with the invite intact, so a client can send the visitor through `/register` and
  bring them back to the same link.
- **A re-invite to the same address replaces the outstanding one** rather than stacking a second
  working key.
- **An account that is already in the household keeps the role it has.** An invite is a way in, not
  a way to be quietly demoted (or promoted) by a stale link. Use the roster `PATCH` to change
  somebody's role.
- **Ownership is never invitable.**

## Using it

The household lives on each home's card at [/smart-home](https://three.ws/smart-home), under **Who
can reach this home**. It is collapsed until you open it.

What it shows, in order: your own role and what it means, then everybody else with the same
sentence under each of them, then any invitation still waiting, then the invite form if your role
can send one. Every control comes from the server's answer, not from a rule the browser applies:
the roster response carries your role, the roles you may hand out, and a per-member flag for
whether you may administer that person, so a button that would be refused is never drawn.

A member with no roster authority still sees the household.

When the role being invited is `guest` or `viewer`, the form offers **How much of the house they
get**: the whole house, or only rooms you tick. The room list comes from the house's own graph, so
you are choosing between rooms you can see rather than typing area ids nobody can verify. Individual
entity grants set through the API survive an edit made in the UI. The same picker sits on a scoped
member's row behind **What they can see**, and it sends only `scope`, so changing what somebody can
see is never silently a change to what they can do.

Sending an invitation mails it. The email names the role and, for a guest, states in the body that
they will never be able to approve unlocking a door, so somebody forwarding an invitation can see
they are handing over a guest seat and not the house. The link is shown in the UI either way. There
is no way to see the link again afterwards, because the server keeps only a hash.

The link opens [/smart-home/join](https://three.ws/smart-home/join). That page inspects the
invitation without spending it, so it can say which home, which role, what that role will let the
holder do and what it will never let them do, all before anyone is asked to identify themselves. A
visitor with no account is sent through the existing register flow with `next` pointing back at the
same invitation, so they land on it again rather than on a dashboard wondering what happened to the
email they clicked. Nothing is accepted on page load.

Its four dead ends are four different screens. "This expired", "somebody already used this", "this
was withdrawn" and "this link is not valid" each say what to do next.

## Removing somebody

Removing a member deletes their membership **and every standing allowance they authorised**,
together. A standing allowance is a permanent yes to unlocking one specific thing, recorded against
the account that said it, so it must not outlive the person.

```
before                                   after
lock.office_door   granted by Sam        lock.front_door   granted by the owner
cover.garage       granted by Sam
lock.front_door    granted by the owner
```

## The API

| Method | Path | Capability | What it does |
|---|---|---|---|
| `GET` | `/api/home/:id/members` | `read` | the roster, the outstanding invitations, and the matrix |
| `POST` | `/api/home/:id/members` | `invite` | invite an email address to a role and scope |
| `PATCH` | `/api/home/:id/members` | `invite` | change a member's role or scope |
| `DELETE` | `/api/home/:id/members` | `invite` | remove a member (`user_id`) or withdraw an invitation (`invite_id`) |
| `GET` | `/api/home/invites/:token` | none | what this link is for, without spending it |
| `POST` | `/api/home/invites/:token` | account | redeem it and join the household |

Reading the roster is a plain `read` capability on purpose: you should be able to see who else holds
keys to the house you are in.

Creating an invite:

```bash
curl -X POST https://three.ws/api/home/$HOME_ID/members \
  -H "X-CSRF-Token: $CSRF" -H 'Content-Type: application/json' \
  --cookie "__Host-sid=$SESSION" \
  -d '{"email":"sitter@example.com","role":"guest",
       "scope":{"mode":"allow","areas":["kitchen"],"entities":["light.hall_lamp"]}}'
```

```json
{
  "invite": { "id": "...", "email": "sitter@example.com", "role": "guest",
              "scope": { "mode": "allow", "areas": ["kitchen"], "entities": ["light.hall_lamp"] },
              "expires_at": "2026-09-10T03:31:52.462Z" },
  "invite_url": "https://three.ws/smart-home/join?invite=<token>"
}
```

The refusals, in full:

| Situation | Status | Code |
|---|---|---|
| not a member of this home | 404 | `home_not_found` |
| a member, but the role lacks the capability | 403 | `role_forbidden` |
| an admin acting on the owner row | 403 | `role_forbidden` |
| an invite link that was never issued | 404 | `invite_not_found` |
| an invite already redeemed | 410 | `invite_spent` |
| an invite past its expiry | 410 | `invite_expired` |
| an invite withdrawn before use | 410 | `invite_revoked` |
| the home was disconnected | 410 | `home_revoked` |

## Attribution

The home log names the **acting member**, never the connection's owner. Two people acting in one
house produce two entries under two accounts, and a refused guarded action records the refusal with
nobody named as confirming it.

## Single sign-on

People who sign in with SAML join a household through the same invite path as everybody else, and
their role is set by a person who already administers the home. SAML groups are not mapped to roles.

Deactivating somebody at the identity provider stops them signing in, but does not remove them from
a household. Remove them from the roster as well. Deleting a three.ws account removes it from every
household it is a member of, along with every standing allowance it authorised.
