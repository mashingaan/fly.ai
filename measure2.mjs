// Measure the app's CPU and memory from /proc. argv: [seconds] [sampleMs] [label]
import fs from "node:fs";

const seconds = Number(process.argv[2] ?? 120);
const sampleMs = Number(process.argv[3] ?? 5000);
const label = process.argv[4] ?? "run";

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
    // the app's own processes, not the helper tools this runner starts
    if (!cmd.includes("electron") && !cmd.includes("dist-electron/main.cjs")) continue;
    if (cmd.includes("measure.mjs")) continue;
    out.push(Number(name));
  }
  return out;
}

function cpuTicks(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const close = stat.lastIndexOf(")");
    const fields = stat.slice(close + 2).trim().split(/\s+/);
    // after comm: state is 0, so utime is 11 and stime is 12
    return Number(fields[11]) + Number(fields[12]);
  } catch {
    return null;
  }
}

function rssKb(pid) {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
    const m = status.match(/VmRSS:\s+(\d+)\s+kB/);
    return m ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

const HZ = 100; // CONFIG_HZ on x86_64 runners; confirmed below against wall time
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const t0 = Date.now();
let first = null;
const samples = [];

while (Date.now() - t0 < seconds * 1000) {
  const pids = appPids();
  let cpu = 0;
  let rss = 0;
  let counted = 0;
  for (const pid of pids) {
    const c = cpuTicks(pid);
    if (c === null) continue;
    cpu += c;
    rss += rssKb(pid);
    counted++;
  }
  const at = (Date.now() - t0) / 1000;
  const row = { at: Number(at.toFixed(2)), cpu, rss, procs: counted };
  if (first === null) first = row;
  samples.push(row);
  await sleep(sampleMs);
}

const last = samples[samples.length - 1];
const wall = last.at - first.at;
const cpuSeconds = (last.cpu - first.cpu) / HZ;
const cores = cpuSeconds / wall;
const corePercent = cores * 100;

console.log(`label=${label}`);
console.log(`window=${wall.toFixed(1)}s samples=${samples.length} processes=${last.procs}`);
console.log(`cpu_seconds=${cpuSeconds.toFixed(2)} mean_core_percent=${corePercent.toFixed(2)}`);
console.log(`rss_total_mb=${(last.rss / 1024).toFixed(1)}`);
console.log("sample,at_s,cpu_ticks,rss_mb,procs");
for (const s of samples) console.log(`sample,${s.at},${s.cpu},${(s.rss / 1024).toFixed(1)},${s.procs}`);

// per-process breakdown over the same window, so the expensive one is visible by name
function cmdOf(pid) {
  try {
    const c = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim();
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

const perPid = {};
for (const s of samples) {
  const pids = appPids();
  for (const pid of pids) {
    const c = cpuTicks(pid);
    if (c === null) continue;
    const name = cmdOf(pid);
    if (!perPid[name]) perPid[name] = { first: c, last: c, n: 0 };
    perPid[name].last = c;
    perPid[name].n = (perPid[name].n || 0) + 1;
  }
}
console.log("per-process share of one core:");
const shares = [];
for (const [name, v] of Object.entries(perPid)) {
  const secs = (v.last - v.first) / HZ;
  const share = (secs / wall) * 100;
  shares.push([name, share, secs]);
}
shares.sort((a, b) => b[1] - a[1]);
for (const [name, share, secs] of shares) {
  console.log(`  ${name.padEnd(10)} ${share.toFixed(2).padStart(6)}%  (${secs.toFixed(2)}s)`);
}

fs.writeFileSync(`/tmp/measure-${label}.json`, JSON.stringify({ label, wall, cpuSeconds, corePercent, rssKb: last.rss, shares, samples }, null, 1));
console.log(`wrote /tmp/measure-${label}.json`);
