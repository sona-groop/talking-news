// SPDX-License-Identifier: AGPL-3.0-or-later
// Talking News for Windows: shows the app (www) in a window that NVDA, JAWS and
// Narrator can read, fetches the news for it, and runs the Piper newscaster voice.
// Copyright (C) 2026 Carol and Josh (jhdrummer3).
"use strict";
const { app, BrowserWindow, Menu, ipcMain, session, shell, clipboard, Notification } = require("electron");
const path = require("path"), fs = require("fs"), os = require("os"), { spawn } = require("child_process");
if (!app.requestSingleInstanceLock()) app.quit();
// Tests only (never set on a real computer): no sound at all, answers from saved files, and a self-test.
const TEST = process.env.TN_TEST === "1", FAKE = process.env.TN_FAKE_NET || "";
if (TEST) { app.commandLine.appendSwitch("mute-audio"); app.commandLine.appendSwitch("disable-speech-api"); }
let win = null;
const VOICES_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/main/";
const PIPER = process.env.TN_PIPER || path.join(process.resourcesPath || __dirname, "piper", process.platform === "win32" ? "piper.exe" : "piper");
const voiceDir = () => path.join(app.getPath("userData"), "voices");
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
ipcMain.on("reader", e => { e.returnValue = app.accessibilitySupportEnabled; });
ipcMain.on("test", e => { e.returnValue = TEST; });
function event(data) { if (win && !win.isDestroyed()) win.webContents.send("host-event", data); }
const safe = u => /^https:\/\/[^\s]+$/.test(String(u || "")) || /^http:\/\/[^\s]+$/.test(String(u || ""));
const FAKES = [[/news\.google\.com\/rss\/search/, "google-local.xml"], [/news\.google\.com/, "google-world.xml"], [/bbci/, "bbc-world.xml"], [/theverge/, "verge.xml"],
  [/open-meteo\.com\/v1\/forecast/, "forecast.json"], [/geocoding-api/, "geocode.json"], [/zippopotam/, "zip.json"], [/weather\.gov/, "nws-alerts.json"],
  [/meteoalarm/, "meteoalarm-uk.xml"], [/nasstatus/, "faa.xml"], [/adsbdb/, "adsbdb.json"], [/adsb\.lol/, "adsblol.json"]];
