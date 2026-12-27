/* esm.sh - viem@2.58.15/_esm/actions/wallet/requestAddresses */
import{getAddress as t}from"/vendor/cdn/esm.sh/viem@2.58.15/es2022/_esm/utils/address/getAddress.mjs";async function u(e){return(await e.request({method:"eth_requestAccounts"},{dedupe:!0,retryCount:0})).map(s=>t(s))}export{u as requestAddresses};
//# sourceMappingURL=requestAddresses.mjs.map