/* esm.sh - uint8arrays@3.1.1/from-string */
import { Buffer as __Buffer$ } from "/vendor/cdn/esm.sh/node/buffer.mjs";
import t from"/vendor/cdn/esm.sh/uint8arrays@3.1.1/es2022/esm/src/util/bases.mjs";import{asUint8Array as e}from"/vendor/cdn/esm.sh/uint8arrays@3.1.1/es2022/esm/src/util/as-uint8array.mjs";function i(o,r="utf8"){let f=t[r];if(!f)throw new Error(`Unsupported encoding "${r}"`);return(r==="utf8"||r==="utf-8")&&__Buffer$!=null&&__Buffer$.from!=null?e(__Buffer$.from(o,"utf-8")):f.decoder.decode(`${f.prefix}${o}`)}export{i as fromString};
//# sourceMappingURL=from-string.mjs.map