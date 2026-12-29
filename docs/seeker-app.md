# three.ws on Solana Seeker

three.ws ships as a native Android app for the Solana Seeker (and Saga) through the Solana dApp Store. It is a Trusted Web Activity: the signed APK (`ws.three.app`) opens `https://three.ws/seeker` full-screen in Chrome's rendering engine with no browser chrome, and every wallet interaction is routed to the phone's Seed Vault through Mobile Wallet Adapter. This page covers what the app adds around that shell.

Install it from the dApp Store on a Seeker or Saga. Everything described below also runs on the web at [/seeker](https://three.ws/seeker).

## What the app does differently from the website

| Surface | On Seeker |
|---|---|
| Home screen | [/seeker](https://three.ws/seeker): one-tap Seed Vault sign-in, Create / Explore grid, your agents, Seeker verification |
| Sign-in | A single Seed Vault sheet (Sign-In With Solana at authorize time) instead of connect-then-sign. The session survives Android killing the app; a revoked session is dropped cleanly |
| Share sheet | Share a photo from any app to three.ws: it opens the selfie flow with the photo attached. Share a `.glb`: it opens the upload flow |
| Offline | A branded offline screen that reloads itself when the network returns, instead of Chrome's error page |
| Home-screen shortcuts | Long-press the icon: Create, Discover, My agents |
| Icon | A maskable icon with the glyph inside Android's safe zone, so circle and squircle launchers never crop it |
| Seeker verification | Prove Seeker ownership by holding the soulbound Seeker Genesis Token; owners get a "Seeker verified" badge on every agent they own |
| Deep links | Any `https://three.ws/...` link opens inside the app once Digital Asset Links verify the release key |

## Seeker verification

The Seeker Genesis Token is a soulbound Token-2022 asset that Solana Mobile mints once per device into the primary Seed Vault account. three.ws reads it (never moves it):

1. Sign in on [/seeker](https://three.ws/seeker) with Seed Vault. That links the wallet to your account through SIWS.
2. Tap **Check my wallet**. The server looks up the token accounts of the linked Solana wallets, then checks each mint's authority, metadata pointer, and token-group membership against the Genesis Token group. No transaction, no signature.
3. On success every agent you own shows a **Seeker verified** pill in its trust row on `/agents/:id`.

API: `GET /api/seeker/status` and `POST /api/seeker/verify`, documented in [api-reference.md](./api-reference.md#seeker-verification). Verification fails closed: an RPC error is a 502, never a false positive.

## Sharing into three.ws

The web manifest declares a `share_target` at `POST /create/share`. The service worker intercepts that POST, parks the files in the Cache API, and redirects:

- an image goes to `/create/selfie?shared=1`, where the page picks it up as the frontal selfie (a second and third image fill the optional side angles);
- a `.glb` goes to `/create?shared=glb`, where the upload flow validates and stages it;
- anything else goes to `/create?shared=1`.

The handoff is one-shot and expires after ten minutes, so a stale share can never resurface. On the Seeker the APK registers the same target with Android, so three.ws appears in the system share sheet for photos and `model/gltf-binary` files.

## The home screen widget

Version 1.1 adds **Agent glance**, an Android app widget: your agent's avatar, its name, and how
many moves it made today, refreshed by the system about every 30 minutes without opening the app,
with a tap that opens the agent inside the app. Link the phone from [three.ws/glance](https://three.ws/glance)
(one tap, signed in), then add the widget from the launcher's picker. It keeps the last card it
downloaded when the phone is offline and can be revoked from the same page. Everything about it,
including every state it can be in and how it authenticates, is in
[native-widgets.md](native-widgets.md#android).

## The same card everywhere else

Windows 11 gets it through the installed PWA's manifest, and macOS and iOS through one WidgetKit
extension over the same endpoint and the same kind of widget token. Those sources live in
[apple/](../apple/README.md) and the product documentation for all four surfaces is
[native-widgets.md](native-widgets.md).
