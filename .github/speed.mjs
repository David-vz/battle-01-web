// speed.mjs <folder for the results> <maps, such as 0,3> <folder with a build>...
// Plays published builds of the game in this machine's Chrome, hidden and silent, and says what one frame costs.
// The game measures itself when its page is opened with ?bench. This adds what the browser's own threads need for it:
// on Windows the browser turns every graphics command into Direct3D on a thread of its own ("graphics" below), and that thread can be the brake.
// ANGLE=d3d11-warp picks the way of drawing. DETAIL=1 also lists which kinds of command cost the most, DETAIL=only nothing else.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, appendFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const [out, maps, ...builds] = process.argv.slice(2);
const chrome = process.env.CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
const wait = ms => new Promise(r => setTimeout(r, ms));
const say = text => { console.log(text); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "    " + text + "\n"); };
const started = Date.now(), LIMIT = 1000 * (process.env.LIMIT || 420);
mkdirSync(out, { recursive: true });

// Serves a build. Its start page is told to count every frame as one sixtieth of a second, so every run shows the same frames.
async function serve(folder) {
  const kinds = { html: "text/html", js: "text/javascript", wasm: "application/wasm", png: "image/png" }, me = {};
  const server = createServer((ask, answer) => {
    if (ask.method === "POST") { let text = ""; ask.on("data", d => text += d); ask.on("end", () => { me.report = JSON.parse(text); answer.writeHead(204).end(); }); return; }
    const file = join(folder, new URL(ask.url, "http://x").pathname.replace(/\.\./g, "").slice(1) || "index.html");
    if (!existsSync(file)) return answer.writeHead(404).end();
    answer.writeHead(200, { "Content-Type": kinds[file.split(".").pop()] || "application/octet-stream" });
    if (file.endsWith("index.html")) return answer.end(readFileSync(file, "utf8").replace('"args":[]', '"args":["--fixed-fps","60"]'));
    createReadStream(file).pipe(answer);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  me.address = `http://127.0.0.1:${server.address().port}/index.html`; me.stop = () => server.close();
  return me;
}

async function connect(address) {
  const ws = new WebSocket(address), asks = new Map(), me = { heard: () => {}, n: 0 };
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = () => no(new Error("no connection to the browser")); });
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { asks.get(d.id)?.(d.result ?? d); asks.delete(d.id); } else me.heard(d); };
  me.ask = (method, params = {}) => new Promise(r => { asks.set(++me.n, r); ws.send(JSON.stringify({ id: me.n, method, params })); });
  me.value = async e => (await me.ask("Runtime.evaluate", { expression: e, awaitPromise: true })).result?.value;
  return me;
}

async function open(address, port) {
  const home = mkdtempSync(join(tmpdir(), "speed-"));
  const angle = process.env.ANGLE || (process.platform === "darwin" ? "metal" : "d3d11-warp");
  const kid = spawn(chrome, ["--headless=new", "--mute-audio", "--no-first-run", "--window-size=1280,807", `--use-angle=${angle}`, "--ignore-gpu-blocklist", "--disable-gpu-watchdog",
    "--autoplay-policy=no-user-gesture-required", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    "--disable-frame-rate-limit", "--disable-gpu-vsync", `--remote-debugging-port=${port}`, `--user-data-dir=${home}`, "about:blank"], { stdio: "ignore" });
  let tab, whole;
  for (let k = 0; k < 120 && !tab; k++) { await wait(250); try { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === "page"); whole = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
  if (!tab) throw new Error("Chrome didn't start");
  const page = await connect(tab.webSocketDebuggerUrl), browser = await connect(whole.webSocketDebuggerUrl), errors = [];
  page.heard = d => { if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.text); if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map(a => a.value).join(" ").slice(0, 200)); };
  await page.ask("Runtime.enable"); await page.ask("Page.enable");
  const stop = async () => { kid.kill(); await wait(1000); try { rmSync(home, { recursive: true, force: true }); } catch {} };
  await page.ask("Page.navigate", { url: address });
  return { page, browser, errors, stop, version: whole.Browser };
}

// The browser's own recording of what its threads do.
async function record(browser, kinds) {
  const events = []; let done; const end = new Promise(r => done = r);
  browser.heard = d => { if (d.method === "Tracing.dataCollected") events.push(...d.params.value); if (d.method === "Tracing.tracingComplete") done(); };
  await browser.ask("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordUntilFull", traceBufferSizeInKb: 600000, includedCategories: kinds, excludedCategories: ["*"] } });
  return { events, stop: async () => { await browser.ask("Tracing.end"); await Promise.race([end, wait(60000)]); return events; } };
}

// Milliseconds a thread was at work between two moments: only the outermost jobs, so nothing counts twice. `own` is time on the processor, `wall` includes waiting.
function work(events, name, from, to) {
  const who = new Set(events.filter(e => e.ph === "M" && e.name === "thread_name" && e.args.name === name).map(e => e.pid + "/" + e.tid));
  let own = 0, wall = 0; const until = {};
  for (const e of events.filter(e => e.ph === "X" && who.has(e.pid + "/" + e.tid)).sort((a, b) => a.ts - b.ts)) {
    const id = e.pid + "/" + e.tid;
    if (e.ts < (until[id] || 0)) continue;
    until[id] = e.ts + (e.dur || 0);
    if (e.ts < from || e.ts > to) continue;
    own += e.tdur ?? 0; wall += e.dur || 0;
  }
  return { own: own / 1000, wall: wall / 1000 };
}

