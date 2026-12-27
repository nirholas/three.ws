/* esm.sh - ox@0.16.9/tempo/VirtualMaster */
import{keccak_256 as N}from"/vendor/cdn/esm.sh/@noble/hashes@_5E1.8.0/sha3__target=es2022.js";import*as A from"/vendor/cdn/esm.sh/ox@0.16.9/es2022/Address.mjs";import*as w from"/vendor/cdn/esm.sh/ox@0.16.9/es2022/Bytes.mjs";import*as d from"/vendor/cdn/esm.sh/ox@0.16.9/es2022/Errors.mjs";import*as b from"/vendor/cdn/esm.sh/ox@0.16.9/es2022/Hash.mjs";import*as u from"/vendor/cdn/esm.sh/ox@0.16.9/es2022/Hex.mjs";import*as B from"/vendor/cdn/esm.sh/ox@0.16.9/es2022/Errors.mjs";var m,z=typeof globalThis.process<"u"&&typeof globalThis.process.versions?.node=="string";function S(){if(m)return m;let r=(z?C():O()).then(e=>(!e&&m===r&&(m=void 0),e),e=>{throw m===r&&(m=void 0),e});return m=r,r}async function C(){let r="node:worker_threads",{Worker:e}=await import(r),{wasmBase64:n}=await import("/vendor/cdn/esm.sh/ox@0.16.9/es2022/_esm/tempo/internal/mine.wasm.mjs"),i=V();return{spawn(o,f,t){let a=new e(i,{eval:!0,workerData:{wasmBase64:n,workerIndex:o}});return a.on("message",s=>f(s)),a.on("error",s=>t(s)),a.on("exit",s=>{s!==0&&t(new B.BaseError(`A salt mining worker exited with code "${s}".`))}),{postMessage(s){a.postMessage(s)},terminate(){a.terminate().catch(()=>{})}}}}}async function O(){if(typeof globalThis.Worker>"u"||typeof globalThis.Blob>"u")return;let{wasmBase64:r}=await import("/vendor/cdn/esm.sh/ox@0.16.9/es2022/_esm/tempo/internal/mine.wasm.mjs"),e=L(r),n=new Blob([e],{type:"application/javascript"}),i=URL.createObjectURL(n);return{spawn(o,f,t){let a=new globalThis.Worker(i);return a.onmessage=s=>f(s.data),a.onerror=s=>t(s.error),{postMessage(s){a.postMessage(s)},terminate(){a.terminate()}}}}}function L(r){return`
'use strict'

${E()}

var binary = Uint8Array.from(atob(${JSON.stringify(r)}), function(c) { return c.charCodeAt(0) })

WebAssembly.instantiate(binary).then(function(result) {
  var wasm = result.instance.exports
  var mem = new Uint8Array(wasm.memory.buffer)

  self.onmessage = function(e) {
    if (e.data.type !== 'start') return
    mineLoop(e.data, wasm, mem, function(msg) { self.postMessage(msg) })
  }
}).catch(function(error) {
  self.postMessage({ type: 'error', message: error && error.message || String(error) })
})
`}function V(){return`
'use strict'
var { parentPort, workerData } = require('node:worker_threads')

${E()}

async function main() {
  var binary = Buffer.from(workerData.wasmBase64, 'base64')
  var { instance } = await WebAssembly.instantiate(binary)
  var wasm = instance.exports
  var mem = new Uint8Array(wasm.memory.buffer)

  parentPort.on('message', function(data) {
    if (data.type !== 'start') return
    mineLoop(data, wasm, mem, function(msg) { parentPort.postMessage(msg) })
  })
}

main().catch(function(error) {
  parentPort.postMessage({ type: 'error', message: error && error.message || String(error) })
})
`}function E(){return`
var dataOffset = 1024

function hexToBytes(hex) {
  var h = hex.startsWith('0x') ? hex.slice(2) : hex
  var bytes = new Uint8Array(h.length / 2)
  for (var i = 0; i < bytes.length; i++)
    bytes[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16)
  return bytes
}

function bytesToHex(bytes) {
  var hex = '0x'
  for (var i = 0; i < bytes.length; i++)
    hex += bytes[i].toString(16).padStart(2, '0')
  return hex
}

function bigIntToBytes32(value, out, offset) {
  var v = value
  for (var i = 31; i >= 0; i--) {
    out[offset + i] = Number(v & 0xFFn)
    v >>= 8n
  }
}

function mineLoop(data, wasm, mem, postMessage) {
  var addressBytes = hexToBytes(data.address)
  var chunkSize = data.chunkSize
  var count = data.count
  var workerCount = data.workerCount
  var workerIndex = data.workerIndex
  var startBigInt = BigInt(data.start)

  mem.set(addressBytes, dataOffset)

  for (
    var chunkIdx = workerIndex;
    chunkIdx * chunkSize < count;
    chunkIdx += workerCount
  ) {
    var chunkStart = chunkIdx * chunkSize
    var limit = Math.min(chunkSize, count - chunkStart)

    bigIntToBytes32(startBigInt + BigInt(chunkStart), mem, dataOffset + 20)

    var found = wasm.mine(limit)

    if (found) {
      var hashOut = mem.slice(dataOffset + 52, dataOffset + 84)
      var salt = mem.slice(dataOffset + 20, dataOffset + 52)
      postMessage({
        type: 'found',
        result: {
          masterId: bytesToHex(hashOut.subarray(4, 8)),
          registrationHash: bytesToHex(hashOut),
          salt: bytesToHex(salt),
        },
      })
      return
    }

    postMessage({ type: 'progress', attempts: limit })
  }

  postMessage({ type: 'done' })
}
`}import*as I from"/vendor/cdn/esm.sh/ox@0.16.9/es2022/tempo/TempoAddress.mjs";import*as H from"/vendor/cdn/esm.sh/ox@0.16.9/es2022/tempo/VirtualAddress.mjs";var U="0x20c000000000000000000000",F="0x0000000000000000000000000000000000000000";function _(r){return b.keccak256(u.concat(l(r.address),y(r.salt,32)))}function Y(r){return u.slice(_(r),4,8)}function Z(r){try{return J(b.keccak256(u.concat(l(r.address),y(r.salt,32)),{as:"Bytes"}))}catch{return!1}}function $(r){let e=r.count??4294967296;T(e);let n=w.fromHex(l(r.address)),i=new Uint8Array(n.length+32);i.set(n);let o=i.subarray(n.length);o.set(Q(r.start??0n,32));for(let f=0;f<e;f++){let t=N(i);if(t[0]===0&&t[1]===0&&t[2]===0&&t[3]===0)return{masterId:u.fromBytes(t.subarray(4,8)),registrationHash:u.fromBytes(t),salt:u.fromBytes(o)};if(f<e-1&&!G(o))break}}async function rr(r){let{chunkSize:e=1e5,count:n=2**32,onProgress:i,signal:o,start:f=0n,workers:t=q()}=r,a=l(r.address),s=y(f,32);T(n),t!==void 0&&j(t),P(o);let p=Math.max(1,Math.min(t,Math.ceil(n/e)));if(p<=1)return M({address:a,chunkSize:e,count:n,onProgress:i,signal:o,start:s});let h=await S();return h?R({address:a,chunkSize:e,count:n,onProgress:i,pool:h,signal:o,start:s,workerCount:p}):M({address:a,chunkSize:e,count:n,onProgress:i,signal:o,start:s})}function R(r){let e=Date.now();return new Promise((n,i)=>{let o=!1,f=0,t=0,a=[],s=()=>{if(!r.onProgress)return;let c=Date.now()-e,g=c/1e3;r.onProgress({attempts:f,chunkSize:r.chunkSize,count:r.count,elapsed:c,progress:Math.min(1,f/r.count),rate:g===0?0:f/g,workers:r.workerCount})},p=()=>{for(let c of a)c.terminate()},h=c=>{o||(o=!0,r.signal?.removeEventListener("abort",x),p(),n(c))},k=c=>{o||(o=!0,r.signal?.removeEventListener("abort",x),p(),i(c instanceof Error?c:new d.BaseError("Failed to mine virtual master salt.")))},W=c=>{if(!o)switch(c.type){case"found":h(c.result);return;case"progress":f+=c.attempts,s();return;case"done":t++,t===r.workerCount&&h(void 0);return;case"error":k(new d.BaseError(c.message));return}},x=()=>k(v(r.signal));r.signal?.addEventListener("abort",x,{once:!0});for(let c=0;c<r.workerCount;c++){let g=r.pool.spawn(c,W,k);a.push(g),g.postMessage({type:"start",address:r.address,chunkSize:r.chunkSize,count:r.count,start:r.start,workerCount:r.workerCount,workerIndex:c})}})}async function M(r){let e=Date.now(),n=BigInt(r.start);for(let i=0;i<r.count;i+=r.chunkSize){P(r.signal);let o=Math.min(r.chunkSize,r.count-i),f=$({address:r.address,count:o,start:n+BigInt(i)});if(r.onProgress){let t=Math.min(r.count,i+o),a=Date.now()-e,s=a/1e3;r.onProgress({attempts:t,chunkSize:r.chunkSize,count:r.count,elapsed:a,progress:Math.min(1,t/r.count),rate:s===0?0:t/s,workers:1})}if(f)return f;await new Promise(t=>setTimeout(t,0))}}function j(r){if(!(Number.isSafeInteger(r)&&r>=0))throw new d.BaseError(`Workers "${r}" is invalid. Expected a non-negative safe integer.`)}function v(r){let e=r?.reason;return e instanceof Error?e:new d.BaseError("The operation was aborted.")}function q(){if(typeof navigator<"u"){let r=navigator.hardwareConcurrency;if(r&&r>1)return r-1}return 1}function P(r){if(r?.aborted)throw v(r)}function J(r){return r[0]===0&&r[1]===0&&r[2]===0&&r[3]===0}function T(r){if(!(Number.isSafeInteger(r)&&r>0))throw new d.BaseError(`Count "${r}" is invalid. Expected a positive safe integer.`)}function G(r){for(let e=r.length-1;e>=0;e--){let n=r[e];if(n===255){r[e]=0;continue}return r[e]=n+1,!0}return!1}function l(r){let e=I.resolve(r);return A.assert(e,{strict:!1}),K(e),e}function K(r){let e=r.toLowerCase();if(e===F)throw new d.BaseError("Virtual master address cannot be the zero address.");if(H.isVirtual(r))throw new d.BaseError("Virtual master address cannot itself be a virtual address.");if(e.startsWith(U))throw new d.BaseError("Virtual master address cannot be a TIP-20 token address.")}function Q(r,e){return w.fromHex(y(r,e))}function y(r,e){return typeof r=="number"||typeof r=="bigint"?u.fromNumber(r,{size:e}):typeof r=="string"?(u.assert(r,{strict:!0}),u.padLeft(r,e)):u.fromBytes(w.padLeft(r,e))}export{Y as getMasterId,_ as getRegistrationHash,$ as mineSalt,rr as mineSaltAsync,Z as validateSalt};
//# sourceMappingURL=VirtualMaster.mjs.map