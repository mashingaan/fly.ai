"""Compare alternating rounds: median per build, and the spread that makes the claim honest."""
import glob, json, statistics, sys

rows = []
for path in sorted(glob.glob("/tmp/measure-*.json")):
    rows.append(json.load(open(path)))

base = [r for r in rows if r["label"].startswith("base")]
fix = [r for r in rows if r["label"].startswith("fix")]
if not base or not fix:
    print("missing rounds:", [r["label"] for r in rows])
    sys.exit(1)

print(f"{'round':<12}{'core%':>8}{'rss_mb':>9}  kinds")
for r in rows:
    print(f"{r['label']:<12}{r['corePercent']:>8.3f}{r['rssKb'] / 1024:>9.1f}  {json.dumps(r['kinds'])}")

mb = statistics.median(r["corePercent"] for r in base)
mf = statistics.median(r["corePercent"] for r in fix)
rb = statistics.median(r["rssKb"] for r in base)
rf = statistics.median(r["rssKb"] for r in fix)
spread = max(r["corePercent"] for r in base) - min(r["corePercent"] for r in base)

print()
print(f"baseline median {mb:.3f}%  (rounds {[round(r['corePercent'], 3) for r in base]}, spread {spread:.3f})")
print(f"fix      median {mf:.3f}%  (rounds {[round(r['corePercent'], 3) for r in fix]})")
print(f"median cut: {(mb - mf) / mb * 100:.1f}%   baseline spread: {spread / mb * 100:.1f}% of its median")
print(f"rss median: {rb / 1024:.1f} MB -> {rf / 1024:.1f} MB ({(rf - rb) / 1024:+.1f} MB)")
print()
if abs(mb - mf) < spread:
    print("VERDICT: the difference is inside the baseline's own spread; no claim is supported")
else:
    print("VERDICT: the difference is larger than the baseline's spread")
