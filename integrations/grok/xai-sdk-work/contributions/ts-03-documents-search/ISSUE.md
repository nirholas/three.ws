<!-- Title: [FEATURE] Wrap POST /v1/documents/search (Collections search), like the Python SDK's client.collections.search() -->

### Confirmation
- [x] This request concerns the TypeScript SDK rather than a new model capability or server-side API change.

### Problem

Searching a Collection directly (outside a model turn) has no method in `@grok/sdk`. The endpoint is public and
documented ([Search in collections](https://docs.grok.com/developers/rest-api-reference/collections/search)),
it is in the spec the SDK generates from (`spec/openapi.json`, `SearchRequest` / `SearchResponse`), and
`scripts/openapi-paths.mjs` lists `/v1/documents/search` under `IGNORED_PATHS` as "Not wrapped yet". The Python SDK
has had it as `client.collections.search(query, collection_ids, ...)` for a while.

Today a TypeScript user has to hand-roll the call: build the URL from `client.baseURL`, add auth, retries and
timeouts themselves, and type `SearchRequest`/`SearchResponse` by hand, or route a search through a model turn with
the `collections_search` tool, which costs tokens and returns prose instead of ranked chunks.

Typical uses: RAG pipelines that build their own prompt, a search box over a team's documents, evaluating retrieval
quality, and checking that a newly uploaded document is searchable before pointing a model at it.

### Proposed solution

A small resource on the existing transport, keeping the wire field names as the SDK does elsewhere:

```ts
// src/resources/documents.ts
import { send } from "../http.js";
import { APIProtocolError, requestIds } from "../errors.js";
import { requireRecord } from "./shared.js";
import type { components } from "../generated/types.js";
import type { HttpMeta, RequestOpts } from "../types.js";
import type { SpaceXSI } from "../client.js";

export type DocumentSearchParams = components["schemas"]["SearchRequest"];
export type DocumentSearchResponse = components["schemas"]["SearchResponse"];

export class Documents {
  constructor(private readonly client: SpaceXSI) {}

  /** Searches the given collections for chunks related to `query`, ranked by relevance. */
  async search(
    body: DocumentSearchParams,
    opts?: RequestOpts,
  ): Promise<DocumentSearchResponse & { http: HttpMeta }> {
    const result = await send(this.client, { method: "POST", path: "/documents/search", body, opts });
    const payload = requireRecord(result.payload, result.http, "Document search response");
    if (!Array.isArray(payload.matches)) {
      throw new APIProtocolError("Document search response is missing matches", {
        ...requestIds(result.http),
        body: payload,
      });
    }
    return { ...(payload as DocumentSearchResponse), http: result.http };
  }
}
```

and:
- `readonly documents: Documents` on `SpaceXSI`;
- move `/v1/documents/search` from `IGNORED_PATHS` to `KEEP_PATHS` and regenerate types;
- export `DocumentSearchParams` / `DocumentSearchResponse` from `src/index.ts`;
- `test/documents.test.ts` (request body, path, auth header, response validation, `APIProtocolError` on a body
  without `matches`) and a `documents.compile.ts` type test like the other resources;
- a README section next to Files.

`POST` search is read-only on the server, but it is a `POST`, so it would retry only 429s by default, the same as
the other POST calls. That seems right; noting it in case you'd prefer to treat it as idempotent.

Usage:

```ts
const { matches } = await client.documents.search({
  query: "What is the refund window?",
  source: { collection_ids: ["collection_..."] },
  limit: 5,
});
for (const match of matches) console.log(match.score, match.chunk_content);
```

(`source`, `retrieval_mode`, `group_by` and the match fields follow `SearchRequest` / `SearchResponse` in the spec.)

### Alternatives and additional context

- Name it `collections.search()` to mirror Python. Python's `collections` client also manages collections through
  the Management API, which needs a separate management key; `documents.search()` matches the REST path and avoids
  implying management support. Either works.
- Collection management (create/list/upload documents) is a larger, separate request; this one is only the
  inference-key search endpoint.

I can contribute the implementation and tests if you start accepting outside PRs.
