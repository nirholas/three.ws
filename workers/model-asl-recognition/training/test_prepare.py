"""Pure logic of prepare_popsign.py: listing parsing, signer ids, the task
plan, saved plans and the background GCS sink (no MediaPipe or network)."""

import io
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from prepare_popsign import (  # noqa: E402
    SPLITS,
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
