/* esm.sh - uint8arrays@3.1.1/alloc */
import { Buffer as __Buffer$ } from "/vendor/cdn/esm.sh/node/buffer.mjs";
import{asUint8Array as r}from"/vendor/cdn/esm.sh/uint8arrays@3.1.1/es2022/esm/src/util/as-uint8array.mjs";function n(l=0){return __Buffer$!=null&&__Buffer$.alloc!=null?r(__Buffer$.alloc(l)):new Uint8Array(l)}function a(l=0){return __Buffer$!=null&&__Buffer$.allocUnsafe!=null?r(__Buffer$.allocUnsafe(l)):new Uint8Array(l)}export{n as alloc,a as allocUnsafe};
//# sourceMappingURL=alloc.mjs.map