async function measure(build, map, port) {
  const server = await serve(build), it = await open(`${server.address}?bench&fresh&quick&maps=${map}&seed=${7 + (globalThis.turn || 0)}`, port);
  try {
    const tape = await record(it.browser, ["toplevel", "blink.user_timing"]);
    await it.page.value("performance.mark('zero:' + Date.now())");
    while (!server.report) { if (it.errors.length) throw new Error(it.errors[0]); if (Date.now() - started > LIMIT) throw new Error("ran out of time"); await wait(500); }
    const events = await tape.stop();
    if (server.report.seen) { globalThis.turn = (globalThis.turn || 0) + 1; return null; } // The title showed the same map: its first start would not be one.
    const mark = events.find(e => String(e.name).startsWith("zero:")), zero = mark ? mark.ts - 1000 * +mark.name.slice(5) : 0;
    const m = server.report.maps[0], rows = [...m.worst.map((r, k) => ["place " + (k + 1), r]), ["play", m.play]].map(([name, r]) => {
      const n = r.full.ms.length, at = t => t * 1e6 + zero, g = work(events, "CrGpuMain", at(r.from), at(r.to)), p = work(events, "CrRendererMain", at(r.from), at(r.to));
      return { name, frames: n, frame: r.ms.mean, middle: r.ms.mid, slow: r.ms.slow, page: r.work?.mean, drawing: r.drawing.mean, graphics: g.own / n, graphics_wall: g.wall / n, page_own: p.own / n, card: r.card?.mean, draws: r.draws.mid, triangles: r.triangles.mid };
    });
    return { build: basename(build), map: +map, version: it.version, card: server.report.card, title: server.report.title_ms, start: m.first.ms, after: m.first.then_worst_ms, again: m.again.ms, rows };
  } finally { await it.stop(); server.stop(); }
}

// Which kinds of command keep the graphics thread busy: a few seconds of a heavy place, every command timed. The timing itself costs, so only compare them with each other.
async function detail(build, map, port) {
  const server = await serve(build), it = await open(`${server.address}?bench&quick&maps=${map}&seed=8`, port);
  try {
    let seen = 0, was = false;
    while (seen < 2) { if (server.report || Date.now() - started > LIMIT) throw new Error("no heavy place came"); const on = await it.page.value("!!(window.bench && bench.on)"); if (on && !was) seen++; was = on; await wait(40); }
    const before = await it.page.value("bench.work.length"), tape = await record(it.browser, ["toplevel", "disabled-by-default-cb_command", "disabled-by-default-gpu.angle", "gpu.angle", "gpu"]);
    await wait(2500);
    const frames = await it.page.value("bench.work.length") - before, shot = await it.page.ask("Page.captureScreenshot", { format: "jpeg", quality: 75 }), events = await tape.stop();
    if (shot.data) writeFileSync(join(out, `${basename(build)}_map${map}.jpg`), Buffer.from(shot.data, "base64"));
    const who = new Set(events.filter(e => e.ph === "M" && e.name === "thread_name" && e.args.name === "CrGpuMain").map(e => e.pid + "/" + e.tid)), sum = {}, open_ = {};
    for (const e of events.filter(e => who.has(e.pid + "/" + e.tid)).sort((a, b) => a.ts - b.ts)) {
      const add = (name, dur) => { const s = sum[name] ??= { n: 0, ms: 0 }; s.n++; s.ms += dur / 1000; };
      if (e.ph === "X") add(e.name, e.dur || 0);
      if (e.ph === "B") (open_[e.tid] ??= []).push(e);
      if (e.ph === "E") { const b = open_[e.tid]?.pop(); if (b) add(b.name, e.ts - b.ts); }
    }
    return { frames, kinds: Object.entries(sum).map(([name, s]) => ({ name, ...s })).sort((a, b) => b.ms - a.ms).slice(0, 45) };
  } finally { await it.stop(); server.stop(); }
}

const all = [], f = (x, n = 8, d = 1) => (x == null ? "" : x.toFixed(d)).padStart(n); let port = 9500, bad = 0;
if (process.env.DETAIL !== "only") for (const map of maps.split(",")) for (const build of builds) {
  try {
    let r = null; for (let k = 0; k < 4 && !r; k++) r = await measure(build, map, port++);
    if (!r) throw new Error("the title was always on the same map");
    if (!all.length) say(`${r.version}   ${r.card}`);
    all.push(r);
    say(""); say(`build ${r.build}, map ${r.map}:   title after ${f(r.title / 1000, 1)} s, a round starts in ${f(r.start, 1, 0)} ms, slowest frame after it ${f(r.after, 1, 0)} ms`);
    say("            frame ms   slow 1%   page ms   drawing  graphics    (wall)     draws triangles");
    for (const w of r.rows) say(w.name.padEnd(10) + f(w.frame, 10) + f(w.slow, 10) + f(w.page, 10) + f(w.drawing, 10) + f(w.graphics, 10) + f(w.graphics_wall, 10) + f(w.draws, 10, 0) + f(w.triangles, 10, 0));
  } catch (e) { bad = 1; say(`build ${basename(build)}, map ${map}: FAIL ${e.message}`); }
  writeFileSync(join(out, "speed.json"), JSON.stringify(all));
}
if (process.env.DETAIL) for (const build of builds) {
  try {
    const d = await detail(build, maps.split(",")[0], port++);
    writeFileSync(join(out, `${basename(build)}_kinds.json`), JSON.stringify(d));
    say(""); say(`build ${basename(build)}: what the graphics thread does in one frame (${d.frames} frames, every command timed)`);
    say("            ms    times  what"); for (const k of d.kinds.slice(0, 32)) say(f(k.ms / Math.max(d.frames, 1), 14, 3) + f(k.n / Math.max(d.frames, 1), 9) + "  " + k.name);
  } catch (e) { say(`build ${basename(build)}: no details: ${e.message}`); }
}
process.exit(bad);
