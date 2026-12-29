// SPDX-License-Identifier: AGPL-3.0-or-later
// Talking News for Windows and Android (and any web browser, with less news).
// Copyright (C) 2026 Carol and Josh (jhdrummer3).
// The news, weather, alerts, flights and the show itself come from news.js, the
// same file the Linux app uses. This file is the screens and the voice.
"use strict";
const $ = id => document.getElementById(id);
const KEY = "talkingnews";

// ---- The host: Windows (Electron) or Android give us the internet and the newscaster voice ----------
const host = (() => {
  if (window.AppHost) return window.AppHost;                       // Windows: preload.js
  const n = window.AppNative;
  if (n && n.request) {                                             // Android: MainActivity.java
    const waiting = {}; let next = 1; const listeners = [];
    window.appReply = (id, ok, data) => { const w = waiting[id]; if (!w) return; delete waiting[id]; let v = data; try { v = JSON.parse(data); } catch (e) { /* plain text */ } ok ? w.res(v) : w.rej(new Error(String(v))); };
    window.appEvent = data => { let v = data; try { v = JSON.parse(data); } catch (e) { return; } listeners.forEach(f => f(v)); };
    return { platform: "android", call: (m, a) => new Promise((res, rej) => { const id = next++; waiting[id] = { res, rej }; n.request(id, m, JSON.stringify(a || {})); }),
      on: f => listeners.push(f), screenReader: () => !!(n.isScreenReaderOn && n.isScreenReaderOn()) };
  }
  // A plain web browser: only services that allow it can be reached.
  return { platform: "web", screenReader: () => false, on: () => {},
    call: (m, a) => {
      if (m === "get") return fetch(a.url).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); });
      if (m === "post") return fetch(a.url, { method: "POST", headers: Object.assign({ "anthropic-dangerous-direct-browser-access": "true" }, a.headers), body: a.body }).then(async r => ({ status: r.status, text: await r.text() }));
      if (m === "open") { window.open(a.url, "_blank", "noopener"); return Promise.resolve(true); }
      return Promise.reject(new Error("not here"));
    } };
})();
const net = { get: (url, headers) => host.call("get", { url, headers: headers || {} }), post: (url, headers, body) => host.call("post", { url, headers, body }) };
const WINDOWS = host.platform === "windows", ANDROID = host.platform === "android";

// ---- Settings --------------------------------------------------------------------------------------------
let S, firstRun = false;
try { const raw = localStorage.getItem(KEY); firstRun = !raw; S = TN.fixSettings(raw ? JSON.parse(raw).settings : null); } catch (e) { S = TN.fixSettings(null); firstRun = true; }
if (firstRun) S.speech = !host.screenReader();
const TEST = !!host.test;   // tests only: no sounds and no system voice
if (TEST) { S.sounds = false; S.speech = false; }
let lastShow = null;
try { lastShow = JSON.parse(localStorage.getItem(KEY + ".show")); } catch (e) { lastShow = null; }
function persist() { try { localStorage.setItem(KEY, JSON.stringify({ settings: S })); } catch (e) { /* full */ } }
function keepShow(show) { lastShow = { time: Date.now(), by: show.by, parts: show.parts, note: show.note || "" }; try { localStorage.setItem(KEY + ".show", JSON.stringify(lastShow)); } catch (e) { /* too big */ } }

// ---- The app voice (short messages) and sounds -------------------------------------------------------------
let alt = false;
function say(text, urgent) {
  if (!text) return;
  alt = !alt; $("status").textContent = text + (alt ? "" : " ");
  if (!S.speech || player.busy()) return;
  speakApp(text, urgent);
}
function speakApp(text, urgent) {
  if (ANDROID && window.AppNative.speak) window.AppNative.speak(text, S.rate, !!urgent);
  else if (window.speechSynthesis) { if (urgent) speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = S.rate; u.lang = "en-US"; speechSynthesis.speak(u); }
}
function hushApp() { if (ANDROID && window.AppNative.stop) window.AppNative.stop(); else if (window.speechSynthesis) speechSynthesis.cancel(); }
let ac = null; const sbuf = {};
function play(name) {
  if (!S.sounds) return;
  try {
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === "suspended") ac.resume();
    if (!sbuf[name]) { const d = TNS.make(name), b = ac.createBuffer(1, d.length, TNS.RATE); b.copyToChannel(d, 0); sbuf[name] = b; }
    const src = ac.createBufferSource(), g = ac.createGain(); src.buffer = sbuf[name]; g.gain.value = S.volume / 100; src.connect(g).connect(ac.destination); src.start();
  } catch (e) { /* no sound here */ }
}
function applyLooks() { document.body.classList.toggle("contrast", !!S.contrast); document.body.classList.toggle("big", !!S.large); }

