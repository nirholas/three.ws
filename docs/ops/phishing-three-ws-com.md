# Incident record: phishing copy of three.ws at three-ws[.]com

**Status:** open, partly blocked. By 16:49 UTC on 2026-12-16 Cloudflare was showing a "Suspected Phishing" warning on the addresses we reported on both hosts. The block is per path: other paths, such as `/login` and `/claim`, still loaded the copy at 16:56 UTC. A follow-up asking Cloudflare to block both hosts completely was sent the same day. The domain is not suspended.

The domain is written as `three-ws[.]com` here so nobody clicks it. Never open it in a browser that has a wallet installed.

## Summary

`three-ws[.]com` is a saved copy of the three.ws homepage with a Solana wallet drainer added. It is not ours. The owner found it on 2026-12-16, and it was still up at 15:50 UTC that day. Nothing found so far suggests three.ws itself was breached: the copy needs only the public homepage.

## What we found

- **Copied page.** The second line of its HTML reads `saved from url=(0017)https://three.ws/`. Every path that was tried returned the same copy, including `/login` and `/dashboard`.
- **Drainer.** The page loads its own `/loader.js`, which three.ws does not have. Its settings include `spoofPrompt: true`, and one comment describes the "amount of tokens victim should see on prompt".
- **Trigger.** The script runs from two buttons, "Connect Wallet" and "Claim $three". They open an obfuscated page at `/frame`.
- **Second address.** The script also names `node-endpoint.pages[.]dev`, a Cloudflare Pages project serving a similarly obfuscated page.
- **Visitor tracking.** The script tries to send each visitor's IP address, country, browser and referrer to a server on Fly.io. That hostname did not resolve when checked.
- **Registration.** Registered on 2026-06-04 through NiceNIC (IANA ID 3765). It uses Cloudflare nameservers, and its responses look like Cloudflare Pages.
- **Blocklists.** Google Safe Browsing and the Phantom and MetaMask lists did not include it on 2026-12-16.

## Losses

Between 2026-05-13 and 2026-06-20, 22 wallets appear to have been emptied into the wallet named in the script, losing about 183 SOL in total. This is inferred from the transfer pattern. The same wallet may serve other sites, so we cannot say how many of those people came through this copy.

## Reports

| Sent to | Date | Status |
|---|---|---|
| Cloudflare, `three-ws[.]com` | 2026-12-16 | Warning page on `/`, `/loader.js` and `/frame` by 16:49 UTC. Other paths still load. |
| Cloudflare, `node-endpoint.pages[.]dev` | 2026-12-16 | Warning page on `/` by 16:44 UTC. Other paths still load. |
| Cloudflare, follow-up for both hosts | 2026-12-16 | Received. Asks for a full block, not only the listed paths. |
| NiceNIC, the registrar (abuse@nicenic.net) | 2026-12-16 | Emailed, asking for the domain to be suspended. Not suspended at 16:56 UTC. |
| Google Safe Browsing | 2026-12-16 | Submitted. Not flagged yet at 16:56 UTC. |
| Microsoft | | Not sent |
| Netcraft | | Not sent |
| Phantom blocklist | 2026-12-16 | [Pull request 1905](https://github.com/phantom/blocklist/pull/1905) open. |
| Chainabuse, for the wallet | | Not sent |

The owner holds the saved pages, script, file hashes, wallet addresses and transaction signatures. They are kept out of this repository.

## Open items

1. Watch for Cloudflare to block both hosts completely. Until then unreported paths load, and the warning page has a bypass button.
2. Send the remaining reports: Microsoft, Netcraft and Chainabuse.
3. If NiceNIC does not act, file a DNS Abuse complaint with ICANN: https://www.icann.org/compliance/complaint
4. Post a warning from the official three.ws accounts.
5. Check whether both addresses still load, then update the status and table above.

The public notice is in [SECURITY.md](../../.github/SECURITY.md).
