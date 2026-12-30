// SPDX-License-Identifier: AGPL-3.0-or-later
// Talking News for Linux: GTK 3, run with GJS. Copyright (C) 2026 Carol and Josh (jhdrummer3).
// Your daily news, weather, weather alerts and flight news, read aloud. The news, weather,
// alerts, flights and the show itself come from ../www/news.js, shared with Windows and Android.
imports.gi.versions.Gtk = "3.0";
imports.gi.versions.Gdk = "3.0";
imports.gi.versions.Atk = "1.0";
imports.gi.versions.Soup = "3.0";
imports.gi.versions.GdkPixbuf = "2.0";
const { Gtk, Gdk, GLib, Gio, Atk, Soup, GdkPixbuf } = imports.gi;
const System = imports.system;
let Gst = null;
try { imports.gi.versions.Gst = "1.0"; Gst = imports.gi.Gst; Gst.init(null); } catch (e) { Gst = null; }

const APP_ID = "org.sona.TalkingNews";
const HERE = GLib.path_get_dirname(System.programPath || System.programInvocationName);
const WWW = GLib.getenv("TN_WWW") || GLib.build_filenamev([HERE, "..", "www"]);
const SILENT = !!GLib.getenv("TN_SILENT");            // tests: no speech, no sound
const FAKE_NET = GLib.getenv("TN_FAKE_NET") || "";    // tests: answer from saved files in this folder
const TEST_AUDIO = !!GLib.getenv("TN_TEST_AUDIO");    // tests: real newscaster, but all sound goes nowhere and the app voice is off
function readText(path) { const [, bytes] = GLib.file_get_contents(path); return new TextDecoder().decode(bytes); }
const TN = (0, eval)(readText(GLib.build_filenamev([WWW, "news.js"])) + "\n;TN");
const TNS = (0, eval)(readText(GLib.build_filenamev([WWW, "sounds.js"])) + "\n;TNS");
const TNG = (0, eval)(readText(GLib.build_filenamev([WWW, "graphics.js"])) + "\n;TNG");
const NAME = TN.NAME;

// ---- Files --------------------------------------------------------------------------------------------
const CONFIG_DIR = GLib.build_filenamev([GLib.get_user_config_dir(), "talking-news"]);
const SETTINGS = GLib.build_filenamev([CONFIG_DIR, "settings.json"]);
const SHOW_FILE = GLib.build_filenamev([CONFIG_DIR, "last-show.json"]);
const DATA_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), "talking-news"]);
const VOICE_DIR = GLib.build_filenamev([DATA_DIR, "voices"]);
const CACHE_DIR = GLib.build_filenamev([GLib.get_user_cache_dir(), "talking-news"]);
function saveJson(path, value) {
  try { GLib.mkdir_with_parents(CONFIG_DIR, 0o700); GLib.file_set_contents(path, JSON.stringify(value)); GLib.chmod(path, 0o600); } catch (e) { /* not saved */ }
}
function loadJson(path) { try { return JSON.parse(readText(path)); } catch (e) { return null; } }
function screenReaderRunning() { try { const [, out] = GLib.spawn_command_line_sync("pgrep -f -i -c /linda-|orca"); return parseInt(new TextDecoder().decode(out), 10) > 0; } catch (e) { return false; } }

// ---- The internet ----------------------------------------------------------------------------------------
const session = new Soup.Session({ timeout: 25, user_agent: TN.AGENT });
function fakeFile(url) {
  const map = [[/news\.google\.com\/rss\/search/, "google-local.xml"], [/news\.google\.com/, "google-world.xml"], [/bbci/, "bbc-world.xml"], [/theverge/, "verge.xml"],
    [/open-meteo\.com\/v1\/forecast/, "forecast.json"], [/geocoding-api/, "geocode.json"], [/zippopotam/, "zip.json"], [/weather\.gov/, "nws-alerts.json"],
    [/meteoalarm/, "meteoalarm-uk.xml"], [/nasstatus/, "faa.xml"], [/adsbdb/, "adsbdb.json"], [/adsb\.lol/, "adsblol.json"]];
  for (const [re, f] of map) if (re.test(url)) return GLib.build_filenamev([FAKE_NET, f]);
  return null;
}
function send(method, url, headers, body) {
  return new Promise((resolve, reject) => {
    if (FAKE_NET) {
      if (method === "POST") { resolve({ status: 500, text: "{}" }); return; }
      const f = fakeFile(url); if (!f) { reject(new Error("offline")); return; }
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => { try { resolve({ status: 200, text: readText(f) }); } catch (e) { reject(e); } return false; });
      return;
    }
    let msg = null;
    try { msg = Soup.Message.new(method, url); } catch (e) { msg = null; }
    if (!msg) { reject(new Error("bad address")); return; }
    const h = msg.get_request_headers();
    for (const k in headers || {}) h.replace(k, String(headers[k]));
    if (body !== undefined) msg.set_request_body_from_bytes("application/json", new GLib.Bytes(new TextEncoder().encode(body)));
    session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (s, r) => {
      try {
        const bytes = s.send_and_read_finish(r), data = bytes.get_data();
        resolve({ status: msg.get_status(), text: data ? new TextDecoder().decode(data) : "" });
      } catch (e) { reject(e); }
    });
  });
}
const net = {
  get: (url, headers) => send("GET", url, headers).then(r => { if (r.status < 200 || r.status >= 300) throw new Error("HTTP " + r.status); return r.text; }),
  post: (url, headers, body) => send("POST", url, headers, body)
};
// ---- Pictures for sighted people. Screen readers skip them; the words next to them say the same. ----
function pixbufFrom(bytes, type, maxW, maxH) {
  const loader = type ? GdkPixbuf.PixbufLoader.new_with_type(type) : new GdkPixbuf.PixbufLoader();
  loader.write_bytes(new GLib.Bytes(bytes)); loader.close();
  let pb = loader.get_pixbuf(); if (!pb) return null;
  const w = pb.get_width(), h = pb.get_height(), k = Math.min(1, (maxW || w) / w, (maxH || h) / h);
  if (k < 1) pb = pb.scale_simple(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), GdkPixbuf.InterpType.BILINEAR);
  return pb;
}
function quietImage(pb) {
  const img = pb ? Gtk.Image.new_from_pixbuf(pb) : new Gtk.Image();
  img.set_halign(Gtk.Align.START);
  const acc = img.get_accessible(); if (acc) { Atk.Object.prototype.set_role.call(acc, Atk.Role.FILLER); Atk.Object.prototype.set_name.call(acc, ""); }
  return img;
}
function svgImage(svgText) {
  try { return quietImage(pixbufFrom(new TextEncoder().encode(svgText), "svg")); } catch (e) { return quietImage(null); }
}
const photoCache = new Map();
function photoBytes(url) {
  if (!/^https:\/\/[^\s]+$/.test(url || "") || FAKE_NET) return Promise.resolve(null);
  if (!photoCache.has(url)) {
    photoCache.set(url, new Promise(res => {
      const msg = Soup.Message.new("GET", url); if (!msg) { res(null); return; }
      session.send_and_read_async(msg, GLib.PRIORITY_LOW, null, (s, r) => {
        try { const b = s.send_and_read_finish(r), type = msg.get_response_headers().get_content_type()[0] || "";
          res(msg.get_status() === 200 && /^image\/(jpeg|png|webp|gif)$/.test(type) && b.get_size() < 3e6 ? b.get_data() : null); } catch (e) { res(null); }
      });
    }));
    if (photoCache.size > 40) photoCache.delete(photoCache.keys().next().value);
  }
  return photoCache.get(url);
}
// Saves a big download to a file, telling how far it has got.
function download(url, path, progress) {
  return new Promise((resolve, reject) => {
    const msg = Soup.Message.new("GET", url); if (!msg) { reject(new Error("bad address")); return; }
    session.send_async(msg, GLib.PRIORITY_DEFAULT, null, (s, r) => {
      let input;
      try { input = s.send_finish(r); } catch (e) { reject(e); return; }
      if (msg.get_status() !== 200) { reject(new Error("HTTP " + msg.get_status())); return; }
      const total = msg.get_response_headers().get_content_length() || 0;
      const file = Gio.File.new_for_path(path + ".part");
      let out;
      try { out = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null); } catch (e) { reject(e); return; }
      let got = 0, told = 0;
      const step = () => input.read_bytes_async(262144, GLib.PRIORITY_DEFAULT, null, (i, rr) => {
        let b;
        try { b = i.read_bytes_finish(rr); } catch (e) { reject(e); return; }
        if (b.get_size() === 0) {
          try { out.close(null); input.close(null); file.move(Gio.File.new_for_path(path), Gio.FileCopyFlags.OVERWRITE, null, null); resolve(path); } catch (e) { reject(e); }
          return;
        }
        try { out.write_bytes(b, null); } catch (e) { reject(e); return; }
        got += b.get_size();
        if (progress && total) { const pct = Math.floor(got * 100 / total); if (pct >= told + 25) { told = pct - pct % 25; progress(told); } }
        step();
      });
      step();
    });
  });
}

