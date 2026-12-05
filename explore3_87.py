"""Spectral check: does EPG x (PEN+PEG) carry a circular order?"""
import numpy as np
from scipy import sparse
from flybrain import FlyBrain
from flybrain.data import ensure_data

DATA = ensure_data()
brain = FlyBrain(DATA, 64, "cpu", 1)
W = sparse.load_npz(DATA / "weights.npz").tocsr()
ct = brain.cell_type.astype(str)

epg = np.flatnonzero(ct == "EPG")
pen = np.flatnonzero(np.isin(ct, ["PEN_a(PEN1)", "PEN_b(PEN2)"]))
peg = np.flatnonzero(ct == "PEG")
print(f"EPG {len(epg)}  PEN {len(pen)}  PEG {len(peg)}")

def block(src, dst):
    M = W[np.ix_(src, dst)]
    return np.asarray(M.todense(), dtype=np.float64)

for name, dst in (("PEN", pen), ("PEG", peg), ("PEN+PEG", np.concatenate([pen, peg]))):
    M = block(epg, dst)
    nz = int((M != 0).sum())
    print(f"\n=== EPG -> {name}: {M.shape}, nonzero {nz} ({nz / M.size * 100:.1f}%) ===")
    if M.size:
        print(f"  |w| sum {np.abs(M).sum():.1f}, max {np.abs(M).max():.3f}")
    U, S, Vt = np.linalg.svd(M, full_matrices=False)
    print(f"  singular values (top 6): {np.round(S[:6], 3)}")
    if len(S) > 1:
        print(f"  s2/s1 = {S[1] / S[0]:.3f}  (a clean ring pair should be close to 1)")
    # ring test: the second pair should be two quadrature sinusoids
    if len(S) > 3:
        a, b = U[:, 1], U[:, 2]
        r = np.hypot(a, b)
        print(f"  sqrt(u2^2+u3^2): mean {r.mean():.3f} std {r.std():.3f} "
              f"(constant radius -> a circle)")

M = block(epg, np.concatenate([pen, peg]))
U, S, Vt = np.linalg.svd(M, full_matrices=False)
a, b = U[:, 1], U[:, 2]
order = np.argsort(np.arctan2(b, a))
print(f"\n=== EPG sorted by the 2nd/3rd left singular vectors ===")
print(f"  order (first 23): {order[:23].tolist()}")
Ms = M[order]
print(f"  after sorting, |w| concentrated? row sums of the reordered matrix:")
rs = np.abs(Ms).sum(axis=1)
print(f"     min {rs.min():.3f} median {np.median(rs):.3f} max {rs.max():.3f}")

# is the same order visible on both sides?
sd = brain.side.astype(str)
L = epg[sd[epg] == "L"]
R = epg[sd[epg] == "R"]
print(f"\n  EPG L={len(L)} R={len(R)}; are both halves present in every block of the order?")
print(f"     first 10 order entries sides: {[sd[epg][i] for i in order[:10]]}")
