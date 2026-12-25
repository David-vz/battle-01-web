// shader_cost.mjs <web build> [folder for the results] [--query engine=new] [--times 2] [--from programs.json]
// What does it cost to build one shader in this computer's browser, and which part of it is the dear one?
// Opens the build in a hidden, muted Chrome and notes every shader it hands over until its title is there. Then an empty page builds some
// typical ones again, one after the other, each time with one thing left out, and times that. Every one gets a comment of its own, so the browser
// never knows it already. Made for Windows, where Direct3D's compiler works for up to a second on one: there this is the start of the game.
// On a Mac it only shows that the tool works. No other file is needed, so it can be copied to a machine that has nothing but the finished game.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
if (typeof WebSocket === "undefined") { // Older Nodes hide it behind a flag.
  const again = spawn(process.execPath, ["--experimental-websocket", "--no-warnings", ...process.argv.slice(1)], { stdio: "inherit" });
  process.exit(await new Promise(r => again.on("exit", r)));
}
const args = process.argv.slice(2), flag = (n, d) => { const k = args.indexOf(n); return k < 0 ? d : args.splice(k, 2)[1]; };
const more = flag("--query", ""), times = +flag("--times", 2), from = flag("--from", ""), [folder, out = "shader_cost"] = args;
if (!folder || !existsSync(join(folder, "index.html"))) { console.log("Give the folder of a web build."); process.exit(2); }
mkdirSync(out, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms)), began = Date.now();
const say = (text = "") => { console.log(text); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "    " + text + "\n"); };

const NOTE = `<script>{ const P = WebGL2RenderingContext.prototype, text = new WeakMap(), kind = new WeakMap(), of = new WeakMap(), at = new WeakMap(), log = window.noted = [];
  const wrap = (n, f) => { const own = P[n]; P[n] = function (...a) { return f.call(this, own, a); }; }, places = p => at.get(p) || at.set(p, {}).get(p);
  wrap("createShader", function (own, a) { const s = own.apply(this, a); kind.set(s, a[0] === 35633 ? 0 : 1); return s; });
  wrap("shaderSource", function (own, a) { text.set(a[0], a[1]); return own.apply(this, a); });
  wrap("attachShader", function (own, a) { (of.get(a[0]) || of.set(a[0], []).get(a[0]))[kind.get(a[1])] = a[1]; return own.apply(this, a); });
  wrap("bindAttribLocation", function (own, a) { places(a[0])[a[2]] = a[1]; return own.apply(this, a); });
  wrap("transformFeedbackVaryings", function (own, a) { places(a[0])["*"] = [a[1], a[2]]; return own.apply(this, a); });
  wrap("linkProgram", function (own, a) { log.push({ src: of.get(a[0]).map(s => text.get(s)), at: places(a[0]) }); return own.apply(this, a); }); }</script>`;
