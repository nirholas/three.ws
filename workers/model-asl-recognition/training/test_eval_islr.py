"""eval_islr.py's signer-disjoint check reads splits.json the way train_islr.py
writes it: keyed by the split names the run actually used. A run trained with
--train-split test (the smoke configuration train_job.sh documents) must still
have its signers checked, not crash looking for a "train" key."""

import json
import sys

import numpy as np
import pytest

import eval_islr


def _shard(root, split, sign, signers):
    d = root / "landmarks" / split
    d.mkdir(parents=True, exist_ok=True)
    n = len(signers)
    np.savez(
        d / f"{sign}.npz",
        frames=np.zeros((n * 10, 390), np.float16),
        lengths=np.full(n, 10, np.int32),
        signers=np.array(signers),
        files=np.array([f"{sign}-{i}.mp4" for i in range(n)]),
        fps=np.full(n, 30.0, np.float32),
    )


def _main(monkeypatch, tmp_path, splits, eval_signers):
    _shard(tmp_path, "val", "hello", eval_signers)
    (tmp_path / "labels.json").write_text(json.dumps({"hello": 0}))
    (tmp_path / "splits.json").write_text(json.dumps(splits))
    monkeypatch.setattr(
        sys,
        "argv",
        ["eval_islr.py", "--model", str(tmp_path / "signs.tflite"), "--labels", str(tmp_path / "labels.json"),
         "--data", str(tmp_path), "--split", "val", "--report", str(tmp_path / "eval" / "report"),
         "--train-signers", str(tmp_path / "splits.json")],
    )
    eval_islr.main()


def test_overlap_found_when_training_used_other_split_names(monkeypatch, tmp_path):
    splits = {
        "test": {"clips": 2, "signers": ["s1", "s2"]},
        "val": {"clips": 1, "signers": ["s3"]},
        "train_val_signer_overlap": [],
    }
    with pytest.raises(SystemExit, match=r"val shares signers with training: \['s3'\]"):
        _main(monkeypatch, tmp_path, splits, ["s3", "s9"])


def test_training_signers_unions_every_split_entry():
    splits = {
        "train": {"clips": 2, "signers": ["a", "b"]},
        "val": {"clips": 1, "signers": ["c"]},
        "train_val_signer_overlap": [],
    }
    assert eval_islr.training_signers(splits) == {"a", "b", "c"}
