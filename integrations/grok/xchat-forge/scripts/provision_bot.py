"""One-time setup of the bot account with X's Bots API (docs.x.com/xchat/bots.md).

Does, in order, and is safe to re-run:
  1. POST /2/bots {handle, display_name}  (app bearer)  -> bot user id + xcbot_ token
     (idempotent on handle: re-running mints a fresh token and revokes the old one)
  2. PUT  /2/bots/{id} {dm_permission: everyone}
  3. GET  /2/users/{id}/public_keys; if the bot has no X Chat key yet:
       chatxdk generate_keypairs -> POST /2/users/{id}/public_keys -> export_keys
  4. Writes the secrets to a mode-600 env file (default ~/.config/xchat-forge/bot.env).

It never prints a token or key. Run it on the machine that will hold the secrets:

    X_APP_BEARER=... python scripts/provision_bot.py --handle forge3dbot --name "Forge 3D"

Never run step 3 against an account a person also uses in the X app: registering new keys
breaks X Chat there (docs.x.com/xchat/troubleshooting.md). Bots made by POST /2/bots are safe.
"""

from __future__ import annotations

import argparse
import base64
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from forge_bot.http import HttpError, request  # noqa: E402

API = os.environ.get("X_API_BASE", "https://api.x.com").rstrip("/")


def call(method: str, path: str, token: str, body=None) -> dict:
    try:
        return request(method, API + path, headers={"Authorization": f"Bearer {token}"}, json_body=body,
                       timeout=30, where=f"{method} {path}").json()
    except HttpError as err:
        detail = err.json()
        raise SystemExit(f"{method} {path} failed with HTTP {err.status}: {detail}") from None


def write_env(path: Path, values: dict[str, str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    existing: dict[str, str] = {}
    if path.exists():
        for line in path.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, _, v = line.partition("=")
                existing[k.strip()] = v.strip()
    existing.update(values)
    tmp = path.with_suffix(".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as fh:
        fh.write("# Written by scripts/provision_bot.py. Secrets: keep mode 600, never commit.\n")
        for k, v in existing.items():
            fh.write(f"{k}={v}\n")
    os.replace(tmp, path)
    os.chmod(path, 0o600)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--handle", required=True, help="5-15 letters, digits or _ (the guide's limit)")
    ap.add_argument("--name", default="Forge 3D", help="display name, up to 50 characters")
    ap.add_argument("--env-file", default=str(Path.home() / ".config" / "xchat-forge" / "bot.env"))
    args = ap.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_]{5,15}", args.handle):
        raise SystemExit("--handle must be 5-15 letters, digits or underscores")
    app_bearer = os.environ.get("X_APP_BEARER", "").strip()
    if not app_bearer:
        raise SystemExit("Set X_APP_BEARER to the developer app's bearer token (not printed, not stored here).")

    created = call("POST", "/2/bots", app_bearer, {"handle": args.handle, "display_name": args.name})
    data = created.get("data") or {}
    bot_id, bot_token = str(data.get("id") or ""), str(data.get("token") or "")
    if not bot_id or not bot_token:
        raise SystemExit(f"POST /2/bots returned no id/token: {sorted(data)}")
    print(f"bot account: @{args.handle} id={bot_id} scopes={','.join(data.get('scopes') or [])}")
    call("PUT", f"/2/bots/{bot_id}", app_bearer, {"dm_permission": "everyone"})
    print("dm_permission: everyone")

    values = {"X_ACCESS_TOKEN": bot_token, "X_BEARER_TOKEN": app_bearer, "CHAT_BOT_USER_ID": bot_id}
    keys = call("GET", f"/2/users/{bot_id}/public_keys", bot_token).get("data") or []
    if keys:
        print(f"the bot already has {len(keys)} X Chat key version(s); keeping them.")
        if not Path(args.env_file).exists() or "CHAT_PRIVATE_KEYS_B64" not in Path(args.env_file).read_text():
            print("WARNING: no key blob in the env file. If the blob is lost, the bot needs a new key version.")
    else:
        from chat_xdk import Chat

        chat = Chat()
        reg = chat.generate_keypairs().public_key
        body = {"public_key": {
            "public_key": reg.public_key,
            "signing_public_key": reg.signing_public_key,
            "identity_public_key_signature": reg.identity_public_key_signature,
            "registration_method": reg.registration_method,
        }}
        if getattr(reg, "signing_public_key_signature", None):
            body["public_key"]["signing_public_key_signature"] = reg.signing_public_key_signature
        if getattr(reg, "public_key_fingerprint", None):
            body["public_key"]["public_key_fingerprint"] = reg.public_key_fingerprint
        answer = call("POST", f"/2/users/{bot_id}/public_keys", bot_token, body)
        version = str((answer.get("data") or {}).get("public_key_version") or "")
        if not version:
            fresh = call("GET", f"/2/users/{bot_id}/public_keys", bot_token).get("data") or []
            version = str(max((int(k.get("public_key_version") or 0) for k in fresh), default=1))
        values["CHAT_PRIVATE_KEYS_B64"] = base64.b64encode(bytes(chat.export_keys())).decode()
        values["CHAT_SIGNING_KEY_VERSION"] = version
        values["CHAT_FINGERPRINT"] = str(chat.get_public_key_fingerprint())
        print(f"registered X Chat key version {version}")
    write_env(Path(args.env_file), values)
    print(f"secrets written to {args.env_file} (mode 600). Add XAI_API_KEY and the rest from .env.example.")


if __name__ == "__main__":
    main()
