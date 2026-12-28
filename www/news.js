// SPDX-License-Identifier: AGPL-3.0-or-later
// Talking News: the shared heart of the app. It finds your place, gets the day's
// news, weather, weather alerts and flight news, and writes the daily show.
// The Linux, Windows and Android apps all use this same file. They hand it a
// small "net" object that fetches web pages for it:
//   net.get(url, headers)               -> Promise of the page text (fails on errors)
//   net.post(url, headers, body)        -> Promise of { status, text }
// Copyright (C) 2026 Carol and Josh (jhdrummer3).
"use strict";
var TN = (function () {
var VERSION = "1.2.1";
var NAME = "Talking News";
var AGENT = "TalkingNews/" + VERSION + " (accessible news reader; github.com/sona-groop/talking-news)";
var CLAUDE_MODEL = "claude-opus-5-5";
var CLAUDE_PRICE = { input: 4, output: 20 };   // dollars for a million tokens

// ---- Sections and sources ------------------------------------------------------------------------
var SECTIONS = [
  { id: "local", name: "Local news", on: true },
  { id: "state", name: "State and region news", on: true },
  { id: "national", name: "National news", topic: "NATION", on: true },
  { id: "world", name: "World news", topic: "WORLD", on: true },
  { id: "tech", name: "Tech news", topic: "TECHNOLOGY", on: true },
  { id: "business", name: "Business news", topic: "BUSINESS", on: false },
  { id: "science", name: "Science news", topic: "SCIENCE", on: false },
  { id: "health", name: "Health news", topic: "HEALTH", on: false },
  { id: "sports", name: "Sports", topic: "SPORTS", on: false },
  { id: "entertainment", name: "Entertainment news", topic: "ENTERTAINMENT", on: false },
  { id: "mine", name: "From my sources", on: true }
];
var SECTION_IDS = SECTIONS.map(function (s) { return s.id; });
function sectionName(id) { for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].id === id) return SECTIONS[i].name; return id; }

// Sources with their own news feeds go into the matching sections. Sources without
// a feed of their own come through Google News and go into "From my sources".
var SOURCES = [
  { id: "google", name: "Google News: thousands of papers, TV and radio stations", on: true, google: true },
  { id: "ap", name: "Associated Press", site: "apnews.com", on: false },
  { id: "reuters", name: "Reuters", site: "reuters.com", on: false },
  { id: "bbc", name: "BBC News", on: true, feeds: {
    world: "https://feeds.bbci.co.uk/news/world/rss.xml", tech: "https://feeds.bbci.co.uk/news/technology/rss.xml",
    business: "https://feeds.bbci.co.uk/news/business/rss.xml", science: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml",
    health: "https://feeds.bbci.co.uk/news/health/rss.xml", entertainment: "https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml",
    sports: "https://feeds.bbci.co.uk/sport/rss.xml" } },
  { id: "npr", name: "NPR", on: true, feeds: {
    national: "https://feeds.npr.org/1003/rss.xml", world: "https://feeds.npr.org/1004/rss.xml", tech: "https://feeds.npr.org/1019/rss.xml",
    business: "https://feeds.npr.org/1006/rss.xml", science: "https://feeds.npr.org/1007/rss.xml", health: "https://feeds.npr.org/1128/rss.xml",
    entertainment: "https://feeds.npr.org/1008/rss.xml" } },
  { id: "cnn", name: "CNN", site: "cnn.com", on: false },
  { id: "fox", name: "Fox News", on: false, feeds: {
    national: "https://moxie.foxnews.com/google-publisher/us.xml", world: "https://moxie.foxnews.com/google-publisher/world.xml",
    tech: "https://moxie.foxnews.com/google-publisher/tech.xml", science: "https://moxie.foxnews.com/google-publisher/science.xml",
    health: "https://moxie.foxnews.com/google-publisher/health.xml", sports: "https://moxie.foxnews.com/google-publisher/sports.xml",
    entertainment: "https://moxie.foxnews.com/google-publisher/entertainment.xml" } },
  { id: "abc", name: "ABC News", on: false, feeds: {
    national: "https://abcnews.com/abcnews/usheadlines", world: "https://abcnews.com/abcnews/internationalheadlines",
    tech: "https://abcnews.com/abcnews/technologyheadlines", health: "https://abcnews.com/abcnews/healthheadlines",
    entertainment: "https://abcnews.com/abcnews/entertainmentheadlines", sports: "https://abcnews.com/abcnews/sportsheadlines" } },
  { id: "cbs", name: "CBS News", on: false, feeds: {
    national: "https://www.cbsnews.com/latest/rss/us", world: "https://www.cbsnews.com/latest/rss/world",
    tech: "https://www.cbsnews.com/latest/rss/technology", health: "https://www.cbsnews.com/latest/rss/health",
    science: "https://www.cbsnews.com/latest/rss/science", entertainment: "https://www.cbsnews.com/latest/rss/entertainment" } },
  { id: "nbc", name: "NBC News", on: false, feeds: {
    national: "https://feeds.nbcnews.com/nbcnews/public/news", world: "https://feeds.nbcnews.com/nbcnews/public/world",
    tech: "https://feeds.nbcnews.com/nbcnews/public/tech", health: "https://feeds.nbcnews.com/nbcnews/public/health",
    business: "https://feeds.nbcnews.com/nbcnews/public/business" } },
  { id: "nyt", name: "The New York Times", on: false, feeds: {
    national: "https://rss.nytimes.com/services/xml/rss/nyt/US.xml", world: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
    tech: "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml", business: "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml",
    science: "https://rss.nytimes.com/services/xml/rss/nyt/Science.xml", health: "https://rss.nytimes.com/services/xml/rss/nyt/Health.xml",
    sports: "https://rss.nytimes.com/services/xml/rss/nyt/Sports.xml", entertainment: "https://rss.nytimes.com/services/xml/rss/nyt/Arts.xml" } },
  { id: "wapo", name: "The Washington Post", site: "washingtonpost.com", on: false },
  { id: "wsj", name: "The Wall Street Journal", site: "wsj.com", on: false },
  { id: "usatoday", name: "USA Today", site: "usatoday.com", on: false },
  { id: "guardian", name: "The Guardian", on: false, feeds: {
    world: "https://www.theguardian.com/world/rss", tech: "https://www.theguardian.com/technology/rss",
    business: "https://www.theguardian.com/business/rss", science: "https://www.theguardian.com/science/rss",
    health: "https://www.theguardian.com/society/health/rss", sports: "https://www.theguardian.com/sport/rss",
    entertainment: "https://www.theguardian.com/culture/rss" } },
  { id: "aljazeera", name: "Al Jazeera", on: false, feeds: { world: "https://www.aljazeera.com/xml/rss/all.xml" } },
  { id: "cnbc", name: "CNBC", on: false, feeds: { business: "https://www.cnbc.com/id/10001147/device/rss/rss.html",
    world: "https://www.cnbc.com/id/100727362/device/rss/rss.html", tech: "https://www.cnbc.com/id/19854910/device/rss/rss.html" } },
  { id: "bloomberg", name: "Bloomberg", site: "bloomberg.com", on: false },
  { id: "politico", name: "Politico", site: "politico.com", on: false },
  { id: "axios", name: "Axios", site: "axios.com", on: false },
  { id: "verge", name: "The Verge", on: true, feeds: { tech: "https://www.theverge.com/rss/index.xml" } },
  { id: "ars", name: "Ars Technica", on: false, feeds: { tech: "https://feeds.arstechnica.com/arstechnica/index", science: "https://feeds.arstechnica.com/arstechnica/science" } },
  { id: "techcrunch", name: "TechCrunch", on: false, feeds: { tech: "https://techcrunch.com/feed/" } },
  { id: "wired", name: "Wired", on: false, feeds: { tech: "https://www.wired.com/feed/rss" } },
  { id: "engadget", name: "Engadget", on: false, feeds: { tech: "https://www.engadget.com/rss.xml" } },
  { id: "espn", name: "ESPN", on: false, feeds: { sports: "https://www.espn.com/espn/rss/news" } }
];
function sourceById(id) { for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i].id === id) return SOURCES[i]; return null; }

