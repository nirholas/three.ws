"""A tiny configurable in-process Chat gRPC server for probes (no network, no API key)."""

import contextlib
from concurrent import futures

import grpc

from xai_sdk.proto import chat_pb2, chat_pb2_grpc, deferred_pb2


class FakeChat(chat_pb2_grpc.ChatServicer):
    def __init__(self):
        self.requests = []
        self.unary = chat_pb2.GetChatCompletionResponse()
        self.chunks: list = []
        self.deferred_status = deferred_pb2.DeferredStatus.DONE
        self.deferred_response = chat_pb2.GetChatCompletionResponse()

    def GetCompletion(self, request, context):
        self.requests.append(request)
        return self.unary

    def GetCompletionChunk(self, request, context):
        self.requests.append(request)
        yield from self.chunks

    def StartDeferredCompletion(self, request, context):
        self.requests.append(request)
        return deferred_pb2.StartDeferredResponse(request_id="req-1")

    def GetDeferredCompletion(self, request, context):
        if self.deferred_status == deferred_pb2.DeferredStatus.DONE:
            return chat_pb2.GetDeferredCompletionResponse(status=self.deferred_status, response=self.deferred_response)
        return chat_pb2.GetDeferredCompletionResponse(status=self.deferred_status)


@contextlib.contextmanager
def serve(servicer):
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=4))
    chat_pb2_grpc.add_ChatServicer_to_server(servicer, server)
    port = server.add_insecure_port("localhost:0")
    server.start()
    try:
        yield port
    finally:
        server.stop(None)
