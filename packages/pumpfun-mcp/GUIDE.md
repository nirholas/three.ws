# @three-ws/pumpfun-mcp

A free MCP server for reading pump.fun and Solana data. It needs no API key and never signs a transaction.

## Install

```bash
claude mcp add pumpfun -- npx -y @three-ws/pumpfun-mcp
```

Or in any MCP client:

```json
{ "mcpServers": { "pumpfun": { "command": "npx", "args": ["-y", "@three-ws/pumpfun-mcp"] } } }
```

Needs Node.js 22.20 or newer.

## Tools

| Group | Tools |
|---|---|
| Find coins | `search_tokens`, `get_new_tokens`, `get_trending_tokens`, `get_graduated_tokens`, `get_king_of_the_hill` |
| One coin | `get_token_details`, `get_bonding_curve`, `get_token_trades`, `get_token_holders`, `pumpfun_token_3d` |
| Creators and fees | `get_creator_profile`, `pumpfun_list_claims`, `pumpfun_watch_claims`, `pumpfun_first_claims` |
| Trades | `pumpfun_watch_whales`, `pumpfun_quote_swap`, `kol_leaderboard` |
| Social | `social_cashtag_sentiment`, `social_x_post_impact` |
| Other | `sns_resolve`, `pumpfun_vanity_mint`, `pumpfun_bot_status` |

`pumpfun_vanity_mint` returns a new secret key. Save it right away and keep it out of shared chats.

Set `PUMPFUN_MCP_URL` only if you host the backend yourself. The default is `https://three.ws/api/pump-fun-mcp`.

See [`examples/`](examples/README.md) for two runnable scripts. This is market data, not financial advice.

## License

Apache-2.0