// ---- The app voice (short messages) -------------------------------------------------------------------------
class Speaker {
  constructor() {
    this.pipe = null; this.proc = null; this.waiting = {}; this.next = 1;
    if (SILENT || TEST_AUDIO) return;
    try {
      this.proc = Gio.Subprocess.new(["python3", GLib.build_filenamev([HERE, "speak_helper.py"])], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
      this.pipe = this.proc.get_stdin_pipe();
      this.out = new Gio.DataInputStream({ base_stream: this.proc.get_stdout_pipe() });
      this.listen();
    } catch (e) { this.proc = null; }
  }
  listen() {
    this.out.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, r) => {
      let line = null;
      try { [line] = s.read_line_finish_utf8(r); } catch (e) { line = null; }
      if (line === null) { for (const k in this.waiting) this.waiting[k](); this.waiting = {}; return; }
      const m = /^DONE (\d+)$/.exec(line); if (m && this.waiting[m[1]]) { const f = this.waiting[m[1]]; delete this.waiting[m[1]]; f(); }
      this.listen();
    });
  }
  send(line) { if (!this.pipe) return; try { this.pipe.write_all(new TextEncoder().encode(line + "\n"), null); } catch (e) { this.pipe = null; } }
  say(text, urgent, rate) { this.send("SAY " + Math.round(175 * (rate || 1)) + " " + (urgent ? 1 : 0) + " " + String(text).replace(/\s+/g, " ")); }
  // Reads text and resolves when it is finished (or stopped).
  read(text, rate) {
    return new Promise(res => {
      if (!this.pipe) { GLib.timeout_add(GLib.PRIORITY_DEFAULT, SILENT ? 30 : 500, () => { res(); return false; }); return; }
      const id = String(this.next++); this.waiting[id] = res;
      this.send("READ " + id + " " + Math.round(175 * (rate || 1)) + " " + String(text).replace(/\s+/g, " "));
    });
  }
  stop() { this.send("STOP"); }
  close() { this.stop(); if (this.proc) this.proc.force_exit(); }
}

// ---- Sounds --------------------------------------------------------------------------------------------------
class Sounds {
  constructor(win) {
    this.win = win; this.playing = new Set();
    this.dir = GLib.build_filenamev([CACHE_DIR, "sounds-" + TN.VERSION]);
    this.ok = Gst !== null && Gst.ElementFactory.find("playbin") !== null && !SILENT && !TEST_AUDIO;
  }
  path(name) {
    const p = GLib.build_filenamev([this.dir, name + ".wav"]);
    if (!GLib.file_test(p, GLib.FileTest.EXISTS)) { GLib.mkdir_with_parents(this.dir, 0o755); GLib.file_set_contents(p, TNS.wav(TNS.make(name))); }
    return p;
  }
  // Players are kept and used again. A new GStreamer player for every sound keeps its files open
  // until JavaScript frees it, and a long show could run out of open files.
  play(name) {
    const st = this.win.S; if (!this.ok || !st.sounds || this.playing.size > 8) return;
    const idle = this.idle || (this.idle = []);
    let pb = idle.pop();
    if (!pb) {
      pb = Gst.ElementFactory.make("playbin", null); if (!pb) return;
      const bus = pb.get_bus(); bus.add_signal_watch();
      bus.connect("message", (_b, msg) => { if (msg.type === Gst.MessageType.EOS || msg.type === Gst.MessageType.ERROR) this.halt(pb); });
    }
    pb.set_property("uri", GLib.filename_to_uri(this.path(name), null)); pb.set_property("volume", st.volume / 100);
    this.playing.add(pb); if (pb.set_state(Gst.State.PLAYING) === Gst.StateChangeReturn.FAILURE) this.halt(pb);
  }
  halt(pb) { if (!this.playing.has(pb)) return; pb.set_state(Gst.State.NULL); this.playing.delete(pb); if (this.idle.length < 8) this.idle.push(pb); }
  stopAll() { for (const pb of [...this.playing]) this.halt(pb); }
}

