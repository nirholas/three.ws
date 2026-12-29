"""Preview page in a real browser (Playwright, headless Chromium with SwiftShader WebGL).

Builds a finished job on disk (a synthetic motion plus a real VP9 preview video made with ffmpeg), serves it with
the real API app, and checks: the 3D view renders, the video and character stay on the same instant while
playing, keyboard and scrubbing work, downloads are served, the report shows, colours meet WCAG AA, and the page
works at 400 px wide.
"""

import os
import shutil
import socket
import subprocess
import threading
import time

import numpy as np
import pytest

pw = pytest.importorskip("playwright.sync_api")
pytestmark = [pytest.mark.e2e, pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed")]

CHROME_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
               "--autoplay-policy=no-user-gesture-required"]


def _free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    data = tmp_path_factory.mktemp("data")
    port = _free_port()
    os.environ.update({"V2M_DATA": str(data), "V2M_PUBLIC_URL": f"http://127.0.0.1:{port}"})
    import uvicorn

    from tests.unit.test_motion import cyclic_motion
    from v2m.service.app import App
    from v2m.service.jobs import write_motion_outputs

    app = App()
    m = cyclic_motion(period_s=1.0, seconds=3.0, fps=30.0)
    job, _ = app.store.create_job("capture", {"rig": "mannequin"}, "test")
    out = app.store.job_dir(job.id)
    os.makedirs(out)
    video = os.path.join(out, "src.webm")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x480:rate=30:duration=3",
                    "-c:v", "libvpx-vp9", "-deadline", "realtime", "-pix_fmt", "yuv420p", video], check=True)
    report = {"tracked_share": 0.98, "low_confidence_share": 0.02, "jitter_mm": 4.1, "foot_contact_share": 0.6,
              "warnings": ["A test warning, shown in plain language."]}
    files = write_motion_outputs(m, "mannequin", out, report, preview_video=video)
    os.remove(video)
    app.store.set_status(job.id, "done", result={"motion_id": job.id, **files})
    job = app.store.get(job.id)
    server = uvicorn.Server(uvicorn.Config(app.asgi(), host="127.0.0.1", port=port, log_level="error"))
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    for _ in range(100):
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
            break
        except OSError:
            time.sleep(0.1)
    yield app, job
    server.should_exit = True
    t.join(timeout=5)


@pytest.fixture(scope="module")
def browser():
    with pw.sync_playwright() as p:
        b = p.chromium.launch(args=CHROME_ARGS)
        yield b
        b.close()


