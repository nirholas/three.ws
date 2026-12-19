"""Look up Wikimedia Commons files: direct URL, size, duration, license, author.

Usage: python scripts/commons_info.py "File:A.webm" "File:B.ogv" > clips.json
"""
import json
import sys
import time
import urllib.parse
import urllib.request

UA = {"User-Agent": "video-to-motion-test-fixtures/0.1"}


def info(titles):
    p = {"action": "query", "format": "json", "titles": "|".join(titles), "prop": "imageinfo",
         "iiprop": "url|size|mime|sha1|extmetadata",
         "iiextmetadatafilter": "LicenseShortName|Artist|LicenseUrl|Credit"}
    url = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode(p)
    for attempt in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return json.load(r)["query"]["pages"].values()
        except urllib.error.HTTPError as e:
            if e.code != 429:
                raise
            time.sleep(10 * (attempt + 1))
    raise SystemExit("rate limited")


out = []
for pg in info(sys.argv[1:]):
    if "imageinfo" not in pg:
        print("missing:", pg.get("title"), file=sys.stderr)
        continue
    ii = pg["imageinfo"][0]
    m = ii.get("extmetadata", {})
    out.append({
        "title": pg["title"],
        "page": "https://commons.wikimedia.org/wiki/" + urllib.parse.quote(pg["title"].replace(" ", "_")),
        "url": ii["url"], "bytes": ii["size"], "duration": ii.get("duration"),
        "width": ii.get("width"), "height": ii.get("height"), "mime": ii.get("mime"),
        "license": m.get("LicenseShortName", {}).get("value"),
        "license_url": m.get("LicenseUrl", {}).get("value"),
        "author_html": m.get("Artist", {}).get("value"),
    })
json.dump(out, sys.stdout, indent=2, ensure_ascii=False)
