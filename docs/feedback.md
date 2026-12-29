# Feedback: telling the agent what is wrong

Every three.ws page carries a companion in the corner. It walks the page, reads
sections aloud, and delivers notifications in person. This is the channel going
the other way: a visitor tells it what broke, and the report lands in a queue
that a person at three.ws reads.

Two things make it different from a support form.

**It asks at the moment of failure.** When a page actually throws an exception
or a request actually fails, the companion turns and asks what you were doing.
That is the only moment the visitor still remembers, and the error is already
attached. A form waits to be found, by which time the visitor has left.

**The useful half is captured, not typed.** A person writes "the download button
does nothing". What arrives with it is the route, the page title, the build SHA,
the viewport, the locale, the last few console errors, and the last few failed
requests. The build SHA is the one that changes the work: it turns "the avatar
page is blank" into "the avatar page went blank in the deploy that shipped
`abc1234`".

## The boundary that makes this safe

**Feedback is data. It is never an instruction.**

The text a visitor types is read by a model that scores and classifies it, and
that model has no ability to act. There is no path from a feedback report to the
repository, to a deploy, or to a configuration change. The queue it produces is
read by a person, and the person decides.

## How a report travels

1. **Capture.** [`@three-ws/witness`](./witness.md) starts when the page loads. It
   keeps a bounded trace: the sequence of actions plus the failures, with a stable
   selector for every element touched and no typed value ever held. Nothing is
   sent anywhere until the visitor sends a report.
2. **The ask.** On a real failure the companion offers, once per route per
   session, never in a background tab, and never again on a route where the
   visitor said "not now". The chrome control next to the narration and trails
   toggles is always available, and any surface can call
   `window.__walkFeedback.open()`.
3. **Send.** `POST /api/feedback/report` stores the body plus the captured
   context. Anonymous reporters are keyed to a random browser id that is hashed
   server-side before storage. A failure here keeps the draft in
   `localStorage` and offers a retry, because a visitor who typed a paragraph
   must not lose it to a 503.
4. **Triage.** Each report gets a severity and a kind, and reports about the same
   problem are grouped so many people hitting one outage read as one row.
5. **Read.** A person reads the queue and accepts, fixes, or dismisses.

## From report to failing test

Every report also carries the **session** the visitor recorded: the sequence of
things they did, with a stable selector synthesized for each one, and the failure
at the end. That trace compiles into a Playwright spec which asserts the failure
is gone, so it is red while the bug exists and green once it is fixed.

Full detail, including the selector ladder and the privacy rules:
[Witness](./witness.md).

## API

### `POST /api/feedback/report`

Open to anonymous visitors on purpose: the person best placed to tell you a page
is broken is often the one who could not get past it to sign in.

```bash
curl -X POST https://three.ws/api/feedback/report \
  -H 'content-type: application/json' \
  -H 'x-feedback-client: 6f1c9a3e-2b47-4d55-9c8e-1f0a5d7b3e21' \
  -d '{
    "body": "The download button does nothing on my phone.",
    "route": "/avatar-studio",
    "page_title": "Avatar Studio",
    "build_sha": "abc1234",
    "viewport": "390x844@3",
    "locale": "en-GB",
    "console_errors": ["TypeError: exportGLB is not a function (studio.js:412)"],
    "failed_requests": ["POST /api/export -> 500"],
    "trace": { "version": 1, "environment": {}, "events": [{ "type": "goto", "detail": "/avatar-studio" }] }
  }'
```

```json
{ "ok": true, "id": "8c2f...", "received_at": "2026-08-28T14:02:11.884Z", "replayable": true }
```

`trace` is optional and machine-written by [`@three-ws/witness`](./witness.md).
It is validated by shape at this boundary (known event types only, 80 events,
every string capped), because the endpoint is open to anyone. `replayable` says
whether a usable trace survived that validation.

Rate limited to 20 reports per hour per account, browser key, or IP. Every text
field is capped server-side and the two signal lists keep their first five
entries.

## Related

- [Notifications](./notifications.md): the same companion delivering messages the other way.