// ---- The newscaster: Piper on Windows, the phone's voice on Android, the browser voice elsewhere -------------
const caster = (() => {
  let audio = null, token = 0, cache = new Map(), pausedAt = null;
  const usePiper = () => WINDOWS && S.newscaster;
  // The computer's or phone's voice sometimes never says it finished; after this long the show goes on anyway.
  function systemSay(text) {
    const lim = (3 + String(text).split(/\s+/).length * 0.6 / (S.newsRate || 1)) * 1000;
    return new Promise(res => { let fin = false; const end = () => { if (!fin) { fin = true; res(); } }; setTimeout(end, lim); systemSay2(text).then(end, end); });
  }
  function systemSay2(text) {
    return new Promise(res => {
      if (TEST) { setTimeout(res, 30); return; }
      if (ANDROID) { host.call("say", { text, rate: S.newsRate, voice: S.phoneVoice }).then(res, res); return; }
      if (!window.speechSynthesis) { setTimeout(res, 300); return; }
      const u = new SpeechSynthesisUtterance(text); u.rate = S.newsRate; u.lang = "en-US"; u.onend = res; u.onerror = res; speechSynthesis.speak(u);
    });
  }
  function synth(text) {
    if (cache.has(text)) return cache.get(text);
    const p = host.call("synth", { text, voice: S.voice, rate: S.newsRate }).then(r => URL.createObjectURL(new Blob([Uint8Array.from(atob(r.wav), c => c.charCodeAt(0))], { type: "audio/wav" })));
    p.catch(() => { if (cache.get(text) === p) cache.delete(text); });
    cache.set(text, p); if (cache.size > 6) { const k = cache.keys().next().value; cache.get(k).then(u => URL.revokeObjectURL(u), () => {}); cache.delete(k); }
    return p;
  }
  return {
    prepare(text) { if (usePiper() && text) synth(text).catch(() => {}); },
    // Says it; resolves true when done, false when stopped.
    say(text) {
      const my = ++token;
      if (!usePiper()) return systemSay(text).then(() => my === token);
      return synth(text).then(url => new Promise(res => {
        if (my !== token) return res(false);
        audio = new Audio(url); audio.playbackRate = 1; audio.volume = 1;
        const a = audio; let fin = false, last = -1, still = 0;
        const end = () => { if (fin) return; fin = true; clearInterval(watch); res(my === token); };
        // A part that stops moving for 10 seconds (and is not paused) is over, so the show never waits forever.
        const watch = setInterval(() => { if (audio !== a) return end(); if (pausedAt === a) { still = 0; return; } if (a.currentTime === last) { if (++still >= 10) end(); } else { still = 0; last = a.currentTime; } }, 1000);
        a.onended = end; a.onerror = end;
        a.play().catch(end);
      }), () => { cache.delete(text); if (my !== token) return false; return systemSay(text).then(() => my === token); });
    },
    stop() { token++; if (audio) { audio.pause(); audio = null; } if (ANDROID) host.call("hush", {}).catch(() => {}); else if (window.speechSynthesis) speechSynthesis.cancel(); },
    canPause() { return !!audio; },
    pause() { if (audio) { audio.pause(); pausedAt = audio; return true; } return false; },
    resume() { if (pausedAt && pausedAt === audio) { audio.play(); pausedAt = null; return true; } return false; },
    clear() { cache.clear(); }
  };
})();

