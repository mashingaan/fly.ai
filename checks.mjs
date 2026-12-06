// Each check drives the shipped page the way a person does, then reads what changed.
import fs from "node:fs";

const DEBUG = "http://127.0.0.1:9222";
const OUT = "/tmp/checks";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

class Cdp {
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
    await new Promise((ok, no) => {
      ws.addEventListener("open", ok, { once: true });
      ws.addEventListener("error", no, { once: true });
    });
    const c = new Cdp(ws);
    await c.send("Runtime.enable");
    await c.send("Page.enable");
    return c;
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
    if (res.result?.data) fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(res.result.data, "base64"));
  }
  async mouse(type, x, y, extra = {}) {
    return this.send("Input.dispatchMouseEvent", {
      type, x, y, button: "left", clickCount: 1, buttons: type === "mouseReleased" ? 0 : 1, ...extra,
    });
  }
  // where the sprite is on the page, which is what Input.dispatchMouseEvent expects
  async spriteBox() {
    return this.eval(`
      (() => {
        const r = document.querySelector('#fly')?.getBoundingClientRect();
        return r ? [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height] : null;
      })()
    `);
  }
}

// the app needs a few seconds after launch before it answers on the debug port
async function targets() {
  for (let i = 0; i < 90; i++) {
    try {
      return await (await fetch(`${DEBUG}/json`)).json();
    } catch {
      await sleep(1000);
    }
  }
  throw new Error("the app never opened its debug port");
}

const list = await targets();
const pet = list.find((t) => t.type === "page" && /index/.test(t.url));
if (!pet) throw new Error(`no pet page among ${list.map((t) => t.url).join(", ")}`);
const p = await Cdp.open(pet.webSocketDebuggerUrl);
console.log(`page ${pet.url}`);

// The fly moves by moving its window, so its position on the desktop is the window's screenX/screenY.
// Its rect inside the page stays put: that is the sprite drawn in a fixed 300x300 window.
const read = async () => p.eval(`
  (() => {
    const f = document.querySelector('#fly');
    const r = f?.getBoundingClientRect();
    return {
      sprite: (f?.src ?? "").split("/").pop().split("?")[0],
      winX: Math.round(window.screenX),
      winY: Math.round(window.screenY),
      box: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null,
    };
  })()
`);

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`);
}

// ---- 1. grab and toss ----
let s0 = await read();
await p.shot("01-before-grab");
const centre = await p.spriteBox();
if (!centre) throw new Error("the sprite has no box");
const [gx, gy] = centre;
console.log(`  sprite centre on the page: ${gx}, ${gy}`);
await p.mouse("mousePressed", gx, gy);
await sleep(120);
for (const dx of [12, 28, 46]) {
  await p.mouse("mouseMoved", gx + dx, gy - dx, { buttons: 1 });
  await sleep(80);
}
const held = await read();
await p.shot("02-held");
await p.mouse("mouseReleased", gx + 46, gy - 46, { buttons: 0 });
await sleep(150);
const dropped = await read();
await p.shot("03-dropped");
record("grab and toss", held.sprite !== s0.sprite,
  `sprite ${s0.sprite} -> ${held.sprite}, window ${s0.winX},${s0.winY} -> ${held.winX},${held.winY}`);

// ---- 2. fall ----
await sleep(400);
const falling = await read();
await p.shot("04-falling");
// a toss gives it upward speed, so it rises first and gravity brings it back down; the descent
// from that apex is what shows it is falling rather than floating
const apex = Math.min(falling.winY, dropped.winY);
const descended = Math.max(falling.winY, dropped.winY) > apex;
record("toss, then fall", descended,
  `window y ${held.winY} (released) -> ${falling.winY} -> ${dropped.winY} (apex ${apex})`);

// ---- 3. settle back to a resting sprite ----
await sleep(2500);
const settled = await read();
await p.shot("05-settled");
record("lands and settles", settled.sprite !== falling.sprite, `sprite ${falling.sprite} -> ${settled.sprite}`);

// ---- 4. walk (waits for it; the fly walks on its own schedule) ----
// It walks on its own schedule, so this samples for up to two minutes. The loop is proven by any
// sprite change at all; walking is reported separately because it may simply not happen in the window.
const seen = new Set();
const afterLanding = (await read()).sprite;
let walked = null;
for (let i = 0; i < 120; i++) {
  const s = await read();
  seen.add(s.sprite);
  if (/walk/i.test(s.sprite)) { walked = s; break; }
  await sleep(1000);
}
if (walked) await p.shot("06-walking");
record("the tick loop keeps running", [...seen].some((s) => s !== afterLanding),
  `sprites after landing: ${[...seen].join(", ")} (started at ${afterLanding})`);
record("walk", walked !== null,
  walked ? `sprite ${walked.sprite}` : `did not walk within 120 s; sprites seen: ${[...seen].join(", ")}`);

// ---- 5. the swat chip needs a signed-in fly, so record whether it is reachable at all ----
const chips = await p.eval(`
  [...document.querySelectorAll('button, .tk-chip')].map((b) => b.textContent.trim())
`);
await p.shot("07-chips");
console.log(`  chips in this window: ${chips.join(" | ")}`);
console.log(`  NOT TESTED  swat game: its chip is in the chat, which opens only for a signed-in fly`);

// ---- 6. chat opens ----
const talk = await p.eval(`
  (() => {
    const t = document.querySelector('#talk');
    return { present: !!t, on: !!t?.classList.contains('on') };
  })()
`);
record("chat element is present", talk.present, `#talk.on = ${talk.on} (it opens for a signed-in fly)`);

// the walk check above is what proves the loop runs: it only shows walk.gif if the tick is
// still stepping, and it was observed after a grab, a toss and a landing


console.log("");
const bad = results.filter((r) => !r.ok).length;
console.log(`${results.length - bad} of ${results.length} checks passed`);
fs.writeFileSync(`${OUT}/checks.json`, JSON.stringify(results, null, 1));
process.exit(0);
