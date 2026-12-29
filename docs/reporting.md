# Reports and privacy requests

Anyone can ask three.ws to take something down or to do something with their personal data at [three.ws/report](https://three.ws/report). No account is needed. Every report gets a reference, and the reporter hears the outcome if they left an email address.

## What can be reported

| Kind | What we ask for | Time the law sets |
|---|---|---|
| Intimate image shared without consent, real or AI-made | Link, name as signature, email, a statement that there was no consent | 48 hours, with identical copies we can find |
| Privacy: opt out of sale, sharing or profiling | Email | 15 business days |
| Privacy: copy, delete, correct, complain | Email | One month |
| Child safety | A link | As soon as reasonably possible |
| Illegal content | Link, what is illegal, a statement that it is accurate | None fixed |
| Face, voice or name used without permission | Link, who it is | None fixed |
| Content Policy | Link, which rule | None |
| Withdrawal from a purchase (EEA and UK) | Name, what was bought, email | Refund within 14 days |

The last one has its own form at [three.ws/withdraw](https://three.ws/withdraw). Its confirmation email repeats what the buyer wrote; the emails for every other kind do not.

Copyright notices go to dmca@three.ws, because the law lists what they must contain ([Terms, section 5a](https://three.ws/legal/tos#dmca)). A 3D model page also has its own "Request removal" button. Signed-in people can download or delete everything themselves in [Settings](https://three.ws/settings#danger).

We promise a time only where the law sets one.

## What we keep

The report, the links, the name and email if given, the country, and a one-way code made from the IP address. Not the IP address itself. Closed reports are deleted after 24 months.

## API

```bash
curl -X POST https://three.ws/api/report \
  -H 'content-type: application/json' \
  -d '{"kind":"rules","urls":["https://three.ws/m/MODEL_ID"],"details":"Scam: asks for seed phrases.","contact":"you@example.com"}'
```

`201` returns `{ "ok": true, "ref": "XXXX-XXXX-XXXX-XXXX", "due_at": "..." }`. `due_at` is set only for an intimate image. A field that is missing or wrong returns `400` with `field` and a sentence that says what to fix.

| Field | Values |
|---|---|
| `kind` | `intimate_image`, `child_safety`, `illegal`, `likeness`, `rules`, `privacy`, `withdrawal` |
| `request` | For `privacy`: `access`, `delete`, `correct`, `opt_out`, `complaint` |
| `urls` | Up to 20 links, as a list or one per line |
| `details`, `contact`, `signed_name` | Text |
| `on_behalf`, `good_faith` | `true` or `false` |

`GET /api/report?ref=XXXX-XXXX-XXXX-XXXX` returns the status and the decision. It never returns a name, an address, a link or what was written. The limit is 6 reports an hour per connection.

