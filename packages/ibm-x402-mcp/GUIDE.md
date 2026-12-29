# @three-ws/ibm-x402-mcp

An MCP server that sells access to IBM Granite models. You run it with your IBM Cloud account, and callers pay you USDC on Solana for each call through [x402](https://www.x402.org). It is a three.ws project, not an IBM product.

If you only want to use Granite yourself, use [`ibm-watsonx-mcp`](../ibm-watsonx-mcp/GUIDE.md).

## Tools and prices

| Tool | What it does | Price per call |
|---|---|---|
| `ibm_granite_getting_started` | Explains the server | free |
| `ibm_granite_chat` | Chat | $0.02 |
| `ibm_granite_code` | Write or explain code | $0.025 |
| `ibm_granite_embed` | Turn texts into vectors | $0.005 |
| `ibm_granite_analyze` | Pull structured facts from a document | $0.04 |
| `ibm_granite_forecast` | Predict the next values of a time series | $0.05 |

A call without payment returns the price and the payment details. The caller's client pays and sends the call again.

## Run it

```bash
export WATSONX_API_KEY=your-ibm-key
export WATSONX_PROJECT_ID=your-project-id
export MCP_SVM_PAYMENT_ADDRESS=your-solana-address
npx -y @three-ws/ibm-x402-mcp
```

Needs Node.js 22.20 or newer.

| Variable | Default |
|---|---|
| `MCP_SVM_PAYMENT_ADDRESS` | required, receives the USDC |
| `WATSONX_API_KEY` | required |
| `WATSONX_PROJECT_ID` or `WATSONX_SPACE_ID` | one is required |
| `WATSONX_URL` | `https://us-south.ml.cloud.ibm.com` |
| `X402_FACILITATOR_URL` | `https://facilitator.payai.network` |
| `X402_FEE_PAYER_SOLANA` | the three.ws fee payer |

Use a payment address whose key you hold. IBM bills you for every model call, so check the prices above against your own costs.

## License

Apache-2.0
