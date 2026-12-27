/* esm.sh - viem@2.58.15/_esm/zksync/utils/isEip712Transaction */
function u(e){return!!(e.type==="eip712"||"customSignature"in e&&e.customSignature||"paymaster"in e&&e.paymaster||"paymasterInput"in e&&e.paymasterInput||"gasPerPubdata"in e&&typeof e.gasPerPubdata=="bigint"||"factoryDeps"in e&&e.factoryDeps)}export{u as isEIP712Transaction};
//# sourceMappingURL=isEip712Transaction.mjs.map