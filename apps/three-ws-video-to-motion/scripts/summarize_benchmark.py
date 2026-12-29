"""Markdown tables from scripts/benchmark_pose.py output: per configuration (medians over clips) and per clip.

Usage: python scripts/summarize_benchmark.py BENCH.json
"""

from __future__ import annotations

import json
import statistics
import sys


def med(xs: list[float]) -> float:
    xs = [x for x in xs if x == x]  # drop NaN
    return round(statistics.median(xs), 2) if xs else float("nan")


def main() -> None:
    rows = [r for r in json.load(open(sys.argv[1])) if "error" not in r]
    configs = sorted({(r["model"], r["fps"]) for r in rows}, key=lambda c: (-c[1], ["heavy", "full", "lite"].index(c[0])))
    print("| Model | fps | Clips | CPU s per video s (median) | min to max | Tracked | Low-confidence | Jitter mm | vs heavy@30 mm |")
    print("|---|---|---|---|---|---|---|---|---|")
    for model, fps in configs:
        rs = [r for r in rows if r["model"] == model and r["fps"] == fps]
        cpu = [r["cpu_per_video_s"] for r in rs]
        print(f"| {model} | {fps:g} | {len(rs)} | {med(cpu)} | {min(cpu)} to {max(cpu)} | {med([r['tracked'] for r in rs]):.0%} | "
              f"{med([r['low_conf'] for r in rs]):.1%} | {med([r['jitter_mm'] for r in rs])} | "
              f"{med([r.get('vs_heavy_mm', float('nan')) for r in rs]) if model != 'heavy' or fps != 30 else 'reference'} |")
    print()
    print("| Clip | Size | People | full@30 CPU s/s | full@30 tracked | full@30 jitter mm | lite@30 CPU s/s | heavy@30 CPU s/s | load1 |")
    print("|---|---|---|---|---|---|---|---|---|")
    for clip in sorted({r["clip"] for r in rows}):
        by = {(r["model"], r["fps"]): r for r in rows if r["clip"] == clip}
        f = by.get(("full", 30.0), {})
        print(f"| {clip} | {'x'.join(map(str, f.get('size', [])))} | {f.get('people', '')} | {f.get('cpu_per_video_s', '')} | "
              f"{f.get('tracked', 0):.0%} | {f.get('jitter_mm', '')} | {by.get(('lite', 30.0), {}).get('cpu_per_video_s', '')} | "
              f"{by.get(('heavy', 30.0), {}).get('cpu_per_video_s', '')} | {f.get('load1', '')} |")


if __name__ == "__main__":
    main()
