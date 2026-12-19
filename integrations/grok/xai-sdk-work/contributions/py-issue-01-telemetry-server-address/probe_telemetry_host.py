"""Which server.address / server.port do chat spans report when api_host is not api.x.ai?"""

from fake import FakeChat, serve
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from xai_sdk import Client
from xai_sdk.chat import user
from xai_sdk.proto import chat_pb2

exporter = InMemorySpanExporter()
provider = TracerProvider()
provider.add_span_processor(SimpleSpanProcessor(exporter))
trace.set_tracer_provider(provider)

svc = FakeChat()
svc.unary = chat_pb2.GetChatCompletionResponse(
    outputs=[chat_pb2.CompletionOutput(index=0, message=chat_pb2.CompletionMessage(content="x", role=2))]
)
with serve(svc) as port:
    client = Client(api_key="k", api_host=f"localhost:{port}", use_insecure_channel=True)
    client.chat.create("grok-4.7", messages=[user("hi")]).sample()
span = exporter.get_finished_spans()[-1]
print("api_host = localhost:%d" % port)
print("span server.address =", span.attributes.get("server.address"), " server.port =", span.attributes.get("server.port"))
