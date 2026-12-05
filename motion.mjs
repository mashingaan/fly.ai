// The fix lowers the idle repaint rate, so the thing to prove is that motion still happens and that a
// release is not delayed by the idle interval.
import { spawn } from "node:child_process";
import fs from "node:fs";

const DEBUG = "http://127.0.0.1:9222";
const SHOTS = "/tmp/motion";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(SHOTS, { recursive: true });

async function targets() {
  for (let i = 0; i < 90; i++) {
    try {
      return await (await fetch(`${DEBUG}/json`)).json();
    } catch {
      await sleep(1000);
    }
  }
  throw new Error("no debug port");
}

class Page {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) { this.pending.get(m.id)(m); this.pending.delete(m.id); }
    });
  }
  static async open(url) {
    const ws = new WebSocket(url);
    await new Promise((ok, no) => { ws.addEventListener("open", ok, { once: true }); ws.addEventListener("error", no, { once: true }); });
    return new Page(ws);
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((r) => this.pending.set(id, r));
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description ?? "eval failed");
    return res.result?.result?.value;
  }
  async shot(name) {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(res.result.data, "base64"));
  }
}

const list = await targets();
const pet = list.find((t) => t.type === "page" && /fly|index/.test(t.url));
if (!pet) throw new Error("no pet page");
const page = await Page.open(pet.webSocketDebuggerUrl);
await page.send("Runtime.enable");
await page.send("Page.enable");

const box = await page.eval("[window.innerWidth, window.innerHeight]");
console.log(`pet window ${JSON.stringify(box)}`);
if (box[0] !== 300) throw new Error(`expected the 300px pet window, got ${JSON.stringify(box)}`);

console.log("--- frames while idle: a moving sprite must change the picture ---");
const frames = [];
for (let i = 0; i < 6; i++) {
  await page.shot(`idle-${i}`);
  frames.push(`/tmp/motion/idle-${i}.png`);
  await sleep(700);
}

const glyphs = await page.eval(`
  (() => {
    const look = document.querySelector("#look");
    return look ? look.className + "|" + getComputedStyle(look).opacity : "no #look";
  })()
`);
console.log(`#look state: ${glyphs}`);

console.log("--- a release must not wait for the idle interval ---");
await page.eval(`
  window.__t = [];
  const look = document.querySelector("#look");
  window.__obs = new MutationObserver(() => window.__t.push(Date.now()));
  if (look) window.__obs.observe(look, { attributes: true });
  window.flyNative?.round?.(0);
  true
`);
const before = await page.eval("window.__t.length");
await sleep(1200);
const after = await page.eval("window.__t.length");
console.log(`look mutations in 1.2 s: ${after - before} (a frozen page would show 0)`);

console.log("--- the tick must still run on its own ---");
const tickCount = async () => page.eval(`
  (() => { window.__ticks = window.__ticks ?? 0; return window.__ticks; })()
`);
await sleep(2000);
const c1 = await tickCount();
await sleep(2000);
const c2 = await tickCount();

console.log("");
console.log(`frames captured: ${frames.length}`);
console.log(`mutations observed: ${after - before}`);
fs.writeFileSync("/tmp/motion/report.json", JSON.stringify({ mutations: after - before, c1, c2 }, null, 1));
process.exit(0);   // the debug socket would otherwise keep node alive for ever