// ---- The Piper voices (Linux and Windows) -------------------------------------------------------------
var PIPER_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/main/";
var VOICES = [
  { id: "en_US-lessac-medium", name: "Lessac, a woman from the United States" },
  { id: "en_US-ryan-high", name: "Ryan, a man from the United States" },
  { id: "en_US-amy-medium", name: "Amy, a woman from the United States" },
  { id: "en_US-joe-medium", name: "Joe, a man from the United States" },
  { id: "en_US-kristin-medium", name: "Kristin, a woman from the United States" },
  { id: "en_US-hfc_male-medium", name: "Hal, a man from the United States" },
  { id: "en_US-hfc_female-medium", name: "Faith, a woman from the United States" },
  { id: "en_GB-cori-high", name: "Cori, a woman from England" },
  { id: "en_GB-alan-medium", name: "Alan, a man from England" },
  { id: "en_GB-northern_english_male-medium", name: "Northern English man" },
  { id: "en_GB-alba-medium", name: "Alba, a woman from Scotland" }
];
function voiceUrl(id) {
  var m = /^([a-z]{2})_([A-Z]{2})-(.+)-(x_low|low|medium|high)$/.exec(id || "");
  if (!m) return null;
  return PIPER_BASE + m[1] + "/" + m[1] + "_" + m[2] + "/" + m[3] + "/" + m[4] + "/" + id + ".onnx";
}
function voiceName(id) { for (var i = 0; i < VOICES.length; i++) if (VOICES[i].id === id) return VOICES[i].name; return id; }

// ---- Settings ------------------------------------------------------------------------------------------
function defaultSettings() {
  var sections = {}, sources = {};
  SECTIONS.forEach(function (s) { sections[s.id] = s.on; });
  SOURCES.forEach(function (s) { sources[s.id] = s.on; });
  return {
    location: null, sections: sections, sources: sources, custom: [], perSection: 4,
    summaries: true, weather: true, alerts: true, alertsAnyTime: true, checkMinutes: 10, units: "auto",
    ai: false, aiKey: "", aiLimit: 3, aiMonth: "", aiSpent: 0,
    voice: "en_US-lessac-medium", phoneVoice: "", newsRate: 1, newscaster: true,
    speech: true, speakMenus: null, rate: 1, sounds: true, volume: 80, large: false, contrast: false,
    flights: [], airports: [], seen: {}
  };
}
function fixSettings(s) {
  var d = defaultSettings();
  if (!s || typeof s !== "object") return d;
  for (var k in d) {
    if (!(k in s) || typeof s[k] !== typeof d[k] && d[k] !== null) s[k] = d[k];
  }
  for (var k2 in s) if (!(k2 in d)) delete s[k2];
  for (var k3 in d.sections) if (typeof s.sections[k3] !== "boolean") s.sections[k3] = d.sections[k3];
  for (var k4 in d.sources) if (typeof s.sources[k4] !== "boolean") s.sources[k4] = d.sources[k4];
  if (!Array.isArray(s.custom)) s.custom = [];
  s.custom = s.custom.filter(function (c) { return c && typeof c.name === "string" && (typeof c.url === "string" || typeof c.site === "string"); }).slice(0, 50);
  if (!Array.isArray(s.flights)) s.flights = [];
  if (!Array.isArray(s.airports)) s.airports = [];
  s.perSection = Math.max(1, Math.min(10, Math.round(s.perSection) || 4));
  s.checkMinutes = Math.max(5, Math.min(120, Math.round(s.checkMinutes) || 10));
  s.aiLimit = Math.max(0, Math.min(100, Number(s.aiLimit) || 0));
  s.newsRate = Math.max(0.5, Math.min(2, Number(s.newsRate) || 1));
  s.rate = Math.max(0.5, Math.min(2.5, Number(s.rate) || 1));
  if (["auto", "us", "metric"].indexOf(s.units) < 0) s.units = "auto";
  if (!s.seen || typeof s.seen !== "object") s.seen = {};
  if (s.location && (typeof s.location.lat !== "number" || typeof s.location.lon !== "number" || !s.location.name)) s.location = null;
  return s;
}
function monthKey(d) { d = d || new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2); }
function aiSpentThisMonth(s) { return s.aiMonth === monthKey() ? s.aiSpent : 0; }
function addAiCost(s, dollars) { if (s.aiMonth !== monthKey()) { s.aiMonth = monthKey(); s.aiSpent = 0; } s.aiSpent = Math.round((s.aiSpent + dollars) * 10000) / 10000; }
function aiAllowed(s) { return s.ai && !!s.aiKey && aiSpentThisMonth(s) < s.aiLimit; }
function money(d) { if (d < 0.01) return "less than 1 cent"; if (d < 1) return Math.round(d * 100) + " cents"; return "$" + d.toFixed(2); }

