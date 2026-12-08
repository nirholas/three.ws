#!/usr/bin/env bash
#
# wallet-kms-setup.sh: provision the Cloud KMS key that secret-box seals every
# custodial wallet key under once WALLET_KMS_KEY is set (api/_lib/secret-box.js),
# and grant it to exactly the identities that read or write those secrets.
#
# Why: with only WALLET_ENCRYPTION_KEY, anyone who reads the service env and the
# database can decrypt every agent wallet offline. Under KMS the database holds
# envelopes whose data keys only Cloud KMS can unwrap, so a leaked env var plus a
# leaked dump yields nothing, every unwrap is an IAM-checked, audit-logged call,
# and access is revoked by removing one binding. The key is HSM-backed, so its
# material never leaves Google's HSMs, and destroying a version is held for the
# maximum 120 days so a mistaken destroy can be cancelled before any wallet is
# lost.
#
# Idempotent: safe to re-run. Full runbook: docs/ops/wallet-kms.md.
#
# Usage:
#   ACCOUNT=nich@sperax.io \
#   RUNTIME_SAS="three-ws@aerial-vehicle-466722-p5.iam.gserviceaccount.com agent-sniper-sa@aerial-vehicle-466722-p5.iam.gserviceaccount.com" \
#   OPERATORS="user:nich@sperax.io" \
#   ./scripts/gcp/wallet-kms-setup.sh
#
# Env:
#   PROJECT_ID   default aerial-vehicle-466722-p5 (the project production serves
#                from; keep the key where production billing already lives)
#   ACCOUNT      gcloud account that administers PROJECT_ID (optional)
#   LOCATION     default us-central1
#   KEYRING      default wallet-custody
#   KEY          default secret-box
#   RUNTIME_SAS  space-separated service accounts of every service that opens or
#                seals custodial secrets (cryptoKeyEncrypterDecrypter). Accounts
#                in other projects work: KMS IAM is cross-project.
#   OPERATORS    space-separated IAM members that run the re-seal CLI
#                (scripts/reseal-custodial-wallets.mjs), e.g. user:you@domain

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-aerial-vehicle-466722-p5}"
LOCATION="${LOCATION:-us-central1}"
KEYRING="${KEYRING:-wallet-custody}"
KEY="${KEY:-secret-box}"
RUNTIME_SAS="${RUNTIME_SAS:?set RUNTIME_SAS to the service accounts that read custodial secrets}"
OPERATORS="${OPERATORS:-}"

G=(gcloud --project "$PROJECT_ID" --quiet)
[[ -n "${ACCOUNT:-}" ]] && G+=(--account "$ACCOUNT")

echo "Enabling Cloud KMS in $PROJECT_ID"
"${G[@]}" services enable cloudkms.googleapis.com

echo "Keyring $KEYRING ($LOCATION)"
if ! "${G[@]}" kms keyrings describe "$KEYRING" --location "$LOCATION" >/dev/null 2>&1; then
	"${G[@]}" kms keyrings create "$KEYRING" --location "$LOCATION"
fi

echo "Key $KEY (HSM, 90-day rotation, 120-day destroy hold)"
if ! "${G[@]}" kms keys describe "$KEY" --keyring "$KEYRING" --location "$LOCATION" >/dev/null 2>&1; then
	"${G[@]}" kms keys create "$KEY" \
		--keyring "$KEYRING" --location "$LOCATION" \
		--purpose encryption --protection-level hsm \
		--rotation-period 90d \
		--next-rotation-time "$(date -u -d '+90 days' +%Y-%m-%dT%H:%M:%SZ)" \
		--destroy-scheduled-duration 120d
fi

for sa in $RUNTIME_SAS; do
	echo "Granting encrypt+decrypt to serviceAccount:$sa"
	"${G[@]}" kms keys add-iam-policy-binding "$KEY" \
		--keyring "$KEYRING" --location "$LOCATION" \
		--member "serviceAccount:$sa" \
		--role roles/cloudkms.cryptoKeyEncrypterDecrypter >/dev/null
done

for member in $OPERATORS; do
	echo "Granting encrypt+decrypt to operator $member"
	"${G[@]}" kms keys add-iam-policy-binding "$KEY" \
		--keyring "$KEYRING" --location "$LOCATION" \
		--member "$member" \
		--role roles/cloudkms.cryptoKeyEncrypterDecrypter >/dev/null
done

# KMS writes only admin-activity logs by default. The decrypt and encrypt calls
# themselves are data-access events, off unless enabled: without this, "every
# unwrap is recorded" is not true. The policy carries its etag, so a concurrent
# IAM edit makes set-iam-policy fail instead of being overwritten.
echo "Data-access audit logs for Cloud KMS in $PROJECT_ID"
policy="$(mktemp)"
trap 'rm -f "$policy"' EXIT
"${G[@]}" projects get-iam-policy "$PROJECT_ID" --format=json >"$policy"
if node -e '
	const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
	const kms = (p.auditConfigs || []).find((c) => c.service === "cloudkms.googleapis.com");
	const have = new Set((kms?.auditLogConfigs || []).map((c) => c.logType));
	process.exit(have.has("DATA_READ") && have.has("DATA_WRITE") ? 0 : 1);
' "$policy"; then
	echo "  already enabled"
else
	node -e '
		const fs = require("fs");
		const p = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
		p.auditConfigs = p.auditConfigs || [];
		let kms = p.auditConfigs.find((c) => c.service === "cloudkms.googleapis.com");
		if (!kms) p.auditConfigs.push((kms = { service: "cloudkms.googleapis.com", auditLogConfigs: [] }));
		kms.auditLogConfigs = kms.auditLogConfigs || [];
		for (const logType of ["DATA_READ", "DATA_WRITE"]) {
			if (!kms.auditLogConfigs.some((c) => c.logType === logType)) kms.auditLogConfigs.push({ logType });
		}
		fs.writeFileSync(process.argv[1], JSON.stringify(p));
	' "$policy"
	"${G[@]}" projects set-iam-policy "$PROJECT_ID" "$policy" >/dev/null
	echo "  enabled DATA_READ and DATA_WRITE"
fi

cat <<EOF

Key ready:

    WALLET_KMS_KEY=projects/${PROJECT_ID}/locations/${LOCATION}/keyRings/${KEYRING}/cryptoKeys/${KEY}

Set it only after every service listed in RUNTIME_SAS runs code that reads kms1
envelopes, then re-seal existing rows. Order and commands: docs/ops/wallet-kms.md.
EOF
