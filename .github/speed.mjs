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

// Things to try in the page without a new build: <folder>+corner. Direct3D gives a value that is the same all over a triangle through an extra step
// (a geometry shader), unless the page says that the first corner's value counts.
const TRY = { corner: `<script>{const own=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(...a){const gl=own.apply(this,a),e=a[0]==="webgl2"&&gl&&gl.getExtension("WEBGL_provoking_vertex");if(e)e.provokingVertexWEBGL(e.FIRST_VERTEX_CONVENTION_WEBGL);return gl}}</script>` };
const [out, maps, ...builds] = process.argv.slice(2);
const chrome = process.env.CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
const wait = ms => new Promise(r => setTimeout(r, ms));
const say = text => { console.log(text); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "    " + text + "\n"); };
const started = Date.now(), LIMIT = 1000 * (process.env.LIMIT || 900);
mkdirSync(out, { recursive: true });

// Serves a build. Its start page is told to count every frame as one sixtieth of a second, so every run shows the same frames.
async function serve(build) {
  const [folder, trick] = build.split("+");
  const kinds = { html: "text/html", js: "text/javascript", wasm: "application/wasm", png: "image/png" }, me = {};
  const server = createServer((ask, answer) => {
    if (ask.method === "POST") { let text = ""; ask.on("data", d => text += d); ask.on("end", () => { me.report = JSON.parse(text); answer.writeHead(204).end(); }); return; }
    const file = join(folder, new URL(ask.url, "http://x").pathname.replace(/\.\./g, "").slice(1) || "index.html");
    if (!existsSync(file)) return answer.writeHead(404).end();
    answer.writeHead(200, { "Content-Type": kinds[file.split(".").pop()] || "application/octet-stream" });
    // A picture of 160x90 dots, unless FULL=1: a machine without a graphics card fills the dots with its processor, and that would hide everything else.
    const small = process.env.FULL ? "" : "<script>for (const [k, v] of [['innerWidth', 160], ['innerHeight', 90]]) Object.defineProperty(window, k, {get: () => v});</script>";
    if (file.endsWith("index.html")) return answer.end(readFileSync(file, "utf8").replace('"args":[]', '"args":["--fixed-fps","60"]').replace("<head>", "<head>" + small + (TRY[trick] || "")));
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

async function open(address, port, first = async () => {}) {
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
  await first(page, browser);
  await page.ask("Page.navigate", { url: address });
  return { page, browser, errors, stop, version: whole.Browser };
}

// The browser's own recording of what its threads do.
async function record(browser, kinds, keep = "long") {
  const events = []; let done; const end = new Promise(r => done = r);
  browser.heard = d => { if (d.method === "Tracing.dataCollected") events.push(...d.params.value); if (d.method === "Tracing.tracingComplete") done(); };
  await browser.ask("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordContinuously", traceBufferSizeInKb: keep === "long" ? 400000 : 60000, includedCategories: kinds, excludedCategories: ["*"] } });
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

// The threads that worked most, with their milliseconds a frame.
function busiest(events, from, to, frames) {
  const names = {}; for (const e of events) if (e.ph === "M" && e.name === "thread_name") names[e.pid + "/" + e.tid] = e.args.name;
  const out = {}, until = {};
  for (const e of events.filter(e => e.ph === "X" && e.ts >= from && e.ts <= to).sort((a, b) => a.ts - b.ts)) {
    const id = e.pid + "/" + e.tid; if (e.ts < (until[id] || 0)) continue; until[id] = e.ts + (e.dur || 0);
    const o = out[id] ??= { thread: names[id] || id, own: 0, wall: 0, jobs: 0 }; o.own += (e.tdur || 0) / 1000 / frames; o.wall += (e.dur || 0) / 1000 / frames; o.jobs++;
  }
  return Object.values(out).sort((a, b) => b.wall - a.wall).slice(0, 8);
}

// On Windows the browser gives no recording away. So Windows is asked, five times a second, how long every thread of the page's process and of the
// graphics process has been on a processor so far. In both the oldest thread is the one that counts. The graphics process's others play graphics card.
const ASK = `$ErrorActionPreference='SilentlyContinue'; $kinds=@{}; $round=0
while($true){
  if($round++ % 15 -eq 0){ Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | ForEach-Object { if($_.CommandLine -match '--type=(renderer|gpu-process)'){ $kinds[[int]$_.ProcessId]=$Matches[1] } } }
  $t=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); $out=@()
  foreach($p in @($kinds.Keys)){ foreach($h in (Get-Process -Id $p).Threads){ $out += "$($kinds[$p])/$p/$($h.Id)/$($h.StartTime.Ticks)/$([int]$h.TotalProcessorTime.TotalMilliseconds)" } }
  [Console]::Out.WriteLine("$t " + ($out -join ' ')); Start-Sleep -Milliseconds 200
}`;
function watch() {
  const rows = [], kid = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", ASK], { stdio: ["ignore", "pipe", "ignore"] }); let rest = "";
  kid.stdout.on("data", d => { rest += d; const lines = rest.split(/\r?\n/); rest = lines.pop(); for (const l of lines) { const [t, ...all] = l.trim().split(" "); if (+t) rows.push({ t: +t, all: all.map(x => x.split("/")).filter(x => x.length === 5) }); } });
  return { rows, stop: () => kid.kill() };
}
// Milliseconds of processor time between two moments: the page's thread, the graphics thread, and everybody else in the graphics process.
function used(rows, from, to) {
  const at = t => { let b = rows.findIndex(r => r.t >= t); if (b < 1) b = b < 0 ? rows.length - 1 : 1; const [r, q] = [rows[b - 1], rows[b]], part = Math.min(1, Math.max(0, (t - r.t) / (q.t - r.t))), out = {};
    const old = Object.fromEntries(r.all.map(x => [x[1] + "/" + x[2], +x[4]])); for (const x of q.all) { const id = x[1] + "/" + x[2], was = old[id] ?? 0; out[id] = { kind: x[0], pid: x[1], born: BigInt(x[3]), ms: was + (+x[4] - was) * part }; } return out; };
  if (rows.length < 3) return null;
  const a = at(from), b = at(to), by = {};
  for (const [id, x] of Object.entries(b)) (by[x.pid] ??= { kind: x.kind, threads: [] }).threads.push({ born: x.born, ms: x.ms - (a[id]?.ms ?? 0) });
  const out = { page: 0, graphics: 0, card: 0 };
  for (const p of Object.values(by)) { p.threads.sort((x, y) => (x.born < y.born ? -1 : 1)); const [main, ...rest] = p.threads.map(t => t.ms); if (p.kind === "renderer") out.page = Math.max(out.page, main); else { out.graphics += main; out.card += rest.reduce((x, y) => x + y, 0); } }
  return out;
}

async function measure(build, map, port) {
  const server = await serve(build), it = await open(`${server.address}?bench&fresh&quick&maps=${map}&seed=${7 + (globalThis.turn || 0)}`, port);
  try {
    const windows = process.platform === "win32" && watch(); if (windows) it.watch = windows;
    const tape = await record(it.browser, ["toplevel", "blink.user_timing"]);
    await it.page.value("performance.mark('zero:' + Date.now())");
    while (!server.report) { if (it.errors.length) throw new Error(it.errors[0]); if (Date.now() - started > LIMIT) throw new Error("ran out of time"); await wait(500); }
    await it.page.value("performance.mark('zero:' + Date.now())");
    const events = await tape.stop();
    const times = events.filter(e => e.ts > 0).map(e => e.ts); let a = Infinity, z = 0; for (const t of times) { if (t < a) a = t; if (t > z) z = t; }
    console.log(`recording: ${events.length} events over ${((z - a) / 1e6).toFixed(1)} s, with thread times: ${events.some(e => e.tdur > 0)}`);
    if (server.report.seen) { globalThis.turn = (globalThis.turn || 0) + 1; return null; } // The title showed the same map: its first start would not be one.
    const mark = events.findLast(e => String(e.name).startsWith("zero:")), zero = mark ? mark.ts - 1000 * +mark.name.slice(5) : 0;
    let threads = []; const m = server.report.maps[0], rows = [...m.worst.map((r, k) => ["place " + (k + 1), r]), ["play", m.play]].map(([name, r]) => {
      const n = r.full.ms.length, at = t => t * 1e6 + zero, g = work(events, "CrGpuMain", at(r.from), at(r.to)), p = work(events, "CrRendererMain", at(r.from), at(r.to));
      const u = windows && used(windows.rows, r.from * 1000, r.to * 1000);
      if (u) return { name, frames: n, frame: r.ms.mean, middle: r.ms.mid, slow: r.ms.slow, page: r.work?.mean, drawing: r.drawing.mean, graphics: u.graphics / n, page_own: u.page / n, card_own: u.card / n, card: r.card?.mean, draws: r.draws.mid, triangles: r.triangles.mid };
      if (name === "play") threads = busiest(events, at(r.from), at(r.to), n);
      return { name, frames: n, frame: r.ms.mean, middle: r.ms.mid, slow: r.ms.slow, page: r.work?.mean, drawing: r.drawing.mean, graphics: g.own / n, graphics_wall: g.wall / n, page_own: p.own / n, card: r.card?.mean, draws: r.draws.mid, triangles: r.triangles.mid };
    });
    return { build: basename(build), map: +map, version: it.version, card: server.report.card, title: server.report.title_ms, start: m.first.ms, after: m.first.then_worst_ms, again: m.again.ms, rows, threads };
  } finally { it.watch?.stop(); await it.stop(); server.stop(); }
}

// Which kinds of command keep the graphics thread busy in a heavy place: every command timed. The timing itself costs, so only compare them with each other.
// The browser only does this for pages opened while it already records, so it records from the start and keeps just the end.
async function detail(build, map, port) {
  const server = await serve(build); let tape;
  const it = await open(`${server.address}?bench&quick&maps=${map}&seed=8`, port, async (page, browser) => {
    tape = await record(browser, ["blink.user_timing", "disabled-by-default-cb_command", "disabled-by-default-gpu.angle", "gpu.angle"], "short");
    await page.ask("Page.addScriptToEvaluateOnNewDocument", { source: "(function f(){performance.mark('frame');const b=window.bench;if(b&&!b.count){b.count=[];const own=b.begin;b.begin=()=>{b.count.push(0);own()}}requestAnimationFrame(f)})()" });
  });
  try {
    while (!(await it.page.value("(window.bench && bench.count || []).length") >= 3)) { if (server.report || Date.now() - started > LIMIT) throw new Error("no heavy place came"); await wait(40); }
    await wait(+process.env.LOOK || 1000);
    const events = await tape.stop(), shot = await it.page.ask("Page.captureScreenshot", { format: "jpeg", quality: 75 });
    if (shot.data) writeFileSync(join(out, `${basename(build)}_map${map}.jpg`), Buffer.from(shot.data, "base64"));
    const who = new Set(events.filter(e => e.ph === "M" && e.name === "thread_name" && e.args.name === "CrGpuMain").map(e => e.pid + "/" + e.tid)), sum = {}, stack = [];
    const mine = events.filter(e => who.has(e.pid + "/" + e.tid) && "XBE".includes(e.ph)).sort((a, b) => a.ts - b.ts);
    if (!mine.length) throw new Error("nothing recorded");
    const from = mine[0].ts, to = mine.at(-1).ts, frames = Math.max(1, events.filter(e => e.name === "frame" && e.ts >= from && e.ts <= to).length);
    const add = (name, us) => { const s = sum[name] ??= { n: 0, ms: 0 }; s.n++; s.ms += us / 1000; };
    for (const e of mine) {
      if (e.ph === "X") add(e.name, e.dur || 0);
      if (e.ph === "B") stack.push(e);
      if (e.ph === "E") { const b = stack.pop(); if (b) add(b.name, e.ts - b.ts); }
    }
    return { frames, kinds: Object.entries(sum).map(([name, s]) => ({ name, ...s })).sort((a, b) => b.ms - a.ms).slice(0, 60) };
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
    say("                 one frame, ms         on the processor, ms");
    say("            frame ms   slow 1%  | page thread  graphics thread  (card)  |  page ms   drawing     draws triangles");
    for (const w of r.rows) say(w.name.padEnd(10) + f(w.frame, 10) + f(w.slow, 10) + "  |" + f(w.page_own, 12) + f(w.graphics, 17) + f(w.card_own, 8) + "  |" + f(w.page, 9) + f(w.drawing, 10) + f(w.draws, 10, 0) + f(w.triangles, 10, 0));
    if (r.threads.length) say("threads at work in play, ms a frame (on the processor / with waiting): " + r.threads.map(t => `${t.thread} ${t.own.toFixed(1)}/${t.wall.toFixed(1)}`).join(", "));
  } catch (e) { bad = 1; say(`build ${basename(build)}, map ${map}: FAIL ${e.message}`); }
  writeFileSync(join(out, "speed.json"), JSON.stringify(all));
}
if (process.env.DETAIL) for (const build of builds) {
  try {
    const d = await detail(build, maps.split(",")[0], port++);
    writeFileSync(join(out, `${basename(build)}_kinds.json`), JSON.stringify(d));
    say(""); say(`build ${basename(build)}: what the graphics thread does in one frame (${d.frames} frames, every command timed)`);
    say("            ms    times  what"); for (const k of d.kinds.slice(0, 40)) say(f(k.ms / Math.max(d.frames, 1), 14, 3) + f(k.n / Math.max(d.frames, 1), 9) + "  " + k.name);
  } catch (e) { say(`build ${basename(build)}: no details: ${e.message}`); }
}
process.exit(bad);
