"""Count, step by step, how many spikes two runs disagree about."""
import sys
import numpy as np

base_path, other_path, steps = sys.argv[1], sys.argv[2], int(sys.argv[3])
a, b = np.load(base_path), np.load(other_path)
la, lb = a["lengths"], b["lengths"]
fa, fb = a["flat"], b["flat"]
assert len(la) == len(lb) == steps

ia = ib = 0
differ = total = 0
first = None
for step in range(steps):
    sa = set(fa[ia:ia + la[step]].tolist()); ia += la[step]
    sb = set(fb[ib:ib + lb[step]].tolist()); ib += lb[step]
    total += len(sa)
    d = len(sa ^ sb)
    differ += d
    if d and first is None:
        first = step
print(f"total={total} differ={differ} first_step={first}")