// ---- The show player ---------------------------------------------------------------------------------------
const player = (() => {
  let parts = [], index = 0, state = "idle", run = 0, extra = [];
  function render() {
    if (pageId !== "show") return;
    const p = parts[index]; if (!p) return;
    $("partTitle").textContent = p.title; $("partText").textContent = p.text;
    $("partPlace").textContent = "Part " + (index + 1) + " of " + parts.length + (p.section ? ", " + TN.sectionName(p.section) : "");
    setLabel($("pauseBtn"), state === "paused" ? "Play (Space)" : "Pause (Space)");
    $("openBtn").hidden = !p.link;
    $("partTile").innerHTML = TNG.partTile(p, 48); $("partCard").style.borderColor = TNG.colorFor(p);
    $("partBar").innerHTML = TNG.progressBar(index + 1, parts.length, 520);
    const box = $("partPic"); box.textContent = "";
    if (p.kind === "weather" && typeof p.code === "number") box.appendChild(el("div", { cls: "wnow" }, [pic(TNG.weatherIcon(p.code, 110)), el("p", { cls: "temp", text: p.temp === null || p.temp === undefined ? "" : p.temp + (p.unit || "") })]));
    else if (p.kind === "flight" && (p.from || p.to)) box.appendChild(pic(TNG.flightPicture(p.from, p.to, p.progress, 520), "wide"));
    else if (p.kind === "alert" && !/no weather alerts/.test(p.text)) $("partCard").classList.add("alerting");
    if (p.kind !== "alert" || /no weather alerts/.test(p.text)) $("partCard").classList.remove("alerting");
    if (p.image) { const want = p.image; photo(want).then(src => { if (src && parts[index] && parts[index].image === want && $("partPic")) { $("partPic").textContent = ""; $("partPic").appendChild(el("img", { src, alt: "", cls: "photo" })); } }); }
    document.querySelectorAll("#partList button").forEach((b, i) => b.setAttribute("aria-current", i === index ? "true" : "false"));
  }
  function soundFor(i) {
    const p = parts[i], q = parts[i - 1];
    if (!p) return;
    if (p.kind === "intro") play("intro"); else if (p.kind === "alert" && /until|alert/i.test(p.text) && !/no weather alerts/.test(p.text)) play("alert");
    else if (p.kind === "flight" || p.kind === "airport") play("flight"); else if (p.kind === "outro") play("done");
    else if (p.kind === "story" && (!q || q.section !== p.section)) play("section");
  }
  async function go(i) {
    const my = ++run; index = i; state = "playing"; render();
    while (my === run && index < parts.length) {
      if (extra.length) { const t = extra.shift(); play("alert"); await caster.say(t); if (my !== run) return; continue; }
      soundFor(index);
      if (parts[index + 1]) caster.prepare(parts[index + 1].text);
      if (["intro", "outro"].indexOf(parts[index].kind) >= 0) await wait(900); else if (parts[index].kind === "story" && (!parts[index - 1] || parts[index - 1].section !== parts[index].section)) await wait(600);
      const done = await caster.say(parts[index].text);
      if (my !== run || !done) return;
      if (index + 1 >= parts.length) break;
      index++; render(); await wait(350);
    }
    if (my === run) { state = "idle"; render(); }
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  return {
    load(p) { parts = p; index = 0; },
    parts: () => parts, index: () => index, state: () => state,
    busy: () => state === "playing",
    start(i) { caster.stop(); go(Math.max(0, Math.min(parts.length - 1, i || 0))); },
    toggle() {
      if (state === "playing") { state = "paused"; if (!caster.pause()) { run++; caster.stop(); } render(); say("Paused."); }
      else if (state === "paused") { state = "playing"; render(); if (!caster.resume()) go(index); }
      else go(index >= parts.length - 1 ? 0 : index);
    },
    next() { if (index < parts.length - 1) this.start(index + 1); else { say("That was the last part.", true); } },
    prev() { this.start(index > 0 ? index - 1 : 0); },
    again() { this.start(index); },
    stop() { run++; state = "idle"; caster.stop(); },
    current: () => parts[index],
    addAlert(t) { extra.push(t); }
  };
})();

// ---- Building pages ---------------------------------------------------------------------------------------
let pageId = "", backFn = null;
function el(tag, props, kids) {
  const e = document.createElement(tag);
  for (const k in props || {}) { if (k === "text") e.textContent = props[k]; else if (k === "cls") e.className = props[k]; else if (k === "on") e.addEventListener("click", props[k]); else e.setAttribute(k, props[k]); }
  for (const c of kids || []) if (c) e.appendChild(c);
  return e;
}
// A button with a small picture for sighted people. Its name for screen readers is only its words.
function btn(label, fn, cls, key, icon) {
  const b = el("button", { type: "button", cls: (cls || "") + " withicon", on: () => { play("click"); fn(); } });
  if (key) b.setAttribute("aria-keyshortcuts", key);
  setLabel(b, label, icon);
  return b;
}
function setLabel(b, label, icon) {
  const name = icon === undefined ? TNG.iconFor(label) : icon;
  b.textContent = "";
  if (name) b.appendChild(pic(TNG.buttonIcon(name, null, 26), "bicon"));
  b.appendChild(el("span", { text: label }));
}
function page(id, title, kids, focusEl, back) {
  pageId = id; backFn = back || null;
  const m = $("main"); m.textContent = "";
  const h = el("h1", { text: title, tabindex: "-1" }); m.appendChild(h);
  for (const k of kids) if (k) m.appendChild(k);
  document.title = title + " - " + TN.NAME;
  (focusEl || h).focus();
}
function entry(label, value, type, id) {
  const input = el("input", { type: type || "text", id: id || ("e" + Math.random().toString(36).slice(2)), autocomplete: "off", spellcheck: "false" });
  input.value = value || "";
  return { box: el("div", { cls: "entry" }, [el("label", { for: input.id, text: label }), input]), input };
}
function check(label, on, fn) {
  const id = "c" + Math.random().toString(36).slice(2), c = el("input", { type: "checkbox", id });
  c.checked = !!on; c.addEventListener("change", () => { play("click"); fn(c.checked); persist(); });
  return el("div", { cls: "check" }, [c, el("label", { for: id, text: label })]);
}
function choose(label, options, value, fn) {
  const id = "s" + Math.random().toString(36).slice(2), s = el("select", { id });
  for (const o of options) { const op = el("option", { value: String(o[0]), text: o[1] }); if (String(o[0]) === String(value)) op.selected = true; s.appendChild(op); }
  s.addEventListener("change", () => { fn(s.value); persist(); });
  return el("div", { cls: "entry" }, [el("label", { for: id, text: label }), s]);
}
function para(text, cls) { return el("p", { text, cls: cls || "" }); }
// A picture for sighted people. Screen readers skip it; the words next to it say the same.
function pic(svgText, cls) { const s = el("span", { cls: "pic " + (cls || ""), "aria-hidden": "true" }); s.innerHTML = svgText; return s; }
const photos = new Map();
function photo(url) {
  if (!url || !/^https:\/\//.test(url) || host.platform === "web") return Promise.resolve(null);
  if (!photos.has(url)) { photos.set(url, host.call("image", { url }).catch(() => null)); if (photos.size > 40) photos.delete(photos.keys().next().value); }
  return photos.get(url);
}
let weatherCache = null;
function weatherNow() {
  if (!S.location || !S.weather) return Promise.resolve(null);
  if (weatherCache && Date.now() - weatherCache.time < 20 * 60000 && weatherCache.place === S.location.name) return Promise.resolve(weatherCache.w);
  return net.get(TN.weatherUrl(S), { "User-Agent": TN.AGENT }).then(b => { const w = TN.weatherText(b, S); weatherCache = { time: Date.now(), place: S.location.name, w }; return w; }, () => null);
}
function weatherCard(w, big) {
  const days = el("div", { cls: "days" }, w.days.map(d => el("div", { cls: "day" }, [pic(TNG.weatherIcon(d.code, big ? 64 : 44)), el("p", { cls: "dayname", text: d.name }),
    el("p", { text: d.hi + "° / " + d.lo + "°" }), el("p", { cls: "sub", text: d.words + (typeof d.rain === "number" && d.rain >= 10 ? ", " + d.rain + "% rain" : "") })])));
  return el("div", { cls: "card weather" }, [el("div", { cls: "wnow" }, [pic(TNG.weatherIcon(w.code, big ? 120 : 72)),
    el("div", {}, [el("p", { cls: "temp", text: w.temp === null ? "" : w.temp + w.unit }), el("p", { cls: "now", text: w.now })])]), days]);
}

// ---- Home ---------------------------------------------------------------------------------------------------
function homePage(note) {
  player.stop();
  if (!S.location && firstRun) { placePage(true); return; }
  const where = S.location ? TN.placeName(S.location) : "No place chosen yet";
  const by = S.ai ? (S.aiKey ? "Claude writes your show. This month: " + TN.money(TN.aiSpentThisMonth(S)) + " of your " + TN.money(S.aiLimit) + " limit." : "Claude is on, but there is no API key yet.") : "Free show: headlines and short summaries.";
  const playB = btn("1. Play today's show", () => showPage(false), "main", "1 Enter");
  const wbox = el("div", { id: "homeWeather" });
  page("home", TN.NAME, [
    el("div", { cls: "banner" }, [pic(TNG.logo(72)), el("div", {}, [para(TN.dateText() + ". " + where + ".", "sub"), para(by, "sub")])]),
    wbox,
    playB,
    lastShow && Date.now() - lastShow.time < 18 * 3600 * 1000 ? btn("Make a fresh show now", () => showPage(true)) : null,
    btn("2. Weather and alerts", weatherPage, "", "2"), btn("3. Flights and airports", flightsPage, "", "3"),
    btn("4. News sources and sections", sourcesPage, "", "4"), btn("5. Settings", settingsPage, "", "5"),
    btn("Help", helpPage, "", "F1"), WINDOWS ? btn("Quit", () => host.call("quit", {}), "", "Alt+F4") : null
  ], playB);
  weatherNow().then(w => { if (w && wbox.isConnected && !wbox.firstChild) wbox.appendChild(weatherCard(w, false)); });
  say((note ? note + " " : "") + TN.NAME + ". " + TN.dateText() + ". Press Enter to play today's show. 2 weather, 3 flights, 4 news sources, 5 settings, F1 help.", true);
}

// ---- Choosing your place --------------------------------------------------------------------------------------
function placePage(first) {
  const e = entry("Your town or city, or a United States zip code. You can add the state or country after a comma.", "");
  const results = el("div");
  const find = btn("Find my place", async () => {
    const text = e.input.value.trim(); if (!text) { say("Type your town or zip code first.", true); e.input.focus(); return; }
    say("Looking for " + text + ".", true);
    try {
      const q = TN.placeUrl(text), list = TN.parsePlaces(text, await net.get(q.url, {}));
      results.textContent = "";
      if (!list.length) { play("error"); say("I could not find " + text + ". Try another spelling, or add the state or country after a comma.", true); return; }
      results.appendChild(el("h2", { text: "Which one is yours?" }));
      list.forEach((p, i) => results.appendChild(btn((i + 1) + ". " + TN.placeName(p), () => { S.location = p; firstRun = false; persist(); play("ready"); homePage("Your place is " + TN.placeName(p) + "."); }, "", null, "pin")));
      results.querySelector("button").focus();
      say("I found " + list.length + (list.length === 1 ? " place" : " places") + ". The first is " + TN.placeName(list[0]) + ". Choose yours.", true);
    } catch (err) { play("error"); say("I could not look it up. Check the internet connection and try again.", true); }
  }, "main");
  e.input.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); find.click(); } });
  page("place", first ? "Welcome to Talking News" : "Change my place", [
    para(first ? "Talking News reads you the news every day, with your local news, weather and weather alerts. First, where do you live?" : "Your place now: " + (S.location ? TN.placeName(S.location) : "none") + "."),
    e.box, find, results,
    btn(first ? "Skip: no local news or weather" : "Back", () => { firstRun = false; persist(); homePage(); })
  ], e.input, () => { firstRun = false; homePage(); });
  say(first ? "Welcome to Talking News. Where do you live? Type your town or city, or a zip code, then press Enter." : "Type your new town or zip code, then press Enter.", true);
}

