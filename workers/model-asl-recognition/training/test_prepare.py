"""Pure logic of prepare_popsign.py: listing parsing, signer ids, the task
plan, saved plans and the background GCS sink (no MediaPipe or network)."""

import io
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))

import prepare_popsign  # noqa: E402
from prepare_popsign import (  # noqa: E402
    SPLITS,
    Output,
    TeeReader,
    ThreadedSink,
    load_plan,
    parse_listing,
    plan,
    signer_from_filename,
)

LISTING = """<html><body><a href="../">Parent Directory</a>
<a href="TV.tar">TV.tar</a> <a href="after.tar">after.tar</a>
<a href="TV.tar">TV.tar</a> <a href="?C=M;O=A">sort</a> <a href="notes/">notes/</a>
</body></html>"""


def test_listing_yields_sorted_unique_archive_names_only():
    assert parse_listing(LISTING) == ["TV", "after"]


def test_signer_comes_from_the_participant_id_in_the_file_name():
    name = "TV/gtsignstudy4a.8039-TV-2023_01_31_13_46_35.441-15.mp4"
    assert signer_from_filename(name) == "8039"


def test_file_without_a_participant_id_is_rejected():
    with pytest.raises(ValueError):
        signer_from_filename("TV/random-clip.mp4")


def test_plan_orders_splits_then_signs():
    listings = {"train": ["b", "a"], "val": ["a"], "test": ["c"]}
    assert plan(listings) == [("train", "b"), ("train", "a"), ("val", "a"), ("test", "c")]
    assert set(SPLITS) == {"train", "val", "test"}


def test_saved_plan_is_read_without_touching_the_network(tmp_path):
    saved = tmp_path / "plan.json"
    saved.write_text(json.dumps({"plan": [["test", "TV"], ["val", "after"]]}))
    assert load_plan(str(saved)) == [("test", "TV"), ("val", "after")]


def test_tee_reader_hashes_and_copies_every_byte():
    sink = io.BytesIO()
    tee = TeeReader(io.BytesIO(b"x" * 10_000), sink)
    assert io.BufferedReader(tee).read() == b"x" * 10_000
    assert tee.bytes == 10_000 and sink.getvalue() == b"x" * 10_000
    import hashlib

    assert tee.sha.hexdigest() == hashlib.sha256(b"x" * 10_000).hexdigest()


class _Writer:
    def __init__(self, fail_at=None):
        self.parts, self.closed, self.fail_at = [], False, fail_at

    def write(self, b):
        if self.fail_at is not None and len(self.parts) == self.fail_at:
            raise OSError("upload failed")
        self.parts.append(b)

    def close(self):
        self.closed = True


def test_threaded_sink_writes_in_order_and_closes():
    w = _Writer()
    sink = ThreadedSink(w, depth=2)
    for i in range(50):
        sink.write(bytes([i]))
    sink.close()
    assert b"".join(w.parts) == bytes(range(50)) and w.closed


def test_threaded_sink_surfaces_an_upload_error_on_close():
    sink = ThreadedSink(_Writer(fail_at=3))
    for i in range(10):
        try:
            sink.write(bytes([i]))
        except OSError:
            break
    with pytest.raises(OSError, match="upload failed"):
        sink.close()


def _tar(names_sizes):
    import tarfile

    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for name, size in names_sizes:
            info = tarfile.TarInfo(name)
            info.size = size
            tar.addfile(info, io.BytesIO(bytes([65 + len(name) % 26]) * size))
    return buf.getvalue()


class _Resp(io.BytesIO):
    def __init__(self, body, length):
        super().__init__(body)
        self.headers = {"Content-Length": str(length)}


def _serve(monkeypatch, body, length):
    monkeypatch.setattr(prepare_popsign, "fetch", lambda url, timeout=0: _Resp(body, length))


def test_download_keeps_the_complete_clips_of_an_archive_the_host_serves_truncated(tmp_path, monkeypatch):
    # PopSign's test/into.tar is cut off inside its last member: the host sends
    # every byte it advertises, and no retry can ever get more.
    full = _tar([("into/a.8035-into-1.mp4", 3000), ("into/b.8036-into-2.mp4", 3000), ("into/c.8037-into-3.mp4", 3000)])
    cut = full[: 2 * (512 + 3072) + 512 + 1300]  # inside the third clip's data
    _serve(monkeypatch, cut, len(cut))
    tmp, files, tee, truncated = prepare_popsign._download("u", "test", "into", Output(str(tmp_path)), None)
    assert truncated is True
    assert [Path(f).name for f in files] == ["a.8035-into-1.mp4", "b.8036-into-2.mp4"]
    assert sorted(p.name for p in tmp.iterdir()) == ["a.8035-into-1.mp4", "b.8036-into-2.mp4"]
    assert tee.bytes == len(cut)


def test_download_retries_a_stream_that_drops_before_the_advertised_length(tmp_path, monkeypatch):
    import tarfile

    full = _tar([("x/a.8035-x-1.mp4", 3000), ("x/b.8036-x-2.mp4", 3000)])
    cut = full[:4000]
    _serve(monkeypatch, cut, len(full))
    with pytest.raises((tarfile.TarError, EOFError, OSError)):
        prepare_popsign._download("u", "test", "x", Output(str(tmp_path)), None)


def test_download_of_a_whole_archive_is_not_truncated(tmp_path, monkeypatch):
    full = _tar([("x/a.8035-x-1.mp4", 3000)])
    _serve(monkeypatch, full, len(full))
    _tmp, files, tee, truncated = prepare_popsign._download("u", "test", "x", Output(str(tmp_path)), None)
    assert truncated is False and len(files) == 1 and tee.bytes == len(full)
