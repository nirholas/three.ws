/* esm.sh - viem@2.58.15/_esm/zksync/errors/transaction */
import{BaseError as a}from"/vendor/cdn/esm.sh/viem@2.58.15/es2022/_esm/errors/base.mjs";var t=class extends a{constructor(){super(["Transaction is not an EIP712 transaction.","","Transaction must:",'  - include `type: "eip712"`',"  - include one of the following: `customSignature`, `paymaster`, `paymasterInput`, `gasPerPubdata`, `factoryDeps`"].join(`
`),{name:"InvalidEip712TransactionError"})}};export{t as InvalidEip712TransactionError};
//# sourceMappingURL=transaction.mjs.map