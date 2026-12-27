/* esm.sh - uint8arrays@3.1.0/from-string */
import { Buffer as __Buffer$ } from "/vendor/cdn/esm.sh/node/buffer.mjs";
import e from"/vendor/cdn/esm.sh/uint8arrays@3.1.0/es2022/esm/src/util/bases.mjs";function t(o,r="utf8"){let f=e[r];if(!f)throw new Error(`Unsupported encoding "${r}"`);return(r==="utf8"||r==="utf-8")&&__Buffer$!=null&&__Buffer$.from!=null?__Buffer$.from(o,"utf8"):f.decoder.decode(`${f.prefix}${o}`)}export{t as fromString};
//# sourceMappingURL=from-string.mjs.map