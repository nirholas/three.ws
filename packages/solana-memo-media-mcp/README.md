# @three-ws/solana-memo-media-mcp

`@three-ws/solana-memo-media-mcp` is a read-only MCP server for Node.js that lets an AI assistant fetch a Solana transaction and see the images embedded in its SPL Memo instructions, without any key or wallet.

Read and display image data URIs embedded in Solana SPL Memo instructions. Instead of copying a `data:image/...;base64,...` memo payload into a browser converter, give an AI assistant the transaction signature and receive the validated image inline.

This is a keyless, read-only stdio MCP server. It never signs, sends, uploads, caches, or modifies chain data.

## Install

```bash
claude mcp add solana-memo-media -- npx -y @three-ws/solana-memo-media-mcp
```

For Cursor, Claude Desktop, or another stdio MCP client:

```json
{
  "mcpServers": {
    "solana-memo-media": {
      "command": "npx",
      "args": ["-y", "@three-ws/solana-memo-media-mcp"]
    }
  }
}
```

Requires Node.js 22.20+ (or 24.5+), the range this package declares in `engines`.

## Tools

| Tool | Purpose |
| --- | --- |
| `extract_solana_memo_media` | Fetch one legacy, v0, or v1 transaction and return every supported image in its top-level and inner Memo instructions, with signer, slot, and version. |
| `find_solana_memo_media` | Scan up to 1,000 recent signatures for an address (pageable with `before`). Only signatures whose memo summary holds a data URI are fetched, so a scan costs a handful of RPC calls. |
| `decode_solana_memo_data_uri` | Decode one already-copied data URI locally. No network call. |
| `read_inscription` | Rebuild and verify a multi-part inscription (`first/1`, `firsts/1`, spl404) from any one of its transaction signatures. Images inline; SVG, HTML and text as inert text. |
| `get_solana_memo_media_status` | Show the local policy, recognized memo programs, and RPC failover hosts. No network call. |

Recognized memo programs: SPL Memo v1 (`Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo`), SPL Memo v2 (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`), and the newer program carried by version 1 transactions (`Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH`).

## Example

Ask an MCP client: "Show any image embedded in Solana transaction `<signature>`." It calls `extract_solana_memo_media` with:

```json
{ "signature": "<base58 Solana transaction signature>" }
```

The response is a JSON record plus one MCP `image` content block per asset. The record carries the signature, fee payer, slot, transaction version, and for each asset its MIME type, byte length, SHA-256, and dimensions. The raw data URI is intentionally not echoed into text output.

Use it from your own code:

```js
import { decodeDataUri } from '@three-ws/solana-memo-media-mcp/src/lib/media.js';

const media = decodeDataUri('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lwV8YQAAAABJRU5ErkJggg==');
console.log(media.mimeType, media.byteLength, media.dimensions, media.sha256);
```

Full guide: [docs/mcp-solana-memo-media.md](https://github.com/nirholas/three.ws/blob/main/docs/mcp-solana-memo-media.md).

## Safety and provenance

An SPL Memo is arbitrary signed text. A data URI is only a convention inside that text, not a Solana media standard and not an endorsement by a wallet, explorer, or this package.

- Only `image/png`, `image/jpeg`, `image/webp`, and `image/gif` are accepted.
- SVG and all executable or document media are rejected.
- Decoded content is capped at 262,144 bytes.
- The declared MIME type must match PNG, JPEG, WebP, or GIF file signatures before an image is returned.
- The server reports a SHA-256 digest so callers can preserve an exact reference.
- Verify the transaction signer, program, and surrounding transaction context independently before trusting what an image means.

## RPC configuration

The server tries `SOLANA_RPC_URLS`, then `SOLANA_RPC_URL`, then public Solana mainnet endpoints. You do not need a key for normal use.

| Variable | Required | Meaning |
| --- | --- | --- |
| `SOLANA_RPC_URLS` | no | Comma-separated ordered JSON-RPC failover endpoints. |
| `SOLANA_RPC_URL` | no | One primary JSON-RPC endpoint. |

## FAQ

### How do I show an image that is stored in a Solana transaction memo?

Add the server with `claude mcp add solana-memo-media -- npx -y @three-ws/solana-memo-media-mcp`, then ask your assistant to show the image in a transaction signature. It calls `extract_solana_memo_media`, which reads every top-level and inner SPL Memo instruction and returns each valid image as an inline MCP image block. The text part of the result carries the signer, slot, MIME type, byte length, SHA-256 and dimensions.

### Does it need an API key, a wallet or an account?

No. The server is keyless and read-only: it never signs, sends or stores anything. It reads chain data through public Solana RPC endpoints by default, and you can set `SOLANA_RPC_URLS` (comma-separated, ordered) or `SOLANA_RPC_URL` to use your own.

### Which image types and sizes are accepted?

Only PNG, JPEG, WebP and GIF data URIs, up to 262,144 decoded bytes, and the declared MIME type must match the file signature of the bytes. SVG and any executable or document type are rejected and reported in the `rejected` list instead of being returned. Use `get_solana_memo_media_status` to print the live policy.

### How do I find memo images when I only have a wallet address?

Call `find_solana_memo_media` with the address. It scans up to 1,000 recent signatures per call (100 by default), fetches only the transactions whose memo summary contains a data URI, and returns a `next_before` signature you can pass back as `before` to page further. Passing a memo program id as the address watches every memo written to that program.

### What is the difference between `extract_solana_memo_media` and `read_inscription`?

`extract_solana_memo_media` handles one transaction whose memo holds a single image data URI. `read_inscription` rebuilds a file or message that was split across several memo transactions in one of the multi-part formats listed in the Tools table, then checks the declared hash. It accepts any one signature of the set and finds the sibling parts through the signer's recent history, and it returns bytes only when the structure checks pass.

### Does an image appearing in a memo prove who made it?

No. A memo is arbitrary signed text and a data URI is only a convention inside it. The server proves that the bytes appeared in the named transaction and reports the fee payer and a SHA-256, so verify the signer and context yourself before trusting what the image means.

### Why do I get `transaction_not_found`?

None of the configured RPC endpoints returned that transaction. Check that the signature is a confirmed mainnet transaction, then retry, or point `SOLANA_RPC_URLS` at an endpoint with full history, since public endpoints may not serve old transactions.

## Development

```bash
npm test --prefix packages/solana-memo-media-mcp
npx -y @modelcontextprotocol/inspector node packages/solana-memo-media-mcp/src/index.js
```

License: Apache-2.0.
