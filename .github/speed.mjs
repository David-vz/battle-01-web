// speed.mjs <folder for the results> <maps, such as 0,3> <folder with a build>...
// Plays published builds of the game in this machine's Chrome, hidden and silent, and says what one frame costs.
// The game measures itself when its page is opened with ?bench. This adds what the browser's own threads need for it:
// on Windows the browser turns every graphics command into Direct3D on a thread of its own ("graphics" below), and that thread can be the brake.
// ANGLE=d3d11-warp picks the way of drawing. PROFILE=<profile.dll> says instead what the graphics thread is doing, by function (Windows only).
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, appendFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

// Things to try in the page without a new build: <folder>+corner. Direct3D gives a value that is the same all over a triangle through an extra step
// (a geometry shader), unless the page says that the first corner's value counts.
const TRY = { corner: `<script>{const own=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(...a){const gl=own.apply(this,a),e=a[0]==="webgl2"&&gl&&gl.getExtension("WEBGL_provoking_vertex");if(e)e.provokingVertexWEBGL(e.FIRST_VERTEX_CONVENTION_WEBGL);return gl}}</script>`,
  // Godot builds a version of every material's shader ahead that has code for every kind of lamp in it, 0.9 s each on Windows. A game without lamps never draws with it. This hands the browser an empty one instead.
  empty: String.raw`<script>{const own=WebGL2RenderingContext.prototype.shaderSource;WebGL2RenderingContext.prototype.shaderSource=function(s,t){own.call(this,s,t.includes("#define MAX_FORWARD_LIGHTS")&&!t.includes("#define DISABLE_LIGHT_AREA")?"#version 300 es\nvoid main(){}":t)}}</script>` };
// In releases 4 and 5 the meter behind F3 is open for a moment at the start. When it closes, it puts the browser's own requestAnimationFrame back over the clock
// of ?bench, which then sees no frame at all. So whatever that meter changes is ignored here. Other releases have nothing to ignore.
const KEEP = `<script>{let now=window.requestAnimationFrame;Object.defineProperty(window,"requestAnimationFrame",{configurable:true,get:()=>now,set:f=>{const m=window.meter;if(!(m&&(f===m.own||String(f).includes("m.rows.push"))))now=f}})}</script>`;
const [out, maps, ...builds] = process.argv.slice(2);
const chrome = process.env.CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
const wait = ms => new Promise(r => setTimeout(r, ms));
const say = text => { console.log(text); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "    " + text + "\n"); };
const started = Date.now(), LIMIT = 1000 * (process.env.LIMIT || 900);
mkdirSync(out, { recursive: true });

