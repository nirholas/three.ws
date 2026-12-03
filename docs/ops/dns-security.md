# DNS security for three.ws

This runbook covers the DNS records that protect three.ws itself: DNSSEC, CAA, and mail authentication (SPF, DKIM, DMARC). Every record here can cause an outage if it is wrong, not just an attack surface if it is missing:

- A DS record with no matching key makes every resolver that validates DNSSEC return SERVFAIL for every name in the zone.
- A CAA set that leaves out the CA a host renews with lets that host's certificate expire.
- A second SPF record makes SPF fail for all mail.
- DMARC enforcement before every sender is DKIM-aligned bounces the app's own mail.

So every change here follows the same rule: **measure, dry-run, apply, measure again.**

## Tools

- `npm run check:dns [domain]`. The posture check (`scripts/check-dns-posture.mjs`, rules in `scripts/lib/dns-posture.mjs`). It reads live DNS through a validating resolver with its own wire client (`scripts/lib/dns-wire.mjs`), so it sees the AD bit, DS/DNSKEY/RRSIG fields and CAA tags directly. It exits 1 on any failure. Warnings are hardening still to do. `--json` gives the raw probe and findings. The same check runs as the `dns` probe in the gcp-triage deep sweep.
- `node scripts/namecheap-dns.mjs get|apply <plan.json> [--dry-run]`. The only supported way to change the zone. Namecheap's `setHosts` replaces the whole zone and its mail mode on every call. This tool:
  - reads the zone first;
  - applies a delta (`remove`, `add`, `append`);
  - refuses a plan that would empty the zone, put a CNAME beside another record, or leave Private Email mode while dropping anything that mode serves;
  - backs up the old zone to `.namecheap-backups/`;
  - writes the zone, then reads it back and compares.

  Re-running a plan that is already live makes no write. Credentials: `NAMECHEAP_API_USER` and `NAMECHEAP_API_KEY`. The API only answers from an allow-listed IP (Namecheap dashboard, Profile, Tools, API Access).
- `node scripts/resend-dns-plan.mjs [domain]`. Fetches the records Resend requires for the sending domain and writes them as two plans under `.namecheap-plans/` (ignored by git). Needs `RESEND_API_KEY`. Without one, it prints the gcloud command that reads the key from production without echoing it.

## Current state (2026-12-03)

`npm run check:dns` passes with five hardening warnings:

- DNSSEC is on and healthy: DS key tag 62777, algorithm 13 (ECDSA P-256), matching the zone KSK.
- There is no CAA record.
- There is no apex SPF record. The apex TXT set holds only the Google verification records.
- There is no DMARC record.
- Resend DKIM (`resend._domainkey`) and the `send` bounce MX are not published, so app mail from `notifications@three.ws` is not DMARC-aligned.
- Team mail is on Namecheap Private Email (EmailType `OX`). That mode serves these records itself, outside the host list:
  - the apex MX (`mx1`/`mx2.privateemail.com`);
  - the `default._domainkey` key (RSA-2048);
  - the `autodiscover` and `autoconfig` CNAMEs;
  - the `_autodiscover._tcp` SRV.

## Apply order

Do these in order, each as its own change, running `npm run check:dns` between steps.

1. **Hardening plan** (CAA, apex SPF, DMARC at `p=none`). Safe at any time; it adds records and drops nothing.
   ```sh
   node scripts/namecheap-dns.mjs apply docs/ops/dns-plans/three.ws.hardening.json --dry-run
   node scripts/namecheap-dns.mjs apply docs/ops/dns-plans/three.ws.hardening.json
   npm run check:dns
   ```
   `tests/dns-hardening-plan.test.js` runs this plan through the same merge and posture rules and pins the following:
   - it drops nothing;
   - it adds exactly one SPF record;
   - its CAA set covers every renewing CA;
   - a second run is a no-op.
2. **Resend DKIM plan.** Adds TXT and CNAME records at names nothing else uses. Safe at any time.
   ```sh
   node scripts/resend-dns-plan.mjs
   node scripts/namecheap-dns.mjs apply .namecheap-plans/three.ws.resend-dkim.json --dry-run
   node scripts/namecheap-dns.mjs apply .namecheap-plans/three.ws.resend-dkim.json
   ```
   Then press "Verify" for the domain in the Resend dashboard and re-run `npm run check:dns`.