async function get(a) {
  if (!safe(a.url)) throw new Error("bad address");
  if (FAKE) { const f = FAKES.find(x => x[0].test(a.url)); if (!f) throw new Error("offline"); return fs.readFileSync(path.join(FAKE, f[1]), "utf8"); }
  const r = await fetch(a.url, { headers: a.headers || {}, redirect: "follow", signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return await r.text();
}
async function post(a) {
  if (a.url !== "https://api.anthropic.com/v1/messages") throw new Error("not allowed");
  const r = await fetch(a.url, { method: "POST", headers: a.headers || {}, body: a.body, signal: AbortSignal.timeout(180000) });
  return { status: r.status, text: await r.text() };
}
// Download a Piper voice the first time it is needed.
const downloading = {};
function voiceId(v) { if (!/^[a-z]{2}_[A-Z]{2}-[a-z_]+-(x_low|low|medium|high)$/.test(v || "")) throw new Error("bad voice"); return v; }
function voiceUrl(v) { const m = /^([a-z]{2})_([A-Z]{2})-(.+)-(x_low|low|medium|high)$/.exec(v); return VOICES_URL + m[1] + "/" + m[1] + "_" + m[2] + "/" + m[3] + "/" + m[4] + "/" + v + ".onnx"; }
async function download(url, file, say) {
  const r = await fetch(url, { redirect: "follow" }); if (!r.ok) throw new Error("HTTP " + r.status);
  const total = Number(r.headers.get("content-length")) || 0, out = fs.createWriteStream(file + ".part"); let got = 0, told = 0;
  for await (const chunk of r.body) {
    out.write(chunk); got += chunk.length;
    const pct = total ? Math.floor(got * 100 / total) : 0;
    if (say && pct >= told + 25) { told = pct - pct % 25; event({ type: "voice", text: "Downloading the newscaster voice: " + told + " percent." }); }
  }
  await new Promise((res, rej) => out.end(err => err ? rej(err) : res()));
  fs.renameSync(file + ".part", file);
}
async function voiceReady(v) {
  v = voiceId(v); const dir = voiceDir(), model = path.join(dir, v + ".onnx");
  if (fs.existsSync(model) && fs.existsSync(model + ".json")) return model;
  if (!downloading[v]) downloading[v] = (async () => {
    fs.mkdirSync(dir, { recursive: true });
    event({ type: "voice", text: "Downloading the newscaster voice, about 60 megabytes. This happens only once." });
    await download(voiceUrl(v) + ".json", model + ".json", false);
    await download(voiceUrl(v), model, true);
    event({ type: "voice", text: "The newscaster voice is ready." });
    return model;
  })().finally(() => { delete downloading[v]; });
  return downloading[v];
}
// The Piper engine of 2023 (the one in the Windows download) refuses voice files that list
// two-letter sounds such as "aɪ", which newer voices do. It gets a copy without them.
const OLD_PIPER = ["piper_phonemize.dll", "libpiper_phonemize.so.1"].some(f => fs.existsSync(path.join(path.dirname(PIPER), f)));
function oldConfig(model) {
  const out = model + ".old.json";
  if (fs.existsSync(out)) return out;
  const c = JSON.parse(fs.readFileSync(model + ".json", "utf8")), m = c.phoneme_id_map || {};
  for (const k of Object.keys(m)) if ([...k].length !== 1) delete m[k];
  fs.writeFileSync(out + ".part", JSON.stringify(c)); fs.renameSync(out + ".part", out);
  return out;
}
// The voices that list two-letter sounds learned "aɪ", "eɪ" and "oʊ" as one sound each. The old engine splits them,
// and then "time" sounds like "Tim". So it is asked first how it would say the line (that takes only a moment), and
// then gets these sounds, with a sign of its own for each of the two-letter ones. It gets one sentence at a time,
// each for a file of its own: a long line in one piece would need gigabytes of memory.
function soundConfig(model) {
  const out = model + ".sounds.json", c = JSON.parse(fs.readFileSync(model + ".json", "utf8")), m = c.phoneme_id_map || {};
  const two = Object.keys(m).filter(k => [...k].length > 1); if (!two.length) return null;
  if (!fs.existsSync(out)) {
    two.forEach((k, i) => { m[String.fromCharCode(0xE000 + i)] = m[k]; delete m[k]; }); c.phoneme_type = "text";
    fs.writeFileSync(out + ".part", JSON.stringify(c)); fs.renameSync(out + ".part", out);
  }
  return { file: out, two };
}
function joinWavs(files, out) {
  const parts = files.map(f => fs.readFileSync(f)), data = Buffer.concat(parts.map(b => b.subarray(44))), head = Buffer.from(parts[0].subarray(0, 44));
  head.writeUInt32LE(36 + data.length, 4); head.writeUInt32LE(data.length, 40); fs.writeFileSync(out, Buffer.concat([head, data]));
}
function soundsOf(said, two) { const l = []; String(said || "").replace(/Converting \d+ phoneme\(s\) to ids: ([^\r\n]+)/g, (_, p) => { two.forEach((k, i) => { p = p.split(k).join(String.fromCharCode(0xE000 + i)); }); if (p.trim()) l.push(p.trim()); }); return l; }
async function runOldPiper(args, model, text) {
  const s = soundConfig(model), plain = ["--config", oldConfig(model)]; if (!s) return runPiper(args.concat(plain), text);
  const first = args.slice(), at = first.indexOf("--output_file") + 1, tmp = first[at] + ".first.wav"; first[at] = tmp; first[first.indexOf("--length_scale") + 1] = "0.05";
  const sounds = soundsOf(await runPiper(first.concat(plain, "--debug"), text).finally(() => fs.unlink(tmp, () => {})), s.two); if (!sounds.length) return runPiper(args.concat(plain), text);
  // The names have no folder in them, and the engine works in that folder: it would misread letters such as "é" in a folder's name.
  const out = args[at], dir = path.dirname(out), names = sounds.map((_, i) => path.basename(out) + "." + i + ".wav"), files = names.map(n => path.join(dir, n));
  try { await runPiper(args.concat("--config", s.file, "--json-input"), sounds.map((t, i) => JSON.stringify({ text: t, output_file: names[i] })).join("\n") + "\n", dir); joinWavs(files, out); } finally { files.forEach(f => fs.unlink(f, () => {})); }
}
// Each Piper takes about 100 megabytes, so at most two run at once and at most four lines wait. The
// newest line goes first; older ones are dropped, so lines skipped quickly never fill the memory.
const PIPER_MAX = 2, PIPER_WAIT = 4, piperJobs = [];
let piperRunning = 0;
function runPiper(args, text, cwd) { return new Promise((res, rej) => { piperJobs.push({ args, text, cwd, res, rej }); piperNext(); while (piperJobs.length > PIPER_WAIT) piperJobs.shift().rej(new Error("the line is not needed any more")); }); }
function piperNext() {
  while (piperRunning < PIPER_MAX && piperJobs.length) {
    const job = piperJobs.pop(); piperRunning++;
    let over = false; const said = [];
    const end = err => { if (over) return; over = true; clearTimeout(timer); piperRunning--; if (err) job.rej(err); else job.res(Buffer.concat(said).toString("utf8")); piperNext(); };
    const p = spawn(PIPER, job.args, { windowsHide: true, cwd: job.cwd || path.dirname(PIPER) });
    const timer = setTimeout(() => p.kill(), 60000);   // one that never finishes cannot hold its place forever
    p.on("error", end); p.stdout.resume(); p.stderr.on("data", d => said.push(d)); p.on("close", code => end(code === 0 ? null : new Error("piper " + code)));
    p.stdin.on("error", () => { /* it stopped early; its exit says so */ });
    p.stdin.end(job.text, "utf8");
  }
}
async function synth(a) {
  const model = await voiceReady(a.voice);
  const text = String(a.text || "").replace(/\s+/g, " ").slice(0, 6000);
  const out = path.join(os.tmpdir(), "talking-news-" + process.pid + "-" + Math.random().toString(36).slice(2) + ".wav");
  const rate = Math.max(0.5, Math.min(2, Number(a.rate) || 1));
  const args = ["--model", model, "--output_file", out, "--length_scale", String(1 / rate), "--sentence_silence", "0.25"];
  if (OLD_PIPER) await runOldPiper(args, model, text + "\n"); else await runPiper(args, text + "\n");
  const wav = fs.readFileSync(out); fs.unlink(out, () => {});
  if (TEST) console.log("SELFTEST synth " + wav.length + " bytes");
  return { wav: wav.toString("base64") };
}
// A story's photo, as a data address the window can show. Pictures only, at most 3 MB.
async function image(a) {
  if (!/^https:\/\/[^\s]+$/.test(String(a.url || ""))) throw new Error("bad address");
  if (FAKE) return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const r = await fetch(a.url, { redirect: "follow", headers: { "User-Agent": "TalkingNews/1.1" }, signal: AbortSignal.timeout(15000) });
  const type = (r.headers.get("content-type") || "").split(";")[0].trim();
  if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) throw new Error("not a picture");
  const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 3e6) throw new Error("too big");
  return "data:" + type + ";base64," + buf.toString("base64");
}
const methods = {
  get, post, synth, image,
  open: a => { if (safe(a.url)) shell.openExternal(a.url); return true; },
  copy: a => { clipboard.writeText(String(a.text || "")); return true; },
  notify: a => { if (win && !win.isFocused() && Notification.isSupported()) new Notification({ title: String(a.title || "Talking News"), body: String(a.text || "").slice(0, 250) }).show(); return true; },
  quit: () => { app.quit(); return true; },
  // Tests only: a screenshot of the window.
  shot: async a => { if (!TEST || !process.env.TN_SHOTS || !/^[\w-]+$/.test(a.name || "")) return false; const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(process.env.TN_SHOTS, a.name + ".png"), img.toPNG()); return true; }
};
ipcMain.handle("host", (_e, method, args) => { const f = methods[method]; if (!f) throw new Error("unknown"); return f(args || {}); });
if (process.platform === "win32") app.setAppUserModelId("org.sona.TalkingNews");
app.whenReady().then(() => {
  // The window itself loads only its own files; the news is fetched here, in main.
  session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(file|blob|data|devtools):/.test(d.url) }));
  session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "&File", submenu: [{ role: "quit", label: "E&xit" }] },
    { role: "editMenu" },
    { label: "&View", submenu: [{ role: "zoomIn" }, { role: "zoomOut" }, { role: "resetZoom" }, { role: "togglefullscreen" }] }
  ]));
  win = new BrowserWindow({ width: 1000, height: 800, title: "Talking News", icon: path.join(__dirname, "icon.ico"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", e => e.preventDefault());
  win.loadFile(path.join(__dirname, "www", "index.html"));
  if (TEST && process.env.TN_SELFTEST) win.webContents.on("did-finish-load", () => {
    win.webContents.executeJavaScript("window.appSelfTest()").then(r => { console.log("SELFTEST " + r); app.quit(); }, e => { console.log("SELFTEST FAILED " + e); app.exit(1); });
  });
});
app.on("window-all-closed", () => app.quit());
