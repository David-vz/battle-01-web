// profile record <file.etl> <seconds>: lets Windows note a thousand times a second what every thread is doing.
// profile read <file.etl> <frames>: what the thread that turns WebGL into Direct3D was doing, in milliseconds a frame, by command and by function.
using Microsoft.Diagnostics.Symbols;
using Microsoft.Diagnostics.Tracing.Etlx;
using Microsoft.Diagnostics.Tracing.Parsers;
using Microsoft.Diagnostics.Tracing.Parsers.Kernel;
using Microsoft.Diagnostics.Tracing.Session;

if (args[0] == "record") {
    using var session = new TraceEventSession(KernelTraceEventParser.KernelSessionName, args[1]) { BufferSizeMB = 512 };
    session.EnableKernelProvider(KernelTraceEventParser.Keywords.Profile | KernelTraceEventParser.Keywords.Process | KernelTraceEventParser.Keywords.Thread | KernelTraceEventParser.Keywords.ImageLoad, KernelTraceEventParser.Keywords.Profile);
    Console.WriteLine("recording"); Thread.Sleep((int)(1000 * double.Parse(args[2], System.Globalization.CultureInfo.InvariantCulture)));
    Console.WriteLine($"done, {session.EventsLost} lost"); return;
}
double frames = Math.Max(1, double.Parse(args[2], System.Globalization.CultureInfo.InvariantCulture));
using var log = new TraceLog(TraceLog.CreateFromEventTraceLogFile(args[1], null, new TraceLogOptions { ConversionLog = TextWriter.Null }));
var gpu = log.Processes.Where(p => (p.CommandLine ?? "").Contains("--type=gpu-process")).MaxBy(p => p.CPUMSec);
if (gpu == null) { Console.WriteLine("no graphics process in the recording"); return; }
var samples = gpu.EventsInProcess.ByEventType<SampledProfileTraceData>().Select(e => (e.ThreadID, Stack: e.CallStack())).ToList();
bool Angle(TraceCallStack s) { for (; s != null; s = s.Caller) if (s.CodeAddress.ModuleName == "libGLESv2") return true; return false; }
var main = samples.Where(s => Angle(s.Stack)).GroupBy(s => s.ThreadID).MaxBy(g => g.Count())?.Key ?? 0;
var mine = samples.Where(s => s.ThreadID == main).ToList();
double ms = log.SampleProfileInterval.TotalMilliseconds;
Console.WriteLine($"{samples.Count} notes in the graphics process, {mine.Count} of them in the thread that talks to Direct3D: {mine.Count * ms / frames:F2} ms a frame, over {frames} frames");
if (mine.Count == 0) {
    Console.WriteLine($"{samples.Count(x => x.Stack == null)} notes without a stack. Lost: {log.EventsLost}. Libraries of the process: {string.Join(", ", gpu.LoadedModules.Select(m => m.Name).Take(60))}");
    foreach (var g in samples.GroupBy(x => x.Stack?.CodeAddress.ModuleName ?? "none").OrderByDescending(g => g.Count()).Take(12)) Console.WriteLine($"{g.Count(),7} {g.Key}");
    foreach (var p in log.Processes.OrderByDescending(p => p.CPUMSec).Take(8)) Console.WriteLine($"{p.ProcessID} {p.Name} {p.CPUMSec:F0} ms, {p.LoadedModules.Count()} libraries, {(p.CommandLine ?? "").Length} letters of command line");
}
Environment.SetEnvironmentVariable("_NT_SYMBOL_PATH", "");
using var reader = new SymbolReader(TextWriter.Null, @"SRV*C:\sym*https://msdl.microsoft.com/download/symbols;SRV*C:\sym*https://chromium-browser-symsrv.commondatastorage.googleapis.com") { SecurityCheck = _ => true };
foreach (var module in gpu.LoadedModules.Where(m => new[] { "libGLESv2", "d3d11", "d3d10warp", "ntdll", "ucrtbase", "D3D12Core", "d3d11on12", "dxgi" }.Contains(m.Name, StringComparer.OrdinalIgnoreCase)))
    try { log.CodeAddresses.LookupSymbolsForModule(reader, module.ModuleFile); } catch (Exception e) { Console.WriteLine($"no names for {module.Name}: {e.Message}"); }

var own = new Dictionary<string, int>(); var within = new Dictionary<string, int>(); var modules = new Dictionary<string, int>(); var commands = new Dictionary<string, int>();
void Count(Dictionary<string, int> d, string k) => d[k] = d.GetValueOrDefault(k) + 1;
foreach (var (_, stack) in mine) {
    var seen = new HashSet<string>(); string command = null; var top = true;
    for (var s = stack; s != null; s = s.Caller) {
        var a = s.CodeAddress; var name = string.IsNullOrEmpty(a.FullMethodName) ? "?" : a.FullMethodName; if (name.Length > 110) name = name[..110];
        var full = $"{a.ModuleName}!{name}";
        if (top) { Count(own, full); Count(modules, string.IsNullOrEmpty(a.ModuleName) ? "Windows itself" : a.ModuleName); top = false; }
        if (seen.Add(full)) Count(within, full);
        if (a.ModuleName == "libGLESv2" && (name.StartsWith("GL_") || name.StartsWith("EGL_") || name.StartsWith("gl") && !name.Contains("::"))) command = name;
    }
    Count(commands, command ?? "(outside WebGL commands)");
}
void Show(string title, Dictionary<string, int> d, int n) { Console.WriteLine(); Console.WriteLine(title); foreach (var (k, v) in d.OrderByDescending(x => x.Value).Take(n)) Console.WriteLine($"{v * ms / frames,9:F3}  {k}"); }
Show("ms a frame, by library, own time", modules, 12);
Show("ms a frame, by WebGL command, with everything it calls", commands, 40);
Show("ms a frame, by function, with everything it calls", within.Where(x => x.Key.StartsWith("libGLESv2!") || x.Key.StartsWith("d3d")).ToDictionary(x => x.Key, x => x.Value), 90);
Show("ms a frame, by function, own time", own, 45);
