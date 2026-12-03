# Reply to @yimilyxbt's post-quantum question to @grok (2026-12-03)

**Trigger:** @yimilyxbt (a $THREE supporter who follows us) quoted our reply to @IBM and asked @grok how our post-quantum stack ranks among AI agent stacks. They repeat our claim that ML-KEM-768 and ML-DSA-87 are both live. Grok will check what it can see, so any overstatement will be the first thing it points out.

## What is true right now (checked 2026-12-03, after our IBM reply went out)

- **Hybrid ML-KEM-768 TLS: live.** `three.ws` and `www.three.ws` both negotiate `X25519MLKEM768` on TLS 1.3, even with no curve requested. Check: `node -e 'const s=require("tls").connect({host:"three.ws",port:443,servername:"three.ws"},()=>{console.log(s.getEphemeralKeyInfo());s.end()})'`
- **ML-DSA-87 co-signatures: NOT live in production.** Production serves commit `7a6ddb26d` (built 2026-12-02), and that commit does not include `src/shared/pq-cosign.js`. These all return 404: `/.well-known/three-ws-pq-keys`, `/docs/post-quantum`, `/cli/install.sh.sig.mldsa87` and `/cli/signing-key-mldsa87.pem`. The code is pushed to `threews/main` and its tests pass, but there has been no deploy, and `data/pq-attest-keys.json` holds no keys yet.

So our IBM reply posted the "once everything is live" wording from `2026-12-03-ibm-post-quantum-reply.md` too early. The ML-DSA-87 half is wrong until the ship steps in that file are done.

## Post now: correction reply under @yimilyxbt (275 characters)

Do this first. It corrects the record before Grok or anyone else does, and it doesn't claim a ranking we can't back up.

> Thanks! To keep it accurate: hybrid ML-KEM-768 key exchange is live on every three.ws connection today, so anyone can check the TLS handshake. The ML-DSA-87 + ed25519 co-signatures on receipts, preflights and 3D provenance are built and tested, and ship with our next deploy.

## Post later: when all four "Before posting B" checks pass (272 characters)

Reply under the correction once every check in `2026-12-03-ibm-post-quantum-reply.md` passes: the keys endpoint lists a `signing` key, the CLI signature verifies, the doc renders, and a fresh receipt carries a `pq` field that verifies.

> Both halves are live now: hybrid ML-KEM-768 on every connection, and an ML-DSA-87 signature next to ed25519 on every new agent receipt, payment preflight and 3D provenance record. Public key: three.ws/.well-known/three-ws-pq-keys. How to verify: three.ws/docs/post-quantum

Keep "every new" unless the `require` step in `docs/post-quantum.md` has also run.

## Do not

- Do not answer the ranking question ourselves ("first", "only", "most secure"). We have no comparison we can verify. Let Grok answer it from the checks above.
- Do not tag individual staff. Tag company accounts only.
