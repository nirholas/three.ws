/* esm.sh - ox@0.9.3/RpcRequest */
function o(r={}){let e=r.id??0;return{prepare(t){return n({id:e++,...t})},get id(){return e}}}function n(r){return{...r,jsonrpc:"2.0"}}export{o as createStore,n as from};
//# sourceMappingURL=RpcRequest.mjs.map