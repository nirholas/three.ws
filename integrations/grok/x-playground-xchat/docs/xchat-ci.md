# Test your X Chat bot in CI

The playground's X Chat simulation (see [xchat.md](xchat.md)) lets a CI job
run an X Chat bot end to end: real encryption, real signatures, real
response shapes, and no X account, keys or API credits. The pattern is:

1. Start the playground.
2. Create the bot user and one or more test users through the management
   API (`/xchat/*`). The bot user comes with a token and a key blob.
3. Start the bot with its X API base URL pointed at the playground and the
   bot user's token and keys in its environment.
4. Have a test user send the bot messages and photos, then read the bot's
   replies, decrypted and signature-checked, as that user.

## What the bot needs

| Bot setting | Value |
|---|---|
| X API base URL | `http://127.0.0.1:8080` (Python `xdk`: `Client(base_url=...)`) |
| `CHAT_XDK_API_BASE_URL` | `http://127.0.0.1:8080`, so the Chat XDK reads its feature switches from the playground |
| User access token | `access_token` from `POST /xchat/users` |
| App-Only bearer token (activity stream) | `bearer_token` from `POST /xchat/tokens {"app_only": true}` |
| Private key blob | `private_keys_b64` from `POST /xchat/users` |
| Signing key version | `public_key_version` from `POST /xchat/users` |

If your Chat XDK version reads only v0 messages (0.5.x), switch simulated
users to v0 with `PUT /xchat/config {"features": {"v1_send": false}}`.

## GitHub Actions

```yaml
name: bot e2e
on: [push, pull_request]

jobs:
  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-go@v5
        with:
          go-version: "1.21"

      - uses: actions/setup-python@v5
        with:
          python-version: "3.12"

      - name: Install the playground
        run: go install github.com/xdevplatform/playground/cmd/playground@latest

      - name: Start the playground
        run: |
          playground start --port 8080 --host 127.0.0.1 > playground.log 2>&1 &
          for i in $(seq 1 60); do
            curl -fsS http://127.0.0.1:8080/health > /dev/null && exit 0
            sleep 1
          done
          cat playground.log
          exit 1

      - name: Seed X Chat users
        run: |
          B=http://127.0.0.1:8080
          curl -fsS -X PUT $B/xchat/config -d '{"stream_keepalive_ms": 1000}'
          curl -fsS -X POST $B/xchat/users -d '{"username": "mybot"}' > bot.json
          curl -fsS -X POST $B/xchat/users -d '{"username": "alice"}' > alice.json
          curl -fsS -X POST $B/xchat/tokens -d '{"app_only": true}' > app.json
          curl -fsS -X POST $B/xchat/follows -d "{\"source_user_id\": \"$(jq -r .user_id bot.json)\", \"target_user_id\": \"$(jq -r .user_id alice.json)\"}"
          {
            echo "X_API_BASE_URL=$B"
            echo "CHAT_XDK_API_BASE_URL=$B"
            echo "BOT_USER_ID=$(jq -r .user_id bot.json)"
            echo "ALICE_USER_ID=$(jq -r .user_id alice.json)"
            echo "X_ACCESS_TOKEN=$(jq -r .access_token bot.json)"
            echo "X_BEARER_TOKEN=$(jq -r .bearer_token app.json)"
            echo "CHAT_PRIVATE_KEYS_B64=$(jq -r .private_keys_b64 bot.json)"
            echo "CHAT_SIGNING_KEY_VERSION=$(jq -r .public_key_version bot.json)"
          } >> "$GITHUB_ENV"

      - name: Install the bot
        run: pip install -r requirements.txt

      - name: Run the bot and talk to it
        run: |
          python -m my_bot > bot.log 2>&1 &
          python tests/e2e_playground.py

      - name: Logs
        if: failure()
        run: cat playground.log bot.log
```

`tests/e2e_playground.py` drives the conversation through the management
API, which needs nothing but the standard library:

