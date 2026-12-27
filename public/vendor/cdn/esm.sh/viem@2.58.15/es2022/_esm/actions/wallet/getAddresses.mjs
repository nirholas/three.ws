/* esm.sh - viem@2.58.15/_esm/actions/wallet/getAddresses */
import{checksumAddress as r}from"/vendor/cdn/esm.sh/viem@2.58.15/es2022/_esm/utils/address/getAddress.mjs";async function a(e){return e.account?.type==="local"?[e.account.address]:(await e.request({method:"eth_accounts"},{dedupe:!0})).map(s=>r(s))}export{a as getAddresses};
//# sourceMappingURL=getAddresses.mjs.map