const EMPTY = `<!DOCTYPE html><script>
  const gl = document.createElement("canvas").getContext("webgl2", { antialias: false, powerPreference: "high-performance" }), inside = gl.getExtension("WEBGL_debug_shaders"), side = gl.getExtension("KHR_parallel_shader_compile");
  for (const e of gl.getSupportedExtensions()) gl.getExtension(e);
  const card = gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL);
  function start([v, f], at) { const p = gl.createProgram(), both = [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].map(([k, t]) => { const s = gl.createShader(k); gl.shaderSource(s, t); gl.compileShader(s); gl.attachShader(p, s); return s; });
    for (const [n, k] of Object.entries(at)) n === "*" ? gl.transformFeedbackVaryings(p, k[0], k[1]) : gl.bindAttribLocation(p, k, n); return [p, both]; }
  function build(src, at, look) { const t = performance.now(), [p, both] = start(src, at), read = both.map(s => gl.getShaderParameter(s, gl.COMPILE_STATUS)), u = performance.now();
    gl.linkProgram(p); const fine = gl.getProgramParameter(p, gl.LINK_STATUS), w = performance.now();
    const it = { read: u - t, build: w - u, fine: fine && read.every(x => x) }; if (!it.fine) it.why = both.map(s => gl.getShaderInfoLog(s)).join("") + gl.getProgramInfoLog(p);
    if (look && inside) { it.log = gl.getProgramInfoLog(p); it.made = both.map(s => inside.getTranslatedShaderSource(s)); }
    gl.deleteProgram(p); both.forEach(s => gl.deleteShader(s)); return it; }
  // The first draws with a program: into a picture, again, and into a shadow map (depth only). Direct3D wants a program made for what it draws into, so
  // the browser may have to build it a second time then, and no page hears of it. The time runs until the graphics card has answered.
  const target = deep => { const f = gl.createFramebuffer(), put = (at, kind) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, kind, 16, 16); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, at, gl.TEXTURE_2D, t, 0); };
    if (!deep) put(gl.COLOR_ATTACHMENT0, gl.RGBA8); put(gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24); if (deep) { gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); } return f; };
  let targets, blocks, probe;
  function draws(src, at) { if (!targets) { targets = [target(false), target(true)]; blocks = gl.createBuffer(); gl.bindBuffer(gl.UNIFORM_BUFFER, blocks); gl.bufferData(gl.UNIFORM_BUFFER, 65536, gl.STATIC_DRAW); probe = new Uint8Array(4); }
    const [p] = start(src, at); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null; gl.useProgram(p); gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null); let unit = 0;
    for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_UNIFORM_BLOCKS); k++) { gl.uniformBlockBinding(p, k, k); gl.bindBufferBase(gl.UNIFORM_BUFFER, k, blocks); }
    for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); k++) { const u = gl.getActiveUniform(p, k); if ([gl.SAMPLER_2D, gl.SAMPLER_CUBE, gl.SAMPLER_3D, gl.SAMPLER_2D_ARRAY, gl.SAMPLER_2D_SHADOW, gl.INT_SAMPLER_2D, gl.UNSIGNED_INT_SAMPLER_2D].includes(u.type)) gl.uniform1i(gl.getUniformLocation(p, u.name), unit++); }
    for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); k++) { const u = gl.getActiveAttrib(p, k), l = gl.getAttribLocation(p, u.name); if (l < 0) continue; if ([gl.UNSIGNED_INT, gl.UNSIGNED_INT_VEC2, gl.UNSIGNED_INT_VEC3, gl.UNSIGNED_INT_VEC4].includes(u.type)) gl.vertexAttribI4ui(l, 0, 0, 0, 0); else if ([gl.INT, gl.INT_VEC2, gl.INT_VEC3, gl.INT_VEC4].includes(u.type)) gl.vertexAttribI4i(l, 0, 0, 0, 0); else gl.vertexAttrib4f(l, 0, 0, 0, 1); }
    const settle = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0]); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe); }; settle(); gl.getError();
    const out = [0, 0, 1, 1].map(k => { const t = performance.now(); gl.bindFramebuffer(gl.FRAMEBUFFER, targets[k]); gl.viewport(0, 0, 16, 16); gl.drawArrays(gl.TRIANGLES, 0, 3); settle(); const ms = performance.now() - t; return gl.getError() ? null : ms; }); // A shadow map's shader paints no picture.
    gl.deleteProgram(p); return out; }
  async function together(list) { const t = performance.now(), all = list.map(p => { const [q] = start(p.src, p.at); gl.linkProgram(q); return q; }); gl.flush();
    while (side && !all.every(p => gl.getProgramParameter(p, side.COMPLETION_STATUS_KHR))) await new Promise(r => setTimeout(r, 5));
    const bad = all.filter(p => !gl.getProgramParameter(p, gl.LINK_STATUS)).length, ms = performance.now() - t; all.forEach(p => gl.deleteProgram(p)); return { ms, bad, side: !!side }; }
</script>`;

