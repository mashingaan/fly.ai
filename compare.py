"""Compare the three measurements taken on this machine."""
import json

rows = {}
for label in ("a1-main", "b-fix", "a2-main"):
    d = json.load(open(f"/tmp/measure-{label}.json"))
    rows[label] = d
    print(f"{label:<8} cpu={d['cpuSeconds']:6.2f}s over {d['wall']:5.1f}s  "
          f"core={d['corePercent']:5.2f}%  rss={d['rssKb'] / 1024:7.1f} MB")

a1, b, a2 = (rows[k]["corePercent"] for k in ("a1-main", "b-fix", "a2-main"))
print()
print(f"main run 1: {a1:.2f}%   main run 2: {a2:.2f}%   (drift {abs(a2 - a1):.2f})")
print(f"fix:        {b:.2f}%")
baseline = max(a1, a2)
print(f"cut against the slower main run: {(baseline - b) / baseline * 100:.0f}%")
