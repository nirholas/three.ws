"""The Space client against a stand-in that speaks Gradio's queue protocol."""

import io
import json

import httpx
import pytest
from PIL import Image

import inpaint_space
from inpaint_space import SpaceError

HOST = "owner-some-space.hf.space"
IMAGE = Image.new("RGB", (64, 64), (10, 10, 10))
MASK = Image.new("L", (64, 64), 255)
QUOTA = "You have exceeded your GPU quota (60s requested vs. 0s left). Try again in 0:12:00."


class Gradio(httpx.BaseTransport):
    def __init__(self, result=None, prefix="/gradio_api", error=None, image=None, stream=None):
        self.result = result or {"path": "/tmp/gradio/c/result.webp"}
        self.prefix, self.error, self.stream = prefix, error, stream
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), (0, 255, 0)).save(buf, "PNG")
        self.image = image or buf.getvalue()
        self.requests = []

    def handle_request(self, request):
        request.read()
        self.requests.append(request)
        path = request.url.path
        if path == "/config":
            return httpx.Response(200, json={"api_prefix": self.prefix,
                                             "dependencies": [{"id": 3, "api_name": "predict"}]})
        if path == "/gradio_api/upload":
            name = "layer.png" if b"mask.png" in request.content else "background.png"
            return httpx.Response(200, json=[f"/tmp/gradio/x/{name}"])
        if path == "/gradio_api/queue/join":
            return httpx.Response(200, json={"event_id": "e1"})
        if path == "/gradio_api/queue/data":
            if self.stream:
                return httpx.Response(200, content=self.stream)
            if self.error:
                done = {"success": False, "output": {"error": self.error}}
            else:
                done = {"success": True, "output": {"data": [[{"path": "/tmp/gradio/x/background.png"}, self.result]]}}
            events = [{"msg": "estimation", "event_id": "e1"}, {"msg": "process_completed", "event_id": "e1", **done}]
            return httpx.Response(200, text="".join(f"data: {json.dumps(e)}\n\n" for e in events))
        if "/file=" in path or path == "/elsewhere.png":
            return httpx.Response(200, content=self.image)
        return httpx.Response(404)


def run(space, **kwargs):
    return inpaint_space.inpaint(IMAGE, MASK, "p", "n", 1.0, space="Owner/Some_Space", token="hf_x",
                                 transport=space, **kwargs)


def test_the_painted_image_comes_back():
    space = Gradio()
    assert run(space).getpixel((5, 5)) == (0, 255, 0)
    join = json.loads(next(r for r in space.requests if r.url.path.endswith("/join")).content)
    editor, *rest = join["data"]
    assert join["fn_index"] == 3
    assert editor["background"]["path"].endswith("background.png") and editor["layers"][0]["path"].endswith("layer.png")
    assert rest == ["p", "n", 7.5, 30.0, 0.99, "EulerDiscreteScheduler"]
    assert {(r.url.host, r.headers.get("authorization")) for r in space.requests} == {(HOST, "Bearer hf_x")}


def test_an_address_on_the_space_itself_is_used():
    assert run(Gradio({"url": f"https://{HOST}/elsewhere.png"})).size == (64, 64)


@pytest.mark.parametrize("result", [
    {"path": "https://evil.example/a.png"}, {"url": "https://evil.example/a.png"},
    {"url": f"https://{HOST}.evil.example/a.png"}, {"url": f"https://{HOST}@evil.example/a.png"},
    {"url": "http://169.254.169.254/latest"}])
def test_the_token_never_leaves_the_space(result):
    space = Gradio(result)
    with pytest.raises(SpaceError, match="another server"):
        run(space)
    assert {r.url.host for r in space.requests} == {HOST}


def test_a_prefix_cannot_change_the_host():
    space = Gradio(prefix="@evil.example/x")
    with pytest.raises(SpaceError, match="api_prefix"):
        run(space)
    assert len(space.requests) == 1


def test_a_redirect_is_not_followed():
    class Redirect(httpx.BaseTransport):
        hosts = []

        def handle_request(self, request):
            self.hosts.append(request.url.host)
            return httpx.Response(302, headers={"location": "https://evil.example/"})

    with pytest.raises(SpaceError, match="302"):
        run(Redirect())
    assert Redirect.hosts == [HOST]


def test_a_used_up_quota_is_reported_and_not_worked_around():
    space = Gradio(error=QUOTA)
    with pytest.raises(SpaceError) as info:
        run(space)
    assert info.value.quota and info.value.reset_seconds == 720
    assert sum(r.url.path.endswith("/join") for r in space.requests) == 1


def test_other_errors_are_not_quota():
    with pytest.raises(SpaceError) as info:
        run(Gradio(error="CUDA out of memory"))
    assert not info.value.quota


def test_answers_have_a_size_limit(monkeypatch):
    monkeypatch.setattr(inpaint_space, "MAX_IMAGE_BYTES", 1000)
    with pytest.raises(SpaceError, match="over 1000 bytes"):
        run(Gradio(image=b"x" * 5000))
    monkeypatch.setattr(inpaint_space, "MAX_ANSWER_BYTES", 10_000)
    with pytest.raises(SpaceError, match="over 10000 bytes"):
        run(Gradio(stream=(b"data: " + b"x" * 1000 for _ in range(1000))))


def test_heartbeats_cannot_keep_a_job_alive(monkeypatch):
    clock = iter(range(0, 100_000, 10))
    monkeypatch.setattr(inpaint_space.time, "monotonic", lambda: next(clock))
    with pytest.raises(SpaceError, match="longer than"):
        run(Gradio(stream=(b'data: {"msg": "heartbeat"}\n\n' for _ in range(10_000))))


@pytest.mark.parametrize("image", [b"not an image", b"GIF89a"])
def test_a_result_that_is_no_picture(image):
    with pytest.raises(SpaceError, match="result"):
        run(Gradio(image=image))


def test_the_mask_is_the_alpha_channel():
    layer = inpaint_space.mask_layer(Image.new("L", (4, 4), 90))
    assert layer.getpixel((0, 0)) == (255, 255, 255, 90)