const kinds = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".png": "image/png" };
const server = createServer((ask, answer) => {
  const p = new URL(ask.url, "http://x").pathname;
  if (ask.method === "POST") { ask.resume(); return answer.writeHead(204).end(); }
  if (p === "/empty") return answer.writeHead(200, { "Content-Type": "text/html" }).end(EMPTY);
  try {
    let b = readFileSync(join(folder, p === "/" ? "index.html" : p.replace(/\.\./g, "")));
    if (p.endsWith("index.html")) b = Buffer.from(b.toString().replace("<head>", "<head>" + NOTE));
    answer.writeHead(200, { "Content-Type": kinds[extname(p)] || "application/octet-stream" }).end(b);
  } catch { answer.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const here = `http://127.0.0.1:${server.address().port}`, home = mkdtempSync(join(tmpdir(), "shaders-"));
const chrome = process.env.CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
const kid = spawn(chrome, ["--headless=new", "--mute-audio", "--no-first-run", "--window-size=1280,807", `--use-angle=${process.env.ANGLE || { win32: "d3d11-warp", darwin: "metal" }[process.platform] || "gl"}`, "--ignore-gpu-blocklist", "--disable-gpu-watchdog",
  "--disable-gpu-program-cache", "--disable-gpu-shader-disk-cache", "--autoplay-policy=no-user-gesture-required", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--remote-debugging-port=0", `--user-data-dir=${home}`, "about:blank"], { stdio: "ignore" });
const leave = async code => { kid.kill(); server.close(); await wait(700); try { rmSync(home, { recursive: true, force: true }); } catch {} process.exit(code); };
let tab; for (let k = 0; k < 150 && !tab; k++) { await wait(200); try { const door = readFileSync(join(home, "DevToolsActivePort"), "utf8").split("\n")[0]; tab = (await (await fetch(`http://127.0.0.1:${door}/json`)).json()).find(t => t.type === "page"); } catch {} }
if (!tab) { console.log("Chrome did not start"); await leave(1); }
const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
let n = 0; const asks = new Map(); ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { asks.get(d.id)?.(d.result ?? d); asks.delete(d.id); } };
const ask = (method, params = {}) => { const i = ++n; return new Promise(r => { asks.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }); };
const value = async e => { const r = await ask("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };

// 1. Every shader until the title is there.
let list;
if (from) list = JSON.parse(readFileSync(from, "utf8"));
else {
  await ask("Page.enable"); await ask("Page.navigate", { url: `${here}/index.html?bench&fresh&quick&maps=0&seed=9${more ? "&" + more : ""}` });
  const there = "(() => { const s = document.getElementById('status'); return !!window.bench && (!s || ['hidden', 'none'].includes(getComputedStyle(s).visibility) || getComputedStyle(s).display === 'none'); })()";
  while (!(await value(there).catch(() => false))) { if (Date.now() - began > 240000) { console.log("the title never came"); await leave(1); } await wait(300); }
  list = JSON.parse(await value("JSON.stringify(noted)"));
  writeFileSync(join(out, "programs.json"), JSON.stringify(list));
}
await ask("Page.navigate", { url: here + "/empty" });
for (let k = 0; k < 100 && !(await value("typeof build === 'function' && !!gl").catch(() => false)); k++) await wait(100);
say(await value("card")); say(`${list.length} programs until the title, after ${((Date.now() - began) / 1000).toFixed(0)} s`);

// 2. What they are.
const has = (p, name) => p.src.join("\n").includes(`#define ${name}\n`), own = (p, name) => p.src.join("\n").includes("m_" + name);
const solid = p => p.src.join("\n").includes("#define MAX_FORWARD_LIGHTS"), ahead = p => solid(p) && !has(p, "DISABLE_LIGHT_AREA");
const drawn = p => solid(p) && !ahead(p), lit = p => !has(p, "MODE_UNSHADED") && !has(p, "MODE_RENDER_DEPTH"), sun = p => has(p, "USE_ADDITIVE_LIGHTING");
const PICK = {
  "people*": p => ahead(p) && lit(p) && own(p, "hatless"), "land*": p => ahead(p) && lit(p) && own(p, "snow"), "standard*": p => ahead(p) && lit(p) && own(p, "albedo_texture_size"),
  "people": p => drawn(p) && lit(p) && sun(p) && own(p, "hatless"), "land": p => drawn(p) && lit(p) && sun(p) && own(p, "snow"), "standard": p => drawn(p) && lit(p) && own(p, "albedo_texture_size"),
  "toybox": p => drawn(p) && lit(p) && own(p, "parts"), "unshaded": p => drawn(p) && has(p, "MODE_UNSHADED") && !has(p, "MODE_RENDER_DEPTH"), "shadow map": p => has(p, "RENDER_SHADOWS") && !has(p, "MODE_UNSHADED"), "2D": p => p.src[0].includes("canvas"), "sky": p => has(p, "SKY_CODE_USED") };
// 3. One thing left out at a time. The engine has a switch for most of it.
const NEVER = "#version 300 es\nvoid main(){}";
const set = (...names) => src => src.map(s => s.replace("\n", "\n" + names.filter(x => !s.includes(`#define ${x}\n`)).map(x => `#define ${x}\n`).join("")));
const cut = (...names) => src => src.map(s => names.reduce((t, x) => t.replace(`#define ${x}\n`, "\n"), s));
const one = src => src.map(s => s.replace("vec3 apply_tonemapping(vec3 color) {", "vec3 apply_tonemapping(vec3 color) {return color;} vec3 left_out(vec3 color) {")); // As tools/export.sh does it.
const swap = (a, b) => src => src.map(s => s.replaceAll(a, b)), bare = src => src.map(s => s.replace(/(\tfloat point_size = 1\.0;\n)[^]*?(\tgl_PointSize = point_size;)/, "$1$2"));
const straight = swap("transpose(inverse(mat3(model_matrix)))", "mat3(model_matrix)"), untangled = swap("axis_angle_to_tbn(axis, angle, tangent, binormal, normal);", "tangent = binormal = axis;");
const hollow = s => s.replace("void main() {", "void main() {}\nvoid left_out() {"), room = src => src.map(s => s.replace("#define MAX_FORWARD_LIGHTS 8u", "#define MAX_FORWARD_LIGHTS 1u"));
// The same shader without the parts that are switched off by #ifdef, and without remarks. Anything it doesn't know: the text as it was.
function strip(text) {
  const on = new Set(), out = [], open = []; let live = true;
  const holds = e => { // Only defined(NAME), !, &&, || and brackets.
    const t = e.replace(/defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)/g, (_, a, b) => (on.has(a || b) ? "1" : "0")); let k = 0; const skip = () => { while (t[k] <= " ") k++; };
    const one = () => { skip(); if (t[k] === "!") { k++; return !one(); } if (t[k] === "(") { k++; const v = or(); skip(); if (t[k++] !== ")") throw 0; return v; } if (t[k] !== "0" && t[k] !== "1") throw 0; return t[k++] === "1"; };
    const and = () => { let v = one(); for (skip(); t[k] === "&"; skip()) { if (t[++k] !== "&") throw 0; k++; v = one() && v; } return v; }, or = () => { let v = and(); for (skip(); t[k] === "|"; skip()) { if (t[++k] !== "|") throw 0; k++; v = and() || v; } return v; };
    const v = or(); skip(); if (k < t.length) throw 0; return v; };
  try {
    for (const raw of text.replace(/\/\*[^]*?\*\/|\/\/.*/g, "").split("\n")) {
      const line = raw.trim(), top = open[open.length - 1]; if (!line) continue; if (line[0] !== "#") { if (live) out.push(line); continue; }
      const [, what, rest] = /^#\s*(\w+)\s*(.*)$/.exec(line); if (rest.endsWith("\\")) throw 0;
      if (what === "if" || what === "ifdef" || what === "ifndef") { const yes = live && (what === "if" ? holds(rest) : on.has(rest) === (what === "ifdef")); open.push([live, yes]); live = yes; }
      else if (what === "elif") { live = top[0] && !top[1] && holds(rest); top[1] ||= live; } else if (what === "else") { live = top[0] && !top[1]; top[1] = true; } else if (what === "endif") live = open.pop()[0];
      else if (live) { if (what === "define") on.add(/^\w+/.exec(rest)[0]); else if (what === "undef") on.delete(rest); out.push(line); }
    }
    return open.length ? text : out.join("\n") + "\n";
  } catch { return text; }
}
const nolamps = set("DISABLE_LIGHT_OMNI", "DISABLE_LIGHT_SPOT", "DISABLE_LIGHT_AREA"), after = (...f) => src => f.reduce((s, g) => g(s), src);
const VARY = [
  ["as it is", s => s], ["room for 1 lamp instead of 8", room, "ahead"],
  ["without area lights", set("DISABLE_LIGHT_AREA"), "ahead"], ["without round lamps", set("DISABLE_LIGHT_OMNI"), "ahead"], ["without spot lamps", set("DISABLE_LIGHT_SPOT"), "ahead"],
  ["without all three", nolamps, "ahead"], ["  and without the loop over suns", after(nolamps, set("DISABLE_LIGHT_DIRECTIONAL")), "ahead"], ["  and without reflections", after(nolamps, cut("USE_RADIANCE_MAP")), "ahead"],
  ["with round lamps in it", cut("DISABLE_LIGHT_OMNI"), "lit"], ["with spot lamps in it", cut("DISABLE_LIGHT_SPOT"), "lit"], ["with area lights in it", cut("DISABLE_LIGHT_AREA"), "lit"],
  ["without the sun and its shadow", cut("USE_ADDITIVE_LIGHTING"), "sun"], ["without the shadow", set("SHADOWS_DISABLED"), "sun"],
  ["without fog", set("FOG_DISABLED", "DISABLE_FOG"), "solid"], ["without tone curves", cut("APPLY_TONEMAPPING"), "solid"], ["only the tone curve we use", one, "solid"],
  ["without our own vertex code", bare, "drawn"], ["without normals for stretched things", straight, "drawn"], ["without unpacking tangents", untangled, "drawn"], ["  and without those other two", src => bare(straight(untangled(src))), "drawn"],
  ["only the text that counts", src => src.map(strip)],
  ["fragment side alone", ([v, f]) => [hollow(v), f]], ["vertex side alone", ([v, f]) => [v, hollow(f)]], ["nothing at all", () => [NEVER, NEVER]] ];
const fits = { ahead, drawn, lit: p => drawn(p) && lit(p), sun: p => drawn(p) && sun(p), solid: p => solid(p) && !has(p, "MODE_RENDER_DEPTH") };

const chosen = Object.entries(PICK).map(([name, f]) => { const all = list.filter(f); return [name, all[all.length >> 1]]; }).filter(x => x[1]);
let mark = Date.now() % 1e9; const fresh = src => { mark++; return src.map(s => s + `\n// ${mark}\n`); };
const f = (x, w = 9, d = 0) => (x == null ? "" : x.toFixed(d)).padStart(w), took = {}, kept = {};
await value(`(${JSON.stringify(chosen.map(x => x[1]))}).slice(0, 2).map(p => build(p.src, p.at))`); // The first one pays for the compiler's own start.
for (let turn = 0; turn < times; turn++) for (const [k, [what, change, only]] of VARY.entries()) for (const [name, p] of chosen) {
  if (only && !fits[only](p)) continue;
  const src = change(p.src), id = k + "/" + name; if (what !== "as it is" && src.join() === p.src.join()) continue;
  const it = await value(`build(${JSON.stringify(fresh(src))}, ${JSON.stringify(what === "nothing at all" ? {} : p.at)}, ${turn === 0})`);
  if (!it.fine) { say(`${name}, ${what.trim()}: doesn't build. ${it.why.slice(0, 300)}`); continue; }
  (took[id] ??= []).push(it.build); (took["read/" + id] ??= []).push(it.read); if (it.made) kept[id] = it;
}
const least = id => took[id] && Math.min(...took[id]), wide = 11;
say(); say("ms to build one program (link, both sides), the better of " + times); say("(* as Godot builds it ahead for every material, with all kinds of lamps in it. Without lamps in the game nobody ever draws with it.)"); say("".padEnd(38) + chosen.map(x => x[0].padStart(wide)).join(""));
for (const [k, [what]] of VARY.entries()) say(what.padEnd(38) + chosen.map(([name]) => f(least(k + "/" + name), wide)).join(""));
const short = VARY.findIndex(v => v[0] === "only the text that counts");
say(); say("ms to read and check the text, which comes before that every time, on later visits too"); say("".padEnd(38) + chosen.map(x => x[0].padStart(wide)).join(""));
for (const k of [0, short]) say(VARY[k][0].padEnd(38) + chosen.map(([name]) => f(least(`read/${k}/${name}`), wide, 1)).join(""));
say("letters, as it is".padEnd(38) + chosen.map(([, p]) => f(p.src.join("").length, wide)).join("")); say("letters that count".padEnd(38) + chosen.map(([, p]) => f(p.src.map(strip).join("").length, wide)).join(""));
// What Direct3D made of it, where the browser tells: the number of its instructions.
const count = text => { const m = [...(text || "").matchAll(/Approximately (\d+) instruction/g)].pop(); return m ? +m[1] : null; };
if (Object.values(kept).some(it => it.made.some(count))) for (const side of [0, 1]) {
  say(); say(`instructions Direct3D made, ${["vertex", "fragment"][side]} side`);
  for (const [k, [what]] of VARY.entries()) say(what.padEnd(38) + chosen.map(([name]) => f(count(kept[k + "/" + name]?.made[side]), wide)).join(""));
}
// Direct3D's compiler by itself, each side alone, where Microsoft's fxc.exe is there (Windows SDK). The browser builds both sides at the same time.
const kits = "C:/Program Files (x86)/Windows Kits/10/bin", fxc = process.env.FXC || (existsSync(kits) ? readdirSync(kits).map(v => join(kits, v, "x64", "fxc.exe")).filter(existsSync).pop() : null);
const inner = text => (text || "").match(/\/\/ COMPILER INPUT HLSL BEGIN\s([\s\S]*?)\/\/ COMPILER INPUT HLSL END/)?.[1];
if (fxc && Object.values(kept).some(it => inner(it.made[1]))) {
  const from = join(out, "side.hlsl"), to = join(out, "side.txt"), since = Date.now(), alone = {};
  const cost = (text, model) => { let ms = Infinity, done; writeFileSync(from, text); for (let turn = 0; turn < 2; turn++) { const t = performance.now(); done = spawnSync(fxc, ["/nologo", "/T", model, "/E", "main", "/O2", "/Fc", to, from], { encoding: "utf8" }); ms = Math.min(ms, performance.now() - t); }
    return done.status === 0 ? { ms, made: count(readFileSync(to, "utf8")) } : { why: (done.stderr || done.stdout || String(done.error)).slice(0, 200) }; };
  const bare = cost("float4 main() : SV_Target { return 0; }", "ps_5_0").ms ?? 0; let why;
  for (const [id, it] of Object.entries(kept)) for (const side of [0, 1]) { const text = inner(it.made[side]); if (!text || Date.now() - since > 100000) continue; const c = cost(text, ["vs_5_0", "ps_5_0"][side]); if (c.why) why = c.why; else alone[`${side}/${id}`] = [c.ms - bare, c.made]; }
  for (const side of [0, 1]) for (const [k, unit] of ["ms", "instructions"].entries()) {
    say(); say(`fxc.exe by itself, ${["vertex", "fragment"][side]} side alone, ${unit}` + (k ? "" : ` (its own start of ${f(bare, 0)} ms is taken off)`)); say("".padEnd(38) + chosen.map(x => x[0].padStart(wide)).join(""));
    for (const [n, [what]] of VARY.entries()) say(what.padEnd(38) + chosen.map(([name]) => f(alone[`${side}/${n}/${name}`]?.[k], wide)).join(""));
  }
  if (why) say("some could not be built: " + why);
}
say(); say("the first draws with it, ms until the card has answered");
const drew = []; for (const [, p] of chosen) drew.push(await value(`draws(${JSON.stringify(fresh(p.src))}, ${JSON.stringify(p.at)})`));
for (const [k, what] of ["into a picture", "  the same again", "into a shadow map", "  the same again"].entries()) say(what.padEnd(38) + drew.map(d => f(d?.[k], wide)).join(""));
for (const [id, it] of Object.entries(kept)) if (id.startsWith("0/") || id.startsWith("5/")) writeFileSync(join(out, id.replace(/[^a-z0-9]+/gi, "_") + ".txt"), `${it.log}\n\n==== VERTEX ====\n${it.made[0]}\n\n==== FRAGMENT ====\n${it.made[1]}`);

// 4. All programs until the title, one after the other: as they are, with the ones nobody draws with left empty, and that all at once.
const whole = async (name, change) => {
  let ms = 0, bad = 0, read = 0; const by = {}, each = took["each: " + name.trim()] = [];
  for (const p of list) { const it = await value(`build(${JSON.stringify(fresh(change(p)))}, ${JSON.stringify(p.at)}, false)`), kind = !solid(p) ? "not 3D" : (ahead(p) ? "ahead, " : "drawn, ") + (has(p, "MODE_RENDER_DEPTH") ? "depth" : lit(p) ? "lit" : "unshaded"), o = by[kind] ??= [0, 0]; each.push(it.build); ms += it.read + it.build; read += it.read; bad += !it.fine; o[0]++; o[1] += it.read + it.build; }
  say(`${name.padEnd(62)} ${f(ms / 1000, 6, 1)} s, reading ${f(read / 1000, 0, 1)}${bad ? `, ${bad} FAILED` : ""}   ` + Object.entries(by).sort((a, b) => b[1][1] - a[1][1]).map(([k, o]) => `${k}: ${o[0]} in ${f(o[1] / 1000, 0, 1)} s`).join(", "));
};
const spare = p => (ahead(p) ? [NEVER, NEVER] : p.src);
say(); say(`all ${list.length} programs until the title, one after the other`);
if (Date.now() - began < 330000) await whole("as they are", p => p.src);
await whole("the ones nobody draws with left empty", spare);
await whole("  and only the text that counts", p => spare(p).map(strip));
await whole("  and only the tone curve we use", p => one(spare(p)));
const each = took["each: the ones nobody draws with left empty"], own_names = p => [...new Set([...p.src.join("\n").matchAll(/\bm_([a-z_0-9]+)\b/g)].map(m => m[1]))].slice(0, 9).join(" ") || p.src[0].match(/#define (\w+)/)?.[1];
say("the dearest of these, with names from their text: " + [...list.keys()].sort((a, b) => each[b] - each[a]).slice(0, 12).map(k => `${each[k].toFixed(0)} ms ${own_names(list[k])}`).join("; "));
const all = await value(`together(${JSON.stringify(list.map(p => ({ src: fresh(spare(p)), at: p.at })))})`);
say(`${"the ones nobody draws with left empty, all at once".padEnd(62)} ${f(all.ms / 1000, 6, 1)} s${all.bad ? `, ${all.bad} FAILED` : ""}${all.side ? "" : ", but this browser can't work side by side"}`);
writeFileSync(join(out, "took.json"), JSON.stringify(took));
say(`${((Date.now() - began) / 1000).toFixed(0)} s in all`);
await leave(0);