// ---- The show ---------------------------------------------------------------------------------------------------
let making = false;
async function showPage(fresh) {
  if (making) return;
  const reuse = !fresh && lastShow && Date.now() - lastShow.time < 2 * 3600 * 1000 && lastShow.parts && lastShow.parts.length;
  if (!reuse) {
    making = true;
    page("making", "Making today's show", [para("Getting the news, weather and alerts. This takes a few seconds."), btn("Cancel", () => { making = false; homePage(); })], null, () => { making = false; homePage(); });
    say("Getting today's news. This takes a few seconds.", true);
    try {
      const show = await TN.makeShow(S, net, t => { $("status").textContent = t; });
      persist();
      if (!making) return;
      keepShow(show);
    } catch (e) { making = false; play("error"); homePage("Something went wrong while making the show."); return; }
    making = false;
  }
  player.load(lastShow.parts);
  const list = el("ul", { cls: "parts", id: "partList" });
  lastShow.parts.forEach((p, i) => list.appendChild(el("li", { cls: "partrow" }, [pic(TNG.partTile(p, 30)), btn((i + 1) + ". " + (p.section && (!lastShow.parts[i - 1] || lastShow.parts[i - 1].section !== p.section) ? TN.sectionName(p.section) + ": " : "") + p.title, () => player.start(i), "", null, "")])));
  const pause = el("button", { type: "button", id: "pauseBtn", cls: "main withicon", on: () => player.toggle() }); setLabel(pause, "Pause (Space)");
  page("show", "Today's show", [
    lastShow.note ? para(lastShow.note, "sub") : null,
    el("div", { cls: "card part", id: "partCard", "aria-live": "off" }, [el("div", { cls: "parthead" }, [el("span", { id: "partTile", cls: "pic", "aria-hidden": "true" }), el("p", { id: "partPlace", cls: "sub" })]),
      el("span", { id: "partBar", cls: "pic bar", "aria-hidden": "true" }), el("h2", { id: "partTitle" }), el("div", { id: "partPic", "aria-hidden": "true" }), el("p", { id: "partText" })]),
    pause,
    el("div", { cls: "row" }, [btn("Previous (P)", () => player.prev()), btn("Next (N)", () => player.next()), btn("Read again (R)", () => player.again()),
      (() => { const b = btn("Open story (O)", openStory); b.id = "openBtn"; return b; })(), btn("Copy (C)", copyPart), btn("Stop (S)", () => homePage("Show stopped."))]),
    btn("Make a fresh show", () => { player.stop(); showPage(true); }),
    el("h2", { text: "All parts of the show" }), list
  ], pause, () => homePage("Show stopped."));
  $("status").textContent = (lastShow.by === "claude" ? "Written by Claude. " : "") + "Space pauses, N next, P previous, S stop.";
  player.start(0);
}
function openStory() { const p = player.current(); if (p && p.link && TN.isSafeLink(p.link)) { host.call("open", { url: p.link }).catch(() => {}); say("Opening the story in your web browser.", true); } else say("This part has no story to open.", true); }
function copyText(t) {
  if (ANDROID) host.call("copy", { text: t }); else if (WINDOWS) host.call("copy", { text: t }); else if (navigator.clipboard) navigator.clipboard.writeText(t).catch(() => {});
}
function copyPart() { const p = player.current(); if (!p) return; copyText(p.text + (p.link ? "\n" + p.link : "")); say("Copied.", true); }

