# Region block

three.ws refuses every request from Cuba, Iran, North Korea, Syria, and the Crimea (Sevastopol included), Donetsk and Luhansk regions of Ukraine: pages, sign-up, the API, x402 paid endpoints and websockets. The answer is HTTP `451`, a short page for browsers and `region_not_supported` as JSON for everything else. It is never cached.

Real-money features also refuse Russia and Belarus, which the terms exclude as well.

| Piece | File |
| --- | --- |
| Who is blocked, and reading the location | [api/_lib/sanctioned-region.js](../../api/_lib/sanctioned-region.js) |
| The block itself, HTTP and websockets | [server/region-gate.mjs](../../server/region-gate.mjs) |
| Wider list for real-money features | [api/_lib/sanctioned-countries.js](../../api/_lib/sanctioned-countries.js) |
| Tests | [tests/region-block.test.js](../../tests/region-block.test.js) |

## Cloudflare settings it needs

The server cannot do all of this alone. In the Cloudflare dashboard for `three.ws`:

1. **Rules > Settings > Managed Transforms: turn on "Add visitor location headers".** It sends `cf-region` and `cf-region-code`. Without them the server cannot tell Crimea, Donetsk and Luhansk from the rest of Ukraine, and logs `[region-gate] a request from Ukraine carried no region` once per start.
2. **Security > WAF > Custom rules: add a Block rule** with this expression:

   ```
   ip.src.country in {"CU" "IR" "KP" "SY"}
   ```

   It also covers what the server never sees: files Cloudflare answers from its cache, and other services on `three.ws` subdomains.

## Limits

- **Donetsk and Luhansk are blocked as whole regions.** Address data has no boundary for the occupied parts, so visitors in the parts Ukraine controls are refused too.
- **An unknown location is served**, Tor included. A VPN in an allowed country also gets through; no address check can prevent that.
- Services outside the `three.ws` zone, such as `*.workers.dev`, are not covered.
- The block stops new requests. It does not find or close accounts that already exist.

## Check it after a deploy

From inside the server, where no edge overwrites the header:

```bash
sudo docker exec app node -e "for (const h of [{'cf-ipcountry':'IR'},{'cf-ipcountry':'UA','cf-region-code':'43'},{'cf-ipcountry':'US'}]) fetch('http://127.0.0.1:8080/api/version',{headers:h}).then(r=>console.log(JSON.stringify(h),r.status))"
```

Expect `451`, `451`, `200`.