// ---- The newscaster: Piper's natural voices, or the computer's voice ---------------------------------------------
// The Piper engine of 2023 (the one downloaded for Arch, Debian, Ubuntu and Fedora) refuses voice
// files that list two-letter sounds such as "aɪ", which newer voices  do. It gets a copy without them.
function isOldPiper(path) { const dir = GLib.path_get_dirname(path); return ["libpiper_phonemize.so.1", "piper_phonemize.dll"].some(f => GLib.file_test(GLib.build_filenamev([dir, f]), GLib.FileTest.EXISTS)); }
function oldConfig(model) {
  const out = GLib.build_filenamev([VOICE_DIR, GLib.path_get_basename(model) + ".old.json"]);
  if (GLib.file_test(out, GLib.FileTest.EXISTS)) return out;
  const c = JSON.parse(readText(model + ".json")), m = c.phoneme_id_map || {};
  for (const k of Object.keys(m)) if ([...k].length !== 1) delete m[k];
  GLib.mkdir_with_parents(VOICE_DIR, 0o755); GLib.file_set_contents(out + ".part", JSON.stringify(c)); GLib.rename(out + ".part", out);
  return out;
}
function isPiper(path) {
  try { const [ok, out, err] = GLib.spawn_sync(null, [path, "--help"], null, GLib.SpawnFlags.SEARCH_PATH, null); const t = new TextDecoder().decode(out) + new TextDecoder().decode(err); return ok && /--model/.test(t) && /output[-_]file/.test(t); } catch (e) { return false; }
}
function findPiper() {
  const env = GLib.getenv("TN_PIPER"); if (env && GLib.file_test(env, GLib.FileTest.IS_EXECUTABLE)) return env;
  const own = GLib.build_filenamev([DATA_DIR, "piper", "piper"]); if (GLib.file_test(own, GLib.FileTest.IS_EXECUTABLE) && isPiper(own)) return own;
  const onPath = GLib.find_program_in_path("piper"); if (onPath && isPiper(onPath)) return onPath;
  return null;
}
// The voices that list two-letter sounds learned "aɪ", "eɪ" and "oʊ" as one sound each. The old engine splits them,
// and then "time" sounds like "Tim". So it is asked first how it would say the line (that takes only a moment), and
// then gets these sounds, with a sign of its own for each of the two-letter ones. It gets one sentence at a time,
// each for a file of its own: a long line in one piece would need gigabytes of memory.
function soundConfig(model) {
  const out = GLib.build_filenamev([VOICE_DIR, GLib.path_get_basename(model) + ".sounds.json"]), c = JSON.parse(readText(model + ".json")), m = c.phoneme_id_map || {};
  const two = Object.keys(m).filter(k => [...k].length > 1); if (!two.length) return null;
  if (!GLib.file_test(out, GLib.FileTest.EXISTS)) {
    two.forEach((k, i) => { m[String.fromCharCode(0xE000 + i)] = m[k]; delete m[k]; }); c.phoneme_type = "text";
    GLib.mkdir_with_parents(VOICE_DIR, 0o755); GLib.file_set_contents(out + ".part", JSON.stringify(c)); GLib.rename(out + ".part", out);
  }
  return { file: out, two };
}
function joinWavs(files, out) {
  const parts = files.map(f => GLib.file_get_contents(f)[1]), n = parts.reduce((t, b) => t + b.length - 44, 0), all = new Uint8Array(44 + n), v = new DataView(all.buffer); let at = 44;
  all.set(parts[0].subarray(0, 44)); v.setUint32(4, 36 + n, true); v.setUint32(40, n, true); for (const b of parts) { all.set(b.subarray(44), at); at += b.length - 44; }
  GLib.file_set_contents(out, all);
}
function soundsOf(said, two) { const l = []; String(said || "").replace(/Converting \d+ phoneme\(s\) to ids: ([^\r\n]+)/g, (_, p) => { two.forEach((k, i) => { p = p.split(k).join(String.fromCharCode(0xE000 + i)); }); if (p.trim()) l.push(p.trim()); }); return l; }
async function runOldPiper(args, model, text) {
  const s = soundConfig(model), plain = ["--config", oldConfig(model)]; if (!s) return runPiper(args.concat(plain), text);
  const first = args.slice(), at = first.indexOf("--output_file") + 1, tmp = first[at] + ".first.wav"; first[at] = tmp; first[first.indexOf("--length_scale") + 1] = "0.05";
  const sounds = soundsOf(await runPiper(first.concat(plain, "--debug"), text).finally(() => GLib.unlink(tmp)), s.two); if (!sounds.length) return runPiper(args.concat(plain), text);
  const out = args[at], files = sounds.map((_, i) => out + "." + i + ".wav");
  try { await runPiper(args.concat("--config", s.file, "--json-input"), sounds.map((t, i) => JSON.stringify({ text: t, output_file: files[i] })).join("\n") + "\n"); joinWavs(files, out); } finally { files.forEach(f => GLib.unlink(f)); }
}
// Each Piper takes about 100 megabytes, so at most two run at once and at most four lines wait. The
// newest line goes first; older ones are dropped. Without this, lines skipped quickly piled up until
// the computer ran out of memory and the screen reader lost its speech.
const PIPER_MAX = 2, PIPER_WAIT = 4, piperJobs = [];
let piperRunning = 0;
function runPiper(args, text) { return new Promise((res, rej) => { piperJobs.push({ args, text, res, rej }); piperNext(); while (piperJobs.length > PIPER_WAIT) piperJobs.shift().rej(new Error("the line is not needed any more")); }); }
function piperNext() {
  while (piperRunning < PIPER_MAX && piperJobs.length) {
    const job = piperJobs.pop(); let proc;
    try { proc = Gio.Subprocess.new(job.args, Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE); } catch (e) { job.rej(e); continue; }
    piperRunning++;
    // One that never finishes is stopped after a minute, so it cannot hold its place forever.
    let timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => { timer = 0; proc.force_exit(); return false; });
    proc.communicate_utf8_async(job.text, null, (pr, r) => {
      if (timer) GLib.source_remove(timer);
      piperRunning--;
      try { const said = pr.communicate_utf8_finish(r)[2]; if (pr.get_successful()) job.res(said); else job.rej(new Error("piper failed")); } catch (e) { job.rej(e); }
      piperNext();
    });
  }
}
class Caster {
  constructor(win) { this.win = win; this.piper = SILENT ? null : findPiper(); this.pb = null; this.token = 0; this.cache = new Map(); this.n = 0; this.getting = null; this.paused = false; }
  usePiper() { return !!this.piper && this.win.S.newscaster && !SILENT; }
  model() { return GLib.build_filenamev([VOICE_DIR, this.win.S.voice + ".onnx"]); }
  voiceReady() {
    const m = this.model();
    if (GLib.file_test(m, GLib.FileTest.EXISTS) && GLib.file_test(m + ".json", GLib.FileTest.EXISTS)) return Promise.resolve(m);
    if (this.getting) return this.getting;
    const url = TN.voiceUrl(this.win.S.voice); if (!url) return Promise.reject(new Error("bad voice"));
    GLib.mkdir_with_parents(VOICE_DIR, 0o755);
    this.win.say("Downloading the newscaster voice, about 60 megabytes. This happens only once.", true, true);
    this.getting = download(url + ".json", m + ".json").then(() => download(url, m, pct => this.win.status("Downloading the newscaster voice: " + pct + " percent.")))
      .then(() => { this.getting = null; this.win.status("The newscaster voice is ready."); return m; }, e => { this.getting = null; throw e; });
    return this.getting;
  }
  synth(text) {
    if (this.cache.has(text)) return this.cache.get(text);
    const p = this.voiceReady().then(model => new Promise((res, rej) => {
      GLib.mkdir_with_parents(CACHE_DIR, 0o700);
      const out = GLib.build_filenamev([CACHE_DIR, "part-" + (this.n++ % 12) + ".wav"]);
      const keep = GLib.getenv("TN_KEEP_WAV");
      const rate = this.win.S.newsRate;
      try {
        const args = [this.piper, "--model", model, "--output_file", out, "--length_scale", String(Math.round(1000 / rate) / 1000), "--sentence_silence", "0.25"];
        const line = String(text).replace(/\s+/g, " ") + "\n";
        (isOldPiper(this.piper) ? runOldPiper(args, model, line) : runPiper(args, line)).then(() => {
          if (keep) { try { Gio.File.new_for_path(out).copy(Gio.File.new_for_path(GLib.build_filenamev([keep, "part-" + Date.now() + ".wav"])), Gio.FileCopyFlags.OVERWRITE, null, null); } catch (e) { /* only for tests */ } }
          res(out);
        }).catch(rej);
      } catch (e) { rej(e); }
    }));
    this.cache.set(text, p); p.catch(() => { if (this.cache.get(text) === p) this.cache.delete(text); });
    if (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value);   // the files are reused in turn
    return p;
  }
  prepare(text) { if (this.usePiper() && text) this.synth(text).catch(() => {}); }
  // Resolves true when it was said to the end, false when it was stopped.
  say(text) {
    const my = ++this.token; this.paused = false;
    const fallback = () => this.win.speaker.read(text, this.win.S.newsRate).then(() => my === this.token);
    if (!this.usePiper()) return fallback();
    return this.synth(text).then(path => new Promise(res => {
      if (my !== this.token) { res(false); return; }
      if (!Gst || Gst.ElementFactory.find("playbin") === null) { res(true); return; }
      // One player for the newscaster, used again for every part, so no files pile up.
      const pb = this.player(); pb.set_state(Gst.State.NULL); pb.set_property("uri", GLib.filename_to_uri(path, null));
      let done = false, lastPos = -1, still = 0, watch = 0;
      const finish = ok => { if (done) return; done = true; if (watch) GLib.source_remove(watch); pb.set_state(Gst.State.NULL); this.onMsg = null; if (this.pb === pb) this.pb = null; this.cache.delete(text); res(ok && my === this.token); };
      this.onMsg = msg => { if (msg.type === Gst.MessageType.EOS || msg.type === Gst.MessageType.ERROR) finish(true); };
      // A part that stops moving for 10 seconds (and is not paused) is over, so the show never waits forever.
      watch = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
        if (done) return false;
        if (this.paused) { still = 0; return true; }
        let pos = -1; try { const [ok, p] = pb.query_position(Gst.Format.TIME); if (ok) pos = p; } catch (e) { pos = -1; }
        if (pos === lastPos) { if (++still >= 10) { watch = 0; finish(true); return false; } } else { still = 0; lastPos = pos; }
        return true;
      });
      this.pb = pb; this.pbDone = () => finish(false);
      if (pb.set_state(Gst.State.PLAYING) === Gst.StateChangeReturn.FAILURE) finish(true);
    }), e => { if (TEST_AUDIO) log("newscaster fell back: " + e); this.cache.delete(text); return my === this.token ? fallback() : false; });
  }
  player() {
    if (this.reuse) return this.reuse;
    const pb = Gst.ElementFactory.make("playbin", null);
    if (TEST_AUDIO) { const sink = Gst.ElementFactory.make("fakesink", null); sink.set_property("sync", true); pb.set_property("audio-sink", sink); }
    const bus = pb.get_bus(); bus.add_signal_watch(); bus.connect("message", (_b, msg) => { if (this.onMsg) this.onMsg(msg); });
    return (this.reuse = pb);
  }
  stop() { this.token++; this.paused = false; if (this.pb) { const f = this.pbDone; this.pb = null; f(); } this.win.speaker.stop(); }
  pause() { if (this.pb) { this.pb.set_state(Gst.State.PAUSED); this.paused = true; return true; } return false; }
  resume() { if (this.pb && this.paused) { this.pb.set_state(Gst.State.PLAYING); this.paused = false; return true; } return false; }
  clear() { this.cache.clear(); }
}

