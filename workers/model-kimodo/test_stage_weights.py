"""Tests for stage_weights.py and kimodo_weights.py: the Hub file list, both
checksum gates, the gated-repo refusal, the adapter rewrite, the manifest, and
the cold-start proof that reads it back.

The Hub is replaced by an opener that serves the same JSON shape the real
`/api/models/<repo>/revision/<sha>?blobs=true` returns (siblings with
`rfilename`, `size`, `blobId` and, for LFS files, `lfs.sha256`); the digests
are computed from the served bytes exactly as the Hub computes them.

Run (from this directory):
    python3 -I -m unittest test_stage_weights
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kimodo_weights  # noqa: E402
import stage_weights  # noqa: E402

ADAPTER = json.dumps({"base_model_name_or_path": "meta-llama/Meta-Llama-3-8B-Instruct", "r": 16}).encode()
CONFIG_JSON = json.dumps({"_name_or_path": "meta-llama/Meta-Llama-3-8B-Instruct"}).encode()


def git_blob_id(data: bytes) -> str:
    return hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()


def repo_contents() -> dict:
    """Small stand-ins for each pinned repository's real file list."""
    return {
        "nvidia/Kimodo-SOMA-SEED-v1.1": {
            ".gitattributes": (b"*.safetensors filter=lfs", False),
            "README.md": (b"# card", False),
            "LICENSE": (b"NVIDIA Open Model License", False),
            "config.yaml": (b"fps: 30\n", False),
            "model.safetensors": (b"\x00kimodo-weights" * 32, True),
            "stats/motion/body/mean.npy": (b"\x93NUMPY-mean", True),
        },
        "McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp": {
            "adapter_config.json": (ADAPTER, False),
            "adapter_model.safetensors": (b"\x00mntp" * 16, True),
            "config.json": (CONFIG_JSON, False),
            "tokenizer.json": (b'{"model": {}}', False),
        },
        "McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp-supervised": {
            "adapter_config.json": (ADAPTER, False),
            "adapter_model.safetensors": (b"\x00supervised" * 16, True),
        },
        "meta-llama/Meta-Llama-3-8B-Instruct": {
            "LICENSE": (b"META LLAMA 3 COMMUNITY LICENSE AGREEMENT", False),
            "config.json": (CONFIG_JSON, False),
            "model-00001-of-00004.safetensors": (b"\x00llama" * 64, True),
            "original/consolidated.00.pth": (b"\x00duplicate" * 64, True),
        },
    }


