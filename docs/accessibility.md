# Accessibility

three.ws targets WCAG 2.2 Level AA across the core journeys and holds its wallet and payment surfaces to the Web3 Accessibility Guidelines (W3AG) at levels A and AA as well. This page records what we meet and how each claim is tested.

three.ws partially conforms today. The public statement at [three.ws/accessibility](https://three.ws/accessibility) lists the known gaps and a workaround for each.

- Accessibility Conformance Report, VPAT 2.x WCAG edition: [three.ws/docs/accessibility/acr](https://three.ws/docs/accessibility/acr).
- Manual walkthroughs (keyboard, Orca, zoom, text spacing, forced colours): [three.ws/docs/accessibility/walkthroughs](https://three.ws/docs/accessibility/walkthroughs).

## What we meet

| W3AG area | What ships |
| --- | --- |
| Address presentation (1.1.1, 1.1.3) | One formatter. The shortened form (`FeMb…pump`) is drawn, the full value is announced in groups of four (`FeMb DoX7 R1Ps ...`), and the whole address is the hover title. `0x` stays its own spoken group. Marked `translate="no"`. |
| Modal focus (2.1.2) | The connect picker, the skill payment modal, the vault dialogs and the add-funds sheet share one trap: the page behind becomes `inert` (through shadow-root hosts too), Tab and Shift+Tab cycle inside, Escape closes, focus returns to the opener. |
| Status without color (1.4.1) | Payment steps carry text for their state ("Connect, completed", "Confirm, failed") and `aria-current="step"` on the live step, in addition to the check and `!` glyphs and tints. |
| Plain-language summary (3.3.2) | The payment modal states the skill, the one-time nature of the charge and the total in USDC before any signature is requested. |
| Adjustable timing (2.2.1) | No wallet or payment surface imposes a signing time limit. The only intervals are balance and status polling, which never dismiss a dialog. |
| Page language (3.1.1) | Every wallet page declares `<html lang>`. |

## How it is tested

- axe-core runs with the WCAG 2.0, 2.1 and 2.2 A and AA tags over the 18 page types in the conformance report plus the statement page itself, in dark and light themes at 1366px and 400px. Any serious or critical violation fails the check.
- Keyboard, reflow, text-spacing and forced-colours checks are scripted.
- Each fixed barrier (focus under sticky bars, skip-link targets, landmarks, invisible focusable controls) is pinned by a browser test so it cannot return.
- The wallet and payment surfaces are checked in a real browser: address presentation, the connect picker and payment modal trap (inert background, Tab cycling both ways, Escape, focus return), step state as text, the live status region, axe on the open payment modal, the absence of any signing timeout, and page language.

## Judged by a person, not by a tool

Axe cannot tell whether a transaction summary is plain, whether a screen reader pauses sensibly inside a chunked address, or whether an error message tells someone what to do next. Review these by hand with a screen reader (Orca, VoiceOver, NVDA) when a wallet flow changes. Manual testing was last done with Orca 46.1 and Chromium 145 (November 2026); see the [walkthrough notes](https://three.ws/docs/accessibility/walkthroughs).