// ---- The window ----------------------------------------------------------------------------------------------
class Win {
  constructor(app) {
    this.app = app;
    const saved = loadJson(SETTINGS); this.firstRun = !saved;
    this.S = TN.fixSettings(saved);
    if (this.S.speakMenus === null) this.S.speakMenus = !screenReaderRunning();
    this.lastShow = loadJson(SHOW_FILE);
    this.speaker = new Speaker(); this.sounds = new Sounds(this); this.caster = new Caster(this);
    this.parts = []; this.index = 0; this.state = "idle"; this.run = 0; this.extra = []; this.watchState = { flights: {} };
    this.win = new Gtk.ApplicationWindow({ application: app, title: NAME, default_width: 920, default_height: 760 });
    this.css = new Gtk.CssProvider();
    Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), this.css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    const outer = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    this.stack = new Gtk.Stack({ vexpand: true });
    this.statusLabel = new Gtk.Label({ label: "", wrap: true, xalign: 0, margin: 8, selectable: true, lines: 3, ellipsize: 3 /* END */ });
    this.statusLabel.get_style_context().add_class("status");
    outer.pack_start(this.stack, true, true, 0); outer.pack_start(this.statusLabel, false, false, 0);
    this.win.add(outer);
    this.win.connect("key-press-event", (_w, ev) => this.onKey(ev));
    this.win.connect("set-focus", (_w, widget) => this.onFocus(widget));
    this.win.connect("delete-event", () => { this.quit(); return false; });
    this.applyStyle();
    if (this.firstRun && !this.S.location) this.placePage(true); else this.homePage();
    this.win.show_all();
    this.restartWatch();
  }
  persist() { saveJson(SETTINGS, this.S); }
  status(text) { this.statusLabel.set_text(text); }
  say(text, urgent, evenDuringShow) {
    if (!text) return;
    this.status(text);
    if (this.S.speech && (evenDuringShow || this.state !== "playing")) this.speaker.say(text, urgent, this.S.rate);
  }
  name(widget, name, desc) {
    const acc = widget.get_accessible();
    if (acc) { if (name) Atk.Object.prototype.set_name.call(acc, name); if (desc) Atk.Object.prototype.set_description.call(acc, desc); }
    if (desc) widget.set_tooltip_text(desc);
    return widget;
  }
  // A button with a small picture for sighted people. Screen readers hear only its words.
  button(label, fn, desc, icon) {
    const b = new Gtk.Button();
    this.setButton(b, label, icon);
    b.connect("clicked", () => { this.sounds.play("click"); fn(); });
    return this.name(b, label.replace(/_(?!_)/g, "").replace(/__/g, "_"), desc);
  }
  setButton(b, label, icon) {
    const old = b.get_child(); if (old) b.remove(old);
    const main = b.get_style_context().has_class("main");
    const name = icon === undefined ? TNG.iconFor(label) : icon;
    const l = Gtk.Label.new_with_mnemonic(label); l.set_line_wrap(true); l.set_xalign(0); l.set_mnemonic_widget(b);
    b.tnLabel = label; b.tnIcon = icon;
    if (name) {
      const color = this.S.contrast ? (main ? "#000000" : "#ffde00") : (main ? "#ffffff" : "#1d4f91");
      const box = new Gtk.Box({ spacing: 10 });
      box.pack_start(svgImage(TNG.buttonIcon(name, color, 26)), false, false, 0); box.pack_start(l, true, true, 0);
      b.add(box);
    } else b.add(l);
    b.show_all();
  }
  mainButton(b) { b.get_style_context().add_class("main"); this.setButton(b, b.tnLabel, b.tnIcon); return b; }
  label(text, cls, focusable) {
    const l = new Gtk.Label({ label: text, wrap: true, xalign: 0, selectable: !!focusable, can_focus: !!focusable });
    if (cls) for (const c of cls.split(" ")) l.get_style_context().add_class(c);
    if (focusable) this.name(l, text);
    return l;
  }
  heading(text) { return this.label(text, "head"); }
  page(id, title, widgets, focus, back) {
    const old = this.stack.get_child_by_name(id); if (old) this.stack.remove(old);
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 8, margin: 18 });
    box.pack_start(this.label(title, "title"), false, false, 0);
    for (const w of widgets) if (w) box.pack_start(w, false, false, 0);
    const scroll = new Gtk.ScrolledWindow({ hscrollbar_policy: Gtk.PolicyType.NEVER }); scroll.add(box);
    this.stack.add_named(scroll, id); scroll.show_all(); this.stack.set_visible_child_name(id);
    for (const c of this.stack.get_children()) if (c !== scroll) this.stack.remove(c);
    this.pageId = id; this.back = back || null; this.win.set_title(title + " - " + NAME);
    if (focus) { this.quiet = true; focus.grab_focus(); this.quiet = false; }
  }
  onFocus(widget) {
    if (!widget || this.quiet || !this.S.speech || !this.S.speakMenus || this.state === "playing") return;
    const acc = widget.get_accessible(); let text = acc ? Atk.Object.prototype.get_name.call(acc) || "" : "";
    if (widget instanceof Gtk.CheckButton) text += widget.get_active() ? ", on" : ", off";
    if (widget instanceof Gtk.ComboBoxText) text += ", " + (widget.get_active_text() || "");
    if (widget instanceof Gtk.Entry && !text) text = "Text box";
    if (text) this.speaker.say(text, true, this.S.rate);
  }
  applyStyle() {
    const size = this.S.large ? 24 : 17;
    const colors = this.S.contrast
      ? "window, scrolledwindow, viewport, box, label { background: #000; color: #fff; } button, combobox button, entry { background: #000; color: #ffde00; border: 3px solid #ffde00; } button:focus, entry:focus { background: #ffde00; color: #000; } button label { background: transparent; color: inherit; } .card { border: 3px solid #fff; padding: 12px; }"
      : "window, viewport { background: #f3f6fb; color: #13233a; } button { background: #ffffff; border: 2px solid #1d4f91; border-radius: 12px; } button:focus { background: #e8f0ff; outline: 4px solid #c2410c; } .status { background: #dde7f7; } .card { background: #ffffff; border: 2px solid #1d4f91; border-radius: 16px; padding: 14px; } .sub { color: #46597a; } .main { background: #1d4f91; color: #fff; } .main label { color: #fff; }";
    const secs = Object.keys(TNG.SECTION_COLORS).map(k => `.sec-${k} { border-color: ${TNG.SECTION_COLORS[k]}; }`).join(" ");
    const extra = `.part { border-width: 4px; border-style: solid; border-radius: 16px; padding: 14px; } ${secs} .card.alerting, .part.alerting { background: ${this.S.contrast ? "#000" : "#fef2f2"}; border: 4px solid ${this.S.contrast ? "#ff4d4d" : "#b91c1c"}; } .temp { font-size: ${size * 2.4}px; font-weight: 800; } .day { border: 1px solid #94a3b8; border-radius: 10px; padding: 8px; } button.main { background: ${this.S.contrast ? "#ffde00" : "#1d4f91"}; } button.main label { color: ${this.S.contrast ? "#000" : "#fff"}; } button.main:focus { background: ${this.S.contrast ? "#fff" : "#123766"}; outline: 4px solid #c2410c; }`;
    this.css.load_from_data(`* { font-size: ${size}px; } .title { font-size: ${size + 10}px; font-weight: bold; } .head { font-size: ${size + 5}px; font-weight: bold; margin-top: 10px; } button { padding: 8px; } .now { font-size: ${size + 3}px; font-weight: bold; } ${colors} ${extra}`);
  }
  entry(labelText, value, secret) {
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 }), e = new Gtk.Entry({ visibility: !secret, text: value || "" }), l = Gtk.Label.new_with_mnemonic(labelText);
    l.set_xalign(0); l.set_line_wrap(true); l.set_mnemonic_widget(e); this.name(e, labelText.replace(/_/g, ""));
    box.pack_start(l, false, false, 0); box.pack_start(e, false, false, 0); return [box, e];
  }
  check(label, on, fn) {
    const c = Gtk.CheckButton.new_with_mnemonic(label); c.set_active(!!on); this.name(c, label.replace(/_/g, ""));
    c.get_child().set_line_wrap(true);
    c.connect("toggled", () => { this.sounds.play("click"); fn(c.get_active()); this.persist(); });
    return c;
  }
  choose(label, options, value, fn) {
    const box = new Gtk.Box({ spacing: 8 }), combo = new Gtk.ComboBoxText(), l = Gtk.Label.new_with_mnemonic(label);
    for (const [id, text] of options) combo.append(String(id), text);
    if (!combo.set_active_id(String(value))) combo.set_active(0);
    l.set_mnemonic_widget(combo); this.name(combo, label.replace(/_/g, "").replace(/:$/, ""));
    combo.connect("changed", () => { fn(combo.get_active_id()); this.persist(); });
    box.pack_start(l, false, false, 0); box.pack_start(combo, false, false, 0); return box;
  }
  weatherCard(w, big) {
    const card = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 8 }); card.get_style_context().add_class("card");
    const now = new Gtk.Box({ spacing: 14 });
    now.pack_start(svgImage(TNG.weatherIcon(w.code, big ? 120 : 72)), false, false, 0);
    const words = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    if (w.temp !== null) words.pack_start(this.label(w.temp + w.unit, "temp", true), false, false, 0);
    words.pack_start(this.label(w.now, "", true), false, false, 0);
    now.pack_start(words, true, true, 0); card.pack_start(now, false, false, 0);
    const days = new Gtk.Box({ spacing: 8, homogeneous: true });
    for (const d of w.days) {
      const b = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2 }); b.get_style_context().add_class("day");
      const icon = svgImage(TNG.weatherIcon(d.code, big ? 64 : 44)); icon.set_halign(Gtk.Align.CENTER); b.pack_start(icon, false, false, 0);
      b.pack_start(this.label(d.name + ": " + d.hi + "° / " + d.lo + "°", "", true), false, false, 0);
      b.pack_start(this.label(d.words + (typeof d.rain === "number" && d.rain >= 10 ? ", " + d.rain + "% rain" : ""), "sub", true), false, false, 0);
      days.pack_start(b, true, true, 0);
    }
    card.pack_start(days, false, false, 0);
    return card;
  }
  weatherNow() {
    const S = this.S; if (!S.location || !S.weather) return Promise.resolve(null);
    if (this.wcache && Date.now() - this.wcache.time < 20 * 60000 && this.wcache.place === S.location.name) return Promise.resolve(this.wcache.w);
    return net.get(TN.weatherUrl(S), { "User-Agent": TN.AGENT }).then(b => { const w = TN.weatherText(b, S); this.wcache = { time: Date.now(), place: S.location.name, w }; return w; }, () => null);
  }
  // ---- Home
  homePage(note) {
    this.stopShow();
    const S = this.S, where = S.location ? TN.placeName(S.location) : "No place chosen yet";
    const by = S.ai ? (S.aiKey ? "Claude writes your show. This month: " + TN.money(TN.aiSpentThisMonth(S)) + " of your " + TN.money(S.aiLimit) + " limit." : "Claude is on, but there is no API key yet.") : "Free show: headlines and short summaries.";
    const play = this.mainButton(this.button("_1. Play today's show", () => this.showPage(false), "Key 1 or Enter"));
    const fresh = this.lastShow && Date.now() - this.lastShow.time < 18 * 3600 * 1000 ? this.button("Make a _fresh show now", () => this.showPage(true)) : null;
    const banner = new Gtk.Box({ spacing: 14 }), btext = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    banner.pack_start(svgImage(TNG.logo(72)), false, false, 0);
    btext.pack_start(this.label(TN.dateText() + ". " + where + ".", "sub"), false, false, 0); btext.pack_start(this.label(by, "sub"), false, false, 0);
    banner.pack_start(btext, true, true, 0);
    const wbox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    this.page("home", NAME, [banner, wbox, play, fresh,
      this.button("_2. Weather and alerts", () => this.weatherPage(), "Key 2"), this.button("_3. Flights and airports", () => this.flightsPage(), "Key 3"),
      this.button("_4. News sources and sections", () => this.sourcesPage(), "Key 4"), this.button("_5. Settings", () => this.settingsPage(), "Key 5"),
      this.button("_Help", () => this.helpPage(), "F1"), this.button("_Quit", () => this.quit())], play);
    this.weatherNow().then(w => { if (w && this.pageId === "home" && wbox.get_parent()) { wbox.pack_start(this.weatherCard(w, false), false, false, 0); wbox.show_all(); this.homeWeather = w; } });
    this.say((note ? note + " " : "") + NAME + ". " + TN.dateText() + ". Press Enter to play today's show. 2 weather, 3 flights, 4 news sources, 5 settings, F1 help.", true);
  }
  // ---- Place
  placePage(first) {
    const [box, e] = this.entry("Your _town or city, or a United States zip code. You can add the state or country after a comma:", "");
    const results = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6 });
    const find = this.mainButton(this.button("_Find my place", () => this.findPlace(e.get_text().trim(), results, e)));
    e.connect("activate", () => find.clicked());
    this.page("place", first ? "Welcome to Talking News" : "Change my place", [
      this.label(first ? "Talking News reads you the news every day, with your local news, weather and weather alerts. First, where do you live?" : "Your place now: " + (this.S.location ? TN.placeName(this.S.location) : "none") + "."),
      box, find, results, this.button(first ? "_Skip: no local news or weather" : "_Back", () => { this.firstRun = false; this.persist(); this.homePage(); })
    ], e, () => this.homePage());
    this.say(first ? "Welcome to Talking News. Where do you live? Type your town or city, or a zip code, then press Enter." : "Type your new town or zip code, then press Enter.", true);
  }
  findPlace(text, results, e) {
    if (!text) { this.say("Type your town or zip code first.", true); e.grab_focus(); return Promise.resolve(); }
    this.say("Looking for " + text + ".", true);
    const q = TN.placeUrl(text);
    return net.get(q.url, {}).then(body => {
      const list = TN.parsePlaces(text, body);
      for (const c of results.get_children()) results.remove(c);
      if (!list.length) { this.sounds.play("error"); this.say("I could not find " + text + ". Try another spelling, or add the state or country after a comma.", true); return; }
      results.pack_start(this.heading("Which one is yours?"), false, false, 0);
      const btns = list.map((p, i) => this.button((i + 1) + ". " + TN.placeName(p).replace(/_/g, "__"), () => { this.S.location = p; this.firstRun = false; this.persist(); this.sounds.play("ready"); this.homePage("Your place is " + TN.placeName(p) + "."); }, null, "pin"));
      for (const b of btns) results.pack_start(b, false, false, 0);
      results.show_all(); this.quiet = true; btns[0].grab_focus(); this.quiet = false;
      this.say("I found " + list.length + (list.length === 1 ? " place" : " places") + ". The first is " + TN.placeName(list[0]) + ". Choose yours.", true);
      this.placeButtons = btns;
    }, () => { this.sounds.play("error"); this.say("I could not look it up. Check the internet connection and try again.", true); });
  }
  // ---- The show
  showPage(fresh) {
    if (this.making) return Promise.resolve();
    const reuse = !fresh && this.lastShow && Date.now() - this.lastShow.time < 2 * 3600 * 1000 && this.lastShow.parts && this.lastShow.parts.length;
    if (reuse) { this.playerPage(); return Promise.resolve(); }
    this.making = true;
    const cancel = this.button("_Cancel", () => { this.making = false; this.homePage(); });
    this.page("making", "Making today's show", [this.label("Getting the news, weather and alerts. This takes a few seconds."), cancel], cancel, () => { this.making = false; this.homePage(); });
    this.say("Getting today's news. This takes a few seconds.", true);
    return TN.makeShow(this.S, net, t => this.status(t)).then(show => {
      this.persist();
      if (!this.making) return;
      this.making = false;
      this.lastShow = { time: Date.now(), by: show.by, parts: show.parts, note: show.note || "" };
      saveJson(SHOW_FILE, this.lastShow);
      this.playerPage();
    }, e => { this.making = false; this.sounds.play("error"); this.homePage("Something went wrong while making the show."); log(e); });
  }
  playerPage() {
    const show = this.lastShow; this.parts = show.parts; this.index = 0;
    this.partPlace = this.label("", "sub", true); this.partTitle = this.label("", "now", true); this.partText = this.label("", "", true);
    const card = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6 }); card.get_style_context().add_class("part"); this.partCard = card;
    const head = new Gtk.Box({ spacing: 12 }); this.partTile = svgImage(TNG.tile("intro")); head.pack_start(this.partTile, false, false, 0); head.pack_start(this.partPlace, true, true, 0);
    this.partBar = svgImage(TNG.progressBar(0, 1, 520)); this.partPic = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    for (const w of [head, this.partBar, this.partTitle, this.partPic, this.partText]) card.pack_start(w, false, false, 0);
    this.pauseBtn = this.mainButton(this.button("Pause (Space)", () => this.toggle(), "Space"));
    this.openBtn = this.button("_Open the story in my web browser (O)", () => this.openStory(), "Key O");
    const row = new Gtk.FlowBox({ selection_mode: Gtk.SelectionMode.NONE, max_children_per_line: 3, min_children_per_line: 2, homogeneous: true });
    for (const b of [this.button("_Previous (P)", () => this.prev(), "P or Left arrow"), this.button("_Next (N)", () => this.next(), "N or Right arrow"), this.button("_Read again (R)", () => this.again(), "Key R"),
      this.button("_Copy (C)", () => this.copyPart(), "Key C"), this.button("_Stop (S)", () => this.homePage("Show stopped."), "Key S or Escape")]) row.add(b);
    const rowOf = (p, b) => { const r = new Gtk.Box({ spacing: 8 }); r.pack_start(svgImage(TNG.partTile(p, 30)), false, false, 0); r.pack_start(b, true, true, 0); return r; };
    this.partButtons = this.parts.map((p, i) => this.button((i + 1) + ". " + ((p.section && (!this.parts[i - 1] || this.parts[i - 1].section !== p.section)) ? TN.sectionName(p.section) + ": " : "") + p.title.replace(/_/g, "__"), () => this.startAt(i), null, ""));
    this.page("show", "Today's show", [show.note ? this.label(show.note, "sub", true) : null, card, this.pauseBtn, this.openBtn, row,
      this.button("Make a _fresh show", () => { this.stopShow(); this.showPage(true); }), this.heading("All parts of the show")].concat(this.partButtons.map((b, i) => rowOf(this.parts[i], b))), this.pauseBtn, () => this.homePage("Show stopped."));
    this.status((show.by === "claude" ? "Written by Claude. " : "") + "Space pauses, N next, P previous, S stop.");
    this.startAt(0);
  }
  render() {
    if (this.pageId !== "show") return;
    const p = this.parts[this.index]; if (!p) return;
    const place = "Part " + (this.index + 1) + " of " + this.parts.length + (p.section ? ", " + TN.sectionName(p.section) : "");
    this.partPlace.set_text(place); this.name(this.partPlace, place);
    this.partTitle.set_text(p.title); this.name(this.partTitle, p.title);
    this.partText.set_text(p.text); this.name(this.partText, p.text);
    const want = this.state === "paused" ? "Play (Space)" : "Pause (Space)";
    if (this.pauseBtn.tnLabel !== want) { this.setButton(this.pauseBtn, want); this.name(this.pauseBtn, this.state === "paused" ? "Play" : "Pause"); }
    this.openBtn.set_sensitive(!!p.link);
    this.showPictures(p);
  }
  showPictures(p) {
    const swap = (old, svgText) => { const img = svgImage(svgText); const parent = old.get_parent(); if (!parent) return old; const pos = parent.get_children().indexOf(old); parent.remove(old); parent.pack_start(img, false, false, 0); parent.reorder_child(img, pos); img.show(); return img; };
    this.partTile = swap(this.partTile, TNG.partTile(p, 48));
    this.partBar = swap(this.partBar, TNG.progressBar(this.index + 1, this.parts.length, 520));
    const ctx = this.partCard.get_style_context();
    for (const c of ctx.list_classes()) if (/^sec-/.test(c) || c === "alerting") ctx.remove_class(c);
    if (p.section) ctx.add_class("sec-" + p.section);
    if (p.kind === "alert" && !/no weather alerts/.test(p.text)) ctx.add_class("alerting");
    for (const c of this.partPic.get_children()) this.partPic.remove(c);
    if (p.kind === "weather" && typeof p.code === "number") {
      const r = new Gtk.Box({ spacing: 14 }); r.pack_start(svgImage(TNG.weatherIcon(p.code, 110)), false, false, 0);
      if (typeof p.temp === "number") r.pack_start(this.label(p.temp + (p.unit || ""), "temp"), false, false, 0);
      this.partPic.pack_start(r, false, false, 0);
    } else if (p.kind === "flight" && (p.from || p.to)) this.partPic.pack_start(svgImage(TNG.flightPicture(p.from, p.to, p.progress, 520)), false, false, 0);
    this.partPic.show_all();
    if (p.image) {
      const want = p.image, at = this.index;
      photoBytes(want).then(bytes => {
        if (!bytes || this.pageId !== "show" || this.index !== at) return;
        let pb = null; try { pb = pixbufFrom(bytes, null, 560, 340); } catch (e) { pb = null; }
        if (!pb) return;
        for (const c of this.partPic.get_children()) this.partPic.remove(c);
        this.partPic.pack_start(quietImage(pb), false, false, 0); this.partPic.show_all();
      });
    }
  }
  soundFor(i) {
    const p = this.parts[i], q = this.parts[i - 1]; if (!p) return;
    if (p.kind === "intro") this.sounds.play("intro");
    else if (p.kind === "alert" && !/no weather alerts/.test(p.text)) this.sounds.play("alert");
    else if (p.kind === "flight" || p.kind === "airport") this.sounds.play("flight");
    else if (p.kind === "outro") this.sounds.play("done");
    else if (p.kind === "story" && (!q || q.section !== p.section)) this.sounds.play("section");
  }
  wait(ms) { return new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, SILENT ? 1 : ms, () => { r(); return false; })); }
  async go(i) {
    const my = ++this.run; this.index = i; this.state = "playing"; this.render();
    while (my === this.run && this.index < this.parts.length) {
      if (this.extra.length) { const t = this.extra.shift(); this.sounds.play("alert"); this.status(t); await this.caster.say(t); if (my !== this.run) return; continue; }
      const p = this.parts[this.index];
      this.soundFor(this.index);
      if (this.parts[this.index + 1]) this.caster.prepare(this.parts[this.index + 1].text);
      if (p.kind === "intro" || p.kind === "outro") await this.wait(900);
      else if (p.kind === "story" && (!this.parts[this.index - 1] || this.parts[this.index - 1].section !== p.section)) await this.wait(600);
      if (my !== this.run) return;
      const done = await this.caster.say(p.text);
      if (my !== this.run || !done) return;
      if (this.index + 1 >= this.parts.length) break;
      this.index++; this.render(); await this.wait(350);
    }
    if (my === this.run) { this.state = "idle"; this.render(); this.finished = true; }
  }
  startAt(i) { this.caster.stop(); this.go(Math.max(0, Math.min(this.parts.length - 1, i))); }
  toggle() {
    if (this.state === "playing") { this.state = "paused"; if (!this.caster.pause()) { this.run++; this.caster.stop(); } this.render(); this.status("Paused. Press Space to go on."); }
    else if (this.state === "paused") { this.state = "playing"; this.render(); if (!this.caster.resume()) this.go(this.index); }
    else this.go(this.index >= this.parts.length - 1 ? 0 : this.index);
  }
  next() { if (this.index < this.parts.length - 1) this.startAt(this.index + 1); else this.say("That was the last part.", true, true); }
  prev() { this.startAt(this.index > 0 ? this.index - 1 : 0); }
  again() { this.startAt(this.index); }
  stopShow() { this.run++; this.state = "idle"; this.caster.stop(); }
  openStory() {
    const p = this.parts[this.index];
    if (!p || !p.link || !TN.isSafeLink(p.link)) { this.say("This part has no story to open.", true, true); return; }
    this.status("Opening the story in your web browser.");
    if (SILENT) return;
    try { Gtk.show_uri_on_window(this.win, p.link, Gdk.CURRENT_TIME); } catch (e) { this.say("Could not open the web browser.", true, true); }
  }
  copyPart() {
    const p = this.parts[this.index]; if (!p) return;
    Gtk.Clipboard.get(Gdk.atom_intern("CLIPBOARD", false)).set_text(p.text + (p.link ? "\n" + p.link : ""), -1);
    this.status("Copied.");
  }
  // ---- Weather
  weatherPage() {
    if (!this.S.location) { this.placePage(false); this.say("Choose your place first, so I know your weather.", true); return Promise.resolve(); }
    this.page("weather", "Weather and alerts", [this.label("Getting the weather for " + TN.placeName(this.S.location) + ".")], null, () => this.homePage());
    this.say("Getting the weather.", true);
    let w = null, alerts = null; const S = this.S;
    return Promise.all([
      net.get(TN.weatherUrl(S), { "User-Agent": TN.AGENT }).then(b => { w = TN.weatherText(b, S); }, () => {}),
      TN.alertsSupported(S.location) ? net.get(TN.alertsUrl(S.location), { "User-Agent": TN.AGENT }).then(b => { alerts = TN.parseAlerts(b, S.location); }, () => {}) : Promise.resolve()
    ]).then(() => {
      if (this.pageId !== "weather") return;
      const alertText = !TN.alertsSupported(S.location) ? "Weather alerts are not available for your country yet." : alerts ? TN.alertsSpeech(alerts) : "The weather alerts did not answer.";
      const full = (w ? w.speech : "The weather did not answer. Try again in a moment.") + " " + alertText;
      this.weatherSpeech = full;
      const pictureCard = w ? this.weatherCard(w, true) : null;
      const card = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6 }); card.get_style_context().add_class("card");
      (w ? w.lines : ["The weather did not answer."]).forEach((l, i) => card.pack_start(this.label(l, i === 0 ? "now" : "", true), false, false, 0));
      const alertWidgets = alerts && alerts.length ? alerts.map(a => { const c = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 }); c.get_style_context().add_class("card"); c.get_style_context().add_class("alerting"); c.pack_start(svgImage(TNG.tile("alert", "#b91c1c", 48)), false, false, 0);
        c.pack_start(this.label(a.event + (a.until ? ", until " + a.until : ""), "now", true), false, false, 0); c.pack_start(this.label(a.text, "", true), false, false, 0); if (a.advice) c.pack_start(this.label(a.advice, "", true), false, false, 0); return c; }) : [this.label(alertText, "", true)];
      const read = this.button("_Read it again (R)", () => this.say(full, true), "Key R");
      this.page("weather", "Weather for " + S.location.name, [pictureCard, card, this.heading("Weather alerts")].concat(alertWidgets, [read, this.button("_Change my place", () => this.placePage(false)), this.button("_Back", () => this.homePage())]), read, () => this.homePage());
      if (alerts && alerts.length) this.sounds.play("alert");
      this.say(full, true);
    });
  }
  // ---- Flights and airports
  flightsPage(note) {
    const S = this.S;
    const [box, e] = this.entry("_Flight number, like Delta 1234 or UA 99:", "");
    const result = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6 }); this.flightResult = result;
    const look = this.mainButton(this.button("_Look it up", () => this.lookUp(e, result)));
    e.connect("activate", () => look.clicked());
    const followed = [];
    for (const f of S.flights) {
      followed.push(this.button("Check " + f.label + (f.name ? ", " + f.name : ""), () => { this.say("Checking " + f.label + ".", true); TN.checkFlight(f, S, net).then(st => { this.sounds.play("flight"); this.say(st.text, true); }); }));
      followed.push(this.button("Stop following " + f.label, () => { S.flights = S.flights.filter(x => x.code !== f.code); this.persist(); this.flightsPage(f.label + " removed."); }));
    }
    const [abox, a] = this.entry("_Airport code, like ATL or SFO (United States airports):", "");
    const addA = this.button("_Add this airport", () => {
      const code = a.get_text().trim().toUpperCase().replace(/^K(?=[A-Z]{3}$)/, "");
      if (!/^[A-Z0-9]{3}$/.test(code)) { this.sounds.play("error"); this.say("Type the 3 letter airport code, like ATL.", true); a.grab_focus(); return; }
      if (S.airports.indexOf(code) < 0) S.airports.push(code); this.persist(); this.flightsPage(code + " added. Its delays are in your show.");
    });
    a.connect("activate", () => addA.clicked());
    const airports = S.airports.map(c => this.button("Remove " + c, () => { S.airports = S.airports.filter(x => x !== c); this.persist(); this.flightsPage(c + " removed."); }));
    this.page("flights", "Flights and airports", [
      this.label("Look up any flight, or follow it to hear when it takes off and lands, and when it is about to land. Followed flights and airports are in your daily show."),
      box, look, result, this.heading("Flights I follow")].concat(followed.length ? followed : [this.label("None yet.")], [this.heading("My airports")], airports.length ? airports : [this.label("None yet.")],
      [abox, addA, this.button("Airport _delays across the United States now", () => this.allDelays()), this.button("_Back", () => this.homePage())]), e, () => this.homePage());
    this.say((note ? note + " " : "") + "Flights and airports. Type a flight number and press Enter.", true);
  }
  lookUp(e, result) {
    const f = TN.parseFlight(e.get_text());
    if (!f) { this.sounds.play("error"); this.say("I did not understand that flight number. Type the airline and number, like Delta 1234.", true); e.grab_focus(); return Promise.resolve(); }
    this.say("Looking up " + f.label + ".", true);
    return TN.checkFlight(f, this.S, net).then(st => {
      for (const c of result.get_children()) result.remove(c);
      if (st.fromCode || st.toCode) result.pack_start(svgImage(TNG.flightPicture(st.fromCode, st.toCode, st.progress, 520)), false, false, 0);
      result.pack_start(this.label(st.text, "now", true), false, false, 0);
      const following = this.S.flights.some(x => x.code === f.code);
      result.pack_start(this.button(following ? "Stop following this flight" : "Follow this flight: tell me when it takes off and lands", () => this.toggleFollow(f, st)), false, false, 0);
      result.show_all(); this.sounds.play("flight"); this.say(st.text, true);
      this.lastFlight = st;
    });
  }
  toggleFollow(f, st) {
    const S = this.S;
    if (S.flights.some(x => x.code === f.code)) { S.flights = S.flights.filter(x => x.code !== f.code); this.persist(); this.flightsPage("You stopped following " + f.label + "."); return; }
    S.flights.push({ code: f.code, label: f.label, name: st.name || "" }); this.persist(); this.watchState.flights[f.code] = st;
    this.flightsPage("You are following " + (st.name || f.label) + ". While the app is open, I will tell you when it takes off and lands.");
  }
  allDelays() {
    this.say("Getting airport delays.", true);
    return net.get(TN.FAA_URL, { "User-Agent": TN.AGENT }).then(x => {
      const faa = TN.parseFaa(x), codes = Object.keys(faa).sort();
      this.sounds.play("flight"); this.say(codes.length ? codes.length + " airports have delays. " + codes.map(c => TN.airportSpeech(c, faa)).join(" ") : "No United States airports have delays right now.", true);
    }, () => { this.sounds.play("error"); this.say("The FAA did not answer. Try again in a moment.", true); });
  }
  // ---- Sources and sections
  sourcesPage(note) {
    const S = this.S;
    const [nb, n] = this.entry("_Name of the news source:", ""), [ub, u] = this.entry("Its _website, like statesman.com, or its news feed address:", "");
    const add = this.button("_Add this source", () => {
      const name = n.get_text().trim(), where = u.get_text().trim();
      if (!name || !where) { this.sounds.play("error"); this.say("Type the name and the website first.", true); (name ? u : n).grab_focus(); return; }
      const c = { name: name.slice(0, 60) };
      if (/^https?:\/\//i.test(where) && /(rss|feed|atom|xml)/i.test(where)) c.url = where; else c.site = where.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "").toLowerCase();
      if (c.site !== undefined && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(c.site)) { this.sounds.play("error"); this.say("That does not look like a website. Type it like statesman.com.", true); u.grab_focus(); return; }
      S.custom.push(c); S.sections.mine = true; this.persist(); this.sourcesPage(name + " added. Its stories are in From my sources.");
    });
    const first = this.check(TN.SECTIONS[0].name, S.sections[TN.SECTIONS[0].id], v => { S.sections[TN.SECTIONS[0].id] = v; });
    this.page("sources", "News sources and sections", [this.label("Choose what is in your daily show, and where the news comes from. Changes are saved by themselves."), this.heading("Sections in my show"), first]
      .concat(TN.SECTIONS.slice(1).map(s => this.check(s.name, S.sections[s.id], v => { S.sections[s.id] = v; })),
        [this.choose("_Stories in each section:", [1, 2, 3, 4, 5, 6, 8, 10].map(x => [x, String(x)]), S.perSection, v => { S.perSection = +v; }),
          this.check("Read a short _summary with each story, when there is one", S.summaries, v => { S.summaries = v; }),
          this.heading("News sources"), this.label("Google News brings stories from thousands of newspapers, TV and radio stations, local ones too. The others add their own stories.")],
        TN.SOURCES.map(s => this.check(s.name.replace(/_/g, "__"), S.sources[s.id], v => { S.sources[s.id] = v; if (v && s.site) S.sections.mine = true; })),
        [this.heading("My own sources")], S.custom.length ? S.custom.map((c, i) => this.button("Remove " + c.name.replace(/_/g, "__"), () => { S.custom.splice(i, 1); this.persist(); this.sourcesPage(c.name + " removed."); })) : [this.label("None yet. Add any news website below.")],
        [nb, ub, add, this.button("_Back", () => this.homePage())]), first, () => this.homePage());
    this.say((note ? note + " " : "") + "News sources and sections. Turn sections and sources on or off.", true);
  }
  // ---- Settings
  settingsPage(note) {
    const S = this.S, spent = TN.aiSpentThisMonth(S);
    const [kb, key] = this.entry("Claude _API key (from console.anthropic.com):", S.aiKey, true);
    key.connect("changed", () => { S.aiKey = key.get_text().trim(); this.persist(); });
    const first = this.button("Change my _place", () => this.placePage(false));
    const piperNote = this.caster.piper ? null : this.label("The natural newscaster voice (Piper) is not installed, so your computer's voice reads the show. Run the Linux installer again to add it.", "sub", true);
    this.page("settings", "Settings", [
      this.heading("Place"), this.label(S.location ? TN.placeName(S.location) : "No place chosen.", "", true), first,
      this.heading("Newscaster"), piperNote,
      this.check("Use the _natural newscaster voice (Piper). Off: your computer's voice reads the show.", S.newscaster, v => { S.newscaster = v; }),
      this.choose("Newscaster _voice:", TN.VOICES.map(v => [v.id, v.name]), S.voice, v => { S.voice = v; this.caster.clear(); this.sample(); }),
      this.choose("News reading _speed:", [[0.8, "Slow"], [0.9, "A little slow"], [1, "Normal"], [1.15, "A little fast"], [1.3, "Fast"], [1.5, "Very fast"]], S.newsRate, v => { S.newsRate = +v; this.caster.clear(); }),
      this.button("_Hear the newscaster", () => this.sample()),
      this.heading("Weather and alerts"),
      this.check("_Weather in my show", S.weather, v => { S.weather = v; }),
      this.check("Weather _alerts in my show", S.alerts, v => { S.alerts = v; }),
      this.check("Read new weather alerts and flight news aloud while the app is _open", S.alertsAnyTime, v => { S.alertsAnyTime = v; this.restartWatch(); }),
      this.choose("Check for new alerts _every:", [[5, "5 minutes"], [10, "10 minutes"], [15, "15 minutes"], [30, "30 minutes"], [60, "hour"]], S.checkMinutes, v => { S.checkMinutes = +v; this.restartWatch(); }),
      this.choose("_Units:", [["auto", "Automatic, by my country"], ["us", "Fahrenheit and miles"], ["metric", "Celsius and kilometers"]], S.units, v => { S.units = v; }),
      this.heading("Claude AI (paid, optional)"),
      this.label("When this is on, Claude, an AI from Anthropic, writes your show like a real newscaster, from the same news. It uses your own Claude API key and usually costs a few cents a show. Off means the free show.", "", true),
      this.check("Write the show with _Claude AI", S.ai, v => { S.ai = v; if (v && !S.aiKey) this.say("Now paste your Claude API key below.", true); }),
      kb,
      this.choose("Monthly spending _limit:", [[0.5, "50 cents"], [1, "1 dollar"], [2, "2 dollars"], [3, "3 dollars"], [5, "5 dollars"], [10, "10 dollars"], [20, "20 dollars"]], S.aiLimit, v => { S.aiLimit = +v; }),
      this.label("Spent this month, as counted by this app: " + TN.money(spent) + ". When the limit is reached, you get the free show until next month.", "", true),
      this.heading("App voice, sounds and looks"),
      this.check("App voice: read _messages aloud (turn off if your screen reader reads them)", S.speech, v => { S.speech = v; if (!v) this.speaker.stop(); }),
      this.check("Read _buttons aloud as I move", S.speakMenus, v => { S.speakMenus = v; }),
      this.choose("App voice spee_d:", [[0.8, "Slow"], [1, "Normal"], [1.3, "Fast"], [1.6, "Very fast"]], S.rate, v => { S.rate = +v; }),
      this.check("Sound _effects", S.sounds, v => { S.sounds = v; }),
      this.choose("Sound v_olume:", [[30, "Quiet"], [60, "Medium"], [80, "Loud"], [100, "Loudest"]], S.volume, v => { S.volume = +v; this.sounds.play("ready"); }),
      this.check("_Large text", S.large, v => { S.large = v; this.applyStyle(); }),
      this.check("_High contrast", S.contrast, v => { S.contrast = v; this.applyStyle(); }),
      this.button("_Back", () => this.homePage())
    ], first, () => this.homePage());
    this.say((note ? note + " " : "") + "Settings. Changes are saved by themselves. Press Escape to go back.", true);
  }
  sample() {
    if (this.sampling) return Promise.resolve(); this.sampling = true;
    return this.caster.say("Good morning. This is " + NAME + ". Here is the news for " + TN.dateText() + ".").then(() => { this.sampling = false; }, () => { this.sampling = false; this.say("The newscaster voice could not start.", true); });
  }
  helpPage() {
    const back = this.button("_Back", () => this.homePage());
    const guide = "Sounds: " + Object.keys(TNS.GUIDE).map(k => TNS.GUIDE[k]).join("; ") + ".";
    this.page("help", "Help", TN.HELP_TEXT.split("\n\n").map(t => this.label(t, "", true)).concat([this.label(guide, "", true), back]), back, () => this.homePage());
    this.say("Help. Press Shift Tab to read it, or Escape to go back. " + TN.HELP_TEXT.split("\n\n").slice(1, 3).join(" "), true);
  }
  // ---- Watching for new alerts and flight news while the app is open
  restartWatch() {
    if (this.watchTimer) GLib.source_remove(this.watchTimer); this.watchTimer = 0;
    if (this.firstCheck) GLib.source_remove(this.firstCheck); this.firstCheck = 0;
    if (!this.S.alertsAnyTime) return;
    const check = () => {
      TN.checkAlerts(this.S, net, this.watchState).then(said => {
        this.persist();
        for (const t of said) {
          if (this.state === "playing") this.extra.push(t);
          else { this.sounds.play(/^Flight/.test(t) ? "flight" : "alert"); this.say(t, true); }
          if (!this.win.is_active && !SILENT) { const n = new Gio.Notification(); n.set_title(NAME); n.set_body(t.slice(0, 250)); this.app.send_notification(null, n); }
        }
      }, () => {});
    };
    this.firstCheck = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => { this.firstCheck = 0; check(); return false; });
    this.watchTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this.S.checkMinutes * 60, () => { check(); return true; });
  }
  // ---- Keys
  onKey(ev) {
    const name = Gdk.keyval_name(ev.get_keyval()[1]) || "", S = this.S;
    if (name === "F1") { if (this.pageId !== "help") this.helpPage(); return true; }
    if (name === "F2") { S.speech = !S.speech; this.persist(); if (!S.speech) this.speaker.stop(); this.speaker.say(S.speech ? "App voice on." : "App voice off.", true, S.rate); this.status(S.speech ? "App voice on." : "App voice off."); return true; }
    if (name === "F3") { S.sounds = !S.sounds; this.persist(); this.say(S.sounds ? "Sounds on." : "Sounds off.", true); return true; }
    if (name === "Escape") { if (this.back) { this.speaker.stop(); this.back(); } return true; }
    if (this.win.get_focus() instanceof Gtk.Entry) return false;
    if (ev.get_state()[1] & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.MOD1_MASK)) return false;
    const k = name.length === 1 ? name.toLowerCase() : name.replace(/^KP_/, "");
    if (this.pageId === "home") {
      const map = { "1": () => this.showPage(false), "2": () => this.weatherPage(), "3": () => this.flightsPage(), "4": () => this.sourcesPage(), "5": () => this.settingsPage() };
      if (map[k]) { this.sounds.play("click"); map[k](); return true; }
    } else if (this.pageId === "show") {
      const map = { space: () => this.toggle(), n: () => this.next(), Right: () => this.next(), p: () => this.prev(), Left: () => this.prev(), r: () => this.again(), o: () => this.openStory(), c: () => this.copyPart(), s: () => this.homePage("Show stopped.") };
      if (map[k]) { map[k](); return true; }
    } else if (this.pageId === "weather" && k === "r" && this.weatherSpeech) { this.say(this.weatherSpeech, true); return true; }
    return false;
  }
  quit() {
    if (this.watchTimer) GLib.source_remove(this.watchTimer); this.watchTimer = 0;
    if (this.firstCheck) GLib.source_remove(this.firstCheck); this.firstCheck = 0;
    this.stopShow(); this.sounds.stopAll(); this.speaker.close(); this.persist(); this.win.destroy();
  }
}