// ---- Weather ---------------------------------------------------------------------------------------------------
async function weatherPage() {
  if (!S.location) { placePage(false); say("Choose your place first, so I know your weather.", true); return; }
  page("weather", "Weather and alerts", [para("Getting the weather for " + TN.placeName(S.location) + ".")], null, homePage);
  say("Getting the weather.", true);
  let w = null, alerts = null;
  await Promise.all([
    net.get(TN.weatherUrl(S), { "User-Agent": TN.AGENT }).then(b => { w = TN.weatherText(b, S); }, () => {}),
    TN.alertsSupported(S.location) ? net.get(TN.alertsUrl(S.location), { "User-Agent": TN.AGENT }).then(b => { alerts = TN.parseAlerts(b, S.location); }, () => {}) : Promise.resolve()
  ]);
  if (pageId !== "weather") return;
  const alertText = !TN.alertsSupported(S.location) ? "Weather alerts are not available for your country yet." : alerts ? TN.alertsSpeech(alerts) : "The weather alerts did not answer.";
  const read = btn("Read it again (R)", () => say(full, true));
  const full = (w ? w.speech : "The weather did not answer. Try again in a moment.") + " " + alertText;
  page("weather", "Weather for " + S.location.name, [
    w ? weatherCard(w, true) : null,
    el("div", { cls: "card" }, (w ? w.lines : ["The weather did not answer."]).map((l, i) => el("p", { text: l, cls: i === 0 ? "now" : "" }))),
    el("h2", { text: "Weather alerts" }), ...(alerts && alerts.length ? alerts.map(a => el("div", { cls: "card alerting" }, [pic(TNG.tile("alert", "#b91c1c", 48)), el("p", { cls: "now", text: a.event + (a.until ? ", until " + a.until : "") }), el("p", { text: a.text }), a.advice ? el("p", { text: a.advice }) : null])) : [para(alertText)]),
    read, btn("Change my place", () => placePage(false)), btn("Back", homePage)
  ], read, homePage);
  if (alerts && alerts.length) play("alert");
  say(full, true);
}

