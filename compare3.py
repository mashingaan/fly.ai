"""Compare the three-state runs: base vs fix, per mood."""
import glob, json, statistics

rows = {}
for path in sorted(glob.glob("/tmp/m3-*.json")):
    d = json.load(open(path))
    rows[d["label"]] = d

print(f"{'run':<16}{'core%':>8}{'rss_mb':>9}  moods")
for k, d in rows.items():
    print(f"{k:<16}{d['corePercent']:>8.3f}{d['rssKb'] / 1024:>9.1f}  {sorted(d['moods'])}")

print()
moods = sorted({m for d in rows.values() for m in d["moods"]})
for m in moods:
    base = [d["moods"][m]["core_percent"] for k, d in rows.items() if k.startswith("base") and m in d["moods"]]
    fix = [d["moods"][m]["core_percent"] for k, d in rows.items() if k.startswith("fix") and m in d["moods"]]
    if not base or not fix:
        continue
    b, f = statistics.median(base), statistics.median(fix)
    cut = (b - f) / b * 100 if b else 0
    print(f"{m:<14} base {b:6.3f}%  fix {f:6.3f}%   cut {cut:5.1f}%   (n={len(base)}/{len(fix)})")
