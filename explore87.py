"""Dump the central-complex cell types and their internal wiring, so the notebook can be written against real names."""
import numpy as np
from scipy import sparse
from flybrain import FlyBrain
from flybrain.data import ensure_data

DATA = ensure_data()
brain = FlyBrain(DATA, 64, "cpu", 1)
W = sparse.load_npz(DATA / "weights.npz").tocsr()
print(f"neurons {brain.n:,} synapses {W.nnz:,}")

ct = brain.cell_type.astype(str)
sd = brain.side.astype(str)

PREFIXES = ("EPG", "PEN", "PEG", "PFL", "Delta7", "ER", "delta7", "D7")
print("\n=== every type whose name starts with a ring prefix ===")
import collections
found = collections.defaultdict(list)
for name in sorted(set(ct)):
    for p in PREFIXES:
        if name.startswith(p):
            found[p].append(name)
            break
for p in PREFIXES:
    names = found.get(p) or []
    print(f"\n{p}: {len(names)} distinct names")
    for nm in names[:40]:
        n_cells = int((ct == nm).sum())
        sides = collections.Counter(sd[ct == nm].tolist())
        print(f"   {nm:<28} cells={n_cells:<6} sides={dict(sides)}")
    if len(names) > 40:
        print(f"   ... {len(names) - 40} more")

print("\n=== are there columns/glom annotations? ===")
print("brain attributes:", [a for a in dir(brain) if not a.startswith("_")][:40])

print("\n=== connectivity among ring types (direct, both directions) ===")
ring = np.flatnonzero(np.isin(ct, sum(found.values(), [])))
print(f"ring neurons: {len(ring)}")
sub = W[ring][:, ring]
print(f"edges inside the ring: {sub.nnz:,} of {W.nnz:,}")

# per-type totals so the notebook knows whether anything is connected at all
types = sorted(set(ct[ring].tolist()))
print(f"\n{'type':<24}{'cells':>7}{'out_edges':>11}{'in_edges':>10}")
for t in types:
    idx = np.flatnonzero(ct == t)
    out_e = int(W[idx].nnz)
    in_e = int(W[:, idx].nnz)
    print(f"{t:<24}{len(idx):>7}{out_e:>11}{in_e:>10}")
