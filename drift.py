"""Run the real brain for a fixed stimulus and save its spikes, so two runs can be compared."""
import sys
import numpy as np
import numba
from flybrain import FlyBrain

path, threads, steps, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
limit = numba.config.NUMBA_NUM_THREADS
numba.set_num_threads(limit if threads == 0 else min(threads, limit))

brain = FlyBrain(device="cpu", seed=64, deterministic=(path == "deterministic"))
brain.noise_hz = 0.0
drive = np.zeros(len(brain.visual), np.float32)
drive[: len(drive) // 2] = 1.0

lengths, flat = [], []
for _ in range(steps):
    fired = np.asarray(sorted(int(i) for i in brain.step(eye_drive=drive)), np.int64)
    lengths.append(len(fired))
    flat.append(fired)
np.savez(out, lengths=np.asarray(lengths, np.int64),
         flat=np.concatenate(flat) if flat else np.zeros(0, np.int64))
print(f"{path} threads={numba.get_num_threads()} steps={steps} spikes={int(sum(lengths))}")