3. **Resend bounce MX plan.** This leaves Private Email mode (`emailType: "MX"`), because in `OX` mode Namecheap manages the MX set itself and the custom `send` MX is not served. Do it in a quiet window. Before applying:
   - Run `node scripts/namecheap-dns.mjs get three.ws`.
   - Confirm `_autodiscover._tcp` is listed as an SRV host record. If it is not, Private Email mode is serving it, and the switch would drop it.
   - If it is missing, add it in the Namecheap dashboard first (Advanced DNS, SRV: service `_autodiscover`, protocol `_tcp`, priority 0, weight 0, port 443, target `autodiscover.privateemail.com`), then re-run `get`.

   `apply` refuses the switch while any MX, DKIM, autodiscover or autoconfig record that public DNS serves today is missing from the plan.
   ```sh
   node scripts/namecheap-dns.mjs apply .namecheap-plans/three.ws.resend-mx.json --dry-run
   node scripts/namecheap-dns.mjs apply .namecheap-plans/three.ws.resend-mx.json
   npm run check:dns
   ```
   Then send a test message to a team mailbox from outside, and one from a team mailbox to outside, and check that the headers show `dkim=pass` for `three.ws`.
4. **DMARC stages** (see below), weeks later, driven by the aggregate reports.

**Rollback.** Every apply writes the previous zone and mail mode to `.namecheap-backups/<domain>.<timestamp>.json` and prints the path. To restore it, turn the backup into a plan: `remove` what the change added, `add` what it dropped, and set `emailType` back to the backed-up value. Then apply that plan the same way. Mail-mode changes take effect within minutes. Record TTLs are 1800 seconds.

## GCP project cutover

Moving hosting from the old GCP project to `three-ws` changes two records: the `@` and `www` A records, from the old load balancer (136.68.246.178) to the new one (136.82.11.20). The committed plan `docs/ops/dns-plans/three.ws.cutover.json` makes exactly that change; `tests/dns-cutover-plan.test.js` pins that it drops nothing else and composes with the hardening plan in either order. The full cutover sequence is in [gcp-project-migration.md](gcp-project-migration.md).

- DNS stays at Namecheap, so DNSSEC is untouched.
- The new certificate (Certificate Manager `three-ws-cert`, DNS-authorized) renews through the `_acme-challenge` and `_acme-challenge.www` CNAMEs. Keep them for as long as that certificate exists. Google issues it from `pki.goog` or `letsencrypt.org`, both in the CAA set.
- The `google-site-verification` TXTs stay. The hardening plan appends beside them.
- `RESEND_API_KEY` is read from the `three-ws` project's `three-ws-api`, which reports Resend as configured.

## DNSSEC

DNSSEC is already enabled at Namecheap (registrar and DNS host are the same, so Namecheap manages both the KSK and the DS at `.ws`). `check:dns`:

- fails a bogus chain, detected as SERVFAIL normally and NOERROR with checking disabled;
- fails a DS that names no KSK;
- warns on SHA-1 digests and RSA/SHA-1 algorithms;
- fails signatures that expire within a day, and warns within three days.

Subdomains such as `agents.three.ws` have no DS of their own; they validate as part of the parent zone.

**Moving DNS hosting** (to Cloudflare, Cloud DNS, anywhere) is the one routine operation that can take the whole zone offline:

1. Turn DNSSEC off at Namecheap, which removes the DS from `.ws`.
2. Wait at least the parent DS TTL plus a day.
3. Move the zone.
4. Enable DNSSEC at the new host.
5. Publish its DS.

Never move the nameservers while a DS for the old keys is still published.

## CAA

The CAA set allows exactly the CAs our hosts renew with:

- `pki.goog`: Google Trust Services. Google-managed certificates on the load balancer and Cloud Run domain mappings (`three.ws`, `www`).
- `letsencrypt.org`: Let's Encrypt. Google also issues from it, and Cloudflare uses it for custom hostnames.
- `ssl.com`: SSL.com. `privy.three.ws` is a Cloudflare custom hostname (served for Privy), and Cloudflare may renew it from SSL.com or Google instead of Let's Encrypt. Leaving it out would fail the next renewal Cloudflare routes there.
- `iodef mailto:security@three.ws`, so a CA reports refused requests to the address in `/.well-known/security.txt`.

There is no `issuewild` record: no host uses a wildcard certificate, and without `issuewild` the `issue` set governs wildcards too. No `accounturi` pin is set, because the Google- and Cloudflare-managed certificates use ACME accounts we do not control. GoDaddy appears in certificate-transparency history for three.ws, but only on certificates that have expired and are not renewed, so it is left out.