// A check for tests: open every page with the saved answers, make and play the show, then quit.
async function selfTest(w) {
  const must = (ok, what) => { if (!ok) throw new Error(what); };
  const shots = GLib.getenv("TN_SHOTS");
  const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return false; }));
  const shot = async name => {
    if (!shots) return; await pause(400);
    while (Gtk.events_pending()) Gtk.main_iteration();
    const gw = w.win.get_window(), pb = Gdk.pixbuf_get_from_window(gw, 0, 0, gw.get_width(), gw.get_height());
    if (pb) pb.savev(GLib.build_filenamev([shots, name + ".png"]), "png", [], []);
  };
  w.S.alertsAnyTime = false; w.restartWatch();
  w.placePage(true);
  const box = new Gtk.Box(); await w.findPlace("Austin, TX", box, new Gtk.Entry());
  must(w.placeButtons && w.placeButtons.length > 0, "no places found"); w.placeButtons[0].clicked();
  must(w.S.location && w.S.location.admin1 === "Texas", "place not saved");
  w.S.flights = [{ code: "DL1354", label: "DL 1354" }]; w.S.airports = ["SFO"];
  w.homePage(); for (let i = 0; i < 100 && !w.homeWeather; i++) await pause(100); must(w.homeWeather && (FAKE_NET ? w.homeWeather.temp === 56 : typeof w.homeWeather.temp === "number"), "home weather card"); await shot("1-home");
  const realNow = Date.now; Date.now = () => Date.parse("2026-12-27T17:00:00Z");
  try { await w.showPage(true); } finally { Date.now = realNow; }
  must(w.pageId === "show" && w.parts.length > 8, "the show did not open: " + w.pageId + " " + w.parts.length);
  const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return false; }));
  const parts = parseInt(GLib.getenv("TN_SELFTEST_PARTS") || "0", 10);
  if (parts) { for (let i = 0; i < 6000 && w.index < parts; i++) await sleep(50); must(w.index >= parts, "the newscaster did not get to part " + parts); w.stopShow();
    try { const d = Gio.File.new_for_path("/proc/self/fd").enumerate_children("standard::name", 0, null); let n = 0; while (d.next_file(null)) n++; print("SELFTEST open files after " + parts + " parts: " + n); } catch (e) { /* not Linux */ } }
  else for (let i = 0; i < 400 && !w.finished; i++) await sleep(25);
  if (!parts) must(w.finished, "the show did not play to the end");
  w.stopShow(); w.index = 1; w.render(); await shot("2-show-weather");
  w.index = w.parts.findIndex(p => p.kind === "flight"); w.render(); await shot("3-show-flight");
  w.index = w.parts.findIndex(p => p.section === "world"); w.render(); await shot("4-show-story");
  w.startAt(3); w.toggle(); must(w.state === "paused", "pause"); w.toggle(); w.next(); w.prev(); w.again(); w.copyPart(); w.openStory();
  await w.weatherPage(); must(/Austin/.test(w.weatherSpeech || ""), "weather"); await shot("5-weather");
  w.flightsPage(); const e = new Gtk.Entry({ text: "Delta 1354" }), r = new Gtk.Box(); await w.lookUp(e, r);
  must(w.lastFlight && (!FAKE_NET || w.lastFlight.state === "flying"), "flight lookup");
  w.flightsPage(); await w.lookUp(new Gtk.Entry({ text: "Delta 1354" }), w.flightResult); await shot("6-flights");
  w.S.contrast = true; w.applyStyle(); w.index = w.parts.findIndex(p => p.kind === "alert"); w.pageId = "x"; w.playerPage(); w.stopShow(); w.index = w.parts.findIndex(p => p.kind === "alert"); w.render(); await shot("7-contrast-alert"); w.S.contrast = false; w.applyStyle();
  await w.allDelays();
  w.sourcesPage(); w.settingsPage(); w.helpPage(); w.homePage();
  must(GLib.file_test(SETTINGS, GLib.FileTest.EXISTS), "settings not saved");
  print("SELFTEST OK " + w.parts.length + " parts, " + w.parts.filter(p => p.kind === "story").length + " stories");
  w.quit();
}
const app = new Gtk.Application({ application_id: APP_ID, flags: Gio.ApplicationFlags.FLAGS_NONE });
let main = null;
app.connect("activate", () => {
  if (main) { main.win.present(); return; }
  main = new Win(app);
  if (GLib.getenv("TN_SELFTEST")) GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => { selfTest(main).catch(e => { print("SELFTEST FAILED " + e + "\n" + e.stack); main.quit(); }); return false; });
});
app.run([System.programInvocationName].concat(ARGV));
