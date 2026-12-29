"""The rembg client against a mock transport that follows workers/rembg's API."""

import base64
import io
import json

import httpx
import pytest
from PIL import Image

import matte
from conftest import cutout

SERVICE = "http://rembg:8080"
RESULT = f"{SERVICE}/files/rembg/t1.png"


def photo(size=(64, 64)) -> Image.Image:
    img = Image.new("RGB", size, (128, 128, 128))
    img.paste((200, 30, 30), (16, 16, 48, 48))
    return img


def png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class Service:
    def __init__(self, polls, result=None):
        self.polls = list(polls)
        self.result = png(cutout()) if result is None else result
        self.seen = []
        self.client = httpx.Client(transport=httpx.MockTransport(self.handle))

    def handle(self, request):
        self.seen.append((request.method, request.url.path, request.headers.get("authorization")))
        if request.url.path == "/remove":
            body = json.loads(request.content)
            assert body["model"] == "birefnet-general-lite"
            sent = Image.open(io.BytesIO(base64.b64decode(body["image"].split(",", 1)[1])))
            assert (sent.format, sent.mode) == ("PNG", "RGB")
            return httpx.Response(202, json={"task_id": "t1"})
        if request.url.path == "/tasks/t1":
            return httpx.Response(200, json=self.polls.pop(0))
        if str(request.url) == RESULT:
            return httpx.Response(200, content=self.result)
        return httpx.Response(404)

    def matte(self, img=None, **options):
        return matte.matte_photo(
            img or photo(), service_url=SERVICE + "/", api_key="k",
            client=self.client, sleep=lambda _s: None, **options,
        )


DONE = {"status": "done", "result_url": RESULT}


def test_alpha_rule():
    assert not matte.alpha_is_usable(photo())
    assert not matte.alpha_is_usable(photo().convert("RGBA"))
    assert not matte.alpha_is_usable(Image.new("RGBA", (64, 64), (0, 0, 0, 0)))
    assert matte.alpha_is_usable(cutout())
    # 1% of the pixels in each end bin is enough, 0.99% is not.
    for clear, usable in ((100, True), (99, False)):
        img = Image.new("RGBA", (100, 100), (9, 9, 9, 244))
        img.paste((9, 9, 9, 12), (0, 0, clear, 1))
        assert matte.alpha_is_usable(img) is usable
        img.paste((9, 9, 9, 13), (0, 0, clear, 1))
        assert not matte.alpha_is_usable(img)


def test_photo_is_cut_out_and_keeps_its_colours():
    service = Service([{"status": "running"}, DONE])
    out = service.matte()
    assert [s[:2] for s in service.seen] == [
        ("POST", "/remove"), ("GET", "/tasks/t1"), ("GET", "/tasks/t1"), ("GET", "/files/rembg/t1.png"),
    ]
    assert [s[2] for s in service.seen] == ["Bearer k"] * 3 + [None]
    assert out.getpixel((0, 0)) == (128, 128, 128, 0)
    assert out.getpixel((32, 32)) == (200, 30, 30, 255)


def test_only_the_services_own_files_skip_the_guarded_fetch(monkeypatch):
    fetched = []

    def guarded(url, **_kwargs):
        fetched.append(url)
        return png(cutout())

    monkeypatch.setattr(matte, "fetch_remote_bytes", guarded)
    others = ["https://storage.example/t1.png", "http://rembg:8080.evil.example/x", "http://rembg:80801/x"]
    for url in others:
        Service([{"status": "done", "result_url": url}]).matte()
    assert fetched == others


def test_a_private_address_elsewhere_is_refused():
    with pytest.raises(matte.MatteUnavailable, match="UnsafeUrlError"):
        Service([{"status": "done", "result_url": "http://127.0.0.1/x"}]).matte()


def test_a_cutout_of_another_size_is_resized():
    assert Service([DONE], png(cutout((32, 32)))).matte().size == (64, 64)


def test_an_existing_cutout_needs_no_service():
    service = Service([])
    assert matte.alpha_is_usable(service.matte(cutout()))
    assert service.seen == []
    assert matte.matte_photo(cutout(), service_url="", api_key="k").mode == "RGBA"


@pytest.mark.parametrize("reason", ["empty", "whole_frame"])
def test_a_photo_without_a_subject_is_not_a_service_fault(reason):
    with pytest.raises(matte.NoSubjectFound):
        Service([{"status": "failed", "reason": reason, "error": "no subject"}]).matte()


def test_an_empty_cutout_is_no_subject():
    with pytest.raises(matte.NoSubjectFound):
        Service([DONE], png(Image.new("RGBA", (64, 64), (0, 0, 0, 0)))).matte()


@pytest.mark.parametrize(
    "service",
    [
        Service([{"status": "failed", "error": "crashed"}]),
        Service([{"status": "done"}]),
        Service([["not", "a", "dict"]]),
        Service([DONE], b"not a png"),
    ],
)
def test_bad_answers_are_service_faults(service):
    with pytest.raises(matte.MatteUnavailable):
        service.matte()


def test_a_huge_result_is_refused(monkeypatch):
    monkeypatch.setattr(matte, "MAX_RESULT_BYTES", 10)
    with pytest.raises(matte.MatteUnavailable):
        Service([DONE]).matte()


def test_the_time_limit():
    with pytest.raises(matte.MatteUnavailable, match="within 0 s"):
        Service([{"status": "running"}]).matte(timeout_s=0)


def test_service_not_set():
    with pytest.raises(matte.MatteUnavailable, match="REMBG_SERVICE_URL"):
        matte.matte_photo(photo(), service_url="", api_key="k")
