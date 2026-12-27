/* esm.sh - viem@2.58.15/_esm/actions/test/getTxpoolStatus */
import{hexToNumber as e}from"/vendor/cdn/esm.sh/viem@2.58.15/es2022/_esm/utils/encoding/fromHex.mjs";async function r(t){let{pending:o,queued:u}=await t.request({method:"txpool_status"});return{pending:e(o),queued:e(u)}}export{r as getTxpoolStatus};
//# sourceMappingURL=getTxpoolStatus.mjs.map