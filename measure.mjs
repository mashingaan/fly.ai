// Measure one app instance for a fixed window. argv: [seconds] [sampleMs] [label]
import fs from "node:fs";

const seconds = Number(process.argv[2] ?? 45);
const sampleMs = Number(process.argv[3] ?? 5000);
const label = process.argv[4] ?? "run";
const HZ = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function appPids() {
  const out = [];
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    let cmd = "";
    try {
      cmd = fs.readFileSync(`/proc/${name}/cmdline`, "utf8");
    } catch {
      continue;
    }
    if (!cmd.includes("electron") && !cmd.includes("dist-electron/main.cjs")) continue;
    if (cmd.includes("measure")) continue;
    out.push(Number(name));
  }
  return out;
}

function cpuTicks(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const close = stat.lastIndexOf(")");
    const fields = stat.slice(close + 2).trim().split(/\s+/);
    return Number(fields[11]) + Number(fields[12]);
  } catch {
    return null;
  }
}

function rssKb(pid) {
  try {
    const m = fs.readFileSync(`/proc/${pid}/status`, "utf8").match(/VmRSS:\s+(\d+)\s+kB/);
    return m ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

function kindOf(pid) {
  try {
    const c = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ");
    if (c.includes("--type=renderer")) return "renderer";
    if (c.includes("--type=gpu-process")) return "gpu";
    if (c.includes("--type=utility")) return "utility";
    if (c.includes("--type=zygote")) return "zygote";
    if (c.includes("dist-electron/main.cjs")) return "main";
    return "browser";
  } catch {
    return "gone";
  }
}

// keyed by pid: a restarted process is a new pid, so its ticks never get subtracted across a restart
const seen = new Map();
const peak = { rss: 0, at: 0 };
const t0 = Date.now();

while (Date.now() - t0 < seconds * 1000) {
  for (const pid of appPids()) {
    const ticks = cpuTicks(pid);
    if (ticks === null) continue;
    const prev = seen.get(pid);
    if (!prev) seen.set(pid, { kind: kindOf(pid), first: ticks, last: ticks });
    else prev.last = ticks;
    const rss = rssKb(pid);
    if (rss > peak.rss) peak.rss = rss;
  }
  await sleep(sampleMs);
}

const wall = (Date.now() - t0) / 1000;
let ticks = 0;
const byKind = {};
for (const [, v] of seen) {
  const d = v.last - v.first;
  if (d < 0) continue;
  ticks += d;
  byKind[v.kind] = (byKind[v.kind] ?? 0) + d;
}
const corePercent = (ticks / HZ / wall) * 100;
const parts = {};
for (const [k, v] of Object.entries(byKind)) parts[k] = Number(((v / HZ / wall) * 100).toFixed(3));

console.log(`label=${label}`);
console.log(`window=${wall.toFixed(1)}s procs=${seen.size} core_percent=${corePercent.toFixed(3)} rss_mb=${(peak.rss / 1024).toFixed(1)}`);
console.log(`kinds=${JSON.stringify(parts)}`);
fs.writeFileSync(`/tmp/measure-${label}.json`,
  JSON.stringify({ label, wall, corePercent, rssKb: peak.rss, procs: seen.size, kinds: parts }, null, 1));
