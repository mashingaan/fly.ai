"""Run one kernel on an order-sensitive graph at several thread counts and report the drift.

    python order_probe.py <module-attr> <threads...>

`<module-attr>` is `_propagate` (main's scatter, split by the thread count) or `_propagate_csr`
(the PR's row-wise sum). The graph mixes float32 magnitudes of 1e8 and 1e-8, so reordering the
additions changes the low bits: if a kernel's order depends on the thread count, the results differ.
"""
import sys
import numpy as np
import numba
from scipy import sparse
import flybrain.brain as brain_module


def order_sensitive_csc(n=400, per_neuron=40, seed=11):
    r = np.random.default_rng(seed)
    indptr, indices, weights = [0], [], []
    for _ in range(n):
        targets = r.choice(n, size=per_neuron, replace=False)
        vals = np.concatenate([
            r.choice([np.float32(1e8), np.float32(-1e8)], size=per_neuron // 2),
            r.choice([np.float32(1e-8), np.float32(3e-8)], size=per_neuron - per_neuron // 2),
        ]).astype(np.float32)
        r.shuffle(vals)
        indices.extend(targets.tolist())
        weights.extend(vals.tolist())
        indptr.append(len(indices))
    return (np.array(indptr, np.int64), np.array(indices, np.int64),
            np.array(weights, np.float32))


name = sys.argv[1]
kernel = getattr(brain_module, name)
n = 400
indptr, indices, weights = order_sensitive_csc(n)
csr = sparse.csc_matrix((weights, indices, indptr), shape=(n, n)).tocsr()
csr.sum_duplicates()
csr.sort_indices()
if name == "_propagate_csr":
    indptr, indices, weights = (np.ascontiguousarray(csr.indptr, np.int64),
                                np.ascontiguousarray(csr.indices, np.int64),
                                np.ascontiguousarray(csr.data, np.float32))

fired = np.sort(np.random.default_rng(5).choice(n, size=180, replace=False)).astype(np.int64)
limit = numba.config.NUMBA_NUM_THREADS
print(f"kernel={name} available_threads={limit}")

base = None
for asked in [int(a) for a in sys.argv[2:]]:
    numba.set_num_threads(limit if asked == 0 else min(asked, limit))
    got = kernel(indptr, indices, weights, fired, n).copy()
    active = numba.get_num_threads()
    if base is None:
        base = got.view(np.uint32)
        print(f"  threads={active} (asked {asked}): baseline")
    else:
        differing = int(np.count_nonzero(got.view(np.uint32) != base))
        print(f"  threads={active} (asked {asked}): {differing} of {n} entries differ from the 1-thread result")
