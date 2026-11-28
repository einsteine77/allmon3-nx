/* Allmon3 NX — demo data (loaded only with ?demo). Simulates the Allmon3 API,
   websocket feed, the deviation meter and the FN02 repeater list. */
"use strict";
window.NX_DEMO = true;
// demo settings (a real install gets these from nx/config.json)
window.NX_CONFIG = {
  homeCallsign: "WA2HKS",
  meterPublicUrl: "https://github.com/einsteine77/asl3-deviation-meter",
  mapTowns: [
    ["Niagara Falls", 43.0962, -79.0377], ["Lockport", 43.1706, -78.6903], ["Batavia", 42.998, -78.1875],
    ["St. Catharines", 43.1594, -79.2469], ["Dunkirk", 42.4795, -79.3339], ["East Aurora", 42.7678, -78.6134],
  ],
};
const Demo = (() => {
  const t0 = Date.now();
  const nodes = {
    "52515": {
      DESC: "WA2HKS 444.0000+ Buffalo, NY", UPTIME: 2 * 86400 + 6 * 3600 + 21 * 60,
      CONNS: {
        "42230":  { DESC: "N4NJJ Command and Control Sin City Repeater Group, Inc.", SSU: 177, CT: 3 * 3600 + 1904, DIR: "IN" },
        "527631": { DESC: "N2UGS East Coast HUB Buffalo, NY", SSU: 38949, CT: 51 * 3600 + 1466, DIR: "IN" },
        "1999":   { DESC: "EchoLink N2UGS-L/R", SSU: 84365, CT: 54 * 3600 + 1250, DIR: "IN" },
        "1998":   { DESC: "DVSWITCH on DMR Brandmeister TG 3167813", SSU: 113896, CT: 54 * 3600 + 1251, DIR: "IN" },
        "61337":  { DESC: "KE2BYT Springville, NY", SSU: -1, CT: 29 * 3600 + 2921, DIR: "IN" },
        "641870": { DESC: "KT7JOE 433.2700 Las Vegas, Nevada", SSU: -1, CT: 7 * 3600 + 2333, DIR: "IN" },
        "679910": { DESC: "KF7MLE OUT IN THE BOONDOCKS", SSU: -1, CT: 54 * 3600 + 1246, DIR: "IN" },
        "WA1DXP": { DESC: "Direct Client", SSU: -1, CT: 59 * 60 + 47, DIR: "IN" },
      },
    },
    "527631": {
      DESC: "N2UGS East Coast HUB Buffalo, NY", UPTIME: 7 * 86400 + 2 * 3600 + 4 * 60,
      CONNS: { "52515": { DESC: "WA2HKS 444.0000+ Buffalo, NY", SSU: 5, CT: 51 * 3600 + 1467, DIR: "OUT" } },
    },
    "1999": {
      DESC: "EchoLink N2UGS-L/R", UPTIME: 2 * 86400 + 6 * 3600 + 21 * 60,
      CONNS: {
        "52515":  { DESC: "WA2HKS 444.0000+ Buffalo, NY", SSU: 5, CT: 54 * 3600 + 1251, DIR: "OUT" },
        "527633": { DESC: "N2UGS EchoLink N2UGS-L/R Buffalo, NY", SSU: 84365, CT: 54 * 3600 + 1250, DIR: "OUT" },
      },
    },
    "1998": {
      DESC: "DVSWITCH on DMR Brandmeister TG 3167813", UPTIME: 2 * 86400 + 6 * 3600 + 21 * 60,
      CONNS: { "52515": { DESC: "WA2HKS 444.0000+ Buffalo, NY", SSU: 6, CT: 54 * 3600 + 1251, DIR: "OUT" } },
    },
    "1997": { DESC: "DVSWITCH on P25 Reflector 52515", UPTIME: 2 * 86400 + 6 * 3600 + 21 * 60, CONNS: {} },
    "527633": {
      DESC: "N2UGS EchoLink N2UGS-L/R Buffalo, NY", UPTIME: 5 * 86400 + 2 * 3600 + 47 * 60,
      CONNS: {
        "1999":    { DESC: "EchoLink N2UGS-L/R", SSU: 5, CT: 54 * 3600 + 1250, DIR: "IN" },
        "649378":  { DESC: "MB5HT SVXLINK SvxLink", SSU: -1, CT: 54 * 3600 + 3579, DIR: "IN" },
        "3339434": { DESC: "N2PBF - Echolink", SSU: -1, CT: 5 * 3600 + 2300, DIR: "IN" },
      },
    },
  };
  const talkers = ["42230", "527631", "1999", "1998", "61337", "WA1DXP"];
  // keyup script: [startSec, durSec, who]  ('local' = RF on repeater input)
  const script = [];
  let s = 2;
  for (let i = 0; i < 200; i++) {
    const who = i % 7 === 5 ? "tele" : i % 3 === 1 ? "local" : talkers[(i * 7) % talkers.length];
    const dur = 4 + ((i * 37) % 11);
    script.push([s, dur, who]);
    s += dur + 2 + ((i * 13) % 9);
  }
  const at = (sec) => script.find(([a, d]) => sec >= a && sec < a + d);
  const lastEnd = {};

  function snapshot(n) {
    const sec = (Date.now() - t0) / 1000;
    const base = nodes[n];
    const cur = at(sec);
    const out = { DESC: base.DESC, UPTIME: Math.floor(base.UPTIME + sec), RXKEYED: false, TXKEYED: false, TXEKEYED: false, CONNKEYED: false, CONNKEYEDNODE: null, CONNS: {} };
    for (const [id, c] of Object.entries(base.CONNS)) {
      const le = lastEnd[n + id];
      let ssu = c.SSU < 0 ? -1 : c.SSU + Math.floor(sec);
      if (le != null) ssu = Math.floor(sec - le);
      out.CONNS[id] = { DESC: c.DESC, IP: "0", DIR: c.DIR, CTIME: fmt(c.CT + sec), CSTATE: "ESTABLISHED", MODE: "Transceive", SSK: ssu < 0 ? -1 : ssu, SSU: ssu, PTT: false };
    }
    if (cur) {
      const [a, d, who] = cur;
      if (n === "52515") {
        if (who === "local") { out.RXKEYED = true; out.TXKEYED = true; }
        else if (who === "tele") { out.TXKEYED = true; }
        else { out.CONNKEYED = true; out.TXKEYED = true; out.CONNKEYEDNODE = who; }
        for (const k of Object.keys(lastEnd)) if (k === n + who) lastEnd[k] = a + d;
        if (who !== "local") lastEnd[n + who] = a + d;
      } else if (n === "527631" && who !== "tele") {
        out.CONNKEYED = true; out.TXKEYED = true; out.CONNKEYEDNODE = "52515";
        lastEnd[n + "52515"] = a + d;
      }
    }
    return out;
  }
  const fmt = (s) => { s = Math.floor(s); const p = (x) => String(x).padStart(2, "0"); return `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };

  // meter v2 snapshot (same shape as the MIGHTY 444 Meter's /api/stream)
  let devHold = null, holdT = 0, peak = -96, peakT = 0, cur = null, dev = 0;
  const hist = [];
  // a little pre-existing history so the rail isn't empty on load
  [[95, 6.2, "local"], [210, 22.0, "tele"], [340, 9.4, "527631"], [512, 3.1, "local"], [760, 12.8, "42230"]].forEach(([ago, d, who], i) => {
    const ended = Date.now() / 1000 - ago;
    hist.push({ ended, started: ended - d, duration_s: d, direction: who === "local" ? "rx" : "tx", talkers: who === "local" || who === "tele" ? [] : [who], average_deviation_khz: who === "tele" ? 2.1 : 3.4 + i * 0.1, max_deviation_khz: who === "tele" ? 2.6 : 4.3 + (i % 3) * 0.45, peak_dbfs: -0.4 - i * 0.1 });
  });
  function meter() {
    const sec = (Date.now() - t0) / 1000;
    const c = at(sec);
    const who = c ? c[2] : null;
    const direction = !who ? null : who === "local" ? "rx" : "tx";
    const talkersNow = who && who !== "local" && who !== "tele" ? [who] : [];
    let db = -96, d = null;
    if (direction) {
      const gap = who !== "tele" && Math.sin(sec * 2.3) > 0.55;              // pauses between words
      const target = who === "tele" ? 2.2 + Math.sin(sec * 20) * 0.2 : 3.5 + 1.3 * Math.sin(sec * 1.7) + (Math.random() - 0.5) * 1.1 + (who === "WA1DXP" ? 0.9 : 0);
      dev = gap ? dev * 0.5 : dev * 0.55 + Math.max(0.3, target) * 0.45;
      d = gap ? null : dev;
      db = gap ? -58 : -14 + (dev - 4) * 3 + (Math.random() - 0.5) * 4;
      if (!cur || cur.who !== who) {
        if (cur) endCur();
        cur = { who, start: Date.now() / 1000, direction, talkers: talkersNow, max_deviation_khz: null, sum: 0, n: 0, pk: -96 };
      }
      if (d != null) { cur.max_deviation_khz = Math.max(cur.max_deviation_khz ?? 0, d); cur.sum += d; cur.n++; }
      cur.pk = Math.max(cur.pk, db);
      if (d != null && (devHold == null || d > devHold)) { devHold = d; holdT = Date.now(); }
    } else if (cur) endCur();
    if (Date.now() - holdT > 2000) devHold = d;
    if (db > peak || Date.now() - peakT > 3000) { peak = db; peakT = Date.now(); }
    const wf = [];
    for (let i = 0; i < 200; i++) wf.push(direction && d != null ? Math.max(-1, Math.min(1, (dev / 5.5) * (Math.sin(i * 0.31 + sec * 9) * 0.7 + Math.sin(i * 0.93 + sec * 4) * 0.3) + (Math.random() - 0.5) * 0.06)) : 0);
    return {
      v: "2.0.0", node: "52515", t: Date.now() / 1000, online: true, ami: true, direction,
      rx_keyed: direction === "rx", tx_keyed: direction === "tx", talkers: talkersNow, links: 7,
      dbfs: db, lv: [db, db - 1.5], burst_peak_dbfs: db, peak_dbfs: peak,
      deviation_khz: d, max_deviation_khz: devHold, calibrated: true, cal: { rx: true, tx: true },
      tx_active: !!direction,
      current: cur ? { start: cur.start, max_deviation_khz: cur.max_deviation_khz } : null,
      tx_history: hist, channel: "app_rpt outstream · node 52515", listen: true, waveform: wf,
    };
  }
  function endCur() {
    const ended = Date.now() / 1000;
    hist.unshift({ ended, started: cur.start, duration_s: ended - cur.start, direction: cur.direction, talkers: cur.talkers, average_deviation_khz: cur.n ? cur.sum / cur.n : null, max_deviation_khz: cur.max_deviation_khz, peak_dbfs: Math.min(0, cur.pk) });
    hist.length = Math.min(hist.length, 10);
    cur = null;
  }

  // repeaters (timestamps shifted so the sample looks live)
  let repCache = null;
  function repeaters() {
    if (repCache) return repCache;
    const x = new XMLHttpRequest();
    x.open("GET", "nx/repeaters.sample.json", false);
    try { x.send(); repCache = JSON.parse(x.responseText); } catch { return null; }
    const shift = Date.now() - Date.parse("2026-11-20T02:00:00Z");
    repCache.repeaters.forEach((r) => { if (r.lastActiveUtc) r.lastActiveUtc = new Date(Date.parse(r.lastActiveUtc + "Z") + shift).toISOString(); });
    repCache.updated = new Date(Date.now() - 4 * 60000).toISOString();
    repCache.activeNets = ["d0736ead-a1a7-4637-b9f7-2ac3992165a9"];
    return repCache;
  }

  // live activity: a few repeaters active at a time, rotating slowly (like Feedline's feed)
  function activity() {
    const reps = repeaters();
    if (!reps) return null;
    const ids = reps.repeaters.map((r) => r.repeaterId);
    const home = reps.repeaters.find((r) => r.callsign === "WA2HKS");
    const slot = Math.floor((Date.now() - t0) / 15000);
    const rf = [home && home.repeaterId, ids[(slot * 7) % ids.length], ids[(slot * 7 + 11) % ids.length], ids[(slot * 3 + 5) % ids.length]].filter(Boolean);
    const heard = {}; const now = new Date().toISOString();
    rf.forEach((i) => (heard[i] = now));
    return { updated: now, pollSec: 10, rf: [...new Set(rf)], nets: {}, heard };
  }

  // saved log (what nx-feedline writes to txlog.json): ~3 days of history
  let logCache = null;
  function txlog() {
    if (!logCache) {
      const e = [], now = Date.now() / 1000, who = ["local", "527631", "tele", "42230", "local", "61337", "WA1DXP", "local", "1999"];
      let t = now - 15 * 60;
      for (let i = 0; t > now - 3 * 86400; i++) {
        const w = who[(i * 5 + (i >> 3)) % who.length];
        const d = w === "tele" ? 18 + (i % 9) : 2 + ((i * 37) % 23) + (i % 4) * 0.3;
        const mx = w === "tele" ? 2.4 + (i % 3) * 0.1 : 3.6 + ((i * 13) % 17) / 10;
        e.push({ ended: t, started: t - d, duration_s: d, direction: w === "local" ? "rx" : "tx", talkers: w === "local" || w === "tele" ? [] : [w], average_deviation_khz: mx - 0.9, max_deviation_khz: mx, peak_dbfs: -0.2 - (i % 7) / 10 });
        t -= 120 + ((i * 97) % 2400) + (new Date(t * 1000).getHours() < 6 ? 3600 : 0);
      }
      logCache = { updated: new Date().toISOString(), node: "52515", count: e.length, entries: e };
    }
    return logCache;
  }

  let authed = false;
  return {
    async api(url) {
      if (url === "master/node/listall") return ["52515", "527631", "1999", "1998", "1997", "527633"];
      if (url === "master/ui/custom/html") return { HEADER_TITLE: "The MIGHTY 444 WA2HKS Repeater | ASL Node #52515 | EchoLink N2UGS-L/R", HEADER_LOGO: "", HOME_BUTTON_URL: "index.html", CONFIG_MENU_SINGLE_TARGET: "_self" };
      if (url === "master/ui/custom/menu") return {};
      if (url === "master/ui/custom/overrides") return {};
      if (url === "master/auth/check") return authed ? "Logged In" : { SECURITY: "Not logged in" };
      if (url === "master/auth/logout") { authed = false; return { SECURITY: "Logged out" }; }
      if (url === "master/ui/custom/commands") return { "'rpt stats @'": "Node statistics", "'rpt lstats @'": "Link statistics", "'rpt nodes @'": "Connected nodes", "'core show uptime'": "Asterisk uptime" };
      if (url.startsWith("master/ui/custom/nodecommands/")) return {};
      if (/^master\/node\/\d+\/config$/.test(url)) return { statport: 16700, iframepre: null, iframepost: url.includes("52515") ? "nx/announce-demo.html" : null };
      throw new Error("demo: " + url);
    },
    async post(url, data) {
      if (url === "master/login") { authed = true; return { SUCCESS: "Logged In" }; }
      if (url === "master/cmd") return { SUCCESS: btoa(`(demo) ${data.cmd}\nOK`) };
      return { ERROR: "demo" };
    },
    attach(n) {
      const push = () => onNodeData(n, snapshot(n));
      setTimeout(push, 300 + Math.random() * 400);
      setInterval(push, 1000);
    },
    meter, repeaters, activity, txlog,
  };
})();