// Serves a build. Its start page is told to count every frame as one sixtieth of a second, so every run shows the same frames.
async function serve(build) {
  const [way, more = ""] = build.split("?"), [folder, trick] = way.split("+"); // <folder>?engine=new opens the page with that behind its address.
  const kinds = { html: "text/html", js: "text/javascript", wasm: "application/wasm", png: "image/png" }, me = {};
  const server = createServer((ask, answer) => {
    if (ask.method === "POST") { let text = ""; ask.on("data", d => text += d); ask.on("end", () => { me.report = JSON.parse(text); answer.writeHead(204).end(); }); return; }
    const file = join(folder, new URL(ask.url, "http://x").pathname.replace(/\.\./g, "").slice(1) || "index.html");
    if (me.early && file.endsWith("early.json")) return answer.writeHead(200, { "Content-Type": "application/json" }).end(me.early);
    if (!existsSync(file)) return answer.writeHead(404).end();
    answer.writeHead(200, { "Content-Type": kinds[file.split(".").pop()] || "application/octet-stream" });
    // A picture of 160x90 dots, unless FULL=1: a machine without a graphics card fills the dots with its processor, and that would hide everything else.
    const small = process.env.FULL ? "" : "<script>for (const [k, v] of [['innerWidth', 160], ['innerHeight', 90]]) Object.defineProperty(window, k, {get: () => v});</script>";
    if (file.endsWith("index.html")) return answer.end(readFileSync(file, "utf8").replace('"args":[]', '"args":["--fixed-fps","60"]').replace("<head>", "<head>" + KEEP + small + (TRY[trick] || "")));
    createReadStream(file).pipe(answer);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  me.address = `http://127.0.0.1:${server.address().port}/index.html`; me.more = more && "&" + more; me.stop = () => server.close();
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

async function open(address, port, first = async () => {}, own = {}) {
  const home = own.home || mkdtempSync(join(tmpdir(), "speed-"));
  const angle = process.env.ANGLE || (process.platform === "darwin" ? "metal" : "d3d11-warp");
  const kid = spawn(chrome, ["--headless=new", "--mute-audio", "--no-first-run", "--window-size=1280,807", `--use-angle=${angle}`, "--ignore-gpu-blocklist", "--disable-gpu-watchdog",
    "--autoplay-policy=no-user-gesture-required", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    "--disable-frame-rate-limit", "--disable-gpu-vsync", `--remote-debugging-port=${port}`, `--user-data-dir=${home}`, ...(own.more || []), "about:blank"], { stdio: "ignore" });
  let tab, whole;
  for (let k = 0; k < 120 && !tab; k++) { await wait(250); try { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === "page"); whole = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
  if (!tab) throw new Error("Chrome didn't start");
  const page = await connect(tab.webSocketDebuggerUrl), browser = await connect(whole.webSocketDebuggerUrl), errors = [];
  page.heard = d => { if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map(a => a.value ?? a.description).join(" ").slice(0, 400)); };
  await page.ask("Runtime.enable"); await page.ask("Page.enable");
  const stop = async () => { kid.kill(); await wait(1000); if (!own.home) try { rmSync(home, { recursive: true, force: true }); } catch {} };
  const leave = async () => { let gone = false; kid.once("exit", () => gone = true); browser.ask("Browser.close"); for (let k = 0; k < 80 && !gone; k++) await wait(100); if (!gone) kid.kill(); await wait(1000); };
  await first(page, browser);
  await page.ask("Page.navigate", { url: address });
  return { page, browser, errors, stop, leave, version: whole.Browser };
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
  const server = await serve(build), it = await open(`${server.address}?bench&fresh&quick&maps=${map}&seed=${7 + (globalThis.turn || 0)}${server.more}`, port);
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
    if (!server.report.maps[0].play.full.ms.length) throw new Error("the clock of ?bench saw no frame, so there are no times. Something in the page took its place in requestAnimationFrame");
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

// What the graphics thread does at the heaviest place, by command and by function. Windows itself takes notes of it (profile/Program.cs).
async function inside(build, map, port) {
  const server = await serve(build);
  const it = await open(`${server.address}?bench&maps=${map}&seed=8${server.more}`, port, page => page.ask("Page.addScriptToEvaluateOnNewDocument",
    { source: "(function f(){const b=window.bench;if(b&&!b.count){b.count=1;const own=b.begin;b.begin=()=>{b.count++;own()}}else requestAnimationFrame(f)})()" }));
  const tool = (words, heard = () => {}) => new Promise((r, no) => { let text = ""; const kid = spawn("dotnet", [process.env.PROFILE, ...words], { stdio: ["ignore", "pipe", "inherit"] });
    kid.stdout.on("data", d => { text += d; heard(text); }); kid.on("exit", c => (c ? no(new Error("the notes failed: " + text)) : r(text))); });
  try {
    while (!(await it.page.value("window.bench&&bench.count||0") >= 4)) { if (it.errors.length) throw new Error(it.errors[0]); if (Date.now() - started > LIMIT) throw new Error("no heavy place came"); await wait(100); }
    const count = () => it.page.value("bench.from.length"), file = join(out, "notes.etl"); let from;
    await tool(["record", file, "6"], text => { if (text.startsWith("recording")) from ??= count(); });
    const frames = (await count()) - (await from);
    await it.stop(); // Reading takes a while, and the machine has enough to do.
    const text = await tool(["read", file, String(frames)]); rmSync(file, { force: true });
    return text;
  } finally { await it.stop(); server.stop(); }
}

// What happens until the title is there: how long the page waits for each kind of WebGL command, above all for shaders, and what that adds up to.
const WAITS = `<script>{const P = WebGL2RenderingContext.prototype, log = window.waits = {rows: [], by: {}, slow: [], wasm: 0, programs: [], contexts: []}, at = new WeakMap(), kind = new WeakMap(), now = () => performance.now(), text = new WeakMap(), of = new WeakMap();
  const own = HTMLCanvasElement.prototype.getContext, seen = new Map(); HTMLCanvasElement.prototype.getContext = function (...a) { const r = own.apply(this, a); if (r && a[0] === "webgl2" && !seen.has(r)) { seen.set(r, { ctx: a[1] || {}, ext: [], programs: 0 }); log.contexts = [...seen.values()]; } return r; };
  for (const n of Object.getOwnPropertyNames(P)) { const d = Object.getOwnPropertyDescriptor(P, n); if (!d || typeof d.value !== "function") continue; const f = d.value;
    P[n] = function (...a) { const t = now(), r = f.apply(this, a), ms = now() - t, o = log.by[n] ??= {n: 0, ms: 0, worst: 0}; o.n++; o.ms += ms; if (ms > o.worst) o.worst = ms;
      if (n === "getExtension") seen.get(this)?.ext.push(a[0]); if (n === "linkProgram" && seen.has(this)) seen.get(this).programs++; if (n === "createShader") kind.set(r, a[0] === 35633 ? 0 : 1); if (n === "shaderSource") text.set(a[0], a[1]); if (n === "bindAttribLocation") (at.get(a[0]) || at.set(a[0], {}).get(a[0]))[a[2]] = a[1]; if (n === "transformFeedbackVaryings") (at.get(a[0]) || at.set(a[0], {}).get(a[0]))["*"] = [a[1], a[2]];
      if (n === "linkProgram") log.programs.push([(of.get(a[0]) || []).sort((x, y) => kind.get(x) - kind.get(y)).map(s => text.get(s)), at.get(a[0]) || {}, Math.round(t)]); if (n === "attachShader") (of.get(a[0]) || of.set(a[0], []).get(a[0])).push(a[1]);
      if (ms > 40) { const p = of.get(a[0]) || [a[0]], src = p.map(s => text.get(s) || "").join(""); log.slow.push([Math.round(ms), n, src.length, [...src.matchAll(/#define (MODE_\\w+|DISABLE_\\w+|USE_\\w+|BASE_PASS|ADDITIVE_\\w+)/g)].map(m => m[1]).slice(0, 12).join(" "), (src.match(/m_[a-z_]+/g) || []).filter((x, k, l) => l.indexOf(x) === k).slice(0, 8).join(" ")]); }
      return r; }; }
  for (const n of ["instantiateStreaming", "instantiate"]) { const f = WebAssembly[n]; WebAssembly[n] = async (...a) => { const t = now(), r = await f(...a); log.wasm = [Math.round(t), Math.round(now())]; return r; }; }
  setInterval(() => log.rows.push([Math.round(now()), (log.by.linkProgram || {n: 0}).n, Math.round(Object.values(log.by).reduce((s, o) => s + o.ms, 0))]), 500); }</script>`;
// The same programs once more, but all at once and before the game starts, in a context of their own. The browser keeps what comes out.
const EARLY = `<script>window.early = (async () => { const own = fetch; window.fetch = async (...a) => { await window.early; return own(...a); }; const t = performance.now();
    const {list, ext, ctx} = await (await own("early.json")).json(), gl = document.createElement("canvas").getContext("webgl2", ctx); for (const e of ext) gl.getExtension(e); const more = gl.getExtension("KHR_parallel_shader_compile");
    const all = list.map(([src, at]) => { const p = gl.createProgram(); src.forEach((x, k) => { const s = gl.createShader(k ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); gl.shaderSource(s, x); gl.compileShader(s); gl.attachShader(p, s); });
      for (const [n, k] of Object.entries(at)) n === "*" ? gl.transformFeedbackVaryings(p, k[0], k[1]) : gl.bindAttribLocation(p, k, n); gl.linkProgram(p); return p; });
    gl.flush(); while (more && !all.every(p => gl.getProgramParameter(p, more.COMPLETION_STATUS_KHR))) await new Promise(r => setTimeout(r, 30));
    const bad = all.filter(p => !gl.getProgramParameter(p, gl.LINK_STATUS)).length; window.earlier = [all.length, bad, Math.round(performance.now() - t), !!more]; for (const p of all) gl.deleteProgram(p); if (window.waits) { waits.by = {}; waits.programs.length = 0; waits.rows.length = 0; } })();</script>`;
async function first(build, port, list) {
  TRY.waits = WAITS + (list ? EARLY : "") + (TRY[build.match(/\+([a-z]+)/)?.[1]] || "");
  const server = await serve(build.replace(/\+[a-z]+|(?=\?)|$/, "+waits")); server.early = list && JSON.stringify(list); if (list) say(`the context asks for ${JSON.stringify(list.ctx)} and ${list.ext.length} extensions: ${list.ext.join(" ")}`); const it = await open(`${server.address}?bench&fresh&quick&maps=0&seed=9${server.more}`, port);
  try {
    let there = 0; while (!there) { if (it.errors.length) throw new Error(it.errors[0]); if (Date.now() - started > LIMIT) throw new Error("ran out of time"); await wait(300);
      there = await it.page.value("(() => { const s = document.getElementById('status'); return window.bench && (!s || getComputedStyle(s).visibility === 'hidden' || getComputedStyle(s).display === 'none') ? performance.now() : 0; })()"); }
    while (!server.report) { if (it.errors.length) throw new Error(it.errors[0]); if (Date.now() - started > LIMIT) throw new Error("ran out of time"); await wait(500); }
    const w = JSON.parse(await it.page.value("JSON.stringify(waits)")), title = server.report.title_ms, at = w.rows.findLast(r => r[0] <= title) || [0, 0, 0];
    const early = JSON.parse(await it.page.value("JSON.stringify(window.earlier || null)"));
    if (early) { say(""); say(`all ${early[0]} programs of the last run built first, all at once (${early[1]} failed, side by side: ${early[3]}): ${f(early[2] / 1000, 1)} s`); }
    say(""); say(`build ${basename(build)}: title after ${f(title / 1000, 1)} s. Engine code compiled between ${w.wasm.join(" and ")} ms. Until the title ${at[1]} shader programs, the page waited ${f(at[2] / 1000, 1)} s for WebGL in all`);
    say("until the whole short test was over: command, times, ms in all, worst"); for (const [n, o] of Object.entries(w.by).sort((a, b) => b[1].ms - a[1].ms).slice(0, 14)) say(n.padEnd(28) + f(o.n, 8, 0) + f(o.ms, 10, 0) + f(o.worst, 8, 0));
    say("the longest waits: ms, command, length of the source, what it is"); for (const r of w.slow.sort((a, b) => b[0] - a[0]).slice(0, 25)) say(`${f(r[0], 6, 0)}  ${r.slice(1).join("  ").slice(0, 230)}`);
    writeFileSync(join(out, `${basename(build).replace(/\W/g, "_")}_start.json`), JSON.stringify({ title, ...w }));
    return { title, early, ...w.contexts.sort((x, y) => y.programs - x.programs)[0] , programs: w.programs };
  } finally { await it.stop(); server.stop(); }
}

// What the browser keeps of the programs it built: a first visit, a second one in the same browser, and one after the browser was closed and started again.
// CACHE=<kB> makes more room for them than a browser usually has (6 MB).
async function visits(build, port) {
  TRY.waits = WAITS + (TRY[build.match(/\+([a-z]+)/)?.[1]] || "");
  const server = await serve(build.replace(/\+[a-z]+|(?=\?)|$/, "+waits")), home = mkdtempSync(join(tmpdir(), "speed-")), kb = process.env.CACHE, own = { home, more: kb ? [`--gpu-program-cache-size-kb=${kb}`, `--gpu-disk-cache-size-kb=${kb}`] : [] };
  const address = `${server.address}?bench&fresh&quick&maps=0&seed=9${server.more}`;
  const title = async it => { const over = "(() => { const s = document.getElementById('status'); return location.href !== 'about:blank' && window.bench && (!s || getComputedStyle(s).visibility === 'hidden' || getComputedStyle(s).display === 'none') ? performance.now() : 0; })()";
    for (;;) { const t = await it.page.value(over); if (it.errors.length) throw new Error(it.errors[0]); if (t) { const w = JSON.parse(await it.page.value("JSON.stringify({by: waits.by, programs: waits.programs.length, ahead: window.early_told})")); await wait(4000); return [t, w]; } if (Date.now() - started > LIMIT) throw new Error("ran out of time"); await wait(200); } };
  const tell = (name, [t, w]) => say(`${name.padEnd(44)} title after ${f(t / 1000, 6)} s, ${f(w.programs, 4, 0)} programs, the page waited ${f(Object.values(w.by).reduce((s, o) => s + o.ms, 0) / 1000, 6)} s for WebGL${w.ahead?.[0] ? `. Built ahead: ${w.ahead[0]} programs in ${f(w.ahead[1] / 1000, 1)} s, the game waited ${f(w.ahead[2] / 1000, 1)} s for them` : ""}`);
  let it;
  try {
    say(""); say(`build ${basename(build)}, room for programs: ${kb ? kb / 1024 + " MB" : "what Chrome gives (6 MB)"}`);
    it = await open(address, port, undefined, own); tell("first visit", await title(it));
    await it.page.ask("Page.navigate", { url: "about:blank" }); await wait(1500); await it.page.ask("Page.navigate", { url: address }); await wait(500); tell("again in the same browser", await title(it));
    await it.leave(); it = await open(address, port + 1, undefined, own); tell("after closing and opening the browser", await title(it));
  } finally { await it?.stop(); server.stop(); try { rmSync(home, { recursive: true, force: true }); } catch {} }
}

const all = [], f = (x, n = 8, d = 1) => (x == null ? "" : x.toFixed(d)).padStart(n); let port = 9500, bad = 0;
if (process.env.START) for (const build of builds) try { const a = await first(build, port++), b = await first(build, port++, { list: [...new Map(a.programs.map(p => [JSON.stringify(p.slice(0, 2)), p.slice(0, 2)])).values()], ext: a.ext, ctx: a.ctx }); say(""); say(`title after ${f(a.title / 1000, 1)} s before, ${f(b.title / 1000, 1)} s with it, ${f((b.title - b.early[2]) / 1000, 1)} s of them after the programs`); } catch (e) { bad = 1; say(`build ${basename(build)}: FAIL ${e.stack}`); }
if (process.env.VISITS) for (const build of builds) try { await visits(build, port); port += 2; } catch (e) { bad = 1; say(`build ${basename(build)}: FAIL ${e.stack}`); }
if (!process.env.PROFILE && !process.env.START && !process.env.VISITS) for (const map of maps.split(",")) for (const build of builds) {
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
if (process.env.PROFILE) for (const build of builds) {
  try { const text = await inside(build, maps.split(",")[0], port++); writeFileSync(join(out, `${basename(build).replace(/\W/g, "_")}_inside.txt`), text); console.log(`\nINSIDE ${basename(build)}\n${text}`); }
  catch (e) { say(`build ${basename(build)}: nothing from inside: ${e.message}`); }
}
process.exit(bad);