// ---- Flights and airports ---------------------------------------------------------------------------------------
function flightsPage(note) {
  const e = entry("Flight number, like Delta 1234 or UA 99", "");
  const result = el("div", { cls: "card", hidden: "hidden" });
  const look = btn("Look it up", async () => {
    const f = TN.parseFlight(e.input.value);
    if (!f) { play("error"); say("I did not understand that flight number. Type the airline and number, like Delta 1234.", true); e.input.focus(); return; }
    say("Looking up " + f.label + ".", true);
    const st = await TN.checkFlight(f, S, net);
    result.hidden = false; result.textContent = "";
    if (st.fromCode || st.toCode) result.appendChild(pic(TNG.flightPicture(st.fromCode, st.toCode, st.progress, 520), "wide"));
    result.appendChild(el("p", { cls: "now", text: st.text }));
    const following = S.flights.some(x => x.code === f.code);
    result.appendChild(btn(following ? "Stop following this flight" : "Follow this flight: tell me when it takes off and lands", () => { toggleFollow(f, st); }));
    play("flight"); say(st.text, true);
  }, "main");
  e.input.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); look.click(); } });
  const followed = S.flights.map(f => btn("Check " + f.label + (f.name ? ", " + f.name : ""), async () => { say("Checking " + f.label + ".", true); const st = await TN.checkFlight(f, S, net); play("flight"); say(st.text, true); }));
  const removeF = S.flights.map(f => btn("Stop following " + f.label, () => { S.flights = S.flights.filter(x => x.code !== f.code); persist(); flightsPage(f.label + " removed."); }));
  const a = entry("Airport code, like ATL or SFO (United States airports)", "");
  const addA = btn("Add this airport", () => {
    const code = a.input.value.trim().toUpperCase().replace(/^K(?=[A-Z]{3}$)/, "");
    if (!/^[A-Z0-9]{3}$/.test(code)) { play("error"); say("Type the 3 letter airport code, like ATL.", true); a.input.focus(); return; }
    if (S.airports.indexOf(code) < 0) S.airports.push(code); persist(); flightsPage(code + " added. Its delays are in your show.");
  });
  a.input.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); addA.click(); } });
  page("flights", "Flights and airports", [
    para("Look up any flight, or follow it to hear when it takes off and lands, and when it is about to land. Followed flights and airports are in your daily show."),
    e.box, look, result,
    el("h2", { text: "Flights I follow" }), ...(followed.length ? followed.concat(removeF) : [para("None yet.")]),
    el("h2", { text: "My airports" }), ...(S.airports.length ? S.airports.map(c => btn("Remove " + c, () => { S.airports = S.airports.filter(x => x !== c); persist(); flightsPage(c + " removed."); })) : [para("None yet.")]),
    a.box, addA,
    btn("Airport delays across the United States now", async () => {
      say("Getting airport delays.", true);
      try { const faa = TN.parseFaa(await net.get(TN.FAA_URL, { "User-Agent": TN.AGENT })), codes = Object.keys(faa).sort();
        play("flight"); say(codes.length ? codes.length + " airports have delays. " + codes.map(c => TN.airportSpeech(c, faa)).join(" ") : "No United States airports have delays right now.", true);
      } catch (err) { play("error"); say("The FAA did not answer. Try again in a moment.", true); }
    }),
    btn("Back", homePage)
  ], e.input, homePage);
  say((note ? note + " " : "") + "Flights and airports. Type a flight number and press Enter.", true);
}
function toggleFollow(f, st) {
  if (S.flights.some(x => x.code === f.code)) { S.flights = S.flights.filter(x => x.code !== f.code); persist(); flightsPage("You stopped following " + f.label + "."); return; }
  S.flights.push({ code: f.code, label: f.label, name: st.name || "" }); persist();
  watch.flights[f.code] = st;
  flightsPage("You are following " + (st.name || f.label) + ". While the app is open, I will tell you when it takes off and lands.");
}

