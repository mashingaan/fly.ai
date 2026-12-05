"""Assign wedges from soma geometry and look at the EPG -> PEN/PEG weight structure."""
import numpy as np
from scipy import sparse
from flybrain import FlyBrain
from flybrain.data import ensure_data

DATA = ensure_data()
brain = FlyBrain(DATA, 64, "cpu", 1)
W = sparse.load_npz(DATA / "weights.npz").tocsr()
ct, sd, pos = brain.cell_type.astype(str), brain.side.astype(str), brain.positions

epg = np.flatnonzero(ct == "EPG")
print(f"EPG cells: {len(epg)}; sides {dict(zip(*np.unique(sd[epg], return_counts=True)))}")
p = pos[epg]
print("positions: shape", p.shape)
print("  per-axis range:", [ (round(float(p[:,k].min()),1), round(float(p[:,k].max()),1)) for k in range(3) ])

centroid = p.mean(axis=0)
rel = p - centroid
print("  centroid:", np.round(centroid, 1))
print("  radius (|rel|) min/median/max:", np.round(np.percentile(np.linalg.norm(rel, axis=1), [0,50,100]), 1))

# which pair of axes carries the ring? use the two with the largest spread
spreads = rel.std(axis=0)
order = np.argsort(spreads)[::-1]
print("  axis spreads:", np.round(spreads, 1), "-> ring plane axes", order[:2])

a, b = order[0], order[1]
ang = np.arctan2(rel[:, b], rel[:, a])
ang_deg = (np.degrees(ang) + 360) % 360

for side in ("L", "R"):
    m = sd[epg] == side
    v = np.sort(ang_deg[m])
    gaps = np.diff(np.concatenate([v, [v[0] + 360]]))
    print(f"\n  {side}: {m.sum()} cells, angle gaps: median {np.median(gaps):.1f}deg, "
          f"largest {gaps.max():.1f}deg, smallest {gaps.min():.2f}deg")
    print(f"      expected gap if {m.sum()} even wedges: {360 / m.sum():.1f}deg")

# do the two sides sit at the same angles? that would mean one wedge = one EPG per side
L = np.sort(ang_deg[sd[epg] == "L"])
R = np.sort(ang_deg[sd[epg] == "R"])
print(f"\n  L first 8 angles: {np.round(L[:8], 1)}")
print(f"  R first 8 angles: {np.round(R[:8], 1)}")

# cluster into 23 wedges by angle, both sides together
try:
    from scipy.cluster.vq import kmeans2
    n_wedge = 23
    pts = np.column_stack([np.cos(np.radians(ang_deg)), np.sin(np.radians(ang_deg))])
    cent, label = kmeans2(pts, n_wedge, minit="++", seed=3)
    counts = np.bincount(label, minlength=n_wedge)
    print(f"\n  k-means into {n_wedge} wedges: counts {sorted(counts.tolist())}")
    print("  cells per wedge (L/R split):")
    for k in range(min(6, n_wedge)):
        wl = int(((label == k) & (sd[epg] == "L")).sum())
        wr = int(((label == k) & (sd[epg] == "R")).sum())
        print(f"     wedge {k}: L={wl} R={wr}")
except Exception as e:
    print("  kmeans failed:", e)
