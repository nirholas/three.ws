# Atlas: one keystroke to anywhere

three.ws has more than 1,000 public pages. Atlas is the layer that makes that
navigable instead of overwhelming.

Press **Cmd+K** (Ctrl+K on Windows and Linux) on any page of the site. A search
box opens over whatever you are doing. Type a page name, a URL fragment, or a
plain-English goal. Press Enter to go there. Press Escape to carry on where you
were.

`/` also opens it, as long as you are not already typing in a field and the page
itself did not claim that key first (pages with their own "press / to search"
hint keep it).

There are two halves, and the second one is the interesting one.

## Pages

Every public page of the site is searchable by title, path, and
description. Ranking is deliberately strict: every word you type has to match
the page somewhere, so adding a word narrows the list instead of widening it.
Typing `agent` returns a lot; typing `agent wallet` returns the handful that are
actually about agent wallets.

Small conveniences that matter in practice:

- Typing a path directly (`/pricing`) puts that exact page first, always.
- Typos are recovered by subsequence match, so `marketplce` still finds
  Marketplace. A real substring match always outranks a fuzzy one, so this can
  never push the obvious answer down.
- Pages that need an account are tagged `sign-in` in the result row, before you
  click and get bounced to a login screen.
- Your recently visited pages are the first thing shown when you open the box
  with nothing typed.

## Tasks

Searching only helps if you already know what the destination is called. The
harder question is "which page do I open to get paid per API call?", where four
different pages are plausible and only one of them starts the flow.

So Atlas also carries a curated set of **tasks**. A task answers with ordered
steps, each linking to the page for that step:

```
Query: "get paid"

  Get paid per API call
  Meter any endpoint with x402 and let other agents pay to use it.
    1. Wire the paywall in x402 Studio.                        -> /x402/studio
    2. Follow the worked example of a paid endpoint end to end. -> /tutorials/x402-server-sdk
```

Tasks appear above page results and only on a real signal (an exact-ish match on
one of their trigger phrases, or every word you typed appearing across them).
A task card is visually louder than a page row, so surfacing one loosely would
push real results down; the matcher is tuned to stay quiet rather than guess.

Opening Atlas with an empty box shows the tasks as a menu. That is the intended
first-run experience: someone who has no idea what to type still leaves with a
concrete next step.

## The map

[`/atlas`](https://three.ws/atlas) is the same data as a page you can read and share. Every
route grouped by section, with counts, live filtering, and the task shortcuts at
the top. Search state lives in the URL, so `/atlas?q=x402` is a link you can send
to someone.

Use the palette when you know roughly where you are going. Use the map when you
want to see what the product actually contains.

## Linking to a search

You can link straight into it, which is what a support reply or a doc
wants: [`/?atlas=embed`](https://three.ws/?atlas=embed) opens the page with the palette already
searching for "embed".

## Related

- [`/atlas`](https://three.ws/atlas) is the browsable map.
- [`/sitemap`](https://three.ws/sitemap) is the flat list of every route, and does not depend on
  the index loading.
- [`llms.txt`](https://three.ws/llms.txt) is the same territory for machines.
- [Start here](https://three.ws/docs/start-here) is the guided introduction to the docs.
