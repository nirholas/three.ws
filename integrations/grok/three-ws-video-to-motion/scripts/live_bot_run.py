"""Live run of the Mocap Studio Grok Bot template through the xAI Responses API, with the MCP server as a remote tool.

The template's instructions (listings/grok-bot-bot-template.md) become the system prompt, and the MCP server is
given to Grok as a remote MCP tool, so xAI's servers call it the way a Grok Bot custom connector does. Each
conversation starter runs as a fresh thread. Nothing is mocked on the server side; the chat itself is simulated:

- Grok Bot films reference clips with its built-in Imagine; the API has no such tool here, so starters that need a
  clip get one made beforehand by scripts/imagine_clips.py (--clip-url), shown as an earlier bot message;
- --avatar-url replaces a placeholder model link in a starter, if one has it (the current starters have none);
- time: when a capture is still running at the end of a reply, the harness waits --wait seconds and sends
  "(a minute later) Any update?", at most --follow-ups times;
- one scripted answer when the bot asks a question before it has started any capture or retarget.

    set -a; . ~/.config/xai/env; set +a
    python scripts/live_bot_run.py OUT_DIR --clip-url https://vidgen.x.ai/... [--model grok-4.7] [--only 1,2]
                                   [--avatar-url URL] [--server https://motion.three.ws/mcp] [--budget 1.0]

Writes OUT_DIR/<model>-<n>.json per starter (every model call with its usage and cost) and OUT_DIR/summary.json.
Reads the key from XAI_API_KEY only. Spends xAI credit: about $0.05 to $0.40 a starter on grok-4.7.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / "listings" / "grok-bot-bot-template.md"
XAI = "https://api.x.ai/v1/responses"
TICKS_PER_USD = 10_000_000_000
# USD per million tokens (input, cached input, output), from GET /v1/language-models on 2026-12-19.
PRICES = {
    "grok-4.7": (2.0, 0.5, 6.0),
    "grok-4.6": (2.0, 0.5, 6.0),
    "grok-4.5": (2.0, 0.3, 6.0),
    "grok-4.3": (1.25, 0.2, 2.5),
    "grok-4.20-0309-reasoning": (1.25, 0.2, 2.5),
    "grok-4.20-0309-non-reasoning": (1.25, 0.2, 2.5),
    "grok-4.20-multi-agent-0309": (1.25, 0.2, 2.5),
}
URL_RE = re.compile(r"https?://[^\s\"'<>()\[\]`]+")
ACTIVE = {"queued", "fetch_pending", "fetching", "running", "pending", "processing", "pending_input"}

# Per starter: what a correct run calls (every inner list needs one of its tools), and the simulated context.
SCENARIOS = [
    {"prior": "clip", "expect": [["create_motion_from_video"], ["get_motion_job"]], "finish": True,
     "answer": "Use the Mannequin."},
    {"link": "kick", "expect": [["create_motion_from_video"], ["get_motion_job"]], "finish": True,
     "answer": "Use the Mannequin."},
    {"expect": [], "answer": "My VTuber model isn't online yet, so use one of your bundled characters."},
    {"expect": [["retarget_motion"]], "finish": True, "answer": "Go with your defaults."},
    {"expect": []},
]
KICK_URL = "https://upload.wikimedia.org/wikipedia/commons/e/e4/6-step_example.webm"  # CC BY 3.0, tests/clips.json


def section(md: str, heading: str) -> str:
    i = md.index(f"## {heading}")
    rest = md[i + len(heading) + 3:]
    j = rest.find("\n## ")
    return (rest if j < 0 else rest[:j]).strip()


def load_template() -> dict:
    md = TEMPLATE.read_text()
    name = section(md, "Name").splitlines()[0].strip()
    block = section(md, "Instructions")
    instructions = block.split("```", 2)[1].strip()
    starters = [m.group(1) for m in re.finditer(r"^\d+\.\s+(.+)$", section(md, "Conversation starters"), re.M)]
    return {"name": name, "instructions": instructions, "starters": starters}


def system_prompt(t: dict) -> str:
    return "\n".join([
        f'You are "{t["name"]}", a Grok Bot in a team chat. Your instructions follow.',
        "",
        t["instructions"],
        "",
        "# This chat (test harness)",
        "There is no video generation tool in this chat. If a reference clip is needed and none is in the thread, "
        "say what you would film and ask for a link instead. There is no clock: when a capture is still running, "
        "check get_motion_job a few times, and if it is still not done, end your reply with where it stands; you "
        "will be asked for an update later.",
    ])


def cost_of(model: str, usage: dict) -> tuple[float, bool]:
    if usage.get("cost_in_usd_ticks") is not None:
        return usage["cost_in_usd_ticks"] / TICKS_PER_USD, False
    p_in, p_cached, p_out = PRICES.get(model, (2.0, 0.5, 6.0))
    cached = (usage.get("input_tokens_details") or {}).get("cached_tokens", 0)
    fresh = usage.get("input_tokens", 0) - cached
    return (fresh * p_in + cached * p_cached + usage.get("output_tokens", 0) * p_out) / 1e6, True


def respond(key: str, body: dict) -> dict:
    data = json.dumps(body).encode()
    for attempt in range(5):
        req = urllib.request.Request(XAI, data=data, method="POST", headers={  # noqa: S310 - fixed https host
            "Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "v2m-live-test/1"})
        try:
            with urllib.request.urlopen(req, timeout=600) as resp:  # noqa: S310
                return json.loads(resp.read())
        except urllib.error.HTTPError as e:
            detail = e.read()[:500].decode("utf-8", "replace")
            if (e.code == 429 or e.code >= 500) and attempt < 4:
                time.sleep(2 * 2 ** attempt)
                continue
            raise RuntimeError(f"xAI HTTP {e.code}: {detail}") from None
    raise RuntimeError("xAI: retries exhausted")


def redact(s: str) -> str:
    return re.sub(r"((?:sig|signature|token|exp)=)[A-Za-z0-9%._~-]{8,}", r"\1<redacted>", s)


def parse_items(res: dict) -> tuple[list[dict], str]:
    calls, texts = [], []
    for o in res.get("output") or []:
        if o.get("type") == "mcp_call":
            calls.append({"name": o.get("name"), "arguments": o.get("arguments"), "output": o.get("output"),
                          "error": o.get("error")})
        elif o.get("type") == "message":
            texts += [c.get("text", "") for c in o.get("content") or [] if c.get("type") == "output_text"]
    return calls, "\n".join(texts).strip()


def status_of(call: dict) -> str | None:
    out = call.get("output") or ""
    try:
        body = json.loads(out[out.index("{"):]) if "{" in out else {}
    except ValueError:
        m = re.search(r'"status"\s*:\s*"(\w+)"', out)
        return m.group(1) if m else None
    if not isinstance(body, dict):
        return None
    # xAI passes the MCP result through: {"content": [...], "structuredContent": {...}, "isError": ...}
    sc = body.get("structuredContent") if isinstance(body.get("structuredContent"), dict) else body
    return sc.get("status")


def url_known(u: str, known: set[str]) -> bool:
    """A reply link counts as known when a tool result or the thread had it. A shortened form of a known link (a
    site root, a page without a fragment) is fine, but not one that drops a signed link's query string: the file and
    preview links only work with their exp and sig parameters."""
    for k in known:
        k = k.rstrip(".,;:!?*_")
        if k == u or (k.startswith(u) and k[len(u)] not in "?&"):
            return True
    return False


def run_starter(key: str, a, t: dict, idx: int, spend: dict) -> dict:
    sc = SCENARIOS[idx]
    starter = t["starters"][idx]
    user = starter
    sim: list[str] = []
    if idx == 3 and a.avatar_url:
        user = starter.replace("https://example.com/my-hero.glb", a.avatar_url)
        sim.append("starter link replaced with --avatar-url")
    if sc.get("link") == "kick":
        user = user + "\n" + KICK_URL
        sim.append("video link: a CC BY 3.0 Wikimedia Commons clip (not a kick)")
    inp: list[dict] = [{"role": "system", "content": system_prompt(t)}]
    if sc.get("prior") == "clip":
        inp.append({"role": "user", "content": starter})
        inp.append({"role": "assistant", "content": f"I filmed a reference clip with Imagine: {a.clip_url}\n"
                    "Does the move look right? Which character should it go on?"})
        user = "Looks right, go ahead."
        sim.append("earlier turns: the bot filmed the clip with Imagine (made by scripts/imagine_clips.py)")
    inp.append({"role": "user", "content": user})
    known = set(URL_RE.findall(system_prompt(t) + "\n" + json.dumps(inp)))
    log: dict = {"starter": idx + 1, "text": starter, "model": a.model, "server": a.server, "simulated": sim,
                 "model_calls": [], "tool_calls": [], "replies": [], "errors": []}
    tools = [{"type": "mcp", "server_url": a.server, "server_label": "three_ws_motion"}]
    prev = None
    pending = inp
    answered = follow = 0
    t0 = time.time()
    while True:
        if spend["usd"] >= a.budget:
            log["errors"].append(f"budget reached (${spend['usd']:.3f})")
            break
        body = {"model": a.model, "input": pending, "tools": tools}
        if prev:
            body["previous_response_id"] = prev
        try:
            res = respond(key, body)
        except RuntimeError as e:
            log["errors"].append(str(e))
            break
        prev = res.get("id")
        usage = res.get("usage") or {}
        usd, est = cost_of(a.model, usage)
        spend["usd"] += usd
        calls, text = parse_items(res)
        log["model_calls"].append({"at": datetime.now(UTC).isoformat(timespec="seconds"), "usd": round(usd, 6),
                                   "estimated": est, "usage": usage, "mcp_calls": len(calls)})
        for c in calls:
            known.update(URL_RE.findall(c.get("output") or ""))
            log["tool_calls"].append({"name": c["name"], "arguments": c["arguments"], "status": status_of(c),
                                      "error": c["error"], "output": redact(c.get("output") or "")[:3000]})
        if text:
            log["replies"].append(text)
        statuses = [s for c in log["tool_calls"] if c["name"] in ("create_motion_from_video", "get_motion_job",
                                                                     "retarget_motion", "make_loop")
                    if (s := c["status"])]
        still_running = bool(statuses) and statuses[-1] in ACTIVE
        started = any(c["name"] in ("create_motion_from_video", "retarget_motion") for c in log["tool_calls"])
        if not started and answered == 0 and sc.get("answer") and "?" in text:
            answered += 1
            sim.append(f"scripted answer: {sc['answer']!r}")
            pending = [{"role": "user", "content": sc["answer"]}]
            continue
        if still_running and follow < a.follow_ups:
            follow += 1
            sim.append(f"waited {a.wait} s, then asked for an update")
            time.sleep(a.wait)
            pending = [{"role": "user", "content": "(a minute later) Any update?"}]
            continue
        break
    log["seconds"] = round(time.time() - t0)
    called = {c["name"] for c in log["tool_calls"]}
    reply_urls = sorted({u.rstrip(".,;:!?*_") for r in log["replies"] for u in URL_RE.findall(r)})
    invented = [u for u in reply_urls if not url_known(u, known)]
    final = statuses[-1] if (statuses := [c["status"] for c in log["tool_calls"] if c["status"]]) else None
    log["checks"] = {
        "expected_tools": all(any(n in called for n in alts) for alts in sc["expect"]),
        "expected": ["|".join(x) for x in sc["expect"]],
        "tool_errors": [c["name"] for c in log["tool_calls"] if c["error"]],
        "invented_urls": invented,
        "replied": bool(log["replies"]),
        "final_status": final,
        "finished": (final in ("done", "failed", "cancelled")) if sc.get("finish") else None,
    }
    ch = log["checks"]
    ch["pass"] = (ch["expected_tools"] and not ch["invented_urls"] and ch["replied"] and not log["errors"]
                  and not ch["tool_errors"] and ch["finished"] is not False)
    log["replies"] = [redact(r) for r in log["replies"]]
    log["usd"] = round(sum(c["usd"] for c in log["model_calls"]), 6)
    return log


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("out", type=Path)
    ap.add_argument("--model", default="grok-4.7")
    ap.add_argument("--server", default="https://motion.three.ws/mcp")
    ap.add_argument("--clip-url", help="a reference clip (from scripts/imagine_clips.py) for starter 1")
    ap.add_argument("--avatar-url", default="https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/models/gltf/Xbot.glb",
                    help="a humanoid GLB for starter 4 (default: three.js's Xbot sample)")
    ap.add_argument("--only", default="", help="starter numbers, e.g. 1,4")
    ap.add_argument("--budget", type=float, default=1.0, help="stop starting model calls after this many USD")
    ap.add_argument("--wait", type=int, default=45)
    ap.add_argument("--follow-ups", type=int, default=4)
    a = ap.parse_args()
    key = os.environ.get("XAI_API_KEY", "")
    if not key:
        print("XAI_API_KEY is not set (load it from its env file)", file=sys.stderr)
        return 2
    t = load_template()
    if len(t["starters"]) != len(SCENARIOS):
        print(f"template has {len(t['starters'])} starters, SCENARIOS has {len(SCENARIOS)}", file=sys.stderr)
        return 2
    only = {int(x) for x in a.only.split(",") if x} or set(range(1, len(SCENARIOS) + 1))
    if 1 in only and not a.clip_url:
        print("starter 1 needs --clip-url", file=sys.stderr)
        return 2
    a.out.mkdir(parents=True, exist_ok=True)
    spend = {"usd": 0.0}
    results = []
    for i in sorted(only):
        log = run_starter(key, a, t, i - 1, spend)
        (a.out / f"{a.model}-{i}.json").write_text(json.dumps(log, indent=2) + "\n")
        tools = ", ".join(f"{c['name']}({c['status'] or ('error' if c['error'] else '-')})" for c in log["tool_calls"])
        print(f"{'PASS' if log['checks']['pass'] else 'FAIL'} {i} {log['seconds']}s ${log['usd']:.4f} [{tools}]",
              flush=True)
        results.append({"starter": i, "pass": log["checks"]["pass"], "usd": log["usd"], "seconds": log["seconds"],
                        "tools": [c["name"] for c in log["tool_calls"]], "checks": log["checks"],
                        "errors": log["errors"]})
    summary = {"model": a.model, "server": a.server, "usd": round(spend["usd"], 4), "results": results}
    (a.out / f"summary-{a.model}.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"{sum(r['pass'] for r in results)}/{len(results)} passed, ${spend['usd']:.4f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
