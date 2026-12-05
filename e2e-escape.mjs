// Drive the running app over CDP with no dependencies (Node 22 has a global WebSocket).
import { spawn } from "node:child_process";
import fs from "node:fs";

const DEBUG = "http://127.0.0.1:9222";
const SHOTS = "/tmp/shots";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(SHOTS, { recursive: true });

async function targets() {
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch(`${DEBUG}/json`);
      return await res.json();
    } catch {
      await sleep(1000);
    }
  }
  throw new Error("the app never opened its debug port");
}

class Page {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id && this.pending.has(msg.id)) {
        this.pending.get(msg.id)(msg);
        this.pending.delete(msg.id);
      }
    });
  }
  static async open(url) {
    const ws = new WebSocket(url);
    await new Promise((ok, no) => {
      ws.addEventListener("open", ok, { once: true });
      ws.addEventListener("error", no, { once: true });
    });
    return new Page(ws);
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((r) => this.pending.set(id, r));
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (res.result?.exceptionDetails) {
      throw new Error(res.result.exceptionDetails.exception?.description ?? "eval failed");
    }
    return res.result?.result?.value;
  }
  async shot(label) {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    if (!res.result?.data) return;
    fs.writeFileSync(`${SHOTS}/${label}.png`, Buffer.from(res.result.data, "base64"));
  }
}

function keyEscape() {
  return new Promise((ok) => {
    const p = spawn("xdotool", ["key", "Escape"], { stdio: "ignore" });
    p.on("exit", () => ok());
  });
}

const list = await targets();
const pet = list.find((t) => t.type === "page" && /fly|index/.test(t.url)) ?? list.find((t) => t.type === "page");
if (!pet) throw new Error(`no page target: ${JSON.stringify(list.map((t) => t.url))}`);
console.log(`  driving ${pet.url}`);

const page = await Page.open(pet.webSocketDebuggerUrl);
await page.send("Runtime.enable");
await page.send("Page.enable");

const hasChannel = await page.eval("typeof window.flyNative?.round === 'function'");
console.log(`  flyNative.round present: ${hasChannel}`);
if (!hasChannel) throw new Error("the page has no round channel");

const results = [];

await page.eval(`
  window.__escapes = [];
  window.flyNative.onEscape(() => window.__escapes.push(Date.now()));
  true
`);
await page.shot("01-idle");

console.log("  --- no round: Escape must not reach the page ---");
const before = await page.eval("window.__escapes.length");
await keyEscape();
await sleep(700);
const idle = (await page.eval("window.__escapes.length")) - before;
await page.shot("02-idle-after-escape");
console.log(`  escapes delivered with no round: ${idle}`);
results.push(["no round", idle, 0]);

console.log("  --- round running: Escape must reach the page ---");
await page.eval("window.flyNative.round(20000); true");
await sleep(400);
await page.shot("03-round-running");
const duringBase = await page.eval("window.__escapes.length");
await keyEscape();
await sleep(900);
const during = (await page.eval("window.__escapes.length")) - duringBase;
await page.shot("04-round-after-escape");
console.log(`  escapes delivered during a round: ${during}`);
results.push(["round running", during, 1]);

console.log("  --- round ended: the key is handed back ---");
await page.eval("window.flyNative.round(0); true");
await sleep(400);
const afterBase = await page.eval("window.__escapes.length");
await keyEscape();
await sleep(700);
const after = (await page.eval("window.__escapes.length")) - afterBase;
await page.shot("05-after-round");
console.log(`  escapes delivered after the round: ${after}`);
results.push(["after the round", after, 0]);

console.log("  --- reload mid-round: the key is still handed back ---");
await page.eval("window.flyNative.round(20000); true");
await sleep(300);
await page.shot("06-before-reload");
await page.send("Page.reload");
await sleep(3000);
const reloaded = await targets();
const pages = reloaded.filter((t) => t.type === "page");
let page2 = null;
for (const t of pages) {
  const cand = await Page.open(t.webSocketDebuggerUrl);
  await cand.send("Runtime.enable");
  const size = await cand.eval("([window.innerWidth, window.innerHeight])");
  if (size && size[0] === 300 && size[1] === 300) { page2 = cand; break; }
}
if (!page2) throw new Error("the 300x300 pet window did not come back after the reload");
await page2.send("Page.enable");
console.log("  reattached to the 300x300 pet window after the reload");
await page2.eval(`
  window.__escapes = [];
  window.flyNative.onEscape(() => window.__escapes.push(Date.now()));
  true
`);
await page2.shot("07-after-reload");
const reloadBase = await page2.eval("window.__escapes.length");
await keyEscape();
await sleep(900);
const reloadAfter = (await page2.eval("window.__escapes.length")) - reloadBase;
await page2.shot("08-after-reload-escape");
console.log(`  escapes delivered after a reload mid-round: ${reloadAfter}`);
results.push(["after a reload mid-round", reloadAfter, 0]);

console.log("");
let bad = 0;
for (const [label, got, want] of results) {
  const ok = got === want;
  if (!ok) bad++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}: ${got} delivered, expected ${want}`);
}
process.exit(bad ? 1 : 0);
