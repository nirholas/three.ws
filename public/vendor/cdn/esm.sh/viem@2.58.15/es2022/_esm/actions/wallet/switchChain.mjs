/* esm.sh - viem@2.58.15/_esm/actions/wallet/switchChain */
import{numberToHex as a}from"/vendor/cdn/esm.sh/viem@2.58.15/es2022/_esm/utils/encoding/toHex.mjs";async function i(t,{id:e}){await t.request({method:"wallet_switchEthereumChain",params:[{chainId:a(e)}]},{retryCount:0})}export{i as switchChain};
//# sourceMappingURL=switchChain.mjs.map