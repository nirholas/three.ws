# three.ws for Notion

A Notion public connection that keeps a **three.ws models** database in the
user's workspace: one row per finished Forge model, with its preview, a link to
the 3D viewer, the GLB, category, tier, visibility, size and creation date. New
models are added by a cron within about two minutes of finishing.

Unlike the plugins beside it, there is nothing to install or package here. The
connection is server-side code in this repository, and Notion's Marketplace
listing points users at it:

- Server: [api/_lib/notion.js](../../api/_lib/notion.js) (OAuth, Notion client,
  sync), [api/notion/[action].js](../../api/notion/[action].js) (routes),
  [api/cron/notion-sync.js](../../api/cron/notion-sync.js) (cron).
- Pages: [pages/notion.html](../../pages/notion.html) (`/notion`),
  [public/settings/notion/index.html](../../public/settings/notion/index.html)
  (`/settings/notion`).
- Tests: [tests/notion.test.js](../../tests/notion.test.js).
- Developer doc: [docs/notion.md](../../docs/notion.md).

This folder holds the Marketplace listing kit:

- [SUBMITTING.md](SUBMITTING.md): the owner steps (create the public
  connection with "Any workspace" scope, set `NOTION_CLIENT_ID` and
  `NOTION_CLIENT_SECRET`, deploy, submit) and the listing copy to paste.
- [assets/icon-1024.png](assets/icon-1024.png): the 1024 x 1024 logo.