```python
import json, os, time, urllib.request

B = os.environ["X_API_BASE_URL"]
BOT, ALICE = os.environ["BOT_USER_ID"], os.environ["ALICE_USER_ID"]

def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(B + path, data=data, method=method)
    with urllib.request.urlopen(req) as resp:
        return json.load(resp)

# alice sends the bot an encrypted message.
sent = call("POST", f"/xchat/users/{ALICE}/messages", {"to": BOT, "text": "hello"})

# Wait for the bot's reply, decrypted and verified as alice sees it.
deadline = time.time() + 60
while time.time() < deadline:
    view = call("GET", f"/xchat/users/{ALICE}/conversations/{BOT}/messages")["data"]
    replies = [m for m in view if m["sender_id"] == BOT and m["type"] == "Message"
               and int(m["sequence_id"]) > int(sent["id"])]
    if replies:
        assert replies[-1]["verified"], "the reply's signature did not verify"
        print("bot replied:", replies[-1]["text"])
        break
    time.sleep(0.5)
else:
    raise SystemExit("no reply from the bot")
```

To send a photo, add `"image_base64"` (and optionally `"filename"`) to the
message body; the simulated user encrypts and uploads it like an X client.
When the bot replies with an image, download and decrypt it as alice with
`GET /xchat/users/{alice}/conversations/{bot}/media/{media_hash_key}`.

## Running fully offline

At startup the playground downloads the public X API OpenAPI spec and the
pricing table unless they are cached in its home directory (a cache is
used for 24 hours and must not be empty). To keep a job off the network,
seed both caches before `playground start`:

```bash
mkdir -p ~/.playground
# a saved copy of https://api.x.com/2/openapi.json, or the X Chat subset in
# this repository: internal/playground/testdata/xchat_openapi.json
cp openapi.json ~/.playground-openapi-cache.json
echo '{"eventTypePricing": {"Post": 0.005}, "requestTypePricing": {}, "defaultCost": 0}' \
  > ~/.playground/.playground-pricing-cache.json
```

The X Chat routes themselves never contact X.

## Example: the xchat-agent-skeleton bot

`scripts/xchat/e2e/test_skeleton_e2e.py` runs the
[`xchat-agent-skeleton`](https://github.com/xdevplatform/xchat-agent-skeleton)
bot (`python -m xchat_bot.main`) as a separate process against the
playground, with a local stand-in for the xAI API, entirely offline. A
simulated user sends it encrypted text, an encrypted photo and an
`/imagine` request; the test checks that the bot decrypts them, that its
replies decrypt and verify, and that the generated image it uploads
decrypts byte for byte.

The skeleton hard-codes `https://api.x.com` and `https://api.x.ai`, so the
test applies `scripts/xchat/e2e/xchat-agent-skeleton-base-url.patch`, which
adds `X_API_BASE_URL` and `XAI_API_BASE_URL` overrides (production stays the
default). The simulation also surfaced a skeleton bug: it looks for
`media_hash_key` directly in `content.attachments`, but the Chat XDK decodes
those as the Thrift union (`{"media": {...}}`), so inbound photos are
dropped, against the real API too.
`xchat-agent-skeleton-inbound-attachments.patch` fixes that; without it the
photo test checks the bot's text-only reply instead.

```bash
git clone https://github.com/xdevplatform/xchat-agent-skeleton /tmp/skeleton
git -C /tmp/skeleton am "$PWD"/scripts/xchat/e2e/xchat-agent-skeleton-base-url.patch
git -C /tmp/skeleton am "$PWD"/scripts/xchat/e2e/xchat-agent-skeleton-inbound-attachments.patch  # optional
python3 -m venv /tmp/skel-venv
/tmp/skel-venv/bin/pip install chatxdk==0.5.2 xdk
XCHAT_SKELETON_DIR=/tmp/skeleton XCHAT_SKELETON_PYTHON=/tmp/skel-venv/bin/python \
  python3 -I scripts/xchat/e2e/test_skeleton_e2e.py -v
```

The skeleton's code calls the Chat XDK's positional API, which 0.5.2 is the
newest release to offer, so the test pins it and switches simulated users to
v0 messages, as clients do when the `v1_send` switch is off.
