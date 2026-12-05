// Windows: no /proc, so CPU comes from Get-Process's cumulative CPU seconds.
// The mood still comes from the page over CDP, so the same split works.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const seconds = Number(process.argv[2] ?? 600);
const sampleMs = Number(process.argv[3] ?? 2000);
const label = process.argv[4] ?? "win";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cpuSeconds() {
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-Command",
      "$p = Get-Process electron -ErrorAction SilentlyContinue; " +
      "if ($p) { ($p | Measure-Object -Property CPU -Sum).Sum } else { 0 }"],
      { encoding: "utf8", timeout: 20000 });
    return Number(out.trim()) || 0;
  } catch {
    return null;
  }
}

function rssMb() {
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-Command",
      "$p = Get-Process electron -ErrorAction SilentlyContinue; " +
      "if ($p) { ($p | Measure-Object -Property WorkingSet64 -Sum).Sum } else { 0 }"],
      { encoding: "utf8", timeout: 20000 });
    return Number(out.trim()) / 1048576;
  } catch {
    return 0;
  }
}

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
for (let i = 0; i < 60 && !cdp; i++) {
  try {
    const list = await (await fetch("http://127.0.0.1:9222/json")).json();
    const pet = list.find((t) => t.type === "page" && /fly|index/.test(t.url));
    if (pet) {
      cdp = await Cdp.open(pet.webSocketDebuggerUrl);
      console.log(`connected to ${pet.url}`);
    }
  } catch {
    /* not up yet */
  }
  if (!cdp) await sleep(1000);
}
if (!cdp) throw new Error("the page never opened its debug port");

async function mood() {
  try {
    return await cdp.mood();
  } catch {
    return "unknown";
  }
}

const perMood = {};
const t0 = Date.now();
let prev = null;
let prevAt = t0;
let peakRss = 0;

while (Date.now() - t0 < seconds * 1000) {
  const at = Date.now();
  const cpu = cpuSeconds();
  const rss = rssMb();
  if (rss > peakRss) peakRss = rss;
  const m = await mood();
  if (prev !== null && cpu !== null && at > prevAt) {
    const slot = perMood[m] ?? (perMood[m] = { cpu: 0, seconds: 0, n: 0 });
    slot.cpu += Math.max(0, cpu - prev);
    slot.seconds += (at - prevAt) / 1000;
    slot.n += 1;
  }
  prev = cpu;
  prevAt = at;
  await sleep(sampleMs);
}

const wall = (Date.now() - t0) / 1000;
console.log(`label=${label}`);
console.log(`window=${wall.toFixed(0)}s rss_mb=${peakRss.toFixed(1)}`);
console.log("by mood (share of one core while in that mood):");
const out = {};
for (const [m, v] of Object.entries(perMood)) {
  const pct = v.seconds > 0 ? (v.cpu / v.seconds) * 100 : 0;
  out[m] = { core_percent: Number(pct.toFixed(3)), seconds: Number(v.seconds.toFixed(0)), samples: v.n };
  console.log(`  ${m.padEnd(14)} ${pct.toFixed(3).padStart(7)}%  over ${v.seconds.toFixed(0)}s (${v.n} samples)`);
}
fs.writeFileSync(`m3-${label}.json`, JSON.stringify({ label, wall, rssMb: peakRss, moods: out }, null, 1));
process.exit(0);