def open_page(browser, url, width=1280, height=900):
    page = browser.new_page(viewport={"width": width, "height": height})
    # Generous: software WebGL on a busy shared CI machine can take tens of seconds per page.
    page.set_default_timeout(180000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_function("() => window.__v2m && window.__v2m.ready", timeout=180000)
    return page, errors


def canvas_stats(page):
    data_url = page.evaluate("window.__v2m.snapshot()")
    import base64
    import io

    from PIL import Image

    img = np.asarray(Image.open(io.BytesIO(base64.b64decode(data_url.split(",", 1)[1]))).convert("RGB"), dtype=float)
    return img.std(), img


def test_page_renders_character_and_reports(site, browser):
    app, job = site
    page, errors = open_page(browser, app.preview_url(job))
    std, _ = canvas_stats(page)
    assert std > 5, "3D view is blank"
    assert "Captured motion" in page.text_content("#meta")
    assert page.locator("#report dt").count() >= 5
    assert "test warning" in page.text_content("#warnings")
    assert not page.is_visible("#novideo")  # the "no preview video" note must not cover a playing video
    assert not errors, errors
    page.close()


def test_video_and_character_stay_in_sync(site, browser):
    app, job = site
    page, _ = open_page(browser, app.preview_url(job))
    page.wait_for_function("() => document.getElementById('video').readyState >= 2", timeout=180000)
    page.click("#play")
    # Read both clocks inside one animation frame, i.e. at the moment the character is drawn.
    sample = "new Promise(r => requestAnimationFrame(() => r([window.__v2m.time, window.__v2m.videoTime])))"
    samples = []
    for _ in range(10):
        time.sleep(0.2)
        samples.append(page.evaluate(sample))
    page.click("#play")
    gaps = [abs(t - vt) for t, vt in samples[1:]]
    assert max(gaps) <= 1 / 30 + 1e-3, gaps  # drawn on the video's instant (within one frame)
    # The 3 s clip can wrap around during sampling (software WebGL frames are slow); leave out the interval
    # that contains the wrap and add up the rest.
    steps = [(b[0] - a[0], b[1] - a[1]) for a, b in zip(samples[1:], samples[2:], strict=False)]
    steps = [s for s in steps if s[0] >= 0 and s[1] >= 0]
    advanced_motion = sum(s[0] for s in steps)
    advanced_video = sum(s[1] for s in steps)
    assert advanced_video > 0.4, "the video did not play"
    assert abs(advanced_motion - advanced_video) < 0.05  # no drift between the two
    page.close()


def test_keyboard_and_scrub(site, browser):
    app, job = site
    page, _ = open_page(browser, app.preview_url(job))
    page.keyboard.press("Home")
    assert page.evaluate("window.__v2m.time") == 0
    page.focus("#view")
    page.keyboard.press("ArrowRight")
    assert abs(page.evaluate("window.__v2m.time") - 1 / 30) < 1e-3
    page.keyboard.press("End")
    end = page.evaluate("window.__v2m.time")
    assert end > 2.5
    page.fill("#scrub", "500")
    page.dispatch_event("#scrub", "input")
    assert abs(page.evaluate("window.__v2m.time") - end / 2) < 0.05
    page.keyboard.press("Space")
    assert page.get_attribute("#play", "aria-pressed") == "true"
    page.keyboard.press("Space")
    assert page.get_attribute("#play", "aria-pressed") == "false"
    # every control has an accessible name
    for sel in ("#play", "#prev", "#next", "#scrub", "#speed", "#follow", "#looping"):
        name = page.evaluate(f"(() => {{ const e = document.querySelector('{sel}'); return e.getAttribute('aria-label') || "
                             f"e.textContent.trim() || (e.labels && e.labels[0] && e.labels[0].textContent.trim()) || ''; }})()")
        assert name, sel
    page.close()


def test_downloads_are_served(site, browser):
    import httpx

    app, job = site
    page, _ = open_page(browser, app.preview_url(job))
    links = page.eval_on_selector_all("#downloads a", "els => els.map(a => [a.href, a.hasAttribute('download')])")
    assert len(links) >= 4
    magic = {".glb": b"glTF", ".bvh": b"HIERARCHY", ".json": b"{", ".png": b"\x89PNG"}
    for href, has_download in links:
        assert has_download
        r = httpx.get(href)
        assert r.status_code == 200
        ext = os.path.splitext(httpx.URL(href).path)[1]
        assert r.content.startswith(magic[ext]), href
    # a tampered signature is refused
    bad = links[0][0].replace("sig=", "sig=0")
    assert httpx.get(bad).status_code == 403
    page.close()


CONTRAST_JS = """
(sels) => {
  function rgb(s) { const m = s.match(/[\\d.]+/g).map(Number); return m.slice(0, 3); }
  function lum(c) { const a = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
                    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; }
  function bg(el) { while (el) { const c = getComputedStyle(el).backgroundColor; if (c && !c.endsWith(', 0)') && c !== 'transparent') return c; el = el.parentElement; }
                    return getComputedStyle(document.body).backgroundColor; }
  return sels.map(s => { const el = document.querySelector(s); const f = lum(rgb(getComputedStyle(el).color)), b = lum(rgb(bg(el)));
                         return [s, (Math.max(f, b) + 0.05) / (Math.min(f, b) + 0.05)]; });
}
"""


def test_contrast_meets_wcag_aa(site, browser):
    app, job = site
    page, _ = open_page(browser, app.preview_url(job))
    ratios = page.evaluate(CONTRAST_JS, ["#meta", "#play", "#prev", "#time", ".hint", "#report dt", "#report dd",
                                          "#warnings li", "#downloads a", "#downloads small", ".panel figcaption", ".foot a"])
    for sel, ratio in ratios:
        assert ratio >= 4.5, (sel, ratio)
    page.close()


def test_phone_width_400px(site, browser):
    app, job = site
    page, errors = open_page(browser, app.preview_url(job), width=400, height=860)
    assert page.evaluate("document.documentElement.scrollWidth") <= 400
    v = page.locator("#video-panel").bounding_box()
    c = page.locator("#view").bounding_box()
    assert c["y"] > v["y"] + v["height"] - 5  # stacked, not squeezed side by side
    assert c["width"] > 300
    std, _ = canvas_stats(page)
    assert std > 5
    for sel in ("#play", "#prev", "#next"):
        box = page.locator(sel).bounding_box()
        assert box["height"] >= 44  # touch target
    assert not errors
    page.close()


def test_expired_or_forged_link_refused(site, browser):
    app, job = site
    page = browser.new_page()
    page.set_default_timeout(180000)
    resp = page.goto(app.preview_url(job).replace("sig=", "sig=f"), wait_until="domcontentloaded")
    assert resp.status == 403
    assert "expired or is not valid" in page.text_content("body")
    page.close()
