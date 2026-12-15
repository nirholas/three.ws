# Reports and privacy requests

Anyone can ask three.ws to take something down or to do something with their personal data at [three.ws/report](https://three.ws/report). No account is needed. Every report gets a reference, a deadline, and a decision with its reason.

## What can be reported

| Kind | What we ask for | Finished within |
|---|---|---|
| Child safety | A link | 24 hours |
| Intimate image shared without consent, real or AI-made | Link, name as signature, email, a statement that there was no consent | 48 hours, with identical copies we can find |
| Illegal content | Link, what is illegal, a statement that it is accurate | 3 days |
| Face, voice or name used without permission | Link, who it is | 3 days |
| Content Policy | Link, which rule | 7 days |
| Privacy: opt out of sale, sharing or profiling | Email | 15 days |
| Privacy: copy, delete, correct, complain | Email | 30 days |

Copyright notices go to dmca@three.ws, because the law lists what they must contain ([Terms, section 5a](/legal/tos#dmca)). A 3D model page also has its own "Request removal" button. Signed-in people can download or delete everything themselves in [Settings](/settings#danger).

The deadlines sit inside the shortest legal window we know of for each kind. The laws and their sources are in [compliance/platform-laws](compliance/platform-laws/README.md).

## What we keep

The report, the links, the name and email if given, the country, and a one-way code made from the IP address. Not the IP address itself. Alerts to the operator carry only the kind, the reference and the deadline. Closed reports are deleted after 24 months.

## API

```bash
curl -X POST https://three.ws/api/report \
  -H 'content-type: application/json' \
  -d '{"kind":"rules","urls":["https://three.ws/m/MODEL_ID"],"details":"Scam: asks for seed phrases.","contact":"you@example.com"}'
```

`201` returns `{ "ok": true, "ref": "XXXX-XXXX-XXXX-XXXX", "due_at": "..." }`. A field that is missing or wrong returns `400` with `field` and a sentence that says what to fix.

| Field | Values |
|---|---|
| `kind` | `intimate_image`, `child_safety`, `illegal`, `likeness`, `rules`, `privacy` |
| `request` | For `privacy`: `access`, `delete`, `correct`, `opt_out`, `complaint` |
| `urls` | Up to 20 links, as a list or one per line |
| `details`, `contact`, `signed_name` | Text |
| `on_behalf`, `good_faith` | `true` or `false` |

`GET /api/report?ref=XXXX-XXXX-XXXX-XXXX` returns the status and the decision. It never returns a name, an address, a link or what was written. The limit is 6 reports an hour per connection.

## Handling reports (operators)

The queue is worked from a terminal on the server. There is no admin page, so there is nothing on the public site that can read or close a report.

```bash
sudo docker exec -it app node scripts/safety-reports.mjs              # open, most urgent first
sudo docker exec -it app node scripts/safety-reports.mjs show <ref>
sudo docker exec -it app node scripts/safety-reports.mjs close <ref> --did "The model and its copies were deleted."
sudo docker exec -it app node scripts/safety-reports.mjs close <ref> --declined "The page does not show the image described."
```

Closing a report emails the reporter the reason, word for word. It does not remove anything, so act first:

- **Intimate image:** take it down, look for identical copies, then close. For a 3D model, `scripts/forge-takedown.mjs` also removes derived copies. Do not ask for proof beyond the form.
- **Child safety:** do not delete, download or forward it. Make it private and follow the child safety steps in [ops/content-safety.md](ops/content-safety.md), because the evidence must be kept for the legal report.
- **Illegal content, likeness, rules:** decide, and tell the person who posted it what was removed, which rule it broke and how to contest it.
- **Privacy:** check that the data belongs to the person asking, for example by a reply from the account's email address. Never ask for proof for an opt-out. What a deletion covers is in [account-deletion.md](account-deletion.md).

The operator is alerted when a report arrives, and again from 12 hours before its deadline until it is closed. The second alert needs the `content-safety-sweep` job, which [deploy/oracle/privacy-crons.sh](../deploy/oracle/README.md) schedules.

Code: [api/report.js](../api/report.js), [api/_lib/safety-reports.js](../api/_lib/safety-reports.js), [scripts/safety-reports.mjs](../scripts/safety-reports.mjs). Tests: `tests/safety-reports-db.test.js`.