// ---- News sources and sections --------------------------------------------------------------------------------------
function sourcesPage(note) {
  const n = entry("Name of the news source", ""), u = entry("Its website, like statesman.com, or its news feed address", "");
  const add = btn("Add this source", () => {
    const name = n.input.value.trim(), where = u.input.value.trim();
    if (!name || !where) { play("error"); say("Type the name and the website first.", true); (name ? u : n).input.focus(); return; }
    const c = { name: name.slice(0, 60) };
    if (/^https?:\/\//i.test(where) && /(rss|feed|atom|xml)/i.test(where)) c.url = where; else c.site = where.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "").toLowerCase();
    if (c.site !== undefined && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(c.site)) { play("error"); say("That does not look like a website. Type it like statesman.com.", true); u.input.focus(); return; }
    S.custom.push(c); S.sections.mine = true; persist(); sourcesPage(name + " added. Its stories are in From my sources.");
  });
  page("sources", "News sources and sections", [
    para("Choose what is in your daily show, and where the news comes from."),
    el("h2", { text: "Sections in my show" }),
    ...TN.SECTIONS.map(s => check(s.name, S.sections[s.id], v => { S.sections[s.id] = v; })),
    choose("Stories in each section", [1, 2, 3, 4, 5, 6, 8, 10].map(x => [x, String(x)]), S.perSection, v => { S.perSection = +v; }),
    check("Read a short summary with each story, when there is one", S.summaries, v => { S.summaries = v; }),
    el("h2", { text: "News sources" }),
    para("Google News brings stories from thousands of newspapers, TV and radio stations, local ones too. The others add their own stories."),
    ...TN.SOURCES.map(s => check(s.name, S.sources[s.id], v => { S.sources[s.id] = v; if (v && s.site) S.sections.mine = true; })),
    el("h2", { text: "My own sources" }),
    ...(S.custom.length ? S.custom.map((c, i) => btn("Remove " + c.name, () => { S.custom.splice(i, 1); persist(); sourcesPage(c.name + " removed."); })) : [para("None yet. Add any news website below.")]),
    n.box, u.box, add,
    btn("Back", homePage)
  ], null, homePage);
  say((note ? note + " " : "") + "News sources and sections. Turn sections and sources on or off. Changes are saved by themselves.", true);
}

// ---- Settings ------------------------------------------------------------------------------------------------
async function settingsPage(note) {
  const key = entry("Claude API key (from console.anthropic.com)", S.aiKey, "password");
  key.input.addEventListener("change", () => { S.aiKey = key.input.value.trim(); persist(); say(S.aiKey ? "Key saved on this device only." : "Key removed.", true); });
  let voiceChoice;
  if (WINDOWS) voiceChoice = choose("Newscaster voice", TN.VOICES.map(v => [v.id, v.name]), S.voice, v => { S.voice = v; caster.clear(); sampleVoice(); });
  else if (ANDROID) {
    let list = []; try { list = await host.call("voices", {}); } catch (e) { list = []; }
    voiceChoice = choose("Newscaster voice (voices on this phone)", [["", "The phone's own voice"]].concat(list.map(v => [v.name, v.label || v.name])), S.phoneVoice, v => { S.phoneVoice = v; sampleVoice(); });
  }
  const spent = TN.aiSpentThisMonth(S);
  page("settings", "Settings", [
    el("h2", { text: "Place" }), para(S.location ? TN.placeName(S.location) : "No place chosen."), btn("Change my place", () => placePage(false)),
    el("h2", { text: "Newscaster" }),
    WINDOWS ? check("Use the natural newscaster voice (Piper). Off: the Windows voice reads the show.", S.newscaster, v => { S.newscaster = v; }) : null,
    voiceChoice || null,
    choose("News reading speed", [[0.8, "Slow"], [0.9, "A little slow"], [1, "Normal"], [1.15, "A little fast"], [1.3, "Fast"], [1.5, "Very fast"]], S.newsRate, v => { S.newsRate = +v; caster.clear(); }),
    btn("Hear the newscaster", sampleVoice),
    el("h2", { text: "Weather and alerts" }),
    check("Weather in my show", S.weather, v => { S.weather = v; }),
    check("Weather alerts in my show", S.alerts, v => { S.alerts = v; }),
    check("Read new weather alerts and flight news aloud while the app is open", S.alertsAnyTime, v => { S.alertsAnyTime = v; restartWatch(); }),
    choose("Check for new alerts every", [[5, "5 minutes"], [10, "10 minutes"], [15, "15 minutes"], [30, "30 minutes"], [60, "hour"]], S.checkMinutes, v => { S.checkMinutes = +v; restartWatch(); }),
    choose("Units", [["auto", "Automatic, by my country"], ["us", "Fahrenheit and miles"], ["metric", "Celsius and kilometers"]], S.units, v => { S.units = v; }),
    el("h2", { text: "Claude AI (paid, optional)" }),
    para("When this is on, Claude, an AI from Anthropic, writes your show like a real newscaster, from the same news. It uses your own Claude API key and usually costs a few cents a show. Off means the free show."),
    check("Write the show with Claude AI", S.ai, v => { S.ai = v; if (v && !S.aiKey) say("Now paste your Claude API key below.", true); }),
    key.box,
    choose("Monthly spending limit", [[0.5, "50 cents"], [1, "1 dollar"], [2, "2 dollars"], [3, "3 dollars"], [5, "5 dollars"], [10, "10 dollars"], [20, "20 dollars"]], S.aiLimit, v => { S.aiLimit = +v; }),
    para("Spent this month, as counted by this app: " + TN.money(spent) + ". When the limit is reached, you get the free show until next month."),
    el("h2", { text: "App voice, sounds and looks" }),
    check("App voice: read messages aloud (turn off if your screen reader reads them)", S.speech, v => { S.speech = v; if (!v) hushApp(); }),
    choose("App voice speed", [[0.8, "Slow"], [1, "Normal"], [1.3, "Fast"], [1.6, "Very fast"]], S.rate, v => { S.rate = +v; }),
    check("Sound effects", S.sounds, v => { S.sounds = v; }),
    choose("Sound volume", [[30, "Quiet"], [60, "Medium"], [80, "Loud"], [100, "Loudest"]], S.volume, v => { S.volume = +v; play("ready"); }),
    check("Large text", S.large, v => { S.large = v; applyLooks(); }),
    check("High contrast", S.contrast, v => { S.contrast = v; applyLooks(); }),
    btn("Back", homePage)
  ], null, homePage);
  say((note ? note + " " : "") + "Settings. Changes are saved by themselves. Press Escape to go back.", true);
}
let sampling = false;
async function sampleVoice() {
  if (sampling) return; sampling = true;
  if (WINDOWS && S.newscaster) say("Getting the voice ready. The first time, it downloads, which takes a minute.", true);
  await caster.say("Good morning. This is " + TN.NAME + ". Here is the news for " + TN.dateText() + ".");
  sampling = false;
}
function helpPage() {
  const back = btn("Back", homePage);
  page("help", "Help", TN.HELP_TEXT.split("\n\n").map(t => para(t)).concat([para("Sounds: " + Object.keys(TNS.GUIDE).map(k => TNS.GUIDE[k]).join("; ") + "."), back]), null, homePage);
  say("Help. Use your screen reader or Tab to read it. Press Escape to go back.", true);
}

// ---- Watching for new alerts and flight news while the app is open ----------------------------------------------
const watch = { timer: 0, first: 0, flights: {} };
function restartWatch() {
  if (watch.timer) clearInterval(watch.timer); watch.timer = 0;
  if (watch.first) clearTimeout(watch.first); watch.first = 0;
  if (!S.alertsAnyTime) return;
  const check = async () => {
    let said = [];
    try { said = await TN.checkAlerts(S, net, watch); persist(); } catch (e) { said = []; }
    for (const t of said) {
      if (player.busy()) player.addAlert(t);
      else { play(/^Flight/.test(t) ? "flight" : "alert"); $("status").textContent = t; if (S.speech || host.screenReader()) speakAlert(t); }
      if (host.platform !== "web") host.call("notify", { title: TN.NAME, text: t }).catch(() => {});
    }
  };
  watch.first = setTimeout(check, 4000);
  watch.timer = setInterval(check, S.checkMinutes * 60000);
}
function speakAlert(t) { if (S.speech) speakApp(t, true); }

// ---- Keys and the Back button --------------------------------------------------------------------------------------
document.addEventListener("keydown", ev => {
  const inField = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName) && document.activeElement.type !== "checkbox";
  if (ev.key === "F1") { ev.preventDefault(); helpPage(); return; }
  if (ev.key === "F2") { ev.preventDefault(); S.speech = !S.speech; persist(); if (!S.speech) hushApp(); speakApp(S.speech ? "App voice on." : "App voice off.", true); $("status").textContent = S.speech ? "App voice on." : "App voice off."; return; }
  if (ev.key === "F3") { ev.preventDefault(); S.sounds = !S.sounds; persist(); say(S.sounds ? "Sounds on." : "Sounds off.", true); return; }
  if (ev.key === "Escape") { ev.preventDefault(); if (backFn) { hushApp(); backFn(); } return; }
  if (inField || ev.ctrlKey || ev.altKey || ev.metaKey) return;
  const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  if (pageId === "home") {
    const map = { "1": () => showPage(false), "2": weatherPage, "3": flightsPage, "4": sourcesPage, "5": settingsPage };
    if (map[k]) { ev.preventDefault(); play("click"); map[k](); }
  } else if (pageId === "show") {
    const map = { " ": () => player.toggle(), n: () => player.next(), ArrowRight: () => player.next(), p: () => player.prev(), ArrowLeft: () => player.prev(), r: () => player.again(), o: openStory, c: copyPart, s: () => homePage("Show stopped.") };
    if (map[k]) { ev.preventDefault(); map[k](); }
  } else if (pageId === "weather" && k === "r") { ev.preventDefault(); document.querySelector("main button").click(); }
});
window.appBack = () => { if (backFn) { backFn(); return true; } return false; };
window.appPause = () => { if (player.busy()) player.toggle(); };
host.on(ev => { if (ev && ev.type === "voice" && ev.text) $("status").textContent = ev.text; });

