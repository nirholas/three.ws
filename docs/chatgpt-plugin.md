# The three.ws plugin for the OpenAI directory

The plugin answers questions about public crypto wallets, payments, markets and 3D objects, and shows the answer with a 3D robot guide inside the conversation. It is view-only and needs no account.

| Part | Where |
|---|---|
| Package that gets uploaded | [`chatgpt-plugin/three-ws/`](../chatgpt-plugin/three-ws) |
| Server | `https://three.ws/api/mcp-plugin`, in [`api/mcp-plugin.js`](../api/mcp-plugin.js) and [`api/_mcp-plugin/`](../api/_mcp-plugin) |
| Public page | [three.ws/plugin](https://three.ws/plugin), in [`public/plugin.html`](../public/plugin.html) |
| Checks and ZIP | [`scripts/build-chatgpt-plugin.mjs`](../scripts/build-chatgpt-plugin.mjs) |
| Reviewer simulation | [`scripts/chatgpt-plugin-preflight.mjs`](../scripts/chatgpt-plugin-preflight.mjs) |
| Tests | [`tests/mcp-plugin.test.js`](../tests/mcp-plugin.test.js) |

`/api/mcp-chatgpt` is a different server. It makes 3D models for a signed-in account, and [three.ws/chatgpt](https://three.ws/chatgpt) tells people how to add it themselves. It is not what we submit.

`/api/mcp-3d-library` is a third server, for the Claude directory ([claude-directory.md](claude-directory.md)). It serves only the eight 3D, guide and sign language tools below, and it shares this plugin's code: the tools in [`studio-tools.js`](../api/_mcp-plugin/studio-tools.js), the views in `widgets.js` and the protocol handling in [`server.js`](../api/_mcp-plugin/server.js). A change to any of those files changes both servers, so run `npm run library:preflight` as well after deploying one.

## What is in it

31 tools, all read-only:

- **Wallets and payments:** `view_wallet`, `resolve_wallet_name`, `check_payment`
- **Tokens:** `get_token`, `check_token_safety`, `get_token_holders`
- **Markets:** `get_market_overview`, `list_top_coins`, `find_coin`, `get_coin`, `get_price_history`, `get_trending_coins`, `list_coin_categories`, `list_exchanges`, `list_futures_markets`, `get_ethereum_gas`, `get_crypto_news`
- **DeFi:** `list_defi_protocols`, `list_defi_yields`, `list_blockchains`, `list_stablecoins`, `get_exchange_volume`, `get_protocol_fees`
- **3D:** `search_3d_models`, `view_3d_model`, `get_3d_model_code`, `inspect_3d_model`, `check_3d_print`
- **Guide and sign language:** `speak_as_guide`, `show_sign_language`, `list_signs`

Seven tools show the robot guide. It is drawn in code in [`widgets.js`](../api/_mcp-plugin/widgets.js), so we own it and it loads no avatar file.

## When a data source fails

| Needed | First | Then |
|---|---|---|
| Who holds a `.sol` name | Solana network | The name service's resolver, `sdk-proxy.sns.id` |
| An address's main `.sol` name | Solana network | The name service's index, `sns-api.bonfida.com` |
| What a Solana wallet holds | Solana network | Jupiter's wallet index, which allows five requests in ten seconds, then the last saved copy |
| Token prices | Jupiter | DefiLlama |

A holding "worth" more than the whole of a small market (under $250,000) is counted as having no reliable price. One last trade can otherwise add hundreds of thousands of dollars that nobody could sell for.

## What is left out, and why

| Left out | Reason |
|---|---|
| Sending money, swaps, trading, token launches | OpenAI bans "execution of money transfers, crypto transfers, or investment trades" |
| Paid tools, credits, plans | Plugins may sell physical goods only |
| Vanity address maker | It returns a private key, and plugins may not handle secrets |
| pump.fun launch feeds, Oracle picks | Reads as speculation, and launch names are unfiltered |
| Prediction markets | Treated as gambling. `suitable()` in [`kit.js`](../api/_mcp-plugin/kit.js) also removes betting venues from market lists |
| Wallet linkage and funding traces | They can tie an address to a person |
| Catalog characters | They are Adobe Mixamo files, which may not be redistributed |
| Site avatars | The files carry a Ready Player Me copyright |
| Wikipedia, GitHub, FDA and similar lookups | OpenAI does not approve unofficial connectors to other services |

Waiting for a later version:

- **Making new 3D models:** needs an engine that finishes reliably inside 60 seconds or hands back a job the view can collect.
- **Your own agents, avatars and memory:** needs sign-in, and a demo account for reviewers with no email code or second factor.

## Why earlier submissions were rejected

Three submissions of the 3D Studio were rejected in September 2026. The portal gave no reasons, so these are our findings:

1. Test cases ran longer than ChatGPT's 60-second limit.
2. Icon slots were empty and long fields were cut mid-sentence.
3. `check_job` said it was read-only but saved a file.
4. One view embedded another page.

Two more problems appeared later and would have caused a fourth rejection: making a model began to need an account while the listing still said "no account", and the sign-in asked for wallet permissions. The new plugin avoids all six, and the build fails if any of them returns.

## Submit it

1. Run `npm run plugin:check`. Fix everything it lists.
2. Deploy the server.
3. Run `npm run plugin:preflight`. It calls every live tool three times, as a reviewer would. Continue only when it ends with "Ready".
4. Run `npm run plugin:build` to write the ZIP to `chatgpt-plugin/dist/`.
5. In the [plugin portal](https://platform.openai.com/plugins), choose **Upload new or existing plugin**, pick the three.ws identity and upload the ZIP. Resolve every warning.
6. Open **MCPs** and choose **Connect**. If the portal shows a new domain token, put it in `public/.well-known/openai-apps-challenge` and deploy first. The earlier submissions are not live, so replacing their token is safe.
7. Open **Issues**. Fix any finding in code, deploy, and choose **Rescan**.
8. Run the five positive and three negative prompts in ChatGPT on the web and on a phone.
9. Record those eight prompts in one video and enter its link as the demo recording.
10. Submit. Do not change or redeploy the plugin's tools while it is in review.

### If the portal asks why each safety label is set

Every tool is read-only, so two answers are the same everywhere. Each text fits the portal's 200-character limit.

| Label | Tools | Text |
|---|---|---|
| Read only: true | All 31 | Only looks up or calculates a result and returns it. It does not create, change, send or delete anything, and it starts no job. |
| Destructive: false | All 31 | Nothing is written, so there is nothing to overwrite, cancel or delete. Calling it again has no further effect. |
| Open world: true | Every tool not listed in the next row | Reads live public data from outside our own systems, such as a blockchain network, a market data provider or a public link the user gives. |
| Open world: false | `speak_as_guide`, `search_3d_models`, `view_3d_model`, `get_3d_model_code`, `show_sign_language`, `list_signs` | Works only with our own fixed library or with the text supplied. It does not reach any outside service. |

## Change it after approval

OpenAI checks the live server every day. A new tool appears once it passes the automated checks, and a tool that is held does not affect the rest. So add features one group at a time:

1. Add the tool, its tests and its row in this page.
2. Run `npm run plugin:check`. The lock file stops a change that would break people on the published version. Never remove a tool or an input, and never make an input required.
3. Deploy, run the preflight, and choose **Rescan** in the portal.
4. Once it is live, run `node scripts/build-chatgpt-plugin.mjs --update-lock` and commit the lock.

Changes to the listing, skills or icons need a new version number and a new upload.

## Privacy

The server records each tool's name, speed and whether it failed. It does not record what was asked, any address, or any code for the person. The rate limit keeps the assistant's anonymous code in memory for about a minute. The [privacy policy](https://three.ws/legal/privacy#plugin) says the same; change both together.
