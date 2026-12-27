/* esm.sh - uint8arrays@3.1.1/to-string */
import { Buffer as __Buffer$ } from "/vendor/cdn/esm.sh/node/buffer.mjs";
import r from"/vendor/cdn/esm.sh/uint8arrays@3.1.1/es2022/esm/src/util/bases.mjs";function u(t,f="utf8"){let e=r[f];if(!e)throw new Error(`Unsupported encoding "${f}"`);return(f==="utf8"||f==="utf-8")&&__Buffer$!=null&&__Buffer$.from!=null?__Buffer$.from(t.buffer,t.byteOffset,t.byteLength).toString("utf8"):e.encoder.encode(t).substring(1)}export{u as toString};
//# sourceMappingURL=to-string.mjs.map