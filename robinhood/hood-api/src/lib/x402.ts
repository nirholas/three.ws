import { paymentMiddleware, x402ResourceServer } from '@x402/hono'
import type { RoutesConfig } from '@x402/core/server'
import { HTTPFacilitatorClient } from '@x402/core/server'
import type { FacilitatorConfig } from '@x402/core/http'
import { ExactEvmScheme } from '@x402/evm/exact/server'
import { createFacilitatorConfig } from '@coinbase/x402'
import { env, paymentsEnabled } from './env.js'

/**
 * Per-route USD prices for paid endpoints (@x402/hono accepts `"$0.001"` style
 * strings). Kept in one place so pricing docs/OpenAPI/README can import it.
 */
export const PRICES = {
  portfolio: '$0.002',
  stockHistory: '$0.005',
  equities: '$0.01',
  firehoseToken: '$0.01', // one-time metered session grant; the session then streams free over the WS
} as const

/** CAIP-2 ids for the two supported `X402_NETWORK` values (x402 protocol v2). */
export const CAIP2_NETWORK = {
  base: 'eip155:8453',
  'base-sepolia': 'eip155:84532',
} as const

function facilitatorConfig(): FacilitatorConfig {
  if (env.x402Network === 'base' && env.cdpApiKeyId && env.cdpApiKeySecret) {
    // Base mainnet USDC settlement via the CDP facilitator (signed JWT auth per request).
    return createFacilitatorConfig(env.cdpApiKeyId, env.cdpApiKeySecret)
  }
  // base-sepolia default: the public x402.org facilitator (or an operator override).
  return { url: env.x402FacilitatorUrl }
}

/**
 * Build the x402 Hono middleware for this deployment's paid routes, or `null`
 * when no `X402_PAY_TO` is configured (free-tier-only deployment). Route
 * handlers still check `paymentsEnabled()` themselves so they can return a
 * clean structured 503 instead of a generic middleware bypass.
 */
export function buildX402Middleware() {
  if (!paymentsEnabled()) return null

  const network = CAIP2_NETWORK[env.x402Network]
  const payTo = env.x402PayTo as `0x${string}`
  const accept = (price: string) => [{ scheme: 'exact', price, network, payTo }]

  const routes: RoutesConfig = {
    '/v1/portfolio/*': {
      accepts: accept(PRICES.portfolio),
      description: 'Multiplier-correct Robinhood Chain portfolio valuation',
    },
    '/v1/stocks/*/history': {
      accepts: accept(PRICES.stockHistory),
      description: 'Deep OHLCV history for one Stock Token',
    },
    '/v1/equities*': {
      accepts: accept(PRICES.equities),
      description: 'Cross-venue tokenized-equity price comparison',
    },
    '/v1/firehose': {
      accepts: accept(PRICES.firehoseToken),
      description: 'Metered session token for the /v1/ws real-time firehose',
    },
  }

  const server = new x402ResourceServer(new HTTPFacilitatorClient(facilitatorConfig())).register(
    network,
    new ExactEvmScheme(),
  )
  return paymentMiddleware(routes, server)
}
