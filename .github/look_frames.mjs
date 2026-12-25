// look_frames.mjs <folder> <web build, or the address of a published one> [--maps 0,1,2,3,4,menu] [--small] [--query dressed=1]
// Keeps pictures of the game as this computer's browser draws it, in <folder>/<map>: 19 places with the fight standing still, then three frames of
// ordinary play. The page is opened with ?bench in a hidden, muted Chrome, and every run on every computer shows exactly the same moments.
// So the pictures of two versions, or of two computers, can be laid on each other. look_web.mjs does that.
// "menu" is the title, every page that opens from it, the start of a round and the pause page, all reached with the keys.
// An address is only read from: each file the page asks for is fetched once, and what the game reports about itself stays on this computer.
// --small: the page is tiny but for the frames that are kept, or a computer without a graphics card needs a second for each of many hundred.
// <folder>/build.json says what was drawn (every file's SHA-256), by which browser and through what.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { means, refused } from "./webgl_errors.mjs";
if (typeof WebSocket === "undefined") { // Older Nodes hide it behind a flag.
  const again = spawn(process.execPath, ["--experimental-websocket", "--no-warnings", ...process.argv.slice(1)], { stdio: "inherit" });
  process.exit(await new Promise(r => again.on("exit", r)));
}
const wait = ms => new Promise(r => setTimeout(r, ms)), kinds = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".png": "image/png" };
const chrome = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(p => p && existsSync(p));
// How the browser reaches the graphics card. Computers for hire have none: Windows then draws by itself, through the same Direct3D 11 and as exactly.
// ANGLE=swiftshader draws without the card on any computer: what a slow one makes of this.
const angle = process.env.ANGLE ? [`--use-angle=${process.env.ANGLE}`, "--enable-unsafe-swiftshader"]
  : { win32: ["--use-angle=d3d11-warp", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"], darwin: ["--use-angle=metal"] }[process.platform] || ["--enable-unsafe-swiftshader"];
const patience = process.platform === "darwin" && !process.env.ANGLE ? 120 : 900; // Seconds for one map.

// One file of a build, from a folder or from the published page. null when there is none.
const kept = {};
export const read = (from, name) => /^https:/.test(from) ? kept[from + " " + name] ??= fetched(new URL(name, from.replace(/\/?$/, "/"))) : existsSync(join(from, name)) ? readFileSync(join(from, name)) : null;
async function fetched(address) {
  for (let turn = 1; ; turn++) try {
    const got = await fetch(address); if (got.status === 404) return null; if (!got.ok) throw new Error(`${address} answers ${got.status}`);
    return Buffer.from(await got.arrayBuffer());
  } catch (e) { if (turn === 3) throw e; await wait(2000); }
}
export const print = bytes => createHash("sha256").update(bytes).digest("hex");

// The measurement calls bench.begin() twice while a round starts, once at each of the three heaviest places and once for ordinary play.
// Between the second and the third it looks round, one frame for each view. A frame counts when the page has worked on it (work.push).
const TAKE = `<script>(() => {
  // Two runs of one build are equal to the last dot, because each throws the same dice: no sound (sounds end in real time, and what the game does
  // then throws dice too), and a clock, a date and chance that only move with the frames. Within a frame the clock stands still, because dice are
  // thrown with it, and another engine looks at it more or less often. Only for what waits until time has passed it goes on, after very many looks.
  delete window.AudioContext; delete window.webkitAudioContext;
  let now = 1000, looks = 0, dice = 12345, began = false; const Own = Date, day = Date.UTC(2026, 10, 5, 12);
  performance.now = () => { if (++looks > window.most) window.most = looks; return now + Math.max(0, looks - 200000) * 0.001; }; window.most = 0;
  const get = HTMLCanvasElement.prototype.getContext; // Everything begins with the engine. How many frames the page shows while it loads is chance.
  HTMLCanvasElement.prototype.getContext = function (kind, ...a) { if (kind === "webgl2" && this.isConnected) began = true; return get.call(this, kind, ...a); };
  const Day = function (...a) { return new.target ? new Own(...(a.length ? a : [day + now])) : new Own(day + now).toString(); };
  Day.now = () => Math.floor(day + now); Day.UTC = Own.UTC; Day.parse = Own.parse; Day.prototype = Own.prototype; window.Date = Day;
  const roll = Math.random = () => (dice = (Math.imul(dice, 1103515245) + 12345) >>> 0) / 4294967296;
  crypto.getRandomValues = a => { const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let k = 0; k < b.length; k++) b[k] = roll() * 256; return a; };
  const shots = window.shots = []; let begins = 0, frame = 0, big = !SMALL;
  if (SMALL) for (const [k, v] of [["innerWidth", 160], ["innerHeight", 90]]) { const own = Object.getOwnPropertyDescriptor(window, k).get; Object.defineProperty(window, k, { get: () => big ? own.call(window) : v }); }
  const take = name => { const c = document.querySelector("canvas"); shots.push([name, c.toDataURL("image/png")]); };
  const hold = () => { const b = window.bench; if (!b || b.held) return; b.held = true;
    const own = b.begin; b.begin = () => { own(); begins++; frame = 0; };
    const ask = window.requestAnimationFrame; window.requestAnimationFrame = work => ask(now => { hold(); big = !SMALL || begins === 2 && frame > 12 && frame <= 100 || begins === 6 && (frame < 6 || frame > 44 && frame <= 60 || frame > 104 && frame <= 120); work(now); frame++;
      if (begins === 2 && frame > 24 && frame <= 100 && frame % 4 === 0) take("place " + (frame - 24) / 4);
      if (begins === 6 && (frame === 5 || frame === 60 || frame === 120)) take("play " + frame); }); };
  const walk = /[?&]menu\\b/.test(location.search) ? (function* () {
    const rest = function* (n) { while (n--) { big = !SMALL || n < 16; yield; } }, key = function* (code, shiftKey = false) { for (const type of ["keydown", "keyup"]) { document.querySelector("canvas").dispatchEvent(new KeyboardEvent(type, { code, key: code, shiftKey, bubbles: true, cancelable: true })); yield* rest(2); } };
    yield* rest(200); take("title");
    // Tab goes from button to button. The last one on a page is "Back": three steps on from the big one in "choose", one back from the first
    // elsewhere, and at the very bottom of the wardrobe. Before release 6 "choose" had one button less: compare with those as old/web?tabs=2.
    const pages = { choose: [...Array(+(/[?&]tabs=(\\d)/.exec(location.search) || [0, 3])[1]).fill("Tab"), "Enter"], friends: ["back", "Enter"], wardrobe: ["ArrowDown", "ArrowDown", "ArrowDown", "Enter"], chronicle: ["back", "Enter"], settings: ["Escape"], credits: ["Enter"] };
    for (const [k, page] of Object.keys(pages).entries()) {
      for (let n = 0; n <= k; n++) yield* key("Tab");
      yield* key("Enter"); yield* rest(40); take(page);
      for (const code of pages[page]) yield* key(code === "back" ? "Tab" : code, code === "back");
      yield* rest(20);
    }
    yield* key("Enter"); yield* rest(240); take("round"); yield* key("Escape"); yield* rest(20); take("pause"); window.walked = true;
  })() : null;
  const early = window.requestAnimationFrame.bind(window); const turn = work => t => { if (!began) return work(t); turns++; looks = 0; now += 1000 / 60; hold(); work(t); if (walk) walk.next(); };
  // The first frames wait for each other: what the browser does in its own time then, reading the saves for one, always falls between the same two.
  let turns = 0; window.requestAnimationFrame = work => { if (began && turns < 60) setTimeout(() => early(turn(work)), SMALL ? 250 : 40); else early(turn(work)); };
})()</script>`;

const homes = [], kids = [];
process.on("exit", () => { for (const k of kids) k.kill(); for (const h of homes) try { rmSync(h, { recursive: true, force: true }); } catch {} });
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => process.exit(130)); // So that the line above runs.
export async function browser(fast = false) {
  const home = mkdtempSync(join(tmpdir(), "look-")); homes.push(home);
  const kid = spawn(chrome, ["--headless=new", "--mute-audio", "--no-first-run", ...angle, "--window-size=1280,807", ...(fast ? ["--disable-frame-rate-limit", "--disable-gpu-vsync"] : []),
    "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--remote-debugging-port=0", `--user-data-dir=${home}`, "about:blank"], { stdio: "ignore" });
  kids.push(kid); let port;
  for (let k = 0; k < 900 && !port; k++) { await wait(100); try { port = +readFileSync(join(home, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch {} } // A full computer takes its time.
  if (!port) throw new Error("Chrome did not start within 90 seconds");
  const told = async what => (await fetch(`http://127.0.0.1:${port}/json${what}`)).json(), version = (await told("/version")).Browser;
  const tab = (await told("")).find(t => t.type === "page"), ws = new WebSocket(tab.webSocketDebuggerUrl), asks = new Map(), bad = [], says = {}; let n = 0, over = false;
  await new Promise(r => (ws.onopen = r));
  const gone = why => { if (over) return; over = true; bad.push(why); for (const answer of asks.values()) answer({}); asks.clear(); }; // Or whoever asked would wait for ever.
  ws.onclose = () => gone("the browser is gone");
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { asks.get(d.id)?.(d.result ?? {}); asks.delete(d.id); }
    if (d.method === "Inspector.targetCrashed") gone("the page crashed");
    const no = d.method === "Log.entryAdded" && refused(d.params.entry.text); if (no) says[no] = (says[no] || 0) + 1;
    if (d.method === "Runtime.exceptionThrown") bad.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") { const said = d.params.args.map(a => a.value).join(" ").slice(0, 300);
      if (!/as a sample|start_sample_playback/.test(said)) bad.push(said); } }; // Those two are about the sound this tool takes away.
  const ask = (method, params = {}) => new Promise(r => { if (over) return r({}); asks.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  for (const what of ["Runtime", "Log", "Page", "Inspector"]) await ask(what + ".enable");
  await ask("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false }); // A window's frame is not equally wide everywhere.
  return { ask, bad, says, version, value: async e => (await ask("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true })).result?.value, close: () => { over = true; kid.kill(); } };
}

// The frames of one map: [name, picture as a data: address], what went wrong, and what drew them. Words behind the build go into the page's address.
export async function frames(build, map, { more = "", small = false, fast = false } = {}) {
  const [from, words] = build.split("?"), prints = {}, lost = []; let done = false;
  const server = createServer(async (q, r) => {
    if (q.method === "POST") { q.resume(); done = true; return r.writeHead(204).end(); }
    const name = q.url.split("?")[0].replace(/\.\./g, "").slice(1) || "index.html"; let b = null;
    try { b = await read(from, name); } catch (e) { lost.push(e.message); }
    if (!b) return r.writeHead(404).end();
    prints[name] = print(b);
    if (name === "index.html") b = b.toString().replace('"args":[]', '"args":["--fixed-fps","60"]').replace("<head>", "<head>" + TAKE.replaceAll("SMALL", !!small));
    r.writeHead(200, { "content-type": kinds[extname(name)] || "application/octet-stream" }).end(b);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const it = await browser(fast), until = Date.now() + 1000 * patience;
  const what = map === "menu" ? "menu" : `bench&quick&capped&maps=${map}&seed=${map === "1" ? 5 : 7}`;
  await it.ask("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html?${[what, more, words].filter(Boolean).join("&")}` });
  while (!done && !it.bad.length && !lost.length && Date.now() < until) { await wait(200); if (map === "menu") done = await it.value("!!window.walked"); }
  const shots = JSON.parse(await it.value("JSON.stringify(window.shots || [])") || "[]");
  if (process.env.LOOKS) console.log(build, map, "looks at the clock in one frame, at most:", await it.value("window.most"));
  const card = await it.value(`(() => { const g = document.createElement("canvas").getContext("webgl2"), e = g?.getExtension("WEBGL_debug_renderer_info"); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : "?"; })()`);
  it.close(); server.close();
  if (!done) it.bad.push(`it never came to its end (${shots.length} pictures in ${patience} s at most)`);
  return { shots, bad: [...lost, ...it.bad], says: it.says, card, version: it.version, prints };
}

if (/look_frames\.mjs$/.test(process.argv[1])) {
  const args = process.argv.slice(2), flag = (n, d) => { const k = args.indexOf(n); return k < 0 ? d : args.splice(k, 2)[1]; };
  const small = args.includes("--small") && !!args.splice(args.indexOf("--small"), 1), maps = flag("--maps", "0,1,2,3,4,menu").split(","), more = flag("--query", ""), [folder, build] = args;
  const stop = why => { console.log("STOPPED: " + why); process.exit(2); };
  if (args.length !== 2 || !maps.every(m => /^([0-4]|menu)$/.test(m))) stop("look_frames.mjs <folder> <web build or address> [--maps 0,1] [--small] [--query dressed=1]");
  const page = await read(build.split("?")[0], "index.html"); if (!page) stop(`${build} has no index.html`);
  for (const map of maps) if (existsSync(join(folder, map))) stop(`${join(folder, map)} is there already`);
  const about = { build, made_from: /name="made-from" content="([^"]*)"/.exec(page)?.[1] || "?", small, query: more, system: process.platform, browser: "", card: "", files: {} }; let bad = 0;
  for (const map of maps) {
    const began = Date.now(), x = await frames(build, map, { more, small }); mkdirSync(join(folder, map), { recursive: true });
    x.shots.forEach(([name, url], k) => writeFileSync(join(folder, map, `${String(k).padStart(2, "0")} ${name}.png`), Buffer.from(url.split(",")[1], "base64")));
    Object.assign(about, { browser: x.version, card: x.card }); Object.assign(about.files, x.prints); writeFileSync(join(folder, "build.json"), JSON.stringify(about, null, 1));
    const wrong = [...x.bad.slice(0, 3), ...Object.entries(x.says).map(([no, k]) => `${k} times: ${no}.${means(no)}`)]; if (wrong.length || !x.shots.length) bad = 1;
    console.log(`map ${map}: ${x.shots.length} pictures of ${about.made_from} in ${((Date.now() - began) / 1000).toFixed(0)} s, by ${x.version} through ${x.card}${wrong.map(t => "\n  FAIL " + t).join("")}`);
  }
  process.exit(bad);
}
