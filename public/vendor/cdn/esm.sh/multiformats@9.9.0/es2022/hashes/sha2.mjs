/* esm.sh - multiformats@9.9.0/hashes/sha2 */
import{from as e}from"/vendor/cdn/esm.sh/multiformats@9.9.0/es2022/hashes/hasher.mjs";var o=a=>async s=>new Uint8Array(await crypto.subtle.digest(a,s)),n=e({name:"sha2-256",code:18,encode:o("SHA-256")}),c=e({name:"sha2-512",code:19,encode:o("SHA-512")});export{n as sha256,c as sha512};
//# sourceMappingURL=sha2.mjs.map