// prices.mjs: what does each kind of WebGL command cost on this machine? Opens a page of its own (nothing of the game) in a hidden Chrome, does each
// thing a few hundred times in a row, waits until the browser's graphics process has worked through it, and prints microseconds for one.
// On Windows that process turns WebGL into Direct3D 11. ANGLE=d3d11-warp picks the way of drawing.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
const chrome = process.env.CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
const angle = process.env.ANGLE || (process.platform === "darwin" ? "metal" : "d3d11-warp"), wait = ms => new Promise(r => setTimeout(r, ms));
const say = t => { console.log(t); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "    " + t + "\n"); };

const PAGE = `<!doctype html><canvas id=c width=16 height=16></canvas><script>(async () => {
const gl = c.getContext("webgl2", {antialias: false, alpha: false}), N = 300, TURNS = 25;
const which = gl.getExtension("WEBGL_debug_renderer_info"), card = which ? gl.getParameter(which.UNMASKED_RENDERER_WEBGL) : "?";
const first = gl.getExtension("WEBGL_provoking_vertex");
const program = (vs, fs, tf) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, "#version 300 es\\nprecision highp float;" + s); gl.compileShader(x); gl.attachShader(p, x); }
  if (tf) gl.transformFeedbackVaryings(p, tf, gl.INTERLEAVED_ATTRIBS); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link"); gl.useProgram(p);
  for (const [k, n] of ["Scene", "Stuff", "Lamps"].entries()) { const i = gl.getUniformBlockIndex(p, n); if (i !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, i, k); }
  gl.uniform1i(gl.getUniformLocation(p, "a"), 0); gl.uniform1i(gl.getUniformLocation(p, "b"), 1); return p; };
const VS = k => "layout(location=0) in vec3 at; layout(location=1) in vec4 col; layout(location=2) in vec2 uv; layout(std140) uniform Scene { mat4 view; vec4 more[12]; }; uniform mat4 place; uniform vec4 tint; uniform highp int flags;" +
  (k === "flat" ? "flat out vec4 v;" : "out vec4 v;") + " out vec2 t; void main() { v = col * tint + more[flags & 7]" + (k === "two" ? " * 0.5" : "") + "; t = uv; gl_Position = view * place * vec4(at, 1.0); }";
const FS = k => (k === "flat" ? "flat in vec4 v;" : "in vec4 v;") + " in vec2 t; layout(std140) uniform Stuff { vec4 m[8]; }; uniform sampler2D a, b; out vec4 o; void main() { o = v * texture(a, t) + texture(b, t) * m[2]; }";
const one = program(VS(), FS()), two = program(VS("two"), FS()), flat = program(VS("flat"), FS("flat"));
const place = p => gl.getUniformLocation(p, "place"), spots = new Map([one, two, flat].map(p => [p, {place: place(p), tint: gl.getUniformLocation(p, "tint"), flags: gl.getUniformLocation(p, "flags")}]));
const buffer = (kind, data, use = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, data, use); return b; };
const CORNERS = 128, STRIDE = 24, corners = new Float32Array(CORNERS * STRIDE / 4).map((_, k) => Math.sin(k)), index = new Uint16Array(180).map((_, k) => (k * 7) % CORNERS);
const shape = () => { const v = gl.createVertexArray(); gl.bindVertexArray(v); const b = buffer(gl.ARRAY_BUFFER, corners); point(); const i = buffer(gl.ELEMENT_ARRAY_BUFFER, index); return {v, b, i}; };
const point = () => { gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, STRIDE, 12); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, STRIDE, 16); };
const shapes = Array.from({length: 40}, shape), M = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const ALIGN = gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT), scene = buffer(gl.UNIFORM_BUFFER, new Float32Array(64)), stuffs = Array.from({length: 40}, () => buffer(gl.UNIFORM_BUFFER, new Float32Array(32)));
gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, scene); gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, stuffs[0]);
const picture = (w = 64) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, w); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); return t; };
const pictures = Array.from({length: 40}, () => picture()), dots = new Uint8Array(64 * 64 * 4);
const target = () => { const f = gl.createFramebuffer(), t = picture(16); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); const d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, 16, 16); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d); return f; };
const targets = [target(), target()];
gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0]);
gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, pictures[1]); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pictures[0]);
gl.enable(gl.DEPTH_TEST); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, 1, 1); gl.viewport(0, 0, 16, 16);
const paint = (n = 180) => gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_SHORT, 0), use = p => { gl.useProgram(p); const s = spots.get(p); gl.uniformMatrix4fv(s.place, false, M); gl.uniform4f(s.tint, 1, 1, 1, 1); gl.uniform1i(s.flags, 1); };
const moving = (kind, bytes, how = gl.DYNAMIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, bytes, how); return b; };
const stream = gl.createVertexArray(); gl.bindVertexArray(stream); const streamed = moving(gl.ARRAY_BUFFER, 65536); point(); const streamed_index = buffer(gl.ELEMENT_ARRAY_BUFFER, index);
const K4 = new Uint8Array(4096), K64 = new Uint8Array(65536), K1 = new Uint8Array(1024), small = new Float32Array(32), M1 = new Uint8Array(1 << 20);
const big = gl.createVertexArray(); gl.bindVertexArray(big); const bigger = moving(gl.ARRAY_BUFFER, 1 << 20); point(); const big_index = buffer(gl.ELEMENT_ARRAY_BUFFER, index);
const placed = gl.createVertexArray(); gl.bindVertexArray(placed); gl.bindBuffer(gl.ARRAY_BUFFER, shapes[0].b); point(); buffer(gl.ELEMENT_ARRAY_BUFFER, index); const rows = moving(gl.ARRAY_BUFFER, 64 * 256); for (let k = 0; k < 4; k++) { gl.enableVertexAttribArray(4 + k); gl.vertexAttribPointer(4 + k, 4, gl.FLOAT, false, 64, 16 * k); gl.vertexAttribDivisor(4 + k, 1); }
const many = program("layout(location=0) in vec3 at; layout(location=1) in vec4 col; layout(location=4) in mat4 spot; layout(std140) uniform Scene { mat4 view; vec4 more[12]; }; out vec4 v; void main() { v = col; gl_Position = view * spot * vec4(at, 1.0); }", "in vec4 v; out vec4 o; void main() { o = v; }");
const fed = program("layout(location=0) in vec3 at; out vec3 there; void main() { there = at * 2.0; gl_Position = vec4(at, 1.0); }", "out vec4 o; void main() { o = vec4(1.0); }", ["there"]);
const feed = gl.createTransformFeedback(), feeds = [moving(gl.ARRAY_BUFFER, CORNERS * 12, gl.DYNAMIC_COPY)]; gl.bindBuffer(gl.ARRAY_BUFFER, null);
// name, how many in a row, getting ready, one of them
const TESTS = [
  ["a draw, nothing else changes", N, () => { use(one); gl.bindVertexArray(shapes[0].v); }, k => paint()],
  ["the same with 6000 corners instead of 180", N, () => { use(one); gl.bindVertexArray(shapes[0].v); }, k => gl.drawElementsInstanced(gl.TRIANGLES, 180, gl.UNSIGNED_SHORT, 0, 33)],
  ["draw + another mesh (vertex array)", N, () => use(one), k => { gl.bindVertexArray(shapes[k % 40].v); paint(); }],
  ["draw + its place (3 uniforms)", N, () => { use(one); gl.bindVertexArray(shapes[0].v); }, k => { const s = spots.get(one); M[12] = k; gl.uniformMatrix4fv(s.place, false, M); gl.uniform4f(s.tint, k, 1, 1, 1); gl.uniform1i(s.flags, k & 7); paint(); }],
  ["draw + another material's uniform buffer", N, () => { use(one); gl.bindVertexArray(shapes[0].v); }, k => { gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, stuffs[k % 40]); paint(); }],
  ["draw + another texture", N, () => { use(one); gl.bindVertexArray(shapes[0].v); }, k => { gl.bindTexture(gl.TEXTURE_2D, pictures[k % 40]); paint(); }],
  ["draw + another shader", N, () => { use(two); use(one); gl.bindVertexArray(shapes[0].v); }, k => { gl.useProgram(k & 1 ? one : two); paint(); }],
  ["draw + blending on or off", N, () => { use(one); gl.bindVertexArray(shapes[0].v); }, k => { k & 1 ? gl.enable(gl.BLEND) : gl.disable(gl.BLEND); paint(); }],
  ["draw + front or back sides, depth writing", N, () => { use(one); gl.bindVertexArray(shapes[0].v); gl.enable(gl.CULL_FACE); }, k => { gl.cullFace(k & 1 ? gl.FRONT : gl.BACK); gl.depthMask(!(k & 1)); paint(); }],
  ["draw + all of these (an object in Godot)", N, () => use(one), k => { gl.useProgram(k & 1 ? one : two); gl.bindVertexArray(shapes[k % 40].v); gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, stuffs[k % 40]); gl.bindTexture(gl.TEXTURE_2D, pictures[k % 40]); const s = spots.get(k & 1 ? one : two); gl.uniformMatrix4fv(s.place, false, M); gl.uniform4f(s.tint, k, 1, 1, 1); gl.uniform1i(s.flags, k & 7); paint(); }],
  ["a small mesh made, drawn once, thrown away", N, () => use(one), k => { const s = shape(); paint(); gl.bindVertexArray(null); gl.deleteVertexArray(s.v); gl.deleteBuffer(s.b); gl.deleteBuffer(s.i); }],
  ["only the vertex array made and thrown away + draw", N, () => use(one), k => { const v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, shapes[0].b); point(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, shapes[0].i); paint(); gl.bindVertexArray(null); gl.deleteVertexArray(v); }],
  ["4 KB into the same buffer, whole (bufferData) + draw", N, () => { use(one); gl.bindVertexArray(stream); gl.bindBuffer(gl.ARRAY_BUFFER, streamed); }, k => { gl.bufferData(gl.ARRAY_BUFFER, K4, gl.DYNAMIC_DRAW); paint(); }],
  ["4 KB into the same buffer, part (bufferSubData) + draw", N, () => { use(one); gl.bindVertexArray(stream); gl.bindBuffer(gl.ARRAY_BUFFER, streamed); gl.bufferData(gl.ARRAY_BUFFER, 65536, gl.DYNAMIC_DRAW); }, k => { gl.bufferSubData(gl.ARRAY_BUFFER, 0, K4); paint(); }],
  ["4 KB into the next part of a buffer of 64 KB + draw", N, () => { use(one); gl.bindVertexArray(stream); gl.bindBuffer(gl.ARRAY_BUFFER, streamed); gl.bufferData(gl.ARRAY_BUFFER, 65536, gl.DYNAMIC_DRAW); }, k => { gl.bufferSubData(gl.ARRAY_BUFFER, 4096 * (k & 15), K4); paint(); }],
  ["64 KB into the same buffer, whole + draw", 60, () => { use(one); gl.bindVertexArray(stream); gl.bindBuffer(gl.ARRAY_BUFFER, streamed); }, k => { gl.bufferData(gl.ARRAY_BUFFER, K64, gl.DYNAMIC_DRAW); paint(); }],
  ["64 KB into the same buffer, part + draw", 60, () => { use(one); gl.bindVertexArray(stream); gl.bindBuffer(gl.ARRAY_BUFFER, streamed); }, k => { gl.bufferSubData(gl.ARRAY_BUFFER, 0, K64); paint(); }],
  ["1 MB into the same buffer, whole + draw", 8, () => { use(one); gl.bindVertexArray(big); gl.bindBuffer(gl.ARRAY_BUFFER, bigger); }, k => { gl.bufferData(gl.ARRAY_BUFFER, M1, gl.DYNAMIC_DRAW); paint(); }],
  ["4 KB changed in a buffer of 1 MB + draw", 60, () => { use(one); gl.bindVertexArray(big); gl.bindBuffer(gl.ARRAY_BUFFER, bigger); }, k => { gl.bufferSubData(gl.ARRAY_BUFFER, 4096 * k, K4); paint(); }],
  ["128 bytes into a uniform buffer, part + draw", N, () => { use(one); gl.bindVertexArray(shapes[0].v); gl.bindBuffer(gl.UNIFORM_BUFFER, stuffs[0]); }, k => { small[0] = k; gl.bufferSubData(gl.UNIFORM_BUFFER, 0, small); paint(); }],
  ["128 bytes into a uniform buffer, whole + draw", N, () => { use(one); gl.bindVertexArray(shapes[0].v); gl.bindBuffer(gl.UNIFORM_BUFFER, stuffs[0]); }, k => { small[0] = k; gl.bufferData(gl.UNIFORM_BUFFER, small, gl.DYNAMIC_DRAW); paint(); }],
  ["100 copies in one draw, places as they were", N, () => { gl.useProgram(many); gl.bindVertexArray(placed); }, k => gl.drawElementsInstanced(gl.TRIANGLES, 180, gl.UNSIGNED_SHORT, 0, 100)],
  ["100 copies in one draw, 6 KB of new places", N, () => { gl.useProgram(many); gl.bindVertexArray(placed); gl.bindBuffer(gl.ARRAY_BUFFER, rows); }, k => { gl.bufferSubData(gl.ARRAY_BUFFER, 0, K64.subarray(0, 6400)); gl.drawElementsInstanced(gl.TRIANGLES, 180, gl.UNSIGNED_SHORT, 0, 100); }],
  ["flat values, last corner + draw", N, () => { if (first) first.provokingVertexWEBGL(first.LAST_VERTEX_CONVENTION_WEBGL); use(flat); gl.bindVertexArray(shapes[0].v); }, k => paint()],
  ["flat values, first corner + draw", N, () => { if (first) first.provokingVertexWEBGL(first.FIRST_VERTEX_CONVENTION_WEBGL); use(flat); gl.bindVertexArray(shapes[0].v); }, k => paint()],
  ["corners caught in a buffer (transform feedback)", N, () => { gl.useProgram(fed); gl.bindVertexArray(shapes[0].v); gl.enable(gl.RASTERIZER_DISCARD); gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feed); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, feeds[0]); }, k => { gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, CORNERS); gl.endTransformFeedback(); }, () => { gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null); gl.disable(gl.RASTERIZER_DISCARD); }],
  ["another picture to draw into + draw", 60, () => { use(one); gl.bindVertexArray(shapes[0].v); }, k => { gl.bindFramebuffer(gl.FRAMEBUFFER, targets[k & 1]); paint(); }, () => gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0])],
  ["another picture to draw into, cleared + draw", 60, () => { use(one); gl.bindVertexArray(shapes[0].v); }, k => { gl.bindFramebuffer(gl.FRAMEBUFFER, targets[k & 1]); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); paint(); }, () => gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0])],
  ["64x64 dots into a texture + draw", 60, () => { use(one); gl.bindVertexArray(shapes[0].v); gl.bindTexture(gl.TEXTURE_2D, pictures[3]); }, k => { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, dots); paint(); }],
  ["copy a picture of 16x16 to another", 60, () => { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets[0]); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets[1]); }, k => gl.blitFramebuffer(0, 0, 16, 16, 0, 0, 16, 16, gl.COLOR_BUFFER_BIT, gl.NEAREST), () => gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0])],
];
const settle = () => gl.getParameter(gl.SCISSOR_BOX), out = [], mid = l => l.sort((a, b) => a - b)[l.length >> 1];
for (const [name, n, ready, act, after] of TESTS) {
  const whole = [], page = [];
  for (let t = 0; t < TURNS + 3; t++) {
    ready(); gl.finish(); settle(); // The card is through with everything before.
    const a = performance.now(); for (let k = 0; k < n; k++) act(k); const b = performance.now(); settle(); const c = performance.now();
    if (after) after(); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.depthMask(true); gl.bindTexture(gl.TEXTURE_2D, pictures[0]); gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, stuffs[0]);
    if (t > 2) { whole.push((c - a) / n * 1000); page.push((b - a) / n * 1000); }
    if (t % 5 === 0) await new Promise(r => setTimeout(r, 0));
  }
  out.push([name, mid(whole), mid(page), gl.getError()]);
}
window.result = {card, out};
})().catch(e => window.result = {card: "FAIL " + e.stack, out: []})</script>`;

