# Compliance audits: what to run, and when

Four commands check the promises three.ws makes to visitors. The laws behind them are in [platform-laws/README.md](platform-laws/README.md).

| Command | Proves | Run it |
|---|---|---|
| `npm run audit:privacy` | In a real browser: nothing tracks before a choice, after "Reject", or while Global Privacy Control is on, even if the visitor accepted earlier | After every deploy, and before any new analytics, ad or embed |
| `npm run laws:watch` | What regulators published lately on privacy, AI, minors, content, payments and accessibility, and which of their feeds went quiet | Every month |
| `npm run reports` | Which public reports and privacy requests are open, and how long is left. See [docs/reporting.md](../reporting.md) | When an alert arrives, and every week |
| `sudo bash /opt/three-ws/privacy-crons.sh` | The clean-up jobs that delete expired data are scheduled on the server. Without `--install` it only prints what it would do | After a server move |

## audit:privacy

```bash
npm run audit:privacy                                   # production, the main pages
npm run audit:privacy -- --base http://localhost:3000 --pages /,/forge
```

It first accepts analytics and expects to see it start. If it does not start, the page is reported as "not proven" instead of passing. Our analytics runs through our own `/ingest` path, so a checker that only looks for other companies' hosts would miss it; this one does not. Every tracking request is counted and blocked, so a run adds nothing to the analytics.

It does not see what our servers do with a request. When you add a server-side integration that sends personal data to another company, check `Sec-GPC` in the handler.

Needs Chromium: `npx playwright install chromium`.

## laws:watch

```bash
npm run laws:watch -- --days 30
```

Feeds and topics are in [data/law-feeds.json](../../data/law-feeds.json): CalPrivacy, the California Attorney General, the European Data Protection Board, the EU Official Journal, legislation.gov.uk, W3C accessibility, and rules from eight US agencies in the Federal Register. It exits 1 when a feed fails or has nothing new for 60 days.

It finds news. It does not decide what applies: compare the list with the platform laws reference, update that file and its status date, and ask a lawyer about anything that touches money, tokens, minors or health data.

## Other checks in this repository

Accessibility (`npm run audit:a11y` and [docs/accessibility.md](../accessibility.md)), security headers (`npm run audit:security-headers`), script policy (`npm run audit:csp`), dependencies (`npm run audit:deps`), secrets (`npm run check:secrets`).
