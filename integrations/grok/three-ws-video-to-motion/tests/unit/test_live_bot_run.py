"""The Mocap Studio template and the offline parts of its live run (scripts/live_bot_run.py); no network."""

import importlib.util
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("live_bot_run", ROOT / "scripts" / "live_bot_run.py")
assert _spec and _spec.loader
lbr = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(lbr)


def test_template_parses_into_name_instructions_and_one_scenario_per_starter():
    t = lbr.load_template()
    assert t["name"] == "Mocap Studio"
    assert "create_motion_from_video" in t["instructions"] and "```" not in t["instructions"]
    assert len(t["starters"]) == len(lbr.SCENARIOS) == 5


def test_template_lists_exactly_the_tools_the_server_has():
    from v2m.service import app

    m = re.search(r"MCP tools: ([^)]+)\)", lbr.load_template()["instructions"])
    assert m
    listed = {n.strip() for n in m.group(1).split(",")}
    served = set(re.findall(r'@mcp\.tool\(name="([a-z_]+)"', Path(app.__file__).read_text()))
    assert listed == served, (listed ^ served)


def test_starters_ask_only_for_samples_that_exist():
    # A starter once asked for a "squat-jump" sample the service never had; the bot could only say so.
    titles = [json.loads(p.read_text())["title"].lower()
              for p in (ROOT / "src" / "v2m" / "samples_data").glob("*/sample.json")]
    for s in lbr.load_template()["starters"]:
        m = re.search(r"\bthe (.+?) sample\b", s, re.I)
        if m:
            words = m.group(1).lower().split()
            assert any(all(w in title for w in words) for title in titles), (s, titles)


def test_status_comes_from_the_structured_content_xai_passes_through():
    out = json.dumps({"content": [{"type": "text", "text": "Job running.\n\n{\"status\": \"running\"}"}],
                      "structuredContent": {"job_id": "job_x", "status": "running"}, "isError": False})
    assert lbr.status_of({"output": out}) == "running"
    assert lbr.status_of({"output": "Job done.\n\n" + json.dumps({"status": "done"})}) == "done"
    assert lbr.status_of({"output": ""}) is None


def test_a_signed_link_without_its_signature_is_not_a_known_link():
    known = {"https://motion.three.ws/m/job_x?exp=1&sig=abc", "https://motion.three.ws/mcp"}
    assert lbr.url_known("https://motion.three.ws/m/job_x?exp=1&sig=abc", known)
    assert lbr.url_known("https://motion.three.ws", known)
    assert not lbr.url_known("https://motion.three.ws/m/job_x", known)
    assert not lbr.url_known("https://example.com/made-up.glb", known)


def test_cost_prefers_the_cost_xai_reports():
    assert lbr.cost_of("grok-4.7", {"cost_in_usd_ticks": 79_224_000}) == (0.0079224, False)
    usd, est = lbr.cost_of("grok-4.3", {"input_tokens": 1_000_000, "input_tokens_details": {"cached_tokens": 0},
                                        "output_tokens": 0})
    assert est and abs(usd - 1.25) < 1e-9
