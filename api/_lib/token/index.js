// $THREE on-chain token layer: public surface consumed by pay-per-use compute,
// token-priced listings, scarcity mints and the /api/token endpoint.
//
// Typical consumer flow:
//   import { issueQuote, verifyAndSettlePayment } from '../_lib/token/index.js';
//   const { token, quote } = await issueQuote({ purpose:'consumption', usd: 0.50,
//       splitPolicy:'consumption', refType:'forge', refId });
//   // ...client signs+sends one tx, returns { quoteToken: token, txSignature }
//   await verifyAndSettlePayment({ quoteToken: token, txSignature, userId });

export * from './config.js';
export * from './price.js';
export { issueQuote, verifyQuote } from './quote.js';
export {
	verifyOnChain,
	settlePayment,
	verifyAndSettlePayment,
	recordAllowancePayment,
	listPayments,
	creatorEarnings,
	economyStats,
} from './payments.js';
export { allowanceEnabled, delegateAddress } from './allowance.js';
export {
	getAllowanceStatus,
	buildGrantTransaction,
	confirmAllowance,
	buildRevokeTransaction,
	pullFromAllowance,
	invalidateAllowanceStatus,
} from './allowance-ops.js';
