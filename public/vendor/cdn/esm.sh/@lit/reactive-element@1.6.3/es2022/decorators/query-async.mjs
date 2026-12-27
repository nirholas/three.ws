/* esm.sh - @lit/reactive-element@1.6.3/decorators/query-async */
import{decorateProperty as t}from"/vendor/cdn/esm.sh/@lit/reactive-element@1.6.3/es2022/decorators/base.mjs";function n(e){return t({descriptor:o=>({async get(){var r;return await this.updateComplete,(r=this.renderRoot)===null||r===void 0?void 0:r.querySelector(e)},enumerable:!0,configurable:!0})})}export{n as queryAsync};
/*! Bundled license information:

@lit/reactive-element/decorators/query-async.js:
  (**
   * @license
   * Copyright 2017 Google LLC
   * SPDX-License-Identifier: BSD-3-Clause
   *)
*/
//# sourceMappingURL=query-async.mjs.map