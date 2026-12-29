from __future__ import annotations

import json
from pathlib import Path

from photo_to_part.report import render_html

READ = Path(__file__).parent / "fixtures" / "bracket" / "read.json"
EVIL = "<script>alert(1)</script><img src=x onerror=alert(2)>"


def minimal_report() -> dict[str, object]:
    spec = json.loads(READ.read_text())["response"]
    spec["name"] = EVIL
    spec["questions"] = [EVIL]
    spec["features"][0]["dimensions"][0]["basis"] = EVIL
    total = {
        "prompt_text_tokens": 1,
        "prompt_image_tokens": 2,
        "cached_prompt_tokens": 0,
        "completion_tokens": 3,
        "reasoning_tokens": 4,
        "cost_usd": 0.01,
        "cost_source": "estimate",
        "seconds": 0.0,
    }
    return {
        "spec": spec,
        "usage": {"total": total, "steps": [{"step": EVIL, **total}]},
        "rounds": [
            {
                "number": 1,
                "built": True,
                "error": "",
                "fixes": 0,
                "build_seconds": 1.0,
                "renders": {},
                "review": {
                    "summary": EVIL,
                    "mismatches": [
                        {
                            "feature": EVIL,
                            "kind": "missing",
                            "severity": "high",
                            "description": EVIL,
                            "parameter": "",
                            "suggested_value_mm": None,
                        }
                    ],
                },
                "high": 1,
                "medium": 0,
                "next_step": EVIL,
                "changes": [EVIL],
            }
        ],
        "final_round": 1,
        "known": [{"text": EVIL}],
        "material": {"name": "PLA"},
        "model": EVIL,
        "photos": [],
        "seconds": 1.0,
        "replayed_from_fixtures": True,
        "parameters": [{"name": EVIL, "value": 1.0, "comment": EVIL}],
    }


def test_model_text_is_escaped(tmp_path: Path) -> None:
    html = render_html(tmp_path, minimal_report())
    assert "<script>" not in html and "<img src=x" not in html
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in html
    assert "replayed recorded model answers" in html


def test_missing_images_are_skipped(tmp_path: Path) -> None:
    report = minimal_report()
    report["photos"] = ["photos/missing.jpg", "../../etc/passwd"]
    html = render_html(tmp_path, report)
    assert "data:image" not in html


def test_images_outside_the_run_folder_are_refused(tmp_path: Path) -> None:
    # report.json is read back from disk by rebuild, so its paths are not trusted.
    secret = tmp_path / "secret.png"
    secret.write_bytes(b"\x89PNG not really")
    run_dir = tmp_path / "run"
    (run_dir / "photos").mkdir(parents=True)
    (run_dir / "photos" / "link.png").symlink_to(secret)
    report = minimal_report()
    report["photos"] = ["../secret.png", "photos/link.png", str(secret)]
    html = render_html(run_dir, report)
    assert "data:image" not in html


def test_grok_written_parts_are_labelled(tmp_path: Path) -> None:
    report = minimal_report()
    assert "Written with Grok" not in render_html(tmp_path, report)
    report["written_with_grok"] = True
    assert "Written with Grok" in render_html(tmp_path, report)
