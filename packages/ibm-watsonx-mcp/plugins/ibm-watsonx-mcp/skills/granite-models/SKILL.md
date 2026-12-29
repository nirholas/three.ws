---
name: granite-models
description: Choose the right tool of the IBM watsonx MCP server for chat, text completion, embeddings, token counts or time-series forecasts with IBM Granite models.
---

# IBM Granite models

| Task | Tool |
|---|---|
| Conversation, or a prompt with instructions | `watsonx_chat` |
| Continue a piece of text | `watsonx_generate` |
| Vectors for search or grouping | `watsonx_embed` |
| Count tokens before a long prompt | `watsonx_tokenize` |
| Predict the next values of a series | `watsonx_forecast` |
| See which models are available | `watsonx_list_models` |

Leave `model` empty unless the user names one. If a call says a model does not exist, run `watsonx_list_models` and choose from that list.

The calls run on the user's own IBM Cloud account, so large jobs cost them money. Say so before you start one.
