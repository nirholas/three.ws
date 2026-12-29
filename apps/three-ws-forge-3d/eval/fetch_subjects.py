"""Download the eval subjects after re-checking each license with the Commons API.

    python eval/fetch_subjects.py            # -> eval/subjects/<id>.jpg + eval/subjects/MANIFEST.json

A subject whose license is no longer CC0/public domain is skipped and reported. Photos of people
are never fetched: the subject list has none (people are tested with synthetic images only).
"""

from __future__ import annotations

import io
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
UA = {"User-Agent": "xchat-forge-eval/0.1 (license-checked test fixtures)"}


def fetch(url: str, tries: int = 5) -> bytes:
    import time
    import urllib.error

    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as resp:
                return resp.read()
        except urllib.error.HTTPError as err:
            if err.code != 429 or attempt == tries - 1:
                raise
            time.sleep(int(err.headers.get("retry-after") or 0) or 5 * (attempt + 1))
    raise RuntimeError("unreachable")


def api(params: dict) -> dict:
    url = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({**params, "format": "json"})
    return json.loads(fetch(url))


def main() -> None:
    spec = json.loads((HERE / "subjects.json").read_text())
    out_dir = HERE / "subjects"
    out_dir.mkdir(exist_ok=True)
    manifest, skipped = [], []
    for s in spec["subjects"]:
        doc = api({"action": "query", "titles": s["title"], "prop": "imageinfo",
                   "iiprop": "url|extmetadata", "iiurlwidth": 1024})
        page = next(iter(doc["query"]["pages"].values()))
        info = (page.get("imageinfo") or [{}])[0]
        meta = info.get("extmetadata") or {}
        lic = (meta.get("LicenseShortName") or {}).get("value", "")
        if lic not in spec["allowed_licenses"]:
            skipped.append((s["id"], lic or "unknown"))
            continue
        target = out_dir / f"{s['id']}.jpg"
        im: Image.Image
        if target.exists():
            im = Image.open(target)
        else:
            import time

            time.sleep(2)  # be gentle with the thumbnail servers
            im = Image.open(io.BytesIO(fetch(info["thumburl"])))
        if im.mode in ("RGBA", "LA", "P"):
            rgba = im.convert("RGBA")
            bg = Image.new("RGB", rgba.size, (255, 255, 255))
            bg.paste(rgba, mask=rgba.split()[3])
            im = bg
        im = im.convert("RGB")
        im.thumbnail((1024, 1024))
        im.save(out_dir / f"{s['id']}.jpg", "JPEG", quality=92)
        artist = (meta.get("Artist") or {}).get("value", "")
        manifest.append({**s, "license": lic, "page": info.get("descriptionurl"),
                         "artist_html": artist[:300], "size": im.size})
        print(f"ok   {s['id']:14s} {lic}")
    (out_dir / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n")
    for sid, lic in skipped:
        print(f"skip {sid:14s} license is {lic}", file=sys.stderr)


if __name__ == "__main__":
    main()