// ---- Small text helpers ----------------------------------------------------------------------------------
var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: "\"", ldquo: "\"", mdash: " - ", ndash: " - ", hellip: "...", eacute: "é", copy: "(c)", reg: "", trade: "" };
function decode(s) {
  return String(s || "").replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, function (all, e) {
    if (e[0] === "#") { var n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; }
    return e in ENTITIES ? ENTITIES[e] : all;
  });
}
function stripTags(s) { return String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/p>/gi, " ").replace(/<[^>]*>/g, " "); }
function clean(s) { return decode(stripTags(decode(stripTags(s)))).replace(/\s+/g, " ").trim(); }
function cut(s, max) {
  s = String(s || ""); if (s.length <= max) return s;
  var part = s.slice(0, max), end = Math.max(part.lastIndexOf(". "), part.lastIndexOf("! "), part.lastIndexOf("? "));
  if (end > max / 3) return part.slice(0, end + 1);
  return part.replace(/\s+\S*$/, "") + "...";
}
function enc(s) { return encodeURIComponent(s).replace(/%20/g, "+"); }
function sameWords(a, b) {
  var wa = words(a), wb = words(b); if (!wa.length || !wb.length) return 0;
  var set = {}, n = 0; wa.forEach(function (w) { set[w] = 1; });
  wb.forEach(function (w) { if (set[w]) n++; });
  return n / Math.min(wa.length, wb.length);
}
function words(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(function (w) { return w.length > 2; }); }
function isSafeLink(u) { return /^https?:\/\/[^\s"'<>]+$/.test(String(u || "")); }

// ---- Reading news feeds (RSS and Atom) ----------------------------------------------------------------
function tag(block, name) {
  var re = new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + name + ">", "i"), m = re.exec(block);
  return m ? m[1] : "";
}
function attr(block, name, key) {
  var re = new RegExp("<" + name + "\\s[^>]*" + key + "=[\"']([^\"']*)[\"']", "i"), m = re.exec(block);
  return m ? decode(m[1]) : "";
}
// The story's picture, when the feed has one (for sighted people).
function feedImage(it) {
  var c = [attr(it, "media:thumbnail", "url"), attr(it, "media:content", "url"), /<enclosure[^>]*type=["']image/i.test(it) ? attr(it, "enclosure", "url") : ""];
  var img = /<img[^>]+src=["']([^"']+)["']/i.exec(decode(it)); if (img) c.push(decode(img[1]));
  for (var i = 0; i < c.length; i++) if (c[i] && /^https:\/\/[^\s"'<>]+$/.test(c[i]) && !/\.(mp4|mp3|m4a|webm)(\?|$)/i.test(c[i])) return c[i].replace(/^(https:\/\/ichef\.bbci\.co\.uk\/ace\/standard\/)240\//, "$1800/");
  return "";
}
function parseFeed(xml, fallbackSource) {
  xml = String(xml || "");
  var out = [], items = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  var chanTitle = clean(tag(xml.replace(/<item[\s>][\s\S]*$/i, "").replace(/<entry[\s>][\s\S]*$/i, ""), "title"));
  items.forEach(function (it) {
    var title = clean(tag(it, "title")); if (!title) return;
    var link = clean(tag(it, "link")) || attr(it, "link", "href");
    var source = clean(tag(it, "source")) || fallbackSource || chanTitle;
    var when = Date.parse(clean(tag(it, "pubDate")) || clean(tag(it, "published")) || clean(tag(it, "updated")) || clean(tag(it, "dc:date")));
    var summary = clean(tag(it, "description") || tag(it, "summary") || tag(it, "content"));
    // Google News puts " - Source" at the end of each title.
    if (source && title.length > source.length + 3 && title.slice(-source.length - 3) === " - " + source) title = title.slice(0, -source.length - 3).trim();
    else { var m = / - ([^-]{2,40})$/.exec(title); if (m && /news\.google\./.test(link)) { if (!source || source === chanTitle) source = m[1]; title = title.slice(0, m.index); } }
    // Google's "summary" only repeats the title and the source.
    if (summary && (sameWords(summary, title) > 0.7 || summary.indexOf(title) === 0)) summary = "";
    summary = cut(summary.replace(/\s*(Continue reading|Read more|The post .* appeared first on .*)\.?.*$/i, ""), 320);
    out.push({ title: title, source: source || "", summary: summary, link: isSafeLink(link) ? link : "", time: isNaN(when) ? 0 : when, image: feedImage(it) });
  });
  return out;
}

// ---- Places -----------------------------------------------------------------------------------------------
function placeUrl(text) {
  text = String(text || "").trim();
  if (/^\d{5}(-\d{4})?$/.test(text)) return { zip: true, url: "https://api.zippopotam.us/us/" + text.slice(0, 5) };
  var name = text.split(",")[0].trim();
  return { zip: false, url: "https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(name) + "&count=10&language=en&format=json", hint: text.split(",").slice(1).join(",").trim().toLowerCase() };
}
var US_STATES = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico" };
function parsePlaces(text, body) {
  var q = placeUrl(text), d; try { d = JSON.parse(body); } catch (e) { return []; }
  if (q.zip) {
    var p = d && d.places && d.places[0]; if (!p) return [];
    return [{ name: p["place name"], admin1: p.state || "", country: "United States", cc: "US", lat: Number(p.latitude), lon: Number(p.longitude), zip: d["post code"] }];
  }
  var list = (d && d.results || []).map(function (r) {
    return { name: r.name, admin1: r.admin1 || "", admin2: r.admin2 || "", country: r.country || "", cc: (r.country_code || "").toUpperCase(), lat: r.latitude, lon: r.longitude, tz: r.timezone || "", pop: r.population || 0 };
  });
  if (q.hint) {
    var h = q.hint, full = US_STATES[h.toUpperCase()] ? US_STATES[h.toUpperCase()].toLowerCase() : h;
    var match = list.filter(function (p) { return [p.admin1, p.admin2, p.country, p.cc].some(function (x) { x = String(x).toLowerCase(); return x && (x === h || x === full || x.indexOf(full) === 0); }); });
    if (match.length) list = match;
  }
  return list.slice(0, 8);
}
function placeName(p) { if (!p) return ""; var parts = [p.name]; if (p.admin1 && p.admin1 !== p.name) parts.push(p.admin1); if (p.cc !== "US" && p.country) parts.push(p.country); return parts.join(", "); }
function usesUS(s) { return s.units === "us" || (s.units === "auto" && (!s.location || ["US", "PR", "LR", "MM"].indexOf(s.location.cc) >= 0)); }

// ---- Getting the news ---------------------------------------------------------------------------------------
var ENGLISH_EDITIONS = ["US", "GB", "CA", "AU", "IN", "IE", "NZ", "ZA", "NG", "KE", "PH", "SG", "MY", "PK", "GH", "UG", "ZW", "BW", "NA", "TZ", "ET", "IL", "LB", "BD"];
function edition(s) {
  var cc = s.location && ENGLISH_EDITIONS.indexOf(s.location.cc) >= 0 ? s.location.cc : "US";
  return "hl=en-" + cc + "&gl=" + cc + "&ceid=" + cc + ":en";
}
function googleSearch(q, s) { return "https://news.google.com/rss/search?q=" + enc(q + " when:1d") + "&" + edition(s); }
function googleTopic(topic, s) { return "https://news.google.com/rss/headlines/section/topic/" + topic + "?" + edition(s); }
// The list of feeds to fetch for the show: { url, section, source }
function feedPlan(s) {
  var plan = [], loc = s.location, on = s.sections;
  if (s.sources.google) {
    if (on.local && loc) plan.push({ url: googleSearch("\"" + loc.name + "\" " + (loc.admin1 || loc.country || ""), s), section: "local" });
    if (on.state && loc && loc.admin1) plan.push({ url: googleSearch("\"" + loc.admin1 + "\"" + (loc.cc === "US" ? "" : " " + loc.country), s), section: "state" });
    SECTIONS.forEach(function (sec) { if (sec.topic && on[sec.id]) plan.push({ url: googleTopic(sec.topic, s), section: sec.id }); });
  }
  SOURCES.forEach(function (src) {
    if (!s.sources[src.id] || src.google) return;
    if (src.feeds) { for (var sec in src.feeds) if (on[sec]) plan.push({ url: src.feeds[sec], section: sec, source: src.name }); }
    else if (src.site && on.mine) plan.push({ url: googleSearch("site:" + src.site, s), section: "mine", source: src.name, few: true });
  });
  if (on.mine) s.custom.forEach(function (c) {
    if (c.url && isSafeLink(c.url)) plan.push({ url: c.url, section: "mine", source: c.name, few: true });
    else if (c.site) plan.push({ url: googleSearch("site:" + c.site, s), section: "mine", source: c.name, few: true });
  });
  return plan;
}
// Adverts and listings that are not news.
var JUNK = /promo code|bonus code|coupon|discount code|\bodds\b.*\bpicks?\b|best bets|how to watch|live ?stream|horoscope|lottery numbers|winning numbers|\bvs\.? .*\b(varsity|jv)\b|\b(varsity|jv)\b.*\bvs\.? |deals? of the day|\bsponsored\b/i;
// Choose the stories for each section: newest first, no repeats, a mix of sources.
function pickStories(results, s, now) {
  now = now || Date.now();
  var bySection = {}, used = [];
  SECTION_IDS.forEach(function (id) { bySection[id] = []; });
  results.forEach(function (r) {
    (r.items || []).forEach(function (it) {
      if (it.time && now - it.time > 36 * 3600 * 1000) return;   // only today's news
      if (JUNK.test(it.title)) return;
      if (it.time && it.time - now > 3600 * 1000) it.time = now;
      it.section = r.section; it.few = !!r.few; if (r.source) it.source = it.source && r.section === "mine" ? it.source : r.source;
      bySection[r.section].push(it);
    });
  });
  var out = {};
  SECTION_IDS.forEach(function (id) {
    var list = bySection[id].sort(function (a, b) { return b.time - a.time; }), chosen = [], perSource = {};
    var max = id === "local" ? s.perSection + 1 : s.perSection;
    if (id === "mine") max = Math.max(s.perSection, 2 * Math.min(6, (s.custom.length + SOURCES.filter(function (x) { return x.site && s.sources[x.id]; }).length)));
    // Round one: at most two stories from one source. Round two: fill up.
    [2, 99].forEach(function (cap) {
      list.forEach(function (it) {
        if (chosen.length >= max || chosen.indexOf(it) >= 0) return;
        var key = it.source.toLowerCase(); if ((perSource[key] || 0) >= (id === "mine" ? 3 : cap)) return;
        if (used.some(function (u) { return sameWords(u.title, it.title) > 0.5; })) return;
        chosen.push(it); used.push(it); perSource[key] = (perSource[key] || 0) + 1;
      });
    });
    out[id] = chosen;
  });
  return out;
}
function fetchNews(s, net) {
  var plan = feedPlan(s);
  return Promise.all(plan.map(function (p) {
    return net.get(p.url, { "User-Agent": AGENT }).then(function (xml) { return { section: p.section, source: p.source, few: p.few, items: parseFeed(xml, p.source) }; },
      function (e) { return { section: p.section, source: p.source, items: [], error: String(e && e.message || e) }; });
  })).then(function (results) {
    var failed = results.filter(function (r) { return r.error; }).length;
    return { stories: pickStories(results, s), failed: failed, total: plan.length };
  });
}

// ---- Weather ------------------------------------------------------------------------------------------------
var WMO = { 0: "clear skies", 1: "mostly clear", 2: "partly cloudy", 3: "cloudy", 45: "fog", 48: "freezing fog", 51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "heavy freezing drizzle", 61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "heavy freezing rain", 71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains", 80: "rain showers", 81: "heavy rain showers", 82: "very heavy rain showers", 85: "snow showers", 86: "heavy snow showers", 95: "thunderstorms", 96: "thunderstorms with hail", 99: "strong thunderstorms with hail" };
function weatherUrl(s) {
  var l = s.location, us = usesUS(s);
  return "https://api.open-meteo.com/v1/forecast?latitude=" + l.lat.toFixed(4) + "&longitude=" + l.lon.toFixed(4) +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset" +
    (us ? "&temperature_unit=fahrenheit&wind_speed_unit=mph" : "&wind_speed_unit=kmh") + "&timezone=auto&forecast_days=3";
}
function clock(iso) { var m = /T(\d\d):(\d\d)/.exec(iso || ""); if (!m) return ""; var h = +m[1], ap = h < 12 ? "AM" : "PM"; h = h % 12 || 12; return h + (m[2] === "00" ? "" : ":" + m[2]) + " " + ap; }
function weatherText(body, s) {
  var d = JSON.parse(body), us = usesUS(s), deg = us ? " degrees" : " degrees Celsius", wind = us ? " miles an hour" : " kilometers an hour";
  var c = d.current || {}, day = d.daily || {}, place = s.location.name, out = { now: "", today: "", tomorrow: "", lines: [] };
  var r = function (x) { return Math.round(x); };
  if (typeof c.temperature_2m === "number") {
    out.now = "Right now in " + place + " it is " + r(c.temperature_2m) + deg + " with " + (WMO[c.weather_code] || "mixed weather") + ".";
    if (typeof c.apparent_temperature === "number" && Math.abs(c.apparent_temperature - c.temperature_2m) >= 4) out.now += " It feels like " + r(c.apparent_temperature) + ".";
    if (c.wind_speed_10m >= (us ? 12 : 20)) out.now += " Wind " + r(c.wind_speed_10m) + wind + ".";
  }
  var dayText = function (i, name) {
    if (!day.time || day.time.length <= i) return "";
    var t = name + ": " + (WMO[day.weather_code[i]] || "mixed weather") + ", a high of " + r(day.temperature_2m_max[i]) + " and a low of " + r(day.temperature_2m_min[i]) + ".";
    var rain = day.precipitation_probability_max && day.precipitation_probability_max[i];
    if (typeof rain === "number") t += rain >= 10 ? " " + r(rain) + " percent chance of rain or snow." : " No rain expected.";
    if (day.wind_speed_10m_max && day.wind_speed_10m_max[i] >= (us ? 20 : 32)) t += " Windy, up to " + r(day.wind_speed_10m_max[i]) + wind + ".";
    return t;
  };
  out.today = dayText(0, "Today"); out.tomorrow = dayText(1, "Tomorrow");
  // For the pictures: the numbers behind the words.
  out.unit = us ? "°F" : "°C"; out.temp = typeof c.temperature_2m === "number" ? r(c.temperature_2m) : null; out.code = c.weather_code;
  out.feels = typeof c.apparent_temperature === "number" ? r(c.apparent_temperature) : null;
  out.days = (day.time || []).slice(0, 3).map(function (t, i) {
    var dd = new Date(t + "T12:00:00");
    return { name: i === 0 ? "Today" : i === 1 ? "Tomorrow" : DAYS[dd.getDay()], code: day.weather_code[i], hi: r(day.temperature_2m_max[i]), lo: r(day.temperature_2m_min[i]),
      rain: day.precipitation_probability_max ? day.precipitation_probability_max[i] : null, words: WMO[day.weather_code[i]] || "mixed weather" };
  });
  if (day.sunset && day.sunset[0]) out.sun = "Sunrise at " + clock(day.sunrise[0]) + ", sunset at " + clock(day.sunset[0]) + ".";
  out.lines = [out.now, out.today, out.tomorrow, out.sun].filter(Boolean);
  out.speech = out.lines.join(" ");
  return out;
}

// ---- Weather alerts -------------------------------------------------------------------------------------------
var METEOALARM = { AT: "austria", BE: "belgium", BA: "bosnia-herzegovina", BG: "bulgaria", HR: "croatia", CY: "cyprus", CZ: "czechia", DK: "denmark", EE: "estonia", FI: "finland", FR: "france", DE: "germany", GR: "greece", HU: "hungary", IS: "iceland", IE: "ireland", IL: "israel", IT: "italy", LV: "latvia", LT: "lithuania", LU: "luxembourg", MT: "malta", MD: "moldova", ME: "montenegro", NL: "netherlands", MK: "republic-of-north-macedonia", NO: "norway", PL: "poland", PT: "portugal", RO: "romania", RS: "serbia", SK: "slovakia", SI: "slovenia", ES: "spain", SE: "sweden", CH: "switzerland", GB: "united-kingdom", UA: "ukraine" };
var NWS_PLACES = ["US", "PR", "GU", "VI", "AS", "MP"];
function alertsSupported(loc) { return !!loc && (NWS_PLACES.indexOf(loc.cc) >= 0 || !!METEOALARM[loc.cc]); }
function alertsUrl(loc) {
  if (!loc) return null;
  if (NWS_PLACES.indexOf(loc.cc) >= 0) return "https://api.weather.gov/alerts/active?point=" + loc.lat.toFixed(4) + "," + loc.lon.toFixed(4);
  if (METEOALARM[loc.cc]) return "https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-" + METEOALARM[loc.cc];
  return null;
}
function whenText(iso) {
  var t = Date.parse(iso || ""); if (isNaN(t)) return "";
  var d = new Date(t), days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var h = d.getHours(), m = d.getMinutes(), ap = h < 12 ? "AM" : "PM"; h = h % 12 || 12;
  var now = new Date(), same = d.toDateString() === now.toDateString();
  var tom = new Date(now.getTime() + 86400000).toDateString() === d.toDateString();
  return (same ? "today" : tom ? "tomorrow" : days[d.getDay()]) + " at " + h + (m ? ":" + ("0" + m).slice(-2) : "") + " " + ap;
}
function inPolygon(lat, lon, text) {
  var pts = String(text || "").trim().split(/\s+/).map(function (p) { var a = p.split(","); return [Number(a[0]), Number(a[1])]; }).filter(function (p) { return !isNaN(p[0]) && !isNaN(p[1]); });
  if (pts.length < 3) return false;
  var inside = false;
  for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    var yi = pts[i][0], xi = pts[i][1], yj = pts[j][0], xj = pts[j][1];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function parseAlerts(body, loc) {
  var out = [];
  if (NWS_PLACES.indexOf(loc.cc) >= 0) {
    var d = JSON.parse(body);
    (d.features || []).forEach(function (f) {
      var p = f.properties || {}; if (p.status && p.status !== "Actual") return;
      var desc = clean(p.description).replace(/^\* /, "").replace(/^\.\.\.([^.]+)\.\.\.\s*\.?\s*/, function (a, h) { h = h.toLowerCase(); return h.charAt(0).toUpperCase() + h.slice(1) + ". "; }), ins = clean(p.instruction);
      out.push({ id: p.id || f.id || p.headline, event: p.event || "Weather alert", severity: p.severity || "", until: whenText(p.ends || p.expires),
        area: p.areaDesc || "", text: cut(desc.replace(/\*? ?(WHAT|WHERE|WHEN|IMPACTS|ADDITIONAL DETAILS)\.\.\./g, function (a, w) { return w === "WHAT" ? "" : w === "WHERE" ? "Where: " : w === "WHEN" ? "When: " : w === "IMPACTS" ? "What it means: " : ""; }).replace(/\s+/g, " ").trim(), 420), advice: cut(ins, 260) });
    });
  } else {
    (String(body).match(/<entry[\s>][\s\S]*?<\/entry>/gi) || []).forEach(function (e) {
      var area = clean(tag(e, "cap:areaDesc")), poly = tag(e, "cap:polygon"), names = [loc.name, loc.admin1, loc.admin2].filter(Boolean).map(function (x) { return x.toLowerCase(); });
      var near = poly ? inPolygon(loc.lat, loc.lon, poly) : names.some(function (n) { var a = area.toLowerCase(); return a && (a.indexOf(n) >= 0 || n.indexOf(a) >= 0); });
      if (!near) return;
      var exp = clean(tag(e, "cap:expires"));
      if (exp && Date.parse(exp) < Date.now()) return;
      out.push({ id: clean(tag(e, "cap:identifier")) || clean(tag(e, "id")), event: clean(tag(e, "cap:event")) || clean(tag(e, "title")), severity: clean(tag(e, "cap:severity")),
        until: whenText(exp), area: area, text: clean(tag(e, "title")), advice: "" });
    });
  }
  var seen = {};
  return out.filter(function (a) { var k = a.event + "|" + a.until; if (seen[k]) return false; seen[k] = 1; return true; });
}
function alertSpeech(a) {
  return a.event + (a.until ? ", until " + a.until : "") + ". " + (a.text ? a.text + " " : "") + (a.advice ? a.advice : "");
}
function alertsSpeech(alerts) {
  if (!alerts.length) return "There are no weather alerts for your area.";
  return (alerts.length === 1 ? "There is one weather alert for your area. " : "There are " + alerts.length + " weather alerts for your area. ") + alerts.map(alertSpeech).join(" ");
}

// ---- Flights ----------------------------------------------------------------------------------------------------
var AIRLINES = { delta: "DL", american: "AA", united: "UA", southwest: "WN", alaska: "AS", jetblue: "B6", spirit: "NK", frontier: "F9", hawaiian: "HA", allegiant: "G4", "sun country": "SY", breeze: "MX", avelo: "XP",
  "air canada": "AC", westjet: "WS", porter: "PD", "british airways": "BA", british: "BA", lufthansa: "LH", "air france": "AF", klm: "KL", emirates: "EK", qatar: "QR", etihad: "EY", turkish: "TK", ryanair: "FR",
  easyjet: "U2", "aer lingus": "EI", "virgin atlantic": "VS", qantas: "QF", singapore: "SQ", cathay: "CX", "cathay pacific": "CX", "japan airlines": "JL", jal: "JL", ana: "NH", "all nippon": "NH", korean: "KE",
  "air india": "AI", aeromexico: "AM", volaris: "Y4", latam: "LA", avianca: "AV", copa: "CM", iberia: "IB", swiss: "LX", austrian: "OS", sas: "SK", scandinavian: "SK", finnair: "AY", icelandair: "FI",
  "air new zealand": "NZ", "virgin australia": "VA", "china southern": "CZ", "china eastern": "MU", "air china": "CA", "eva air": "BR", "philippine": "PR", "aer": "EI", wizz: "W6", norwegian: "DY", vueling: "VY", "ita": "AZ", "tap": "TP" };
function parseFlight(text) {
  var t = String(text || "").trim().toLowerCase().replace(/\bflight\b/g, " ").replace(/\s+/g, " ").trim();
  var m2 = /^([a-z]\d|\d[a-z])\s*(\d{1,4})$/.exec(t);
  if (m2) return { code: m2[1].toUpperCase() + String(parseInt(m2[2], 10)), label: m2[1].toUpperCase() + " " + String(parseInt(m2[2], 10)) };
  var m = /^([a-z][a-z .]*?)\s*(\d{1,4})$/.exec(t); if (!m) return null;
  var name = m[1].replace(/\b(air ?lines?|airways)\b/g, "").replace(/\s+/g, " ").trim(), num = String(parseInt(m[2], 10));
  var code = AIRLINES[name] || AIRLINES[m[1].trim()];
  if (!code && /^[a-z0-9]{2,3}$/.test(name.replace(/\s/g, ""))) code = name.replace(/\s/g, "").toUpperCase();
  if (!code) return null;
  return { code: code + num, label: code + " " + num };
}
function routeUrl(code) { return "https://api.adsbdb.com/v0/callsign/" + encodeURIComponent(code); }
function liveUrl(icao) { return "https://api.adsb.lol/v2/callsign/" + encodeURIComponent(icao); }
function miles(lat1, lon1, lat2, lon2) {
  var R = 3958.8, r = Math.PI / 180, dl = (lat2 - lat1) * r, dn = (lon2 - lon1) * r;
  var a = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dn / 2) * Math.sin(dn / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
function duration(min) { min = Math.max(1, Math.round(min)); var h = Math.floor(min / 60), m = min % 60; return (h ? h + (h === 1 ? " hour" : " hours") + (m ? " and " : "") : "") + (m ? m + (m === 1 ? " minute" : " minutes") : ""); }
function nice(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
function airportName(a) { if (!a) return "an unknown airport"; var c = a.municipality || a.name; return c + (a.iata_code ? " (" + a.iata_code.split("").join(" ") + ")" : ""); }
// route: the adsbdb answer. live: the adsb.lol answer. Returns { state, text, ... }.
function flightStatus(f, routeBody, liveBody, s) {
  var us = usesUS(s), out = { code: f.code, label: f.label, state: "unknown" };
  var route = null; try { route = JSON.parse(routeBody).response.flightroute; } catch (e) { route = null; }
  if (route && route.origin && route.destination) { out.fromCode = route.origin.iata_code || ""; out.toCode = route.destination.iata_code || ""; }
  var ac = null; try { var l = JSON.parse(liveBody); ac = (l.ac || []).filter(function (a) { return typeof a.lat === "number"; })[0] || null; } catch (e) { ac = null; }
  var airline = route && route.airline ? route.airline.name : "", num = f.code.replace(/^[A-Z0-9]{2}(?=\d)/, "").replace(/^[A-Z]+/, "");
  out.name = (airline ? airline + " flight " + num : "Flight " + f.label);
  var from = route && route.origin, to = route && route.destination;
  out.route = from && to ? "from " + airportName(from) + " to " + airportName(to) : "";
  if (to) out.to = { lat: to.latitude, lon: to.longitude, name: to.municipality || to.name };
  var head = out.name + (out.route ? ", " + out.route : "") + ". ";
  if (!ac) {
    out.state = "notflying";
    out.text = head + (route ? "It is not in the air right now, or it is out of reach of the volunteer flight trackers." : "I could not find this flight. Check the airline and flight number.");
    return out;
  }
  var onGround = ac.alt_baro === "ground" || (typeof ac.gs === "number" && ac.gs < 50 && (ac.alt_baro || 0) < 1000);
  var dist = to ? miles(ac.lat, ac.lon, to.latitude, to.longitude) : null;
  var dfrom = from ? miles(ac.lat, ac.lon, from.latitude, from.longitude) : null;
  out.distance = dist;
  if (dist !== null && dfrom !== null) out.progress = dfrom / Math.max(1, dfrom + dist);
  out.fromCode = from && from.iata_code || ""; out.toCode = to && to.iata_code || "";
  if (onGround) {
    out.state = dist !== null && dist < 15 ? "landed" : "ground";
    var at = dist !== null && dist < 15 ? to : dfrom !== null && dfrom < 15 ? from : null;
    out.text = head + "It is on the ground" + (at ? " in " + (at.municipality || at.name) : "") + ".";
    return out;
  }
  out.state = "flying";
  var speed = (ac.gs || 0) * 1.15078, alt = typeof ac.alt_baro === "number" ? ac.alt_baro : ac.alt_geom;
  var t = head + "It is in the air";
  if (typeof alt === "number") t += us ? " at " + nice(alt) + " feet" : " at " + nice(alt * 0.3048) + " meters";
  if (speed > 0) t += ", going " + (us ? nice(speed) + " miles an hour" : nice(speed * 1.609) + " kilometers an hour");
  t += ".";
  if (dist !== null) {
    t += " It is about " + (us ? nice(dist) + " miles" : nice(dist * 1.609) + " kilometers") + " from " + (to.municipality || to.name) + ".";
    if (speed > 80) {
      var mins = dist / speed * 60 + Math.min(15, dist / 25);   // a little extra for the landing
      out.minutes = Math.round(mins);
      t += " It should land in about " + duration(mins) + ".";
    }
  }
  if (typeof ac.baro_rate === "number" && ac.baro_rate < -700 && dist !== null && dist < 150) t += " It is coming down to land.";
  out.text = t;
  return out;
}
// What changed since last time, for flight alerts. Returns a sentence or "".
function flightChange(prev, now) {
  if (!prev || prev.state === now.state && !(now.state === "flying" && now.minutes <= 30 && !(prev.minutes <= 30))) return "";
  if (now.state === "flying" && (prev.state === "notflying" || prev.state === "ground")) return now.name + " has taken off. " + now.text;
  if (now.state === "flying" && now.minutes <= 30 && !(prev.minutes <= 30)) return now.name + " will land in about " + duration(now.minutes) + ".";
  if (now.state === "landed" || (prev.state === "flying" && now.state === "notflying" && prev.distance !== null && prev.distance < 40)) return now.name + " has landed" + (now.to ? " in " + now.to.name : "") + ".";
  return "";
}
// FAA airport delays (United States airports).
var FAA_URL = "https://nasstatus.faa.gov/api/airport-status-information";
function parseFaa(xml) {
  var out = {}; xml = String(xml || "");
  var add = function (code, text) { code = code.toUpperCase(); (out[code] = out[code] || []).push(text); };
  (xml.match(/<Ground_Delay>[\s\S]*?<\/Ground_Delay>/g) || []).forEach(function (b) { add(clean(tag(b, "ARPT")), "a ground delay, averaging " + clean(tag(b, "Avg")) + ", because of " + clean(tag(b, "Reason"))); });
  (xml.match(/<Program>[\s\S]*?<\/Program>/g) || []).forEach(function (b) { var e = clean(tag(b, "End_Time")); add(clean(tag(b, "ARPT")), "a ground stop" + (e ? " until " + e : "") + ", because of " + clean(tag(b, "Reason"))); });
  (xml.match(/<Delay>[\s\S]*?<\/Delay>/g) || []).forEach(function (b) {
    var ad = /<Arrival_Departure Type="([^"]+)">([\s\S]*?)<\/Arrival_Departure>/.exec(b), kind = ad ? ad[1].toLowerCase() : "", body = ad ? ad[2] : b;
    add(clean(tag(b, "ARPT")), (kind ? kind + " " : "") + "delays of " + clean(tag(body, "Min")) + " to " + clean(tag(body, "Max")) + ", because of " + clean(tag(b, "Reason")));
  });
  (xml.match(/<Airport>[\s\S]*?<\/Airport>/g) || []).forEach(function (b) { var r = clean(tag(b, "Reopen")); add(clean(tag(b, "ARPT")), "a closure" + (r ? " until " + r : "") + ": " + clean(tag(b, "Reason"))); });
  for (var k in out) if (!k) delete out[k];
  return out;
}
function airportSpeech(code, faa) {
  code = String(code || "").toUpperCase().replace(/^K(?=[A-Z]{3}$)/, "");
  var list = faa[code], spoken = code.split("").join(" ");
  return list ? spoken + " airport has " + list.join(", and ") + "." : spoken + " airport has no delays right now.";
}

// ---- The daily show ------------------------------------------------------------------------------------------------
var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function dateText(d) { d = d || new Date(); return DAYS[d.getDay()] + ", " + MONTHS[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear(); }
function greeting(d) { var h = (d || new Date()).getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }
function storyText(it, withSummary) {
  var t = it.title.replace(/\s+/g, " ").trim(); if (!/[.!?]$/.test(t)) t += ".";
  if (withSummary && it.summary && sameWords(it.summary, it.title) < 0.8) t += " " + it.summary;
  if (it.source) t += " From " + it.source + ".";
  return t;
}
// A show is a list of parts. Each part: { kind, section, title, text, link }
function freeShow(data, s, now) {
  now = now || new Date();
  var parts = [], place = s.location ? placeName(s.location) : "";
  parts.push({ kind: "intro", title: "Welcome", text: greeting(now) + ", and welcome to " + NAME + " for " + dateText(now) + (place ? ", for " + place : "") + "." });
  if (data.weather) parts.push({ kind: "weather", title: "Weather", text: "First, the weather. " + data.weather.speech, code: data.weather.code, temp: data.weather.temp, unit: data.weather.unit });
  if (data.alerts && data.alerts.length) data.alerts.forEach(function (a, i) { parts.push({ kind: "alert", title: "Weather alert: " + a.event, text: (i === 0 ? (data.alerts.length === 1 ? "There is a weather alert. " : "There are " + data.alerts.length + " weather alerts. ") : "") + alertSpeech(a) }); });
  else if (data.alerts) parts.push({ kind: "alert", title: "Weather alerts", text: "There are no weather alerts for your area." });
  (data.flights || []).forEach(function (f) { parts.push({ kind: "flight", title: f.name, text: f.text, from: f.fromCode || "", to: f.toCode || "", progress: typeof f.progress === "number" ? f.progress : null }); });
  if (data.airports && data.airports.length) parts.push({ kind: "airport", title: "Airport delays", text: data.airports.join(" ") });
  var count = 0;
  SECTION_IDS.forEach(function (id) {
    var list = data.stories && data.stories[id] || []; if (!list.length) return;
    list.forEach(function (it, i) {
      count++;
      var lead = i === 0 ? (count === 1 ? "Now the news. " : "") + sectionName(id) + ". " : "";
      parts.push({ kind: "story", section: id, title: it.title, source: it.source, text: lead + storyText(it, s.summaries), link: it.link, image: it.image || "" });
    });
  });
  if (!count) parts.push({ kind: "story", title: "No news", text: "I could not get any news right now. Check the internet connection and try again." });
  parts.push({ kind: "outro", title: "The end", text: "That's " + NAME + " for today. Thank you for listening, and have a wonderful day." });
  return parts;
}
// ---- Claude writes the show (only when it is turned on in Settings) --------------------------------------------------
function claudeRequest(data, s, now) {
  now = now || new Date();
  var lines = [], n = 0, ids = {};
  if (data.weather) lines.push("WEATHER: " + data.weather.speech);
  (data.alerts || []).forEach(function (a) { lines.push("WEATHER ALERT: " + alertSpeech(a)); });
  (data.flights || []).forEach(function (f) { lines.push("FLIGHT: " + f.text); });
  (data.airports || []).forEach(function (a) { lines.push("AIRPORT: " + a); });
  SECTION_IDS.forEach(function (id) {
    var list = data.stories && data.stories[id] || []; if (!list.length) return;
    lines.push("", "SECTION: " + sectionName(id));
    list.forEach(function (it) { n++; ids["S" + n] = it; lines.push("[S" + n + "] " + it.title + (it.summary ? " | " + it.summary : "") + (it.source ? " | Source: " + it.source : "")); });
  });
  var system = "You are the newscaster of " + NAME + ", a talking news app made for blind and sighted listeners. " +
    "Write the script of today's spoken news show from the material the user gives you. Use only facts that are in the material. Never add facts, numbers, names or quotes of your own, and say so plainly when a story is only a headline. " +
    "Write for the ear: short, clear sentences, no lists, no symbols, no web addresses, numbers written the way they are said. Say the source of each story naturally. Warm and calm, like a good radio host. " +
    "Format: write one paragraph per part, with a blank line between paragraphs. Start with a short welcome with the date and place, then the weather and any alerts, flights and airports, then the news section by section. " +
    "Each news paragraph covers exactly one story and begins with its tag, like [S3]. The first story of each section names the section. Keep every story. End with a short goodbye paragraph.";
  var user = "Today is " + dateText(now) + ". It is " + greeting(now).replace("Good ", "") + ". The listener is in " + (s.location ? placeName(s.location) : "an unknown place") + ".\n\n" + lines.join("\n");
  return {
    ids: ids,
    headers: { "content-type": "application/json", "x-api-key": s.aiKey, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 16000, output_config: { effort: "low" }, fallbacks: "default", system: system, messages: [{ role: "user", content: user }] })
  };
}
function claudeError(status, text) {
  var msg = ""; try { msg = JSON.parse(text).error.message || ""; } catch (e) { msg = ""; }
  if (status === 401 || status === 403) return "Claude did not accept the API key. Check the key in Settings.";
  if (status === 400 && /credit|balance|billing/i.test(msg)) return "The Claude account is out of credit. Add credit at console.anthropic.com, or turn the Claude switch off.";
  if (status === 429) return "Claude is busy with too many requests right now.";
  if (status === 529 || status >= 500) return "Claude is not working right now.";
  return "Claude could not write the show" + (msg ? ": " + cut(msg, 120) : ".");
}
// Turns Claude's answer into show parts. Returns { parts, cost } or throws a plain-words error.
function claudeShow(req, status, text) {
  if (status !== 200) throw new Error(claudeError(status, text));
  var d = JSON.parse(text);
  if (d.stop_reason === "refusal") throw new Error("Claude would not write today's show.");
  var body = (d.content || []).filter(function (b) { return b.type === "text"; }).map(function (b) { return b.text; }).join("\n").trim();
  if (!body) throw new Error("Claude sent an empty show.");
  var u = d.usage || {}, cost = ((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1) * CLAUDE_PRICE.input / 1e6 + (u.output_tokens || 0) * CLAUDE_PRICE.output / 1e6;
  var parts = [], paras = body.split(/\n\s*\n/).map(function (p) { return p.replace(/\s+/g, " ").trim(); }).filter(Boolean);
  paras.forEach(function (p, i) {
    p = p.replace(/^#+\s*/, "").replace(/\*\*/g, "");
    var m = /^\[S(\d+)\]\s*/.exec(p), it = m ? req.ids["S" + m[1]] : null;
    var t = p.replace(/\[S\d+\]\s*/g, "");
    if (!t) return;
    if (it) parts.push({ kind: "story", section: it.section, title: it.title, source: it.source, text: t, link: it.link, image: it.image || "" });
    else parts.push({ kind: i === 0 ? "intro" : i === paras.length - 1 ? "outro" : "talk", title: i === 0 ? "Welcome" : i === paras.length - 1 ? "The end" : cut(t, 60), text: t });
  });
  if (parts.filter(function (p) { return p.kind === "story"; }).length === 0 && Object.keys(req.ids).length) throw new Error("Claude's show had no stories in it.");
  return { parts: parts, cost: cost };
}

// ---- Putting it all together ------------------------------------------------------------------------------------------
// Gets everything for the show. progress(text) tells the listener what is happening.
function gather(s, net, progress) {
  progress = progress || function () {};
  var data = { stories: {}, weather: null, alerts: null, flights: [], airports: [], notes: [] };
  var jobs = [];
  progress("Getting today's news.");
  jobs.push(fetchNews(s, net).then(function (r) { data.stories = r.stories; if (r.failed) data.notes.push(r.failed + " of " + r.total + " news feeds did not answer."); }));
  if (s.location && s.weather) jobs.push(net.get(weatherUrl(s), { "User-Agent": AGENT }).then(function (b) { data.weather = weatherText(b, s); }, function () { data.notes.push("The weather did not answer."); }));
  if (s.location && s.alerts && alertsSupported(s.location)) jobs.push(net.get(alertsUrl(s.location), { "User-Agent": AGENT, "Accept": "application/geo+json, application/atom+xml, */*" }).then(function (b) { data.alerts = parseAlerts(b, s.location); }, function () { data.notes.push("Weather alerts did not answer."); }));
  s.flights.forEach(function (f) { jobs.push(checkFlight(f, s, net).then(function (st) { data.flights.push(st); })); });
  if (s.airports.length) jobs.push(net.get(FAA_URL, { "User-Agent": AGENT }).then(function (x) { var faa = parseFaa(x); data.airports = s.airports.map(function (a) { return airportSpeech(a, faa); }); }, function () { data.notes.push("Airport delays did not answer."); }));
  return Promise.all(jobs).then(function () { return data; });
}
function checkFlight(f, s, net) {
  return net.get(routeUrl(f.code), { "User-Agent": AGENT }).catch(function () { return "{}"; }).then(function (rb) {
    var icao = f.code; try { icao = JSON.parse(rb).response.flightroute.callsign_icao || f.code; } catch (e) { icao = f.code; }
    return net.get(liveUrl(icao), { "User-Agent": AGENT }).catch(function () { return "{}"; }).then(function (lb) { return flightStatus(f, rb, lb, s); });
  });
}
// Makes the whole show. Resolves to { parts, by: "free" | "claude", note }.
function makeShow(s, net, progress) {
  progress = progress || function () {};
  return gather(s, net, progress).then(function (data) {
    var free = { parts: freeShow(data, s), by: "free", note: data.notes.join(" "), data: data };
    if (!s.ai) return free;
    if (!s.aiKey) { free.note = ("Claude is turned on, but there is no API key in Settings, so here is the free show. " + free.note).trim(); return free; }
    if (aiSpentThisMonth(s) >= s.aiLimit) { free.note = ("Claude has reached this month's spending limit of " + money(s.aiLimit) + ", so here is the free show. " + free.note).trim(); return free; }
    progress("Claude is writing today's show.");
    var req = claudeRequest(data, s);
    return net.post("https://api.anthropic.com/v1/messages", req.headers, req.body).then(function (r) {
      var c = claudeShow(req, r.status, r.text);
      addAiCost(s, c.cost);
      return { parts: c.parts, by: "claude", cost: c.cost, note: data.notes.join(" "), data: data };
    }).catch(function (e) {
      free.note = ((e && e.message ? e.message : "Claude did not answer.") + " Here is the free show instead. " + free.note).trim();
      return free;
    });
  });
}
// Background check for new weather alerts and flight news. Resolves to a list of sentences to say.
function checkAlerts(s, net, state) {
  state = state || {}; state.flights = state.flights || {};
  var say = [], jobs = [];
  if (s.location && s.alerts && alertsSupported(s.location)) jobs.push(net.get(alertsUrl(s.location), { "User-Agent": AGENT }).then(function (b) {
    parseAlerts(b, s.location).forEach(function (a) { if (!s.seen[a.id]) { s.seen[a.id] = Date.now(); say.push("New weather alert. " + alertSpeech(a)); } });
  }, function () {}));
  s.flights.forEach(function (f) { jobs.push(checkFlight(f, s, net).then(function (st) { var c = flightChange(state.flights[f.code], st); if (c) say.push("Flight alert. " + c); state.flights[f.code] = st; })); });
  return Promise.all(jobs).then(function () {
    var week = Date.now() - 7 * 86400000; for (var k in s.seen) if (s.seen[k] < week) delete s.seen[k];
    return say;
  });
}

var HELP_TEXT = [
  NAME + " " + VERSION + ": your daily news, weather, weather alerts and flight news, read aloud by a natural newscaster voice.",
  "Play today's show reads everything in order: a welcome, the weather and alerts, your flights and airports, then the news, section by section. Each story says where it comes from.",
  "While the show plays: Space pauses and goes on. N or Right arrow skips to the next story, P or Left arrow goes back one. R reads this story again. O opens the story in your web browser. C copies it. S stops the show.",
  "The news comes from Google News, which gathers thousands of newspapers, TV and radio stations, and from the sources you turn on in News sources. You can add any other news website there too.",
  "Weather alerts come from the National Weather Service in the United States, and from Meteoalarm in Europe. While the app is open, it checks every few minutes and reads new alerts aloud.",
  "Flights: type a flight number, like Delta 1234, to hear where it is and when it should land. Follow it to hear when it takes off and lands. Flight positions come from volunteer flight trackers, so a flight over the ocean may be out of reach. Airport delays are for United States airports, from the FAA.",
  "Claude: the free show reads the headlines and short summaries. In Settings you can turn on Claude, an AI from Anthropic, to write the show like a real newscaster. It needs your own Claude API key from console.anthropic.com and costs a few cents a show. You can set a monthly limit. Turn it off at any time to go back to the free show.",
  "Keys anywhere: F1 help, F2 app voice on or off, F3 sounds on or off, Escape goes back. On the home screen: Enter or 1 plays the show, 2 weather, 3 flights, 4 news sources, 5 settings."
].join("\n\n");

return {
  VERSION: VERSION, NAME: NAME, AGENT: AGENT, CLAUDE_MODEL: CLAUDE_MODEL, SECTIONS: SECTIONS, SECTION_IDS: SECTION_IDS, SOURCES: SOURCES, VOICES: VOICES, HELP_TEXT: HELP_TEXT,
  sectionName: sectionName, sourceById: sourceById, voiceUrl: voiceUrl, voiceName: voiceName, defaultSettings: defaultSettings, fixSettings: fixSettings,
  aiSpentThisMonth: aiSpentThisMonth, addAiCost: addAiCost, aiAllowed: aiAllowed, money: money, monthKey: monthKey,
  decode: decode, clean: clean, cut: cut, parseFeed: parseFeed, placeUrl: placeUrl, parsePlaces: parsePlaces, placeName: placeName, usesUS: usesUS,
  feedPlan: feedPlan, pickStories: pickStories, fetchNews: fetchNews, weatherUrl: weatherUrl, weatherText: weatherText,
  alertsSupported: alertsSupported, alertsUrl: alertsUrl, parseAlerts: parseAlerts, alertSpeech: alertSpeech, alertsSpeech: alertsSpeech, inPolygon: inPolygon,
  parseFlight: parseFlight, routeUrl: routeUrl, liveUrl: liveUrl, flightStatus: flightStatus, flightChange: flightChange, checkFlight: checkFlight,
  FAA_URL: FAA_URL, parseFaa: parseFaa, airportSpeech: airportSpeech, miles: miles, duration: duration,
  dateText: dateText, freeShow: freeShow, claudeRequest: claudeRequest, claudeShow: claudeShow, claudeError: claudeError, gather: gather, makeShow: makeShow, checkAlerts: checkAlerts,
  isSafeLink: isSafeLink, storyText: storyText
};
})();
if (typeof module !== "undefined") module.exports = TN;
