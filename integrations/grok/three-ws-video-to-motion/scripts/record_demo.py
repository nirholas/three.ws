"""Record the demo video and the listing screenshots from a running local stack (nothing is staged or canned).

    python scripts/record_demo.py http://127.0.0.1:8080 http://files:8000/CLIP.webm OUT_DIR \
        --credit "Source video: <title>, <author>, <license>, Wikimedia Commons"

With --created-with-grok (the clip was made by Grok Imagine) the demo and every screenshot get the
"Created with Grok" credit burned in (scripts/grok_label.py), as xAI's brand guidelines ask.

Against the real MCP endpoint it: creates a capture job from the clip, records the job's real progress, opens the
preview page (video and character in sync), makes a loop, retargets the motion onto the second bundled character,
and opens each result. Playwright records the browser; ffmpeg then speeds up the waiting part (labelled on screen)
and writes OUT_DIR/demo.mp4 (H.264, 1280x800). Four 1600x1000 PNG screenshots go to OUT_DIR/.

Needs Playwright Chromium (PLAYWRIGHT_BROWSERS_PATH) and ffmpeg.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import html
import json
import os
import subprocess
import time

from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client
from playwright.async_api import async_playwright

CHROME_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
               "--autoplay-policy=no-user-gesture-required"]
W, H = 1280, 800

CARD = """<!doctype html><html><head><meta charset=utf-8><style>
body{{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0d10;color:#e6e9ee;
font:22px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}}
main{{width:1060px}} h1{{font-size:44px;margin:0 0 12px}} h2{{font-size:30px;margin:0 0 18px;color:#8fc1ff}}
p{{margin:0 0 14px;color:#b9c1cc}} pre{{background:#151a21;border:1px solid #2a313b;border-radius:10px;padding:18px 22px;
font:17px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#d7f5d0;white-space:pre-wrap;margin:0 0 14px}}
.tag{{display:inline-block;background:#1f6feb;color:#fff;border-radius:6px;padding:2px 10px;font-size:16px;margin-left:10px;vertical-align:middle}}
.small{{font-size:16px;color:#8a94a3}}
</style></head><body><main>{body}</main></body></html>"""


def body_of(res) -> dict:
    sc = getattr(res, "structured_content", None) or getattr(res, "structuredContent", None)
    if sc:
        return dict(sc)
    txt = res.content[0].text
    return json.loads(txt[txt.index("{"):])


def card(title: str, sub: str = "", code: str = "", note: str = "", tag: str = "") -> str:
    parts = [f"<h2>{html.escape(title)}{f'<span class=tag>{html.escape(tag)}</span>' if tag else ''}</h2>"]
    if sub:
        parts.append(f"<p>{html.escape(sub)}</p>")
    if code:
        parts.append(f"<pre>{html.escape(code)}</pre>")
    if note:
        parts.append(f"<p class=small>{html.escape(note)}</p>")
    return CARD.format(body="".join(parts))


def short(d: dict, keys: list[str]) -> str:
    return json.dumps({k: d[k] for k in keys if k in d}, indent=1)


async def snapshot_png(page, path: str) -> None:
    """Screenshot via CDP; fall back to the WebGL canvas read-back if the compositor stalls."""
    try:
        await page.screenshot(path=path, timeout=60000)
    except Exception:
        data = await page.evaluate("window.__v2m.snapshot()")
        with open(path, "wb") as f:
            f.write(base64.b64decode(data.split(",", 1)[1]))


async def show(page, html_text: str) -> None:
    """Draw a card on a fresh blank page, so no earlier page's CSP (no inline styles) applies to it."""
    await page.goto("about:blank")
    await page.set_content(html_text)


async def open_preview(page, url: str) -> None:
    await page.goto(url, wait_until="domcontentloaded")
    await page.wait_for_function("() => window.__v2m && window.__v2m.ready", timeout=180000)
    await page.wait_for_function("() => { const v = document.getElementById('video'); return !v.src || v.readyState >= 2; }",
                                 timeout=180000)


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("base")
    ap.add_argument("video_url")
    ap.add_argument("out")
    ap.add_argument("--credit", default="")
    ap.add_argument("--created-with-grok", action="store_true",
                    help="the clip is Grok Imagine footage: burn 'Created with Grok' into the demo and screenshots")
    ap.add_argument("--person", type=int)
    ap.add_argument("--trim", type=float, nargs=2)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    raw = os.path.join(a.out, "raw")
    os.makedirs(raw, exist_ok=True)
    marks: list[tuple[str, float]] = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=CHROME_ARGS)
        ctx = await browser.new_context(viewport={"width": W, "height": H}, record_video_dir=raw,
                                        record_video_size={"width": W, "height": H})
        page = await ctx.new_page()
        page.set_default_timeout(180000)
        t0 = time.time()

        def mark(name: str) -> None:
            marks.append((name, time.time() - t0))

        async with streamable_http_client(a.base + "/mcp") as (read, write, *_), ClientSession(read, write) as s:
            await s.initialize()
            mark("title")
            await page.set_content(CARD.format(body="<h1>three.ws Video to Motion</h1><p>A video of a person in. An animated 3D "
                                               "character, BVH and a seamless loop out, through one MCP server.</p>"
                                               f"<p class=small>{html.escape(a.credit)}</p>"))
            await asyncio.sleep(3.5)
            args: dict = {"video_url": a.video_url}
            if a.person is not None:
                args["person"] = a.person
            if a.trim:
                args["trim"] = {"start": a.trim[0], "end": a.trim[1]}
            created = body_of(await s.call_tool("create_motion_from_video", args))
            mark("create")
            await show(page, card("1. A clip goes in", "The agent calls create_motion_from_video with a link to the video.",
                                        "create_motion_from_video(" + json.dumps(args) + ")\n\n→ " +
                                        short(created, ["job_id", "status", "estimated_seconds"])))
            await asyncio.sleep(4.0)
            mark("progress")
            job = created["job_id"]
            while True:
                st = body_of(await s.call_tool("get_motion_job", {"job_id": job}))
                await page.set_content(card("2. The job runs", "get_motion_job, polled while the worker tracks the pose "
                                            "(one CPU).", short(st, ["status", "stage", "progress"]),
                                            tag="sped up"))
                if st["status"] in ("done", "failed", "cancelled"):
                    break
                await asyncio.sleep(1.0)
            if st["status"] != "done":
                raise SystemExit(f"capture {st['status']}: {st.get('message')}")
            mark("done")
            await show(page, card("Motion captured", "", short(st, ["tracked_share", "jitter_mm", "foot_slip_mm_s",
                                                                           "duration_s"]) + "\n\nfiles: " + ", ".join(st["files"])))
            await asyncio.sleep(3.0)
            mark("preview")
            await open_preview(page, st["preview_url"])
            await page.click("#play")
            mark("play1")
            await asyncio.sleep(12.0)
            mark("pause1")
            await page.click("#play")
            await page.set_viewport_size({"width": 1600, "height": 1000})
            await snapshot_png(page, os.path.join(a.out, "01-preview-side-by-side.png"))
            await page.set_viewport_size({"width": W, "height": H})

            loop = body_of(await s.call_tool("make_loop", {"motion_id": st["motion_id"]}))
            while loop["status"] not in ("done", "failed"):
                await asyncio.sleep(1.0)
                loop = body_of(await s.call_tool("get_motion_job", {"job_id": loop["job_id"]}))
            mark("loop_card")
            await show(page, card("3. Make it loop", "make_loop finds the window whose end matches its start and "
                                        "blends the seam.", short(loop.get("loop", {}), ["start_s", "end_s", "duration_s",
                                                                                         "seam_jump_deg", "typical_frame_step_deg"])))
            await asyncio.sleep(3.5)
            mark("loop")
            await open_preview(page, loop["preview_url"])
            await page.click("#play")
            mark("play2")
            await asyncio.sleep(7.0)
            mark("pause2")
            await page.click("#play")
            await page.set_viewport_size({"width": 1600, "height": 1000})
            await snapshot_png(page, os.path.join(a.out, "02-loop.png"))
            await page.set_viewport_size({"width": W, "height": H})

            ret = body_of(await s.call_tool("retarget_motion", {"motion_id": st["motion_id"], "rig": "blocky"}))
            while ret["status"] not in ("done", "failed"):
                await asyncio.sleep(1.0)
                ret = body_of(await s.call_tool("get_motion_job", {"job_id": ret["job_id"]}))
            mark("ret_card")
            await show(page, card("4. Put it on another character", "retarget_motion maps the skeleton automatically "
                                        "(here: an A-pose robot with Mixamo-style bone names, long arms, short legs).",
                                        'retarget_motion(motion_id, rig="blocky")'))
            await asyncio.sleep(3.5)
            mark("ret")
            await open_preview(page, ret["preview_url"])
            await page.click("#play")
            mark("play3")
            await asyncio.sleep(7.0)
            mark("pause3")
            await page.click("#play")
            await page.set_viewport_size({"width": 1600, "height": 1000})
            await snapshot_png(page, os.path.join(a.out, "03-retarget.png"))
            await page.set_viewport_size({"width": W, "height": H})
            mark("end")
        await page.goto(a.base + "/", wait_until="load")
        await page.set_viewport_size({"width": 1600, "height": 1000})
        await snapshot_png(page, os.path.join(a.out, "04-landing.png"))
        await ctx.close()
        video_path = await page.video.path()
        await browser.close()
    json.dump(marks, open(os.path.join(a.out, "marks.json"), "w"))
    # Keep the cards and the playing pages at real speed, speed up the waiting (labelled "sped up" on screen), and
    # leave out page loads and screenshot steps.
    m = dict(marks)
    speed = max(1.0, (m["done"] - m["progress"]) / 6.0)
    segs = [(m["title"], m["progress"], 1.0), (m["progress"], m["done"], speed), (m["done"], m["preview"], 1.0),
            (m["play1"], m["pause1"], 1.0), (m["loop_card"], m["loop"], 1.0), (m["play2"], m["pause2"], 1.0),
            (m["ret_card"], m["ret"], 1.0), (m["play3"], m["pause3"], 1.0)]
    parts = [f"[0:v]trim={x:.2f}:{y:.2f},setpts=(PTS-STARTPTS)/{sp:.3f}[s{i}];" for i, (x, y, sp) in enumerate(segs)]
    fc = "".join(parts) + "".join(f"[s{i}]" for i in range(len(segs))) + f"concat=n={len(segs)}:v=1:a=0,fps=30,format=yuv420p[v]"
    out = os.path.join(a.out, "demo.mp4")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", video_path, "-filter_complex", fc, "-map", "[v]",
                    "-c:v", "libx264", "-crf", "23", "-preset", "medium", "-movflags", "+faststart", out], check=True)
    if a.created_with_grok:
        from grok_label import label_image, label_video

        raw = os.path.join(a.out, "demo-unlabelled.mp4")
        os.replace(out, raw)
        label_video(raw, out)
        os.remove(raw)
        for name in ("01-preview-side-by-side.png", "02-loop.png", "03-retarget.png"):
            label_image(os.path.join(a.out, name), os.path.join(a.out, name))
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out],
                               capture_output=True, text=True, check=True).stdout)
    print(json.dumps({"demo": out, "seconds": round(dur, 1), "waiting_speedup": round(speed, 1), "marks": marks}))


if __name__ == "__main__":
    asyncio.run(main())