class FakeResp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def make_opener(contents=None, corrupt=None, refuse_gated=False, wrong_sha=None):
    contents = contents or repo_contents()
    pins = {p["repo"]: p for p in kimodo_weights.PINS}
    seen = []

    def opener(req, timeout=None):
        url = req.full_url
        seen.append((url, req.get_header("Authorization")))
        if url.startswith(stage_weights.HUB + "/api/models/"):
            repo = url[len(stage_weights.HUB + "/api/models/"):].split("/revision/")[0]
            siblings = []
            for name, (data, lfs) in contents[repo].items():
                sib = {"rfilename": name, "size": len(data), "blobId": git_blob_id(data)}
                if lfs:
                    sib["lfs"] = {"sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}
                siblings.append(sib)
            sha = wrong_sha if wrong_sha and repo == "nvidia/Kimodo-SOMA-SEED-v1.1" else pins[repo]["revision"]
            return FakeResp(json.dumps({"sha": sha, "siblings": siblings}).encode())
        repo, rest = url[len(stage_weights.HUB) + 1:].split("/resolve/")
        name = rest.split("/", 1)[1]
        if refuse_gated and pins[repo]["gated"]:
            raise urllib.error.HTTPError(url, 403, "gated", {}, None)
        data = contents[repo][name][0]
        if name == corrupt:
            data = data[:-1] + b"!"
        return FakeResp(data)

    opener.seen = seen
    return opener


class StageTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_stages_every_wanted_file_and_writes_the_manifest(self):
        opener = make_opener()
        manifest = stage_weights.stage(self.out, "hf_test", opener=opener)
        self.assertEqual(manifest["revision"], kimodo_weights.STAGED_REVISION)
        names = set(manifest["files"])
        self.assertIn("checkpoints/Kimodo-SOMA-SEED-v1.1/model.safetensors", names)
        self.assertIn("checkpoints/Kimodo-SOMA-SEED-v1.1/LICENSE", names)
        self.assertIn("text-encoders/meta-llama/Meta-Llama-3-8B-Instruct/LICENSE", names)
        self.assertFalse(any(n.endswith((".gitattributes", "README.md")) for n in names))
        self.assertFalse(any("/original/" in n for n in names), "the 16 GB original/ duplicate must be skipped")
        self.assertFalse((self.out / "text-encoders/meta-llama/Meta-Llama-3-8B-Instruct/original").exists())
        self.assertEqual((self.out / "REVISION").read_text().strip(), kimodo_weights.STAGED_REVISION)
        on_disk = json.loads((self.out / "MANIFEST.json").read_text())
        self.assertEqual(on_disk, manifest)
        for rel, meta in manifest["files"].items():
            path = self.out / rel
            self.assertEqual(meta["size"], path.stat().st_size)
            self.assertEqual(meta["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())

    def test_downloads_are_pinned_to_the_commit_and_carry_the_token(self):
        opener = make_opener()
        stage_weights.stage(self.out, "hf_test", opener=opener)
        for url, auth in opener.seen:
            self.assertEqual(auth, "Bearer hf_test")
            if "/resolve/" in url:
                self.assertTrue(any(f"/resolve/{p['revision']}/" in url for p in kimodo_weights.PINS), url)

    def test_adapters_point_at_the_mounted_llama_and_config_json_is_untouched(self):
        manifest = stage_weights.stage(self.out, "hf_test", opener=make_opener())
        want = "/weights/kimodo/text-encoders/meta-llama/Meta-Llama-3-8B-Instruct"
        for rel in kimodo_weights.ADAPTER_CONFIGS:
            self.assertEqual(json.loads((self.out / rel).read_text())["base_model_name_or_path"], want)
            self.assertEqual(manifest["files"][rel]["rewritten"], f"base_model_name_or_path={want}")
        cfg = self.out / "text-encoders/McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp/config.json"
        self.assertEqual(json.loads(cfg.read_text())["_name_or_path"], "meta-llama/Meta-Llama-3-8B-Instruct")

    def test_a_corrupt_lfs_file_fails_the_stage(self):
        with self.assertRaises(SystemExit) as ctx:
            stage_weights.stage(self.out, "hf_test", opener=make_opener(corrupt="model.safetensors"))
        self.assertIn("sha256", str(ctx.exception))
        self.assertFalse((self.out / "REVISION").exists())

    def test_a_corrupt_plain_file_fails_its_git_blob_check(self):
        with self.assertRaises(SystemExit) as ctx:
            stage_weights.stage(self.out, "hf_test", opener=make_opener(corrupt="config.yaml"))
        self.assertIn("git-sha1", str(ctx.exception))

    def test_no_token_refuses_before_downloading_the_gated_base(self):
        opener = make_opener()
        with self.assertRaises(SystemExit) as ctx:
            stage_weights.stage(self.out, None, opener=opener)
        self.assertIn("HF_TOKEN is required", str(ctx.exception))
        self.assertFalse(any("meta-llama" in url for url, _ in opener.seen))

    def test_an_unaccepted_license_names_the_click(self):
        with self.assertRaises(SystemExit) as ctx:
            stage_weights.stage(self.out, "hf_test", opener=make_opener(refuse_gated=True))
        self.assertIn("https://huggingface.co/meta-llama/Meta-Llama-3-8B-Instruct", str(ctx.exception))
        self.assertIn("Meta Llama 3 Community License", str(ctx.exception))

    def test_a_hub_answer_for_another_commit_is_refused(self):
        with self.assertRaises(SystemExit) as ctx:
            stage_weights.stage(self.out, "hf_test", opener=make_opener(wrong_sha="0" * 40))
        self.assertIn("not the pinned", str(ctx.exception))

    def test_an_adapter_with_an_unexpected_base_is_refused(self):
        contents = repo_contents()
        contents["McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp"]["adapter_config.json"] = (
            json.dumps({"base_model_name_or_path": "someone/else"}).encode(),
            False,
        )
        with self.assertRaises(SystemExit) as ctx:
            stage_weights.stage(self.out, "hf_test", opener=make_opener(contents))
        self.assertIn("changed upstream", str(ctx.exception))

    def test_a_rerun_skips_files_already_staged(self):
        stage_weights.stage(self.out, "hf_test", opener=make_opener())
        opener = make_opener()
        stage_weights.stage(self.out, "hf_test", opener=opener)
        # Adapter configs were rewritten (their size changed), so only they re-download.
        resolved = [u for u, _ in opener.seen if "/resolve/" in u]
        self.assertTrue(all(u.endswith("adapter_config.json") for u in resolved), resolved)


class ColdStartProofTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name)
        self.manifest = stage_weights.stage(self.out, "hf_test", opener=make_opener())

    def tearDown(self):
        self.tmp.cleanup()

    def test_a_complete_tree_verifies_and_warms(self):
        manifest = kimodo_weights.verify_tree(str(self.out))
        self.assertEqual(manifest["revision"], kimodo_weights.STAGED_REVISION)
        warm = kimodo_weights.warm_page_cache(str(self.out), manifest, min_bytes=1)
        self.assertEqual(warm["files"], len(manifest["files"]))
        self.assertEqual(warm["bytes"], sum(m["size"] for m in manifest["files"].values()))

    def test_a_tree_without_revision_is_not_staged(self):
        (self.out / "REVISION").unlink()
        with self.assertRaises(FileNotFoundError) as ctx:
            kimodo_weights.verify_tree(str(self.out))
        self.assertIn("cloudbuild.weights.yaml", str(ctx.exception))

    def test_a_tree_for_other_pins_is_refused(self):
        (self.out / "REVISION").write_text("nvidia/Kimodo-SMPLX-RP-v1@000000000000\n")
        with self.assertRaises(ValueError):
            kimodo_weights.verify_tree(str(self.out))

    def test_a_truncated_shard_is_refused(self):
        shard = self.out / "checkpoints/Kimodo-SOMA-SEED-v1.1/model.safetensors"
        shard.write_bytes(shard.read_bytes()[:-1])
        with self.assertRaises(ValueError) as ctx:
            kimodo_weights.verify_tree(str(self.out))
        self.assertIn("model.safetensors", str(ctx.exception))

    def test_a_missing_file_is_refused(self):
        os.remove(self.out / "text-encoders/meta-llama/Meta-Llama-3-8B-Instruct/config.json")
        with self.assertRaises(FileNotFoundError):
            kimodo_weights.verify_tree(str(self.out))


class PinsTest(unittest.TestCase):
    def test_only_the_cleared_kimodo_checkpoint_is_pinned(self):
        kimodo = [p["repo"] for p in kimodo_weights.PINS if "Kimodo" in p["repo"]]
        self.assertEqual(kimodo, ["nvidia/Kimodo-SOMA-SEED-v1.1"])

    def test_every_pin_is_a_full_commit_sha(self):
        for pin in kimodo_weights.PINS:
            self.assertRegex(pin["revision"], r"^[0-9a-f]{40}$")

    def test_git_blob_digest_matches_git(self):
        # `printf 'hello\n' | git hash-object --stdin`
        with tempfile.NamedTemporaryFile(delete=False) as fh:
            fh.write(b"hello\n")
        try:
            self.assertEqual(
                stage_weights.file_digest(Path(fh.name), "git-sha1"), "ce013625030ba8dba906f756967f9e9ca394464a"
            )
        finally:
            os.unlink(fh.name)


if __name__ == "__main__":
    unittest.main()
