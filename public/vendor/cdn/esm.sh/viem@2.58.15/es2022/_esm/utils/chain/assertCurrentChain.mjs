/* esm.sh - viem@2.58.15/_esm/utils/chain/assertCurrentChain */
import{ChainMismatchError as t,ChainNotFoundError as i}from"/vendor/cdn/esm.sh/viem@2.58.15/es2022/_esm/errors/chain.mjs";function e({chain:r,currentChainId:o}){if(!r)throw new i;if(o!==r.id)throw new t({chain:r,currentChainId:o})}export{e as assertCurrentChain};
//# sourceMappingURL=assertCurrentChain.mjs.map