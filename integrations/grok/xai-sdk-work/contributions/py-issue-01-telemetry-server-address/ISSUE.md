<!-- Title: [BUG] Telemetry spans report server.address "api.x.ai" and port 443 whatever api_host is -->

**Describe the bug**

Chat spans (`chat.sample`, `chat.stream`, `chat.parse`, `chat.defer`, ...) and video spans set
`server.address="api.x.ai"` and `server.port=443` as constants (`BaseChat._make_span_request_attributes` in
`src/xai_sdk/chat.py`, and the two `_make_span_request_attributes` helpers in `src/xai_sdk/video.py`). They don't use
the client's `api_host`, so when a client points elsewhere the spans name the wrong server:

- the US regional endpoint, which the docs show with the Python SDK
  (`Client(api_host="us.api.grok.com")`, [Regional endpoints](https://docs.grok.com/developers/advanced-api-usage/regions));
- an internal proxy or gateway (`api_host="llm-gateway.internal:8443"`);
- a local test server.

Because `server.address` / `server.port` are OpenTelemetry semantic-convention attributes, dashboards that split
latency or errors by endpoint put all of these under `api.x.ai:443`. For the regional endpoint in particular, users
can't use traces to confirm which endpoint served a request.

**To Reproduce**

```python
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from xai_sdk import Client
from xai_sdk.chat import user

exporter = InMemorySpanExporter()
provider = TracerProvider()
provider.add_span_processor(SimpleSpanProcessor(exporter))
trace.set_tracer_provider(provider)

client = Client(api_host="us.api.grok.com")
client.chat.create("grok-4.7", messages=[user("hi")]).sample()
span = exporter.get_finished_spans()[-1]
print(span.attributes["server.address"], span.attributes["server.port"])  # api.x.ai 443
```

(Reproduced without an API key against an in-process gRPC server on `localhost:<port>`: the span still says
`api.x.ai 443`.)

**Expected behavior**

`server.address` / `server.port` come from `api_host`: `us.api.grok.com` / `443` above, `localhost` / `<port>` for
a local server. `api.x.ai:443` remains the value for the default host.

**Proposed fix (happy to send a PR if this direction works for you)**

`chat.Client` and `video.Client` only receive the channel today, so the host needs to be passed down once:

1. `sync.Client._init` / `aio.Client._init` pass `api_host` to `chat.Client(...)` and `video.Client(...)` as a
   keyword argument defaulting to `"api.x.ai"`, so code that builds these sub-clients directly keeps working.
2. A helper in `client.py` splits it into `(address, port)`: `"host:port"` -> `(host, int(port))`, bare host ->
   `(host, 443)`, and gRPC target forms (`dns:///host:port`, `ipv4:...`) handled or left at the default.
3. `BaseChat` stores the pair and `_make_span_request_attributes` uses it; same for the video helpers.
4. Tests: the existing span tests build their client with `api_host=f"localhost:{port}"` and assert
   `"server.address": "api.x.ai"` / `"server.port": 443` (about 30 assertions in `tests/`), so they would switch to
   the test server's address and port, plus one test with the default host that keeps `api.x.ai` / `443`.

Because this changes ~30 existing assertions and the sub-client constructors, I'm opening an issue first, as
CONTRIBUTING.md asks for larger changes.

**SDK version:** 1.21.0 (`main` at 884ba42)
**Python version:** 3.12
