# @three-ws/ibm-watsonx-mcp

An MCP server that lets an assistant use IBM Granite models on watsonx.ai, with your own IBM Cloud account. It is a three.ws project, not an IBM product.

## Set up

You need an [IBM Cloud API key](https://cloud.ibm.com/iam/apikeys) and a watsonx.ai project id, found in the project under Manage, General.

```json
{
	"mcpServers": {
		"watsonx": {
			"command": "npx",
			"args": ["-y", "@three-ws/ibm-watsonx-mcp"],
			"env": {
				"WATSONX_API_KEY": "your-key",
				"WATSONX_PROJECT_ID": "your-project-id"
			}
		}
	}
}
```

Needs Node.js 22.20 or newer.

## Tools

| Tool | What it does |
|---|---|
| `watsonx_chat` | Chat with a model |
| `watsonx_generate` | Complete a text prompt |
| `watsonx_embed` | Turn texts into vectors |
| `watsonx_tokenize` | Count tokens |
| `watsonx_forecast` | Predict the next values of a time series |
| `watsonx_list_models` | List the available models |

## Settings

| Variable | Default |
|---|---|
| `WATSONX_API_KEY` | required |
| `WATSONX_PROJECT_ID` or `WATSONX_SPACE_ID` | one is required |
| `WATSONX_URL` | `https://us-south.ml.cloud.ibm.com` |
| `WATSONX_MODEL_ID` | `ibm/granite-3-8b-instruct` |
| `WATSONX_EMBED_MODEL_ID` | `ibm/granite-embedding-278m-multilingual` |
| `WATSONX_FORECAST_MODEL` | `ibm/granite-ttm-512-96-r2` |
| `WATSONX_TIMEOUT_MS` | `60000` |

IBM bills your account for the calls. Set `WATSONX_URL` to the region your project is in.

## License

Apache-2.0
