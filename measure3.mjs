// Measure one app instance for a fixed window, splitting CPU by the mood on screen.
// argv: [seconds] [sampleMs] [label]
import fs from "node:fs";

const seconds = Number(process.argv[2] ?? 600);
const sampleMs = Number(process.argv[3] ?? 2000);
const label = process.argv[4] ?? "run";
const HZ = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function appPids() {
  const out = [];
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    let cmd = "";
    try { cmd = fs.readFileSync(`/proc/${name}/cmdline`, "utf8"); } catch { continue; }
    if (!cmd.includes("electron") && !cmd.includes("dist-electron")) continue;
    if (cmd.includes("measure")) continue;
    out.push(Number(name));
  }
  return out;
}

function cpuTicks(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const close = stat.lastIndexOf(")");
    const f = stat.slice(close + 2).trim().split(/\s+/);
    return Number(f[11]) + Number(f[12]);
  } catch { return null; }
}

function rssKb(pid) {
  try {
    const m = fs.readFileSync(`/proc/${pid}/status`, "utf8").match(/VmRSS:\s+(\d+)\s+kB/);
    return m ? Number(m[1]) : 0;
  } catch { return 0; }
}

// the page reports its mood through the sprite it is showing. One CDP connection is opened once and
// kept: a new socket every two seconds was what made every sample come back "unknown".
class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        this.pending.get(m.id)(m);
        this.pending.delete(m.id);
      }
    });
  }
  static async open(url) {
    const ws = new WebSocket(url);
    await new Promise((ok, no) => {
      ws.addEventListener("open", ok, { once: true });
      ws.addEventListener("error", no, { once: true });
    });
    const c = new Cdp(ws);
    await c.send("Runtime.enable");
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((r) => this.pending.set(id, r));
  }
  async mood() {
    const res = await this.send("Runtime.evaluate", {
      expression: "document.querySelector('#fly')?.src ?? ''",
      returnByValue: true,
    });
    const s = res.result?.result?.value ?? "";
    const file = s.split("/").pop()?.split("?")[0] ?? "";
    return file.replace(/\.(gif|png|webp)$/i, "") || "unknown";
  }
}

let cdp = null;
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch("http://127.0.0.1:9222/json")).json();
      const pages = list.filter((t) => t.type === "page");
      for (const p of pages) {
        const cand = await Cdp.open(p.webSocketDebuggerUrl);
        // the pet is the 300x300 transparent window; panel.html and settings.html are not
        const size = await cand.send("Runtime.evaluate", {
          expression: "[window.innerWidth, window.innerHeight, !!document.querySelector('#fly')]",
          returnByValue: true,
        });
        const v = size.result?.result?.value ?? [];
        if (v[0] === 300 && v[1] === 300 && v[2]) {
          cdp = cand;
          console.log(`connected to ${p.url} (${v[0]}x${v[1]}, has #fly)`);
          return;
        }
      }
    } catch {
      /* not up yet */
    }
    await sleep(1000);
  }
  throw new Error("the 300x300 pet page never appeared");
}

async function mood() {
  if (!cdp) return "unknown";
  try {
    return await cdp.mood();
  } catch {
    return "unknown";
  }
}

await connect();

const seen = new Map();      // pid -> {first,last}
const perMood = {};          // mood -> {ticks, seconds}
const peak = { rss: 0 };
const t0 = Date.now();
let prevTicks = 0;
let prevAt = t0;

while (Date.now() - t0 < seconds * 1000) {
  const at = Date.now();
  let ticks = 0;
  for (const pid of appPids()) {
    const t = cpuTicks(pid);
    if (t === null) continue;
    const p = seen.get(pid);
    if (!p) seen.set(pid, { first: t, last: t });
    else p.last = t;
    ticks += t;
    const r = rssKb(pid);
    if (r > peak.rss) peak.rss = r;
  }
  const m = await mood();
  const dTicks = Math.max(0, ticks - prevTicks);
  const dSec = (at - prevAt) / 1000;
  if (prevTicks > 0 && dSec > 0) {
    const slot = perMood[m] ?? (perMood[m] = { ticks: 0, seconds: 0, n: 0 });
    slot.ticks += dTicks;
    slot.seconds += dSec;
    slot.n += 1;
  }
  prevTicks = ticks;
  prevAt = at;
  await sleep(sampleMs);
}

const wall = (Date.now() - t0) / 1000;
let totalTicks = 0;
for (const [, v] of seen) totalTicks += Math.max(0, v.last - v.first);

console.log(`label=${label}`);
console.log(`window=${wall.toFixed(0)}s procs=${seen.size} core_percent=${((totalTicks / HZ / wall) * 100).toFixed(3)} rss_mb=${(peak.rss / 1024).toFixed(1)}`);
console.log("by mood (share of one core while in that mood):");
const out = {};
for (const [m, v] of Object.entries(perMood)) {
  const pct = v.seconds > 0 ? (v.ticks / HZ / v.seconds) * 100 : 0;
  out[m] = { core_percent: Number(pct.toFixed(3)), seconds: Number(v.seconds.toFixed(0)), samples: v.n };
  console.log(`  ${m.padEnd(14)} ${pct.toFixed(3).padStart(7)}%  over ${v.seconds.toFixed(0)}s (${v.n} samples)`);
}
fs.writeFileSync(`/tmp/m3-${label}.json`,
  JSON.stringify({ label, wall, corePercent: (totalTicks / HZ / wall) * 100, rssKb: peak.rss, moods: out }, null, 1));
process.exit(0);