**Before adding a new host or CDN**, find which CA it will issue from and add that CA here first. `check:dns` fails as soon as a live certificate comes from a CA the CAA set does not allow, because that host's next renewal will be refused.

## SPF

There is one SPF record at the apex: `v=spf1 include:spf.privateemail.com ~all`. Private Email is the only service that sends with a `@three.ws` envelope sender. Resend sends with the envelope domain `send.three.ws`, which has its own SPF (`include:amazonses.com`) from the Resend plan.

- SPF is a TXT record at `@` beside the verification records. It is always **appended**, never added, because `add` would replace every apex TXT record.
- `~all` (softfail) stays until DMARC is enforcing. DMARC is what turns failures into rejections.
- `check:dns` fails the following:
  - two SPF records;
  - more than 10 DNS lookups;
  - `+all` or no `all` term;
  - an SPF record that leaves out Private Email while its MX is live.

## DKIM and Resend

- **Private Email** signs with the `default` selector (RSA-2048), which Private Email mode publishes.
- **Resend** signs app mail (`api/_lib/email.js` and the other `api/_lib` senders, from `notifications@three.ws`) with `resend._domainkey`. Until that record is published, Resend mail passes SPF only for `send.three.ws`. That does not align with `three.ws` under DMARC.
- `check:dns` warns on a missing selector while DMARC is `p=none`, and fails once DMARC enforces, because that mail would then bounce. It also warns on RSA keys under 2048 bits and on revoked keys (empty `p=`).
- Resend "Receiving" MX records are never written at the apex. That would take inbound mail away from the team mailboxes. `resend-dns-plan.mjs` refuses it.

### Agent mail (agents.three.ws)

Agent mailboxes (`api/_lib/mail/`) send and receive through Resend on `agents.three.ws`. As of 2026-12-03 that name has no DNS records at all. Agent mail therefore has three gaps:
- It cannot be delivered inbound.
- It is not DKIM-signed for its own domain.
- It falls under the three.ws DMARC policy, because a subdomain without its own `_dmarc` record inherits the apex policy (`sp=` defaults to `p=`).

To publish its records, add `agents.three.ws` as a domain in Resend if it is not there yet, then run:
```sh
node scripts/resend-dns-plan.mjs agents.three.ws
```
The plans go into the `three.ws` zone, with names like `resend._domainkey.agents`, `send.agents` and the inbound MX at `agents`. Apply them in the same order and with the same checks as the apex, then run `npm run check:dns -- agents.three.ws --resend`. The inbound and bounce MX records need custom MX mode, so they share step 3's mode switch. Generate both domains' MX plans and apply them together, or apply the second right after the first.

## DMARC stages

DMARC starts in monitoring mode and is raised only when the aggregate reports prove that every legitimate sender is aligned.

1. **Now:** `v=DMARC1; p=none; rua=mailto:security@three.ws; adkim=r; aspf=r; fo=1`. Reports arrive daily at security@three.ws.
2. **`p=quarantine; pct=25`**, then `pct=100`. Do this after Resend DKIM is verified and two weeks of reports show only Private Email and Resend (Amazon SES) sending as three.ws, all passing DKIM.
3. **`p=reject`**, after a further two weeks at quarantine with nothing legitimate failing.

Change the record with an `add` plan for `_dmarc` (it replaces the single DMARC record). Never publish two DMARC records; receivers then ignore DMARC entirely, and `check:dns` fails it.

Before raising the policy, `agents.three.ws` must either be DKIM-aligned (Agent mail, above) or carry its own `_dmarc.agents` record at `p=none`. Otherwise agent mail starts bouncing the day the apex policy goes to quarantine. If a new service starts sending as `@three.ws` (a newsletter tool, a helpdesk), add its DKIM and SPF before raising the policy, and confirm alignment in the reports.

## Optional: MTA-STS and TLS-RPT

These protect inbound mail from TLS stripping and report delivery failures. `check:dns` only reports their absence as info. To add them:

- **TLS-RPT:** a TXT record at `_smtp._tls` with value `v=TLSRPTv1; rua=mailto:security@three.ws`.
- **MTA-STS:**
  - serve `https://mta-sts.three.ws/.well-known/mta-sts.txt`, starting in `mode: testing` with `mx: mx1.privateemail.com` and `mx: mx2.privateemail.com`;
  - publish a TXT record at `_mta-sts` with value `v=STSv1; id=<date>`;
  - move to `mode: enforce` after the TLS-RPT reports are clean.

  This needs a host for `mta-sts.three.ws` with its own certificate, so it comes after the CAA set is in place.