const server = createServer((q, r) => r.writeHead(200, { "content-type": "text/html" }).end(PAGE));
await new Promise(r => server.listen(0, "127.0.0.1", r));
const home = mkdtempSync(join(tmpdir(), "prices-"));
const kid = spawn(chrome, ["--headless=new", "--mute-audio", "--no-first-run", `--use-angle=${angle}`, "--ignore-gpu-blocklist", "--disable-gpu-watchdog", "--remote-debugging-port=0", `--user-data-dir=${home}`, `http://127.0.0.1:${server.address().port}/`], { stdio: "ignore" });
let code = 1;
try {
  let port, tab; for (let k = 0; k < 240 && !tab; k++) { await wait(250); try { port ||= +readFileSync(join(home, "DevToolsActivePort"), "utf8").split("\n")[0]; tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === "page"); } catch {} }
  const ws = new WebSocket(tab.webSocketDebuggerUrl), asks = new Map(); let n = 0; await new Promise(r => (ws.onopen = r));
  ws.onmessage = m => { const d = JSON.parse(m.data); asks.get(d.id)?.(d.result?.result?.value); };
  const value = e => new Promise(r => { asks.set(++n, r); ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression: e, returnByValue: true } })); });
  let got; for (let k = 0; k < 600 && !got; k++) { await wait(500); got = JSON.parse(await value("JSON.stringify(window.result||null)") || "null"); }
  if (!got) throw new Error("no answer from the page");
  say(got.card); say(""); say("microseconds for one:   until it is worked through   of it in the page's own thread");
  for (const [name, whole, page, wrong] of got.out) say(name.padEnd(58) + whole.toFixed(1).padStart(8) + page.toFixed(1).padStart(12) + (wrong ? "   WebGL error " + wrong : ""));
  code = got.out.length ? 0 : 1;
} catch (e) { say("FAIL " + e.message); }
kid.kill(); server.close(); await wait(800); try { rmSync(home, { recursive: true, force: true }); } catch {}
process.exit(code);