// A self-test for the test build: goes through every page and plays part of the show.
window.appSelfTest = async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const must = (ok, what) => { if (!ok) throw new Error(what); };
  S.alertsAnyTime = false; restartWatch();
  placePage(true); $("main").querySelector("input").value = "Austin, TX"; $("main").querySelector("button.main").click();
  for (let i = 0; i < 100 && !document.querySelector("main h2"); i++) await wait(50);
  const first = [...document.querySelectorAll("main button")].find(b => /Texas/.test(b.textContent)); must(first, "no place found"); first.click();
  must(S.location && S.location.admin1 === "Texas", "place not saved");
  S.flights = [{ code: "DL1354", label: "DL 1354" }]; S.airports = ["SFO"];
  const shot = async n => { await wait(500); await host.call("shot", { name: n }); };
  homePage(); for (let i = 0; i < 60 && !document.querySelector("#homeWeather .card"); i++) await wait(50);
  must(document.querySelector("#homeWeather .card"), "home weather card"); await shot("w1-home");
  const realNow = Date.now; Date.now = () => Date.parse("2026-12-27T17:00:00Z");
  try { await showPage(true); } finally { Date.now = realNow; }
  must(pageId === "show" && player.parts().length > 8, "the show did not open");
  const want = Number(window.TN_PARTS || 3);
  for (let i = 0; i < 2400 && player.index() < want; i++) await wait(50);
  must(player.index() >= want, "the newscaster did not get to part " + want + " (at " + player.index() + ")");
  player.stop(); for (const k of ["weather", "flight", "alert"]) { const i = player.parts().findIndex(p => p.kind === k && !/no weather alerts/.test(p.text)); if (i >= 0) { player.start(i); player.stop(); await shot("w2-show-" + k); } }
  { const i = player.parts().findIndex(p => p.section === "world"); player.start(i); player.stop(); await wait(600); await shot("w3-show-story"); }
  player.start(3); await wait(200);
  player.toggle(); must(player.state() === "paused", "pause"); player.toggle(); player.next(); player.prev();
  must($("partTitle").textContent.length > 0, "no part title");
  await weatherPage(); must(/Austin/.test(document.querySelector("h1").textContent), "weather page"); await shot("w4-weather");
  flightsPage(); $("main").querySelector("input").value = "Delta 1354"; $("main").querySelector("button.main").click();
  for (let i = 0; i < 100 && /^\s*$/.test(document.querySelector(".card") ? document.querySelector(".card").textContent : ""); i++) await wait(50);
  must(/Atlanta/.test(document.querySelector(".card").textContent), "flight lookup"); await shot("w5-flights");
  sourcesPage(); await settingsPage(); helpPage(); homePage();
  must(localStorage.getItem(KEY), "settings not saved");
  return "OK " + player.parts().length + " parts, voice " + (WINDOWS && S.newscaster ? "Piper" : "system");
};

applyLooks();
restartWatch();
homePage();
