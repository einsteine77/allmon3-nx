/*
 * Allmon3 NX console — https://github.com/einsteine77/allmon3-nx
 * A drop-in front end for the stock Allmon3 (AllStarLink 3) daemon. Uses the same
 * API as the classic UI: master/* (HTTP) and ws/<statport> (WebSocket).
 * Optional extras: the ASL3 Deviation Meter (proxied at meter/) and nearby repeaters
 * from the Feedline Labs directory (nx/repeaters.json, written by nx-feedline).
 * Settings: nx/config.json (written by install.sh) — see README.md.
 * Extras: deviation meter (via /allmon3/meter/ proxy) and area repeaters
 * (nx/repeaters.json, written by nx-repeaters.py from Feedline Labs ARD).
 */
"use strict";

// ---------------------------------------------------------------------------
// Settings (override any of these in nx/config.json)
// ---------------------------------------------------------------------------
const CFG = {
  meterUrl: "meter/",                 // proxied by Apache to the meter (install.sh)
  meterNode: null,                    // null = use the node the meter reports
  meterMaxKhz: 6,                     // full-scale of the deviation bar
  meterWarnKhz: 4.5,                  // amber from here
  meterLimitKhz: 5,                   // red from here (wideband FM)
  meterPublicUrl: "",                 // "open full meter" link; "" = http://<this host>:<meterPort>/
  meterPort: 8090,                    // the meter's own web port (install.sh fills this in)
  repeatersUrl: "nx/repeaters.json",
  repeatersRefreshMs: 5 * 60 * 1000,
  activityUrl: "nx/activity.json",     // live RF activity, written every 10 s by nx-feedline on the node
  activityPollMs: 10000,
  txlogUrl: "nx/txlog.json",           // saved transmission history, written by nx-feedline on the node
  txRailRows: 25,                      // rows shown in the right-hand table
  homeCallsign: "",                   // your repeater's callsign, highlighted in the area list
  primaryNode: null,                   // full-width card; null = first node in the list
  timelineMinutes: 15,
  panelsOpen: false,                  // iframepre/iframepost panels (announcement manager) start collapsed
  panelMaxHeight: 380,                // px; taller content scrolls inside the panel
  mapCenter: null,                    // normally taken from repeaters.json
  mapCenterName: "",
  mapTowns: [],                       // [["Town", lat, lon], ...]; empty = derived from the repeater list

};

const DEMO = new URLSearchParams(location.search).has("demo") || window.NX_DEMO === true;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const hms = (s) => { s = Math.max(0, Math.floor(s)); return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; };
const mss = (s) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600); return h ? `${h}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
function dhms(sec) {
  sec = Number(sec);
  if (!Number.isFinite(sec) || sec <= 0) return "—";
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? `${d}d ${h}h ${pad(m)}m` : `${h}h ${pad(m)}m`;
}
function rel(sec) {
  if (sec == null || sec < 0) return "never";
  if (sec < 5) return "just now";
  if (sec < 60) return `${Math.floor(sec)}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ${Math.floor(sec % 3600 / 60)}m ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}
function milesBetween(a, b, c, d) {
  const r = Math.PI / 180, h = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}
function parseHMS(str) {
  const p = String(str || "").split(":").map(Number);
  if (p.length !== 3 || p.some(isNaN)) return null;
  return p[0] * 3600 + p[1] * 60 + p[2];
}
const store = {
  get(k, d) { try { const v = localStorage.getItem("nx." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("nx." + k, JSON.stringify(v)); } catch {} },
};

async function api(url) {
  if (DEMO) return Demo.api(url);
  const r = await fetch(url, { credentials: "same-origin" });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const j = await r.json();
  if ("SUCCESS" in j) return j.SUCCESS;
  if ("SECURITY" in j) return { SECURITY: j.SECURITY };
  if ("ERROR" in j) throw new Error(j.ERROR);
  return j;
}
async function apiPost(url, data) {
  if (DEMO) return Demo.post(url, data);
  const r = await fetch(url, { method: "POST", body: new URLSearchParams(data), credentials: "same-origin" });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
function toast(msg, kind = "ok") {
  const t = document.createElement("div");
  t.className = `toast ${kind}`;
  t.textContent = msg;
  $("#toasts").appendChild(t);
  setTimeout(() => t.remove(), 4200);
}

const ICON = {
  idle: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4 4 10-10"/></svg>',
  local: '<svg viewBox="0 0 24 24"><path d="M12 3v10"/><path d="M8 7a5 5 0 0 0 8 0"/><path d="M5 5a9 9 0 0 0 14 0"/><circle cx="12" cy="17" r="2"/><path d="M12 19v2"/></svg>',
  net: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  tele: '<svg viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>',
  remote: '<svg viewBox="0 0 24 24"><path d="M4 12h4l3-8 4 16 3-8h2"/></svg>',
  err: '<svg viewBox="0 0 24 24"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
  map: '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M8 7.5l3 8.5M16 7.5l-3 8.5M8.5 6h7"/></svg>',
  stats: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
  term: '<svg viewBox="0 0 24 24"><path d="M4 17l6-5-6-5M12 19h8"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  in: '<svg viewBox="0 0 24 24"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
  out: '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M3 10l9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/></svg>',
  login: '<svg viewBox="0 0 24 24"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/></svg>',
  logout: '<svg viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>',
  tower: '<svg viewBox="0 0 24 24"><path d="M12 10l-4 11M12 10l4 11M9.5 16h5"/><circle cx="12" cy="8" r="2"/><path d="M7.8 4.8a6 6 0 0 0 0 6.4M16.2 4.8a6 6 0 0 1 0 6.4"/></svg>',
  gauge: '<svg viewBox="0 0 24 24"><path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l4-6"/></svg>',
};

const STATE_INFO = {
  idle:   { label: "Idle",            icon: ICON.idle },
  local:  { label: "Local RF",        icon: ICON.local },
  net:    { label: "Network",         icon: ICON.net },
  tele:   { label: "Telemetry",       icon: ICON.tele },
  remote: { label: "Remote keyed",    icon: ICON.remote },
  err:    { label: "Unavailable",     icon: ICON.err },
  wait:   { label: "Connecting",      icon: ICON.clock },
};
const STATE_COLOR_VAR = { idle: "--idle", local: "--local", net: "--net", tele: "--tele", remote: "--remote", err: "--err" };

// Node-number classification for badges
function connType(id) {
  if (!/^\d+$/.test(id)) return { k: "web", t: "Client" };
  const n = Number(id);
  if (id.length === 7 && id.startsWith("3")) return { k: "el", t: "EchoLink" };
  if (n < 2000) return { k: "priv", t: "Private" };
  return { k: "asl", t: "ASL" };
}

// ---------------------------------------------------------------------------
// App state
// ---------------------------------------------------------------------------
const App = {
  nodes: [],                // monitored node ids (strings)
  N: {},                    // per-node state
  loggedIn: false,
  overrides: {},
  custom: {},
  selected: null,           // { node, target }
  filter: "",
  feed: [],
};

function nodeState(info) {
  const { RXKEYED: rx, TXKEYED: tx, TXEKEYED: txe, CONNKEYED: ck } = info;
  if (rx && tx) return "local";
  if (rx && !tx) return "local";
  if (ck && tx && !rx) return "net";
  if (tx && !rx && !ck) return "tele";
  if (!tx && !rx && !txe && ck) return "remote";
  return "idle";
}
const isTalk = (s) => s === "local" || s === "net";

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
window.addEventListener("DOMContentLoaded", boot);

async function boot() {
  applyPrefs();
  bindChrome();
  startClock();

  try {
    const cfg = await fetch("nx/config.json", { cache: "no-store" });
    if (cfg.ok) Object.assign(CFG, await cfg.json());
  } catch {}
  if (window.NX_CONFIG) Object.assign(CFG, window.NX_CONFIG);
  if (!CFG.meterPublicUrl) CFG.meterPublicUrl = `http://${location.hostname}:${CFG.meterPort || 8090}`;
  CFG.meterPublicUrl = CFG.meterPublicUrl.replace(/\/+$/, "");

  try {
    if (location.hash.length > 1) {
      App.nodes = location.hash.slice(1).split(",").map((s) => s.trim()).filter(Boolean);
    } else {
      App.nodes = (await api("master/node/listall")).map(String);
    }
  } catch (e) {
    $("#dash").innerHTML = `<div class="node s-err"><div class="err-box"><b>Can't reach the Allmon3 service.</b><br>${esc(e.message)}<br>Check <code>systemctl status allmon3</code> and the Apache proxy, then reload.</div></div>`;
    return;
  }

  customizeUI();
  checkAuth();
  setInterval(checkAuth, 15 * 60 * 1000);
  api("master/ui/custom/overrides").then((o) => { App.overrides = o || {}; }).catch(() => {});

  buildDash();
  buildNav();
  for (const n of App.nodes) connectNode(n);

  Listen.init();
  Meter.start();
  TxLog.start();
  Repeaters.start();

  window.addEventListener("hashchange", () => location.reload());
  requestAnimationFrame(tickTimelines);
  setInterval(tickSecond, 1000);
}

// ---------------------------------------------------------------------------
// Chrome: theme, density, sidebar, search, keys, clock
// ---------------------------------------------------------------------------
function applyPrefs() {
  document.documentElement.dataset.theme = store.get("theme", "dark");
  document.body.classList.toggle("compact", store.get("compact", false));
}
function bindChrome() {
  $("#theme-btn").onclick = () => { const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; document.documentElement.dataset.theme = t; store.set("theme", t); drawAllTimelines(true); };
  $("#density-btn").onclick = () => { const c = !document.body.classList.contains("compact"); document.body.classList.toggle("compact", c); store.set("compact", c); };
  $("#menu-btn").onclick = () => document.body.classList.add("nav-open");
  $("#scrim").onclick = () => document.body.classList.remove("nav-open");
  $("#search").addEventListener("input", (e) => {
    App.filter = e.target.value.trim().toLowerCase();
    e.target.closest(".search").classList.toggle("has-q", !!App.filter);
    for (const n of App.nodes) renderConns(n);
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, select, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "/") { e.preventDefault(); $("#search").focus(); }
    else if (e.key === "t" || e.key === "T") $("#theme-btn").click();
    else if (e.key === "d" || e.key === "D") $("#density-btn").click();
  });
  $("#modal").addEventListener("close", () => { $("#modal").classList.remove("wide", "xwide"); });
}
function startClock() {
  const f = () => {
    const d = new Date();
    $("#clk-local").textContent = d.toLocaleTimeString([], { hour12: false });
    $("#clk-utc").textContent = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}Z`;
  };
  f(); setInterval(f, 1000);
}

async function customizeUI() {
  try {
    const c = await api("master/ui/custom/html");
    App.custom = c || {};
    if (c.HEADER_TITLE) {
      $("#title").innerHTML = c.HEADER_TITLE;          // admin-controlled HTML from web.ini
      document.title = $("#title").textContent;
      App.baseTitle = document.title;
    }
    if (c.HEADER_LOGO) { const l = $("#header-logo"); l.src = `img/${c.HEADER_LOGO}`; l.hidden = false; }
    if (c.HOME_BUTTON_URL) $("#home-link").href = c.HOME_BUTTON_URL;
  } catch {}
}

// ---------------------------------------------------------------------------
// Navigation (supports menu.ini custom menus)
// ---------------------------------------------------------------------------
async function buildNav() {
  const nav = $("#nav");
  const page = location.pathname.split("/").pop() || "index.html";
  const linkFor = (v) => {
    let target = App.custom.CONFIG_MENU_SINGLE_TARGET || "_self";
    const m = String(v).match(/_(blank|self|parent|top)$/);
    if (m) { target = "_" + m[1]; v = v.slice(0, -m[0].length); }
    if (/^[0-9,]+$/.test(v)) return { href: `${page}#${v}`, target: "_self", nodes: v.split(",") };
    return { href: v, target, nodes: null };
  };
  const item = (label, v) => {
    const l = linkFor(v);
    const active = l.nodes && location.hash.slice(1) === l.nodes.join(",");
    const dot = l.nodes && l.nodes.length === 1 ? `<i class="nav-dot" data-dot="${esc(l.nodes[0])}"></i>` : `<i class="nav-dot"></i>`;
    return `<a href="${esc(l.href)}" target="${esc(l.target)}" class="${active ? "active" : ""}">${dot}<span class="nav-stack"><span class="nav-num">${esc(label)}</span></span></a>`;
  };

  let html = `<a href="${esc(App.custom.HOME_BUTTON_URL || page)}" class="nav-home ${location.hash ? "" : "active"}">${ICON.home}<span>All nodes</span></a>`;
  let menu = {};
  try { menu = await api("master/ui/custom/menu"); } catch {}

  if (menu && Object.keys(menu).length) {
    for (const maj of Object.keys(menu)) {
      for (const label of Object.keys(menu[maj])) {
        const arr = [].concat(menu[maj][label]);
        const type = (arr.find((i) => i && i.type) || {}).type;
        const entries = arr.filter((i) => i && !i.type).flatMap((o) => Object.entries(o));
        if (type === "menu") {
          html += `<details open><summary><i class="nav-dot"></i><span>${esc(label)}</span></summary><div class="sub">${entries.map(([l, v]) => item(l, v)).join("")}</div></details>`;
        } else {
          html += entries.map(([l, v]) => item(l, v)).join("");
        }
      }
    }
  } else {
    let all = App.nodes;
    try { all = (await api("master/node/listall")).map(String); } catch {}
    for (const n of all) {
      const active = location.hash.slice(1) === n;
      html += `<a href="${page}#${esc(n)}" class="${active ? "active" : ""}"><i class="nav-dot" data-dot="${esc(n)}"></i><span class="nav-stack"><span class="nav-num">${esc(n)}</span><span class="nav-desc" data-navdesc="${esc(n)}"></span></span></a>`;
    }
  }
  nav.innerHTML = html;
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) document.body.classList.remove("nav-open"); });
  for (const n of App.nodes) updateNavDot(n);
}
function updateNavDot(n) {
  const st = App.N[n];
  if (!st) return;
  document.querySelectorAll(`[data-dot="${CSS.escape(n)}"]`).forEach((d) => { d.className = `nav-dot s-${st.state}`; });
  document.querySelectorAll(`[data-navdesc="${CSS.escape(n)}"]`).forEach((d) => { d.textContent = st.desc || ""; });
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
async function checkAuth() {
  let ok = false;
  try { ok = (await api("master/auth/check")) === "Logged In"; } catch {}
  if (App.loggedIn !== ok) document.querySelectorAll(".panel-fold iframe[src]").forEach((f) => { f.src = f.src; });
  App.loggedIn = ok;
  document.body.classList.toggle("logged-in", ok);
  $("#auth-box").innerHTML = ok
    ? `<div class="user-chip"><span class="av">OP</span><span class="who">Signed in<small>commands enabled</small></span><button class="icon-btn" id="logout-btn" title="Sign out" aria-label="Sign out">${ICON.logout}</button></div>`
    : `<button class="btn btn-block" id="login-btn">${ICON.login} Sign in</button>`;
  if (ok) $("#logout-btn").onclick = doLogout; else $("#login-btn").onclick = openLogin;
  for (const n of App.nodes) renderConns(n);
}
function openLogin() {
  openModal("Sign in", `
    <form id="login-form" autocomplete="on">
      <div class="field"><label for="lg-user">Username</label><input class="input" id="lg-user" name="user" autocomplete="username" required></div>
      <div class="field"><label for="lg-pass">Password</label><input class="input" id="lg-pass" name="pass" type="password" autocomplete="current-password" required></div>
      <div id="lg-msg"></div>
      <div class="modal-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn btn-primary" id="lg-go">Sign in</button></div>
    </form>`);
  $("#lg-user").focus();
  $("#login-form").onsubmit = async (e) => {
    e.preventDefault();
    $("#lg-go").disabled = true;
    try {
      const r = await apiPost("master/login", { user: $("#lg-user").value, pass: $("#lg-pass").value, action: "login" });
      if (r && r.SUCCESS) { closeModal(); toast("Signed in"); await checkAuth(); return; }
      $("#lg-msg").innerHTML = `<p class="hint" style="color:var(--err)">Login failed. Check the username and password.</p>`;
    } catch (err) {
      $("#lg-msg").innerHTML = `<p class="hint" style="color:var(--err)">${esc(err.message)}</p>`;
    }
    $("#lg-go").disabled = false;
  };
}
async function doLogout() {
  try { await api("master/auth/logout"); } catch {}
  toast("Signed out");
  checkAuth();
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------
function openModal(title, html, wide = false) {
  const m = $("#modal");
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = html;
  m.classList.toggle("wide", wide);
  m.querySelectorAll("[data-close]").forEach((b) => (b.onclick = closeModal));
  if (!m.open) m.showModal();
}
function closeModal() { const m = $("#modal"); if (m.open) m.close(); }

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
function buildDash() {
  const dash = $("#dash");
  dash.innerHTML = "";
  App.nodes.forEach((n, i) => {
    App.N[n] = { state: "wait", desc: "", info: null, samples: [], txStart: 0, keyups: 0, talkMs: 0, lastTick: Date.now(), lastKeyed: null, feedItem: null };
    const el = document.createElement("article");
    const primary = App.nodes.length === 1 || n === String(CFG.primaryNode || App.nodes[0]);
    el.dataset.layout = primary ? "primary" : "compact";
    el.className = `node s-idle ${el.dataset.layout}`;
    el.id = `node-${n}`;
    el.style.animationDelay = `${i * 60}ms`;
    el.innerHTML = `
      <div class="ifr" data-pre></div>
      <div class="node-head">
        <a class="node-id" href="https://stats.allstarlink.org/stats/${encodeURIComponent(n)}" target="_blank" rel="noopener" title="ASL stats">${esc(n)}</a>
        <div class="node-title">
          <h2 data-desc><span class="skel" style="display:block;width:260px"></span></h2>
          <div class="node-chips">
            <span class="chip" title="Connections">${ICON.users}<b data-nconn>0</b> conns</span>
            <span class="chip" title="Asterisk uptime">${ICON.clock}up <b data-up>—</b></span>
            <span class="chip" title="Key-ups since page load">key-ups <b data-keyups>0</b></span>
            <span class="chip" title="Talk time since page load">talk <b data-talk>00:00</b></span>
          </div>
        </div>
        <div class="node-actions">
          <a class="icon-btn" href="https://stats.allstarlink.org/stats/${encodeURIComponent(n)}/networkMap" target="_blank" rel="noopener" title="Network map">${ICON.map}</a>
          <a class="icon-btn" href="https://stats.allstarlink.org/stats/${encodeURIComponent(n)}" target="_blank" rel="noopener" title="ASL stats">${ICON.stats}</a>
          <button class="icon-btn" data-act="link" title="Link commands">${ICON.link}</button>
          <button class="icon-btn" data-act="cli" title="System commands">${ICON.term}</button>
        </div>
      </div>
      <div class="band">
        <div class="band-state">
          <div class="band-ico" data-bico>${ICON.clock}</div>
          <div><div class="band-label" data-blabel>Connecting</div><div class="band-sub" data-bsub>Opening live feed…</div></div>
        </div>
        <div class="band-mid"><div class="eq"><i></i><i></i><i></i><i></i><i></i><i></i></div></div>
        <div class="band-timer" data-timer></div>
      </div>
      <div class="meter-slot" data-meter></div>
      <div class="tl-wrap">
        <div class="tl-meta"><span>Activity · last <b>${CFG.timelineMinutes} min</b></span><span data-tlstat></span></div>
        <canvas class="tl" data-tl height="26"></canvas>
      </div>
      <div class="conns" data-conns><div class="skel" style="margin:12px 8px"></div><div class="skel" style="margin:12px 8px;width:70%"></div></div>
      <div class="ifr" data-post></div>`;
    el.querySelector('[data-act="link"]').onclick = () => openLinkModal(n);
    el.querySelector('[data-act="cli"]').onclick = () => openCliModal(n);
    el.querySelector("[data-conns]").addEventListener("click", (e) => onConnClick(n, e));
    dash.appendChild(el);
  });
}

function connectNode(n) {
  api(`master/node/${n}/config`).then((cfg) => {
    const el = $(`#node-${n}`);
    if (cfg.iframepre) el.querySelector("[data-pre]").appendChild(foldPanel(cfg.iframepre));
    if (cfg.iframepost) el.querySelector("[data-post]").appendChild(foldPanel(cfg.iframepost));
    if (DEMO) { Demo.attach(n); return; }
    const base = location.pathname.replace(/[^/]*$/, "");
    const url = `${location.protocol.replace("http", "ws")}//${location.host}${base}ws/${cfg.statport}`;
    openSocket(n, url, 0);
  }).catch((e) => setNodeError(n, `Allmon3 has no config for this node (${e.message}).`));
}
function openSocket(n, url, attempt) {
  let opened = false;
  const ws = new WebSocket(url);
  ws.onopen = () => { opened = true; attempt = 0; };
  ws.onmessage = (e) => {
    let data; try { data = JSON.parse(e.data); } catch { return; }
    for (const k in data) {
      if (!App.N[k]) continue;
      if (data[k] === "ERROR") setNodeRetry(k, data.ERROR || "Allmon3 is retrying the AMI connection.");
      else onNodeData(k, data[k]);
    }
  };
  ws.onclose = () => {
    const wait = Math.min(30000, 2000 * 2 ** attempt);
    setNodeRetry(n, opened ? `Live feed dropped. Reconnecting in ${Math.round(wait / 1000)}s…` : `Allmon3 isn't answering for this node. Retrying in ${Math.round(wait / 1000)}s…`);
    setTimeout(() => openSocket(n, url, attempt + 1), wait);
  };
}
// iframepre / iframepost from allmon3.ini, shown as a collapsible panel (closed by default)
function panelLabel(src) {
  if (/announce/i.test(src)) return "Announcement manager";
  try {
    const u = new URL(src, location.href);
    const seg = u.pathname.split("/").filter(Boolean);
    const name = (seg.length > 1 ? seg[seg.length - 2] : seg[0] || u.hostname).replace(/\.[a-z]+$/i, "");
    return name.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  } catch { return "Panel"; }
}
function foldPanel(src) {
  const d = document.createElement("details");
  d.className = "panel-fold";
  d.open = CFG.panelsOpen === true;
  d.innerHTML = `<summary><svg class="m-chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg><svg viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg><span>${esc(panelLabel(src))}</span><small>click to ${d.open ? "hide" : "show"}</small></summary><div class="panel-body"></div>`;
  // scrollable window: up to panelMaxHeight tall, drag the corner to resize
  const wrap = document.createElement("div");
  wrap.className = "ifr-wrap";
  const f = document.createElement("iframe");
  f.setAttribute("scrolling", "yes");
  const max = Number(CFG.panelMaxHeight) || 380;
  const fit = () => {
    if (wrap.dataset.userSized) return;                       // keep a height the user dragged to
    let h = max;
    try { h = Math.min(max, Math.max(120, f.contentDocument.documentElement.scrollHeight + 4)); } catch {}
    wrap.style.height = h + "px";
  };
  wrap.style.height = max + "px";
  f.addEventListener("load", fit);
  wrap.addEventListener("mouseup", () => { if (wrap.style.height && wrap.offsetHeight !== parseInt(wrap.style.height)) wrap.dataset.userSized = "1"; });
  new ResizeObserver(() => { if (wrap.offsetHeight && Math.abs(wrap.offsetHeight - parseInt(wrap.style.height || 0)) > 2) wrap.dataset.userSized = "1"; }).observe(wrap);
  wrap.appendChild(f);
  d.querySelector(".panel-body").appendChild(wrap);
  // load the frame the first time it is opened, then refit on each open
  const load = () => { if (!f.src) f.src = src; else fit(); };
  if (d.open) load();
  d.addEventListener("toggle", () => {
    d.querySelector("summary small").textContent = `click to ${d.open ? "hide" : "show"}`;
    if (d.open) load();
  });
  return d;
}

function setNodeRetry(n, msg) {
  const el = $(`#node-${n}`); if (!el) return;
  setBand(n, "err", "Reconnecting", msg);
}
function setNodeError(n, msg) {
  const el = $(`#node-${n}`); if (!el) return;
  setBand(n, "err", "Unavailable", msg);
  el.querySelector("[data-conns]").innerHTML = "";
}
// make one node the full-width card (the meter's node), the rest compact
function promoteNode(n) {
  const card = $(`#node-${n}`);
  if (!card || card.dataset.layout === "primary") return;
  document.querySelectorAll('.node[data-layout="primary"]').forEach((c) => { c.dataset.layout = "compact"; c.classList.replace("primary", "compact"); });
  card.dataset.layout = "primary";
  card.classList.replace("compact", "primary");
  $("#dash").prepend(card);
  requestAnimationFrame(() => drawAllTimelines());
}

function setBand(n, state, label, sub, timer = "") {
  const el = $(`#node-${n}`);
  el.className = `node s-${state}${isTalk(state) || state === "tele" ? " is-tx" : ""} ${el.dataset.layout || ""}`;
  el.querySelector("[data-bico]").innerHTML = (STATE_INFO[state] || STATE_INFO.idle).icon;
  el.querySelector("[data-blabel]").textContent = label;
  el.querySelector("[data-bsub]").innerHTML = sub;
  el.querySelector("[data-timer]").textContent = timer;
  App.N[n].state = state;
  updateNavDot(n);
}

function onNodeData(n, info) {
  const st = App.N[n];
  const el = $(`#node-${n}`);
  const now = Date.now();
  if (App.overrides && App.overrides[n]) info.DESC = App.overrides[n];
  st.info = info;
  st.desc = info.DESC || "";

  const descEl = el.querySelector("[data-desc]");
  if (descEl.dataset.v !== st.desc) { descEl.textContent = st.desc || `Node ${n}`; descEl.dataset.v = st.desc; }
  el.querySelector("[data-up]").textContent = Number.isInteger(info.UPTIME) && info.UPTIME > 0 ? dhms(info.UPTIME) : "time error";

  const prev = st.state;
  const s = nodeState(info);

  // talk timer + stats
  if (isTalk(s)) {
    if (!isTalk(prev)) { st.txStart = now; st.keyups++; }
    st.talkMs += now - st.lastTick;
  } else {
    st.txStart = 0;
  }
  st.lastTick = now;

  // who is talking
  const keyedNode = info.CONNKEYED ? String(info.CONNKEYEDNODE ?? "") : "";
  const who = s === "local" ? "local" : (s === "net" ? keyedNode : null);
  trackFeed(n, who, info);

  const conns = info.CONNS || {};
  const keyedDesc = keyedNode && conns[keyedNode] ? conns[keyedNode].DESC : "";
  let label = STATE_INFO[s].label, sub = "";
  if (s === "idle") sub = "Repeater quiet";
  else if (s === "local") sub = "Signal on the repeater input — repeating locally";
  else if (s === "net") sub = `From <b>${esc(keyedNode)}</b>${keyedDesc ? " · " + esc(keyedDesc) : ""}`;
  else if (s === "tele") sub = "ID, courtesy tone or playback";
  else if (s === "remote") sub = `Node <b>${esc(keyedNode)}</b> keyed, not transmitting here`;
  setBand(n, s, label, sub, st.txStart ? mss((now - st.txStart) / 1000) : "");

  st.samples.push({ t: now, s });
  const cutoff = now - CFG.timelineMinutes * 60000 - 5000;
  while (st.samples.length && st.samples[0].t < cutoff) st.samples.shift();

  el.querySelector("[data-nconn]").textContent = Object.keys(conns).length;
  el.querySelector("[data-keyups]").textContent = st.keyups;
  el.querySelector("[data-talk]").textContent = mss(st.talkMs / 1000);
  renderConns(n);
  updateGlobalTx();
}

function trackFeed(n, who, info) {
  const st = App.N[n];
  if (st.lastKeyed === who) { if (st.feedItem) st.feedItem.end = Date.now(); return; }
  if (st.feedItem) { st.feedItem.live = false; st.feedItem.end = Date.now(); }
  st.feedItem = null;
  if (who) {
    const conns = info.CONNS || {};
    const it = { node: n, who, desc: who === "local" ? "Local RF on the repeater" : (conns[who]?.DESC || ""), start: Date.now(), end: Date.now(), live: true };
    App.feed.unshift(it);
    App.feed.length = Math.min(App.feed.length, 60);
    st.feedItem = it;
  }
  st.lastKeyed = who;
  renderFeed();
}
function renderFeed() {
  if (Meter.ok && Meter.snap) return renderFeedFromMeter();
  $("#feed-sub").textContent = "since page load";
  if ($("#feed").tagName !== "OL") $("#feed").outerHTML = `<ol class="feed" id="feed"></ol>`;
  const fb = document.querySelector(".tx-full-btn"); if (fb) fb.hidden = true;
  const f = $("#feed");
  const items = App.feed.filter((x) => x.live || x.end - x.start >= 1000);
  if (!items.length) { f.innerHTML = `<li class="feed-empty">Waiting for someone to key up…</li>`; return; }
  const multi = App.nodes.length > 1;
  f.innerHTML = items.slice(0, 25).map((x) => {
    const dur = mss((x.end - x.start) / 1000);
    const at = new Date(x.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const name = x.who === "local" ? "Local RF" : x.who;
    return `<li class="${x.live ? "live" : ""}"><i class="fd ${x.who === "local" ? "local" : ""}"></i>
      <div class="ft"><b>${esc(name)}</b><span>${esc(x.desc)}${multi ? ` · via ${esc(x.node)}` : ""}</span></div>
      <div class="fx">${x.live ? "LIVE" : dur}<small>${at}</small></div></li>`;
  }).join("");
}

function updateGlobalTx() { OnAir.update(); }
let lastFav = "";
function setFavicon(varName) {
  if (lastFav === varName + document.documentElement.dataset.theme) return;
  lastFav = varName + document.documentElement.dataset.theme;
  const col = getComputedStyle(document.documentElement).getPropertyValue(varName).trim() || "#3ddc97";
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const x = c.getContext("2d");
  x.fillStyle = "#0b0f15"; x.beginPath(); x.roundRect(0, 0, 64, 64, 14); x.fill();
  x.strokeStyle = col; x.lineWidth = 5; x.lineJoin = "round";
  x.beginPath();
  const pts = [[32, 8], [38.5, 24], [56, 26], [43, 37], [47, 55], [32, 46], [17, 55], [21, 37], [8, 26], [25.5, 24]];
  pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.stroke();
  x.fillStyle = col; x.beginPath(); x.arc(32, 32, 5, 0, 7); x.fill();
  $("#favicon").href = c.toDataURL();
}

// ---------------------------------------------------------------------------
// Connections table
// ---------------------------------------------------------------------------
function sortConns(conns) {
  return Object.keys(conns).sort((a, b) => {
    const sa = Number(conns[a].SSK), sb = Number(conns[b].SSK);
    if (sa === -1 && sb === -1) {
      const na = /^\d+$/.test(a) ? Number(a) : Infinity, nb = /^\d+$/.test(b) ? Number(b) : Infinity;
      return na - nb || a.localeCompare(b);
    }
    if (sa === -1) return 1;
    if (sb === -1) return -1;
    return sa - sb;
  });
}
function renderConns(n) {
  const st = App.N[n];
  if (!st || !st.info) return;
  const box = $(`#node-${n} [data-conns]`);
  const info = st.info;
  const conns = info.CONNS || {};
  const ids = sortConns(conns);
  if (!ids.length) { box.innerHTML = `<div class="empty">No connections — repeat only</div>`; return; }

  const keyedNode = info.CONNKEYED ? String(info.CONNKEYEDNODE) : null;
  const q = App.filter;
  let rows = "", shown = 0;
  for (const id of ids) {
    const c = conns[id];
    if (q && !(id.toLowerCase().includes(q) || String(c.DESC || "").toLowerCase().includes(q))) continue;
    shown++;
    const keyed = keyedNode === id;
    const ssu = Number(c.SSU), ssk = Number(c.SSK);
    let heardCls = "c-heard", relTxt, absTxt = "";
    if (keyed) { heardCls += " hot"; relTxt = "talking now"; }
    else if (ssk === -1 || ssu < 0) { heardCls += " never"; relTxt = "never"; }
    else { relTxt = rel(ssu); absTxt = hms(ssu); if (ssu < 600) heardCls += " warm"; }
    const ct = connType(id);
    const ctimeS = parseHMS(c.CTIME);
    const mode = String(c.MODE || "");
    const modeCls = /transceive/i.test(mode) ? "ok" : /monitor/i.test(mode) ? "mon" : "warn";
    const dirOut = String(c.DIR).toUpperCase() === "OUT";
    const sel = App.selected && App.selected.node === n && App.selected.target === id;
    const connecting = String(c.CSTATE).toUpperCase() === "CONNECTING";
    rows += `<tr data-id="${esc(id)}" class="${keyed ? "keyed" : ""}${sel ? " sel" : ""}${connecting ? " connecting" : ""}">
      <td class="col-node"><div class="c-node"><span class="c-num">${esc(id)}</span><span class="c-type t-${ct.k}">${ct.t}</span></div></td>
      <td class="col-desc"><div class="c-desc">${esc(c.DESC || "—")}${/^\d{1,3}(\.\d{1,3}){3}$/.test(String(c.IP || "")) && c.IP !== "0.0.0.0" ? `<small>${esc(c.IP)}</small>` : ""}</div></td>
      <td class="col-heard"><div class="${heardCls}"><span class="rel">${relTxt}</span>${absTxt ? `<span class="abs">${absTxt}</span>` : ""}</div></td>
      <td class="col-ctime"><span class="c-mono" title="${esc(c.CTIME)}">${ctimeS != null ? dhms(ctimeS) : esc(c.CTIME)}</span></td>
      <td class="col-dir"><span class="dir ${dirOut ? "out" : ""}">${dirOut ? ICON.out : ICON.in}${esc(c.DIR)}</span></td>
      <td class="col-mode">${connecting || (c.CSTATE && String(c.CSTATE).toUpperCase() !== "ESTABLISHED") ? `<span class="pill warn">${esc(c.CSTATE)}</span>` : `<span class="pill ${modeCls}">${esc(mode)}</span>`}</td>
      ${App.loggedIn ? `<td class="col-act"><button class="unlink" data-unlink="${esc(id)}" title="Disconnect ${esc(id)}">${ICON.x}</button></td>` : ""}
    </tr>`;
  }
  if (!shown) { box.innerHTML = `<div class="empty">No connections match “${esc(q)}”</div>`; return; }
  box.innerHTML = `<table class="ctable"><thead><tr>
      <th class="col-node">Node</th><th class="col-desc">Description</th><th class="col-heard">Last heard</th>
      <th class="col-ctime">Connected</th><th class="col-dir">Dir</th><th class="col-mode">Mode</th>
      ${App.loggedIn ? '<th class="col-act"></th>' : ""}
    </tr></thead><tbody>${rows}</tbody></table>`;
}
function onConnClick(n, e) {
  const un = e.target.closest("[data-unlink]");
  if (un) { e.stopPropagation(); App.selected = { node: n, target: un.dataset.unlink }; openLinkModal(n, "1"); return; }
  const tr = e.target.closest("tr[data-id]");
  if (!tr) return;
  const id = tr.dataset.id;
  App.selected = App.selected && App.selected.node === n && App.selected.target === id ? null : { node: n, target: id };
  for (const x of App.nodes) renderConns(x);
}

// ---------------------------------------------------------------------------
// Timelines
// ---------------------------------------------------------------------------
let tlLast = 0;
function tickTimelines(ts) {
  if (ts - tlLast > 500) { tlLast = ts; drawAllTimelines(); }
  requestAnimationFrame(tickTimelines);
}
function drawAllTimelines() { for (const n of App.nodes) drawTimeline(n); }
function drawTimeline(n) {
  const st = App.N[n];
  const cv = $(`#node-${n} [data-tl]`);
  if (!cv || !st) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (!w) return;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const x = cv.getContext("2d");
  const css = getComputedStyle(document.documentElement);
  const col = (s) => css.getPropertyValue(STATE_COLOR_VAR[s] || "--idle").trim();
  x.clearRect(0, 0, w, h);
  const span = CFG.timelineMinutes * 60000, now = Date.now(), t0 = now - span;
  // minute ticks
  x.fillStyle = css.getPropertyValue("--line").trim();
  for (let m = 1; m < CFG.timelineMinutes; m++) { const px = Math.round((m / CFG.timelineMinutes) * w); x.fillRect(px, h - 5 * dpr, dpr, 5 * dpr); }
  const S = st.samples;
  // idle baseline
  if (S.length) {
    const sx = Math.max(0, ((S[0].t - t0) / span) * w);
    x.fillStyle = col("idle"); x.globalAlpha = 0.28;
    x.fillRect(sx, h / 2 - dpr, w - sx, 2 * dpr);
    x.globalAlpha = 1;
  }
  let talkSecs = 0, keys = 0;
  for (let i = 0; i < S.length; i++) {
    const a = S[i], b = S[i + 1];
    if (a.s === "idle" || a.s === "wait" || a.s === "err") continue;
    const end = b ? b.t : now;
    const x0 = ((a.t - t0) / span) * w, x1 = Math.max(x0 + dpr * 2, ((end - t0) / span) * w);
    const hh = a.s === "tele" || a.s === "remote" ? h * 0.45 : h * 0.8;
    x.fillStyle = col(a.s);
    x.fillRect(x0, (h - hh) / 2, x1 - x0, hh);
    if (isTalk(a.s)) { talkSecs += (end - a.t) / 1000; if (!S[i - 1] || !isTalk(S[i - 1].s)) keys++; }
  }
  const stat = $(`#node-${n} [data-tlstat]`);
  if (stat) stat.innerHTML = `<b>${keys}</b> key-ups · <b>${mss(talkSecs)}</b> talk · <b>${Math.round((talkSecs / (span / 1000)) * 100)}%</b> busy`;
}
function tickSecond() {
  const now = Date.now();
  for (const n of App.nodes) {
    const st = App.N[n];
    if (st.txStart) $(`#node-${n} [data-timer]`).textContent = mss((now - st.txStart) / 1000);
  }
  if (!Meter.ok && App.feed.some((f) => f.live)) renderFeed();
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
const LINK_CMDS = [
  { v: "3", t: "Connect" }, { v: "1", t: "Disconnect" }, { v: "2", t: "Monitor" },
  { v: "8", t: "Local mon" }, { v: "6", t: "Disc. all", danger: true },
];
function needLogin() {
  openModal("Sign in required", `<div class="notice">Node commands need an Allmon3 login.</div><div class="modal-actions"><button class="btn" data-close>Close</button><button class="btn btn-primary" id="go-login">Sign in</button></div>`);
  $("#go-login").onclick = openLogin;
}
function openLinkModal(n, preset) {
  if (!App.loggedIn && !DEMO) return needLogin();
  const target = App.selected && App.selected.node === n ? App.selected.target : "";
  let cmd = preset || "3";
  openModal(`Link control · ${n}`, `
    <div class="seg" id="lk-seg">${LINK_CMDS.map((c) => `<button type="button" data-v="${c.v}" class="${c.danger ? "danger" : ""}">${c.t}</button>`).join("")}</div>
    <div class="row">
      <div class="field"><label for="lk-node">Target node</label><input class="input mono" id="lk-node" value="${esc(target)}" placeholder="e.g. 2000" inputmode="numeric" autocomplete="off"></div>
      <div class="field" style="flex:0 0 auto;justify-content:flex-end"><label class="switch"><input type="checkbox" id="lk-perm"> Permanent</label></div>
    </div>
    <p class="hint">Tip: click a row in the connection list first to prefill the node.</p>
    <div class="preview" id="lk-prev"></div>
    <div class="out" id="lk-out"></div>
    <div class="modal-actions"><button class="btn" data-close>Close</button><button class="btn btn-primary" id="lk-go">Execute</button></div>`);
  const seg = $("#lk-seg");
  const upd = () => {
    seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === cmd));
    const needsNode = cmd !== "6";
    $("#lk-node").disabled = !needsNode; $("#lk-perm").disabled = !needsNode;
    let c = Number(cmd); if (needsNode && $("#lk-perm").checked) c += 10;
    $("#lk-prev").innerHTML = `rpt cmd <b>${esc(n)}</b> ilink <b>${c}</b> <b>${esc(needsNode ? ($("#lk-node").value || "…") : "0")}</b>`;
  };
  seg.onclick = (e) => { const b = e.target.closest("button"); if (b) { cmd = b.dataset.v; upd(); } };
  $("#lk-node").oninput = upd; $("#lk-perm").onchange = upd; upd();
  if (!target) $("#lk-node").focus();
  $("#lk-go").onclick = async () => {
    const needsNode = cmd !== "6";
    const tn = $("#lk-node").value.trim();
    if (needsNode && !/^[A-Za-z0-9]+$/.test(tn)) { $("#lk-node").classList.add("bad"); $("#lk-node").focus(); return; }
    $("#lk-node").classList.remove("bad");
    let c = Number(cmd); if (needsNode && $("#lk-perm").checked) c += 10;
    await runCmd(n, `rpt cmd ${n} ilink ${c} ${needsNode ? tn : "0"}`, "#lk-out", "#lk-go");
  };
}
async function openCliModal(n) {
  if (!App.loggedIn && !DEMO) return needLogin();
  const sc = App.selected && App.selected.node === n ? App.selected.target : "NODE";
  const opts = [];
  const add = (obj) => { for (const k in obj || {}) { if (/^voter/.test(k)) continue; opts.push([k.replace(/'/g, "").replace("@", n).replace("%", sc), obj[k]]); } };
  try { add(await api("master/ui/custom/commands")); } catch {}
  try { add(await api(`master/ui/custom/nodecommands/${n}`)); } catch {}
  openModal(`System command · ${n}`, `
    <div class="field"><label for="cl-tpl">Template</label>
      <select class="input" id="cl-tpl"><option value="">Choose a command…</option>${opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("")}<option value="__custom">Custom command</option></select></div>
    <div class="field"><label for="cl-cmd">Asterisk CLI</label><input class="input mono" id="cl-cmd" placeholder="rpt stats ${esc(n)}" autocomplete="off" spellcheck="false"></div>
    <div class="out" id="cl-out"></div>
    <div class="modal-actions"><button class="btn" data-close>Close</button><button class="btn btn-primary" id="cl-go">Execute</button></div>`, true);
  $("#cl-tpl").onchange = (e) => { $("#cl-cmd").value = e.target.value === "__custom" ? "" : e.target.value; $("#cl-cmd").focus(); };
  $("#cl-cmd").onkeydown = (e) => { if (e.key === "Enter") $("#cl-go").click(); };
  $("#cl-go").onclick = () => {
    const v = $("#cl-cmd").value.trim();
    if (!v) { $("#cl-cmd").classList.add("bad"); return; }
    $("#cl-cmd").classList.remove("bad");
    runCmd(n, v, "#cl-out", "#cl-go");
  };
}
async function runCmd(node, cmd, outSel, btnSel) {
  const btn = $(btnSel); btn.disabled = true; btn.textContent = "Running…";
  let html;
  try {
    const r = await apiPost("master/cmd", { node, cmd });
    if (r.SUCCESS !== undefined) {
      let out = r.SUCCESS; try { out = atob(out); } catch {}
      html = `<div class="tag ok">✓ Command sent</div><pre>${esc(out || "(no output)")}</pre>`;
    } else if (r.SECURITY) html = `<div class="tag bad">Security error</div><pre>${esc(r.SECURITY)}</pre>`;
    else html = `<div class="tag bad">Command error</div><pre>${esc(r.ERROR || JSON.stringify(r))}</pre>`;
  } catch (e) { html = `<div class="tag bad">Request failed</div><pre>${esc(e.message)}</pre>`; }
  $(outSel).innerHTML = html;
  btn.disabled = false; btn.textContent = "Execute";
}

// ---------------------------------------------------------------------------
// ASL3 Deviation Meter (github.com/einsteine77/asl3-deviation-meter) — proxied at meter/
//   api/stream  Server-Sent Events, ~25 snapshots/s (falls back to api/status polling)
//   api/audio   raw 8 kHz 16-bit mono PCM for Listen live
// Keying comes from the meter's Asterisk AMI view: direction "rx" = local COS,
// "tx" = network audio (talkers) or telemetry/ID.
// ---------------------------------------------------------------------------
const Meter = {
  snap: null, lastMsg: 0, ok: false, el: null, node: null,
  lvl: { rx: { tgt: -96, disp: -96 }, tx: { tgt: -96, disp: -96 } },
  dev: { tgt: 0, disp: 0, buf: [], numT: 0 },
  strip: [], wave: [], lastTxMax: null, histKey: "", es: null, sseFails: 0, pollFails: 0,
  MIN_DB: -60, REL_DB_S: 26, REL_KHZ_S: 9, STRIP_S: 60,

  start() {
    if (DEMO) { setInterval(() => this.onSnap(Demo.meter()), 40); }
    else this.connect();
    requestAnimationFrame((t) => this.frame(t));
    setInterval(() => this.watchdog(), 1000);
  },
  connect() {
    if (!window.EventSource || this.sseFails > 4) return this.poll();
    this.es = new EventSource(CFG.meterUrl + "api/stream");
    this.es.onmessage = (e) => { this.sseFails = 0; try { this.onSnap(JSON.parse(e.data)); } catch {} };
    this.es.onerror = () => {
      this.sseFails++;
      if (this.sseFails > 4) { this.es.close(); this.poll(); }
    };
  },
  async poll() {
    try {
      const r = await fetch(CFG.meterUrl + "api/status", { cache: "no-store" });
      if (!r.ok) throw new Error(r.status);
      this.onSnap(await r.json());
      this.pollFails = 0;
    } catch { this.pollFails++; }
    setTimeout(() => this.poll(), this.pollFails ? Math.min(30000, 1000 * this.pollFails) : (document.hidden ? 1000 : 150));
  },
  watchdog() {
    const ok = !!this.snap && performance.now() - this.lastMsg < 3000;
    if (ok !== this.ok) {
      this.ok = ok;
      document.body.classList.toggle("meter-ok", ok);
      if (this.el) this.el.classList.toggle("offline", !ok);
      if (!ok) { renderFeed(); OnAir.update(); }
      Listen.avail(ok && this.snap && this.snap.listen !== false);
    }
  },

  side(s) { return s && s.direction === "rx" ? "rx" : s && s.direction ? "tx" : null; },
  talkerName(t) {
    for (const n of App.nodes) { const c = App.N[n]?.info?.CONNS?.[t]; if (c && c.DESC) return `${t} · ${c.DESC}`; }
    return String(t);
  },
  who(s) {
    if (!s) return "Meter offline";
    if (s.direction === "rx") return "Local RF · COS";
    if (s.direction === "tx") return s.talkers && s.talkers.length ? s.talkers.map((t) => this.talkerName(t)).join(", ") : "Telemetry / ID";
    if (s.direction === "audio") return "Audio present (no AMI keying)";
    return s.online ? "Repeater idle" : "No audio from the node";
  },

  onSnap(s) {
    const now = performance.now();
    this.snap = s; this.lastMsg = now;
    if (!this.ok) this.watchdog();
    if (!this.el) this.mount(s);
    const side = this.side(s);
    const burst = Math.max(...(s.lv && s.lv.length ? s.lv : [s.dbfs ?? -96]));
    for (const k of ["rx", "tx"]) this.lvl[k].tgt = k === side ? burst : -96;
    const d = s.deviation_khz;
    this.dev.tgt = d == null ? 0 : d;
    if (d != null) this.dev.buf.push([now, d]);
    this.strip.push({ t: Date.now(), db: side ? burst : Math.min(burst, -70), side: side || "idle" });
    const cut = Date.now() - this.STRIP_S * 1000 - 1000;
    while (this.strip.length && this.strip[0].t < cut) this.strip.shift();
    if (s.waveform) this.wave = s.waveform;
    if (s.current) this.lastTxMax = s.current.max_deviation_khz ?? this.lastTxMax;
    this.renderSlow(s, side);
    const hk = JSON.stringify([s.tx_history && s.tx_history[0] && s.tx_history[0].ended, !!s.current, s.direction, (s.talkers || []).join()]);
    if (hk !== this.histKey) { this.histKey = hk; renderFeed(); }
    OnAir.update();
  },

  mount(s) {
    const n = String(CFG.meterNode || s.node || "");
    const host = App.N[n] ? $(`#node-${n} [data-meter]`) : null;
    this.node = App.N[n] ? n : null;
    if (host && !CFG.primaryNode) promoteNode(n);
    const open = store.get("meterOpen", false);
    const w = document.createElement("div");
    w.className = `mx${open ? " open" : ""}`;
    w.innerHTML = `
      <div class="mx-row" role="button" tabindex="0" aria-expanded="${open}" title="Deviation meter · click for detail">
        <span class="mx-side" data-side><i></i><b data-sidelbl>IDLE</b></span>
        <span class="mx-who" data-who>Repeater idle</span>
        <span class="mx-timer" data-timer></span>
        <span class="mx-lv">
          <span class="mx-lvl rx" data-l="rx"><em>RX</em><i><s data-fill></s></i></span>
          <span class="mx-lvl tx" data-l="tx"><em>TX</em><i><s data-fill></s></i></span>
        </span>
        <span class="mx-dev" data-devbox><b data-dev>—</b><small data-devu>kHz</small></span>
        <span class="mx-devbar"><i class="mx-z"></i><s data-devfill></s><u data-devhold></u></span>
        <span class="mx-max" title="Peak deviation of this (or the last) transmission">max <b data-max>—</b></span>
        <a class="mx-cal" data-cal hidden href="${esc(CFG.meterPublicUrl)}/calibration" target="_blank" rel="noopener" title="Calibrate the meter for kHz readings">uncal</a>
        <a class="m-open" href="${esc(CFG.meterPublicUrl)}" target="_blank" rel="noopener" title="Open the full meter">↗</a>
        <svg class="m-chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>
      </div>
      <div class="mx-body">
        <div class="mx-pane"><div class="mx-cap"><span>Activity · last 60 s</span><span class="mx-key"><i class="rx"></i>RX local <i class="tx"></i>TX network</span></div><canvas class="mx-strip" data-strip></canvas></div>
        <div class="mx-pane"><div class="mx-cap"><span>Waveform</span><span data-pk>peak —</span></div><canvas class="mx-wave" data-wave></canvas></div>
      </div>`;
    if (host) host.appendChild(w);
    else { const card = document.createElement("article"); card.className = "node s-idle meter-card-solo"; card.appendChild(w); $("#dash").prepend(card); }
    const warn = (CFG.meterWarnKhz / CFG.meterMaxKhz) * 100, lim = (CFG.meterLimitKhz / CFG.meterMaxKhz) * 100;
    w.querySelector(".mx-z").style.background = `linear-gradient(90deg, transparent ${warn}%, color-mix(in srgb, var(--local) 22%, transparent) ${warn}%, color-mix(in srgb, var(--local) 22%, transparent) ${lim}%, color-mix(in srgb, var(--err) 30%, transparent) ${lim}%)`;
    const row = w.querySelector(".mx-row");
    const toggle = (e) => {
      if (e.target.closest("a")) return;
      const o = !w.classList.contains("open");
      w.classList.toggle("open", o); row.setAttribute("aria-expanded", o); store.set("meterOpen", o);
    };
    row.addEventListener("click", toggle);
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(e); } });
    this.el = w;
    this.q = (sel) => w.querySelector(sel);
    this.lvEls = { rx: w.querySelector('[data-l="rx"] [data-fill]'), tx: w.querySelector('[data-l="tx"] [data-fill]') };
  },

  renderSlow(s, side) {
    const w = this.el;
    w.dataset.side = side || "idle";
    w.classList.toggle("keyed", !!side);
    this.q("[data-sidelbl]").textContent = s.direction === "rx" ? "RX" : s.direction === "tx" ? "TX" : s.direction === "audio" ? "AUDIO" : "IDLE";
    const who = this.who(s);
    const whoEl = this.q("[data-who]");
    if (whoEl.textContent !== who) { whoEl.textContent = who; whoEl.title = who; }
    w.querySelectorAll(".mx-lvl").forEach((el) => el.classList.toggle("on", el.dataset.l === side));
    const cm = s.current ? s.current.max_deviation_khz : null;
    const mx = s.current ? cm : this.lastTxMax;
    const maxEl = this.q("[data-max]");
    maxEl.textContent = mx == null ? "—" : mx.toFixed(2);
    maxEl.dataset.z = this.zone(mx);
    const cal = s.cal || {};
    this.q("[data-cal]").hidden = side === "rx" ? !!cal.rx : side === "tx" ? !!cal.tx : !!(cal.rx || cal.tx);
    this.q("[data-pk]").textContent = `peak ${this.fmtDb(s.peak_dbfs)} dBFS`;
    const hold = this.q("[data-devhold]");
    if (s.max_deviation_khz != null) { hold.style.opacity = 0.9; hold.style.left = `calc(${this.kpos(s.max_deviation_khz)}% - 1px)`; } else hold.style.opacity = 0;
  },

  zone(v) { return v == null ? "" : v >= CFG.meterLimitKhz ? "hi" : v >= CFG.meterWarnKhz ? "warn" : "ok"; },
  kpos(k) { return Math.max(0, Math.min(100, (k / CFG.meterMaxKhz) * 100)); },
  pos(db) { return Math.max(0, Math.min(100, ((db - this.MIN_DB) / -this.MIN_DB) * 100)); },
  fmtDb(v) { return v == null || v <= -95 ? "−∞" : v.toFixed(1).replace("-", "−"); },
  curStart() { return this.snap && this.snap.current && this.snap.current.start ? this.snap.current.start * 1000 : null; },

  frame(t) {
    requestAnimationFrame((tt) => this.frame(tt));
    if (!this.el || document.hidden) { this.lastT = t; return; }
    const dt = Math.min(0.1, (t - (this.lastT || t)) / 1000); this.lastT = t;
    const s = this.snap, stale = !s || t - this.lastMsg > 1500;
    for (const k of ["rx", "tx"]) {
      const L = this.lvl[k], tgt = stale ? -96 : L.tgt;
      L.disp = tgt >= L.disp ? tgt : Math.max(tgt, L.disp - this.REL_DB_S * dt);
      this.lvEls[k].style.width = this.pos(L.disp) + "%";
    }
    const D = this.dev, dtgt = stale ? 0 : D.tgt;
    D.disp = dtgt >= D.disp ? dtgt : Math.max(dtgt, D.disp - this.REL_KHZ_S * dt);
    const fill = this.q("[data-devfill]");
    fill.style.width = this.kpos(D.disp) + "%";
    if (t - D.numT > 125) {
      D.numT = t;
      D.buf = D.buf.filter(([bt]) => t - bt < 150);
      const side = this.side(s);
      let v = !stale && s && s.deviation_khz != null ? Math.max(s.deviation_khz, ...D.buf.map((b) => b[1])) : null;
      const box = this.q("[data-devbox]");
      const calOK = side && s.cal ? !!s.cal[side] : !!(s && s.calibrated);
      // hold the last kHz reading through pauses between words while still keyed
      if (v != null) { D.lastV = v; D.lastVT = t; }
      else if (side && calOK && D.lastV != null && this.side(s) === D.lastSide) v = D.lastV;
      D.lastSide = side;
      if (!side) D.lastV = null;
      box.classList.toggle("held", !!side && s.deviation_khz == null && v != null);
      if (v == null && side && !stale && !calOK) {
        // uncalibrated: show the audio level instead of an empty kHz reading
        const L = this.lvl[side].disp;
        this.q("[data-dev]").textContent = this.fmtDb(L > -90 ? L : null);
        this.q("[data-devu]").textContent = "dBFS";
        box.dataset.z = ""; fill.dataset.z = "";
      } else {
        this.q("[data-dev]").textContent = v == null ? "—" : v.toFixed(2);
        this.q("[data-devu]").textContent = "kHz";
        box.dataset.z = this.zone(v); fill.dataset.z = this.zone(v);
      }
      const cs = this.curStart();
      this.q("[data-timer]").textContent = cs ? mss((Date.now() - cs) / 1000) : "";
    }
    if (this.el.classList.contains("open")) { this.drawStrip(); this.drawWave(); }
  },
  colors() {
    const css = getComputedStyle(document.documentElement);
    return { rx: css.getPropertyValue("--local").trim(), tx: css.getPropertyValue("--net").trim(), line: css.getPropertyValue("--line").trim(), faint: css.getPropertyValue("--line2").trim(), text: css.getPropertyValue("--faint").trim() };
  },
  fit(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return dpr;
  },
  drawStrip() {
    const c = this.q("[data-strip]"), dpr = this.fit(c), g = c.getContext("2d"), C = this.colors();
    const w = c.width, h = c.height, now = Date.now();
    if (!w) return;
    g.clearRect(0, 0, w, h);
    g.fillStyle = C.line;
    for (let i = 1; i < 6; i++) g.fillRect(Math.round((i / 6) * w), 0, 1, h);
    const bw = Math.max(1, w / (this.STRIP_S * 25) + 0.6);
    for (const p of this.strip) {
      const x = w - ((now - p.t) / (this.STRIP_S * 1000)) * w;
      if (x < -2) continue;
      const v = Math.max(0, (p.db - this.MIN_DB) / -this.MIN_DB);
      const bh = Math.max(p.side === "idle" ? dpr : 2 * dpr, v * (h - 4 * dpr));
      g.fillStyle = p.side === "rx" ? C.rx : p.side === "tx" ? C.tx : C.faint;
      g.fillRect(x, h - bh, bw, bh);
    }
    g.fillStyle = C.text; g.font = `${10 * dpr}px ui-monospace, monospace`;
    g.fillText("−60 s", 4 * dpr, 11 * dpr); g.fillText("now", w - 24 * dpr, 11 * dpr);
  },
  drawWave() {
    const c = this.q("[data-wave]"), dpr = this.fit(c), g = c.getContext("2d"), C = this.colors();
    const w = c.width, h = c.height;
    if (!w) return;
    g.clearRect(0, 0, w, h);
    g.strokeStyle = C.line; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    const a = this.wave || [];
    if (a.length < 2 || !this.snap || performance.now() - this.lastMsg > 1500) return;
    const side = this.side(this.snap);
    const col = side === "tx" ? C.tx : side === "rx" ? C.rx : C.faint;
    g.strokeStyle = col; g.lineWidth = 1.6 * dpr; g.lineJoin = "round"; g.shadowColor = col; g.shadowBlur = side ? 6 * dpr : 0;
    g.beginPath();
    a.forEach((v, i) => { const x = (i / (a.length - 1)) * w, y = h / 2 - v * h * 0.45; i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke(); g.shadowBlur = 0;
  },
};

// ---------------------------------------------------------------------------
// Recent transmissions (rail) — from the meter's history; falls back to the
// Allmon3-derived activity list when the meter isn't reachable
// ---------------------------------------------------------------------------
// Saved history: nx/txlog.json is written by nx-feedline on the node (7 days)
const TxLog = {
  entries: [], loaded: false,
  start() { this.load(); setInterval(() => this.load(), 15000); },
  async load() {
    try {
      const d = DEMO ? Demo.txlog() : await (await fetch(CFG.txlogUrl, { cache: "no-store" })).json();
      if (!d || !Array.isArray(d.entries)) return;
      const k = d.entries.length + ":" + (d.entries[0] && d.entries[0].ended);
      this.entries = d.entries; this.loaded = true;
      if (k !== this.key) { this.key = k; renderFeed(); if ($("#modal").open && $("#txfull")) TxFull.render(); }
    } catch { /* log not installed yet: use the meter's own short history */ }
  },
  merged() {
    const out = [], seen = new Set();
    const add = (x) => {
      if (!x || !x.ended) return;
      const k = `${Number(x.started || x.ended).toFixed(1)}:${x.direction}`;
      if (seen.has(k)) return; seen.add(k); out.push(x);
    };
    ((Meter.snap && Meter.snap.tx_history) || []).forEach(add);
    this.entries.forEach(add);
    return out.sort((p, q) => q.ended - p.ended);
  },
};

const txSrc = (x) => x.direction === "rx" ? "Local RF" : x.direction === "audio" ? "Audio" : x.talkers && x.talkers.length ? x.talkers.map((t) => Meter.talkerName(t)).join(", ") : "Telemetry / ID";
const txSrcShort = (x) => x.direction === "rx" ? "Local RF" : x.direction === "audio" ? "Audio" : x.talkers && x.talkers.length ? x.talkers.join(", ") : "Telemetry / ID";
const txSide = (x) => (x.direction === "rx" ? "rx" : "tx");
const txMax = (x) => x.max_deviation_khz != null
  ? `<span class="z-${Meter.zone(x.max_deviation_khz)}">${x.max_deviation_khz.toFixed(2)}</span>`
  : `<span class="pk">${Meter.fmtDb(x.peak_dbfs)}<em>dB</em></span>`;
const txDur = (x) => { const d = Number(x.duration_s) || 0; return d < 60 ? `${d.toFixed(1)}s` : mss(d); };
function dayLabel(ts) {
  const d = new Date(ts * 1000), t = new Date();
  const y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}
const tClock = (ts) => new Date(ts * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });

function renderFeedFromMeter() {
  const s = Meter.snap;
  const card = $("#feed").closest(".rail-card");
  card.classList.add("tx-card");
  const rows = TxLog.merged();
  const today = rows.filter((x) => dayLabel(x.ended) === "Today");
  const talk = today.reduce((n, x) => n + (Number(x.duration_s) || 0), 0);
  let body = "";
  if (s.current) {
    // the meter keeps direction/talkers at the top level; current only carries start + max
    const x = { ...s.current, direction: s.direction || s.current.direction, talkers: (s.talkers && s.talkers.length ? s.talkers : s.current.talkers) || [] };
    body += `<tr class="${txSide(x)} live"><td class="t"><span class="dot"></span>now</td><td><span class="tag ${txSide(x)}">${txSide(x).toUpperCase()}</span></td>
      <td class="src" title="${esc(txSrc(x))}">${esc(txSrcShort(x))}</td><td class="num" data-livetimer>${mss((Date.now() - x.start * 1000) / 1000)}</td><td class="num">LIVE</td></tr>`;
  }
  const newest = rows[0] && rows[0].ended;
  const fresh = App.feedSeen && newest > App.feedSeen;
  App.feedSeen = newest;
  let lastDay = "";
  rows.slice(0, CFG.txRailRows).forEach((x, i) => {
    const day = dayLabel(x.ended);
    if (day !== lastDay) { body += `<tr class="day"><td colspan="5">${esc(day)}</td></tr>`; lastDay = day; }
    body += `<tr class="${txSide(x)}${fresh && i === 0 ? " fresh" : ""}" title="${esc(txSrc(x))} · ended ${esc(tClock(x.ended))}">
      <td class="t">${esc(new Date(x.ended * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}</td>
      <td><span class="tag ${txSide(x)}">${txSide(x).toUpperCase()}</span></td>
      <td class="src">${esc(txSrcShort(x))}</td>
      <td class="num">${txDur(x)}</td>
      <td class="num">${txMax(x)}</td></tr>`;
  });
  if (!body) body = `<tr><td colspan="5" class="tx-empty">No transmissions recorded yet</td></tr>`;
  const calibrated = rows.some((x) => x.max_deviation_khz != null);
  $("#feed").outerHTML = `<div id="feed" class="tx-wrap"><table class="txt">
      <thead><tr><th>Time</th><th></th><th>Source</th><th class="num">Dur</th><th class="num">${calibrated ? "Max kHz" : "Peak"}</th></tr></thead>
      <tbody>${body}</tbody></table></div>`;
  $("#feed-sub").innerHTML = `<b>${today.length}</b> today · ${mss(talk)} talk`;
  let btn = card.querySelector(".tx-full-btn");
  if (!btn) {
    btn = document.createElement("button");
    btn.className = "btn btn-block tx-full-btn";
    btn.innerHTML = `${ICON.stats} Full log`;
    btn.onclick = () => TxFull.open();
    card.appendChild(btn);
  }
  btn.hidden = false;
  btn.lastChild.textContent = ` Full log · ${rows.length}`;
}

// Wide view of the whole saved log, with every column from the meter page
const TxFull = {
  filter: "all",
  open() {
    openModal("Transmission log", `<div id="txfull"></div>`, true);
    $("#modal").classList.add("xwide");
    this.render();
  },
  render() {
    const box = $("#txfull"); if (!box) return;
    const all = TxLog.merged();
    const rows = all.filter((x) => this.filter === "all" || txSide(x) === this.filter || (this.filter === "id" && x.direction === "tx" && !(x.talkers || []).length));
    const today = all.filter((x) => dayLabel(x.ended) === "Today");
    const talk = today.reduce((n, x) => n + (Number(x.duration_s) || 0), 0);
    const by = {};
    today.forEach((x) => { if (x.direction === "tx" && (x.talkers || []).length) x.talkers.forEach((t) => (by[t] = (by[t] || 0) + (Number(x.duration_s) || 0))); });
    const top = Object.entries(by).sort((p, q) => q[1] - p[1])[0];
    const maxDev = all.reduce((m, x) => (x.max_deviation_khz != null && x.max_deviation_khz > m ? x.max_deviation_khz : m), 0);
    const oldest = all.length ? dayLabel(all[all.length - 1].ended) : "";
    let lastDay = "", body = "";
    rows.forEach((x) => {
      const day = dayLabel(x.ended);
      if (day !== lastDay) { body += `<tr class="day"><td colspan="8">${esc(day)}</td></tr>`; lastDay = day; }
      body += `<tr class="${txSide(x)}"><td>${esc(tClock(x.started || x.ended))}</td><td>${esc(tClock(x.ended))}</td>
        <td><span class="tag ${txSide(x)}">${txSide(x).toUpperCase()}</span></td><td class="src">${esc(txSrc(x))}</td>
        <td class="num">${txDur(x)}</td>
        <td class="num">${x.average_deviation_khz == null ? "—" : x.average_deviation_khz.toFixed(2) + " kHz"}</td>
        <td class="num">${x.max_deviation_khz == null ? "—" : `<span class="z-${Meter.zone(x.max_deviation_khz)}">${x.max_deviation_khz.toFixed(2)} kHz</span>`}</td>
        <td class="num">${Meter.fmtDb(x.peak_dbfs)}</td></tr>`;
    });
    box.innerHTML = `
      <div class="txstats">
        <div><small>Today</small><b>${today.length}</b><span>transmissions</span></div>
        <div><small>Talk time today</small><b>${mss(talk)}</b><span>${today.filter((x) => x.direction === "rx").length} RX · ${today.filter((x) => x.direction === "tx").length} TX</span></div>
        <div><small>Most heard today</small><b>${top ? esc(top[0]) : "—"}</b><span>${top ? esc(Meter.talkerName(top[0]).replace(/^\S+ · /, "")) + " · " + mss(top[1]) : "network talkers"}</span></div>
        <div><small>Highest deviation</small><b class="z-${Meter.zone(maxDev || null)}">${maxDev ? maxDev.toFixed(2) : "—"}</b><span>${maxDev ? "kHz in the log" : "meter uncalibrated"}</span></div>
      </div>
      <div class="txtools">
        <div class="chips" id="txchips">${[["all", "All"], ["rx", "RX local"], ["tx", "TX network"], ["id", "Telemetry / ID"]].map(([k, l]) => `<button class="${this.filter === k ? "on" : ""}" data-f="${k}">${l}</button>`).join("")}</div>
        <span class="txnote">${all.length} saved${oldest ? ` · back to ${esc(oldest)}` : ""}${TxLog.loaded ? "" : " · saved log not installed yet, showing the meter's last 10"}</span>
      </div>
      <div class="txfull-wrap"><table class="txt full">
        <thead><tr><th>Started</th><th>Ended</th><th>Side</th><th>Source</th><th class="num">Duration</th><th class="num">Avg dev</th><th class="num">Max dev</th><th class="num">Peak dBFS</th></tr></thead>
        <tbody>${body || `<tr><td colspan="8" class="tx-empty">Nothing here yet</td></tr>`}</tbody></table></div>`;
    box.querySelector("#txchips").onclick = (e) => { const b = e.target.closest("button"); if (b) { this.filter = b.dataset.f; this.render(); } };
  },
};

// ---------------------------------------------------------------------------
// ON AIR sign (top bar): red while the repeater is keyed
// ---------------------------------------------------------------------------
const OnAir = {
  update() {
    const el = $("#onair");
    if (!el) return;
    let keyed = false, side = "", who = "", start = null;
    if (Meter.ok && Meter.snap) {
      const s = Meter.snap, sd = Meter.side(s);
      if (sd) { keyed = true; side = sd.toUpperCase(); who = Meter.who(s); start = Meter.curStart(); }
    }
    if (!keyed) {
      for (const n of App.nodes) {
        const st = App.N[n];
        if (st && isTalk(st.state)) {
          keyed = true; side = st.state === "local" ? "RX" : "TX";
          who = st.state === "local" ? "Local RF" : (st.lastKeyed && st.lastKeyed !== "local" ? Meter.talkerName(st.lastKeyed) : "Network");
          start = st.txStart || null; break;
        }
      }
    }
    el.classList.toggle("live", keyed);
    document.body.classList.toggle("tx-any", keyed);
    $("#onair-side").textContent = keyed ? side : "STANDBY";
    $("#onair-who").textContent = keyed ? who : "Repeater idle";
    $("#onair-who").title = keyed ? who : "";
    this.start = start;
    this.tick();
    const base = App.baseTitle || document.title.replace(/^● /, "");
    document.title = keyed ? `● ${base}` : base;
    setFavicon(keyed ? "--err" : "--idle");
  },
  tick() {
    const t = $("#onair-timer");
    if (t) t.textContent = this.start ? mss((Date.now() - this.start) / 1000) : "";
    const lt = document.querySelector("[data-livetimer]");
    if (lt && Meter.curStart()) lt.textContent = mss((Date.now() - Meter.curStart()) / 1000);
  },
};
setInterval(() => OnAir.tick(), 250);

// ---------------------------------------------------------------------------
// Listen live: raw 8 kHz PCM from the meter, streamed into Web Audio (~0.25 s)
// ---------------------------------------------------------------------------
const Listen = {
  ctx: null, gain: null, abort: null, next: 0, on: false, TARGET: 0.25, MAXLAG: 0.9,
  init() {
    const b = $("#listen-btn"), v = $("#listen-vol");
    if (!b) return;
    b.onclick = () => (this.on ? this.stop() : this.start());
    v.value = store.get("vol", 1);
    v.oninput = () => { if (this.gain) this.gain.gain.value = +v.value; store.set("vol", +v.value); };
  },
  avail(yes) { const box = $("#listen-box"); if (box) box.hidden = !yes && !this.on; },
  async start() {
    try {
      this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
      await this.ctx.resume();
    } catch { this.note("Audio blocked by the browser"); return; }
    if (!this.gain) { this.gain = this.ctx.createGain(); this.gain.connect(this.ctx.destination); }
    this.gain.gain.value = +$("#listen-vol").value;
    this.on = true; this.next = 0; this.ui();
    while (this.on) {
      try { await (DEMO ? this.runDemo() : this.run()); } catch { if (!this.on) break; this.note("Reconnecting…"); }
      if (this.on) await new Promise((r) => setTimeout(r, 1500));
    }
  },
  async run() {
    this.abort = new AbortController();
    const r = await fetch(CFG.meterUrl + "api/audio", { cache: "no-store", signal: this.abort.signal });
    if (!r.ok || !r.body) throw new Error("audio " + r.status);
    const rd = r.body.getReader();
    let carry = null;
    this.note("Buffering…");
    for (;;) {
      const { value, done } = await rd.read();
      if (done) throw new Error("ended");
      let bytes = value;
      if (carry) { const m = new Uint8Array(carry.length + bytes.length); m.set(carry); m.set(bytes, carry.length); bytes = m; carry = null; }
      if (bytes.length & 1) { carry = bytes.slice(-1); bytes = bytes.subarray(0, bytes.length - 1); }
      if (bytes.length) this.play(bytes);
    }
  },
  async runDemo() {  // demo has no audio feed: play silence so the UI behaves
    this.note("demo · no audio");
    while (this.on) await new Promise((r) => setTimeout(r, 500));
  },
  play(bytes) {
    const ctx = this.ctx, n = bytes.length >> 1;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const buf = ctx.createBuffer(1, n, 8000), ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = dv.getInt16(i * 2, true) / 32768;
    const now = ctx.currentTime;
    if (this.next < now + 0.02) this.next = now + this.TARGET;
    else if (this.next - now > this.MAXLAG) return;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(this.gain); src.start(this.next);
    this.next += buf.duration;
    if (performance.now() - (this.noteT || 0) > 1000) { this.note(`${Math.round((this.next - now) * 1000)} ms`); this.noteT = performance.now(); }
  },
  stop() {
    this.on = false;
    if (this.abort) this.abort.abort();
    if (this.ctx) this.ctx.suspend();
    this.note(""); this.ui();
    this.avail(Meter.ok);
  },
  note(t) { const n = $("#listen-note"); if (n) n.textContent = t; },
  ui() {
    const b = $("#listen-btn");
    b.setAttribute("aria-pressed", String(this.on));
    b.querySelector("span").textContent = this.on ? "Listening" : "Listen live";
    $("#listen-box").classList.toggle("on", this.on);
  },
};

// ---------------------------------------------------------------------------
// Area repeaters (Feedline Labs ARD, filtered by radius on the node)
// ---------------------------------------------------------------------------
const Repeaters = {
  data: null, act: null, band: "all",
  start() {
    this.load();
    setInterval(() => this.load(), CFG.repeatersRefreshMs);
    this.loadActivity();
    setInterval(() => this.loadActivity(), CFG.activityPollMs);
    setInterval(() => this.data && this.safeRender(), 30000);
  },
  safeRender() { try { this.render(); } catch (e) { console.error("repeater panel:", e); } },
  async loadActivity() {
    try {
      const a = DEMO ? Demo.activity() : await (await fetch(CFG.activityUrl, { cache: "no-store" })).json();
      if (!a || !Array.isArray(a.rf)) return;
      const key = JSON.stringify([a.rf, a.nets, a.updated]);
      const changed = key !== this.actKey;
      this.act = a; this.actKey = key;
      if (this.data && changed) this.safeRender();
    } catch { /* activity feed not installed yet: panel still works from the directory */ }
  },
  async load() {
    try {
      const d = DEMO ? Demo.repeaters() : await (await fetch(CFG.repeatersUrl, { cache: "no-store" })).json();
      if (!d || !Array.isArray(d.repeaters)) throw new Error("bad data");
      this.data = d;
    } catch {
      if (!this.data) this.mountEmpty();
      return;
    }
    this.safeRender();
  },
  mount() {
    if ($("#area")) return $("#area");
    const sec = document.createElement("section");
    sec.className = "area";
    sec.id = "area";
    ($("#area-row") || $(".content")).appendChild(sec);
    return sec;
  },
  mountEmpty() { /* panel stays hidden until the node has a repeater list (install.sh --location) */ },
  render() {
    const d = this.data;
    const sec = this.mount();
    const now = Date.now();
    const area = d.area || { name: CFG.mapCenterName, center: CFG.mapCenter || [0, 0], radiusMi: 40 };
    const tag = d.grid ? esc(d.grid) : `${esc(area.radiusMi)} mi · ${esc(area.name)}`;
    const distOf = (r) => r.distanceMi ?? (r.latitude != null ? milesBetween(area.center[0], area.center[1], r.latitude, r.longitude) : null);
    const ts = (v) => (v ? Date.parse(v + (/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? "" : "Z")) : NaN);
    const act = this.act || { rf: [], nets: {}, heard: {} };
    const liveFresh = act.updated && now - ts(act.updated) < 3 * 60000;
    const rfSet = new Set(liveFresh ? act.rf : []);
    const ago = (r) => {
      const t = Math.max(ts(r.lastActiveUtc) || 0, ts((act.heard || {})[r.repeaterId]) || 0);
      return t ? Math.max(0, (now - t) / 1000) : null;
    };
    const reps = d.repeaters.map((r) => ({
      ...r, ago: ago(r), dist: distOf(r), live: rfSet.has(r.repeaterId),
      net: (d.activeNets || []).includes(r.repeaterId) || !!(act.nets || {})[r.repeaterId],
    }));
    reps.sort((a, b) => (b.live - a.live) || (a.ago ?? 1e12) - (b.ago ?? 1e12) || a.outputFrequency - b.outputFrequency);
    const liveN = reps.filter((r) => r.live).length;
    const bands = [...new Set(reps.map((r) => r.band).filter(Boolean))].sort((a, b) => parseFloat(b) - parseFloat(a));
    const list = reps.filter((r) => this.band === "all" || r.band === this.band);
    const hot = reps.filter((r) => r.ago != null && r.ago < 3600).length;
    const day = reps.filter((r) => r.ago != null && r.ago < 86400).length;
    const updated = d.updated ? new Date(d.updated) : null;

    const tone = (r) => {
      if (r.dtcsTx) return `D${r.dtcsTx}`;
      if (!r.toneMode || r.toneMode === "None") return "—";
      const t = r.ctcssTx ?? r.ctcssRx;
      return t ? `${Number(t).toFixed(1)}${r.toneMode === "TSQL" ? " T" : ""}` : r.toneMode;
    };
    const off = (r) => {
      if (!r.inputFrequency || r.inputFrequency === r.outputFrequency) return "simplex";
      const o = r.inputFrequency - r.outputFrequency;
      return `${o > 0 ? "+" : "−"}${Math.abs(o).toFixed(o % 1 ? 3 : 1).replace(/\.?0+$/, "")}`;
    };
    const heatAgo = (a) => (a == null ? "cold" : a < 900 ? "hot" : a < 3600 ? "hot" : a < 86400 ? "warm" : "cold");
    const heat = (a, r) => (r && r.live ? "now" : heatAgo(a));
    const isHome = (r) => CFG.homeCallsign && r.callsign && r.callsign.toUpperCase() === CFG.homeCallsign.toUpperCase();

    sec.innerHTML = `
      <div class="area-head">
        <div>
          <h2>${ICON.tower} Area repeaters <span class="grid-tag">${tag}</span></h2>
          <p class="area-sub">${liveFresh ? `<span class="live-pill"><i></i>LIVE</span> <b class="t-hot">${liveN}</b> active now · ` : (this.act ? `<span class="live-pill off">live feed stale</span> ` : "")}<b>${reps.length}</b> listed · <b>${hot}</b> heard in the last hour · <b>${day}</b> today${updated ? ` · directory ${esc(rel((now - updated) / 1000))}` : ""}</p>
        </div>
        <div class="area-tools">
          <div class="chips" id="band-chips">${["all", ...bands].map((b) => `<button class="${this.band === b ? "on" : ""}" data-b="${esc(b)}">${b === "all" ? "All" : esc(b)}</button>`).join("")}</div>
          <a class="btn" href="https://app.feedlinelabs.com/" target="_blank" rel="noopener">Feedline Labs ↗</a>
        </div>
      </div>
      <div class="area-body">
        <div class="area-map">${this.map(reps, area, isHome, heat)}</div>
        <div class="area-list">
          <table class="rtable"><thead><tr><th>Call</th><th>Output</th><th class="r-ot">Offset · Tone</th><th class="r-lc">Location</th><th>Last active</th></tr></thead>
          <tbody>${list.map((r) => `
            <tr class="h-${heat(r.ago, r)}${isHome(r) ? " home" : ""}${r.live ? " live" : ""}" data-rid="${esc(r.repeaterId)}">
              <td><span class="r-call"><i class="r-dot"></i>${esc(r.callsign)}${r.live ? '<em class="act">active</em>' : ""}${isHome(r) ? '<em>this system</em>' : ""}${r.net ? '<em class="net">NET</em>' : ""}</span></td>
              <td><span class="r-freq">${Number(r.outputFrequency).toFixed(3)}</span> <span class="r-band b-${esc(String(r.band).replace(/\W/g, ""))}">${esc(r.band)}</span></td>
              <td class="c-mono r-ot">${off(r)} <span class="r-tone">${tone(r)}</span></td>
              <td class="r-lc"><span class="r-loc">${esc(r.nearestCity || "")}<small>${r.dist != null ? `${Number(r.dist).toFixed(1)} mi` : ""}${r.county ? " · " + esc(r.county) + " Co." : ""}${r.ares ? " · ARES" : ""}${r.skywarn ? " · SKYWARN" : ""}</small></span></td>
              <td><span class="r-ago">${r.live ? "active now" : r.ago == null ? "—" : rel(r.ago)}</span></td>
            </tr>`).join("")}</tbody></table>
        </div>
      </div>
      <p class="area-foot">Repeater data from the <a href="https://app.feedlinelabs.com/" target="_blank" rel="noopener">Feedline Labs</a> directory, refreshed by the node. Distances are straight-line from ${esc(area.name || "the map center")}. “Active now” comes from Feedline Labs' live activity feed${act.pollSec ? `, checked every ${esc(act.pollSec)} s` : ""}.</p>`;

    sec.querySelector("#band-chips").onclick = (e) => { const b = e.target.closest("button"); if (b) { this.band = b.dataset.b; this.render(); } };
    sec.querySelectorAll("[data-rid]").forEach((el) => {
      el.onmouseenter = () => sec.querySelector(`.pin[data-rid="${CSS.escape(el.dataset.rid)}"]`)?.classList.add("hl");
      el.onmouseleave = () => sec.querySelector(`.pin[data-rid="${CSS.escape(el.dataset.rid)}"]`)?.classList.remove("hl");
    });
  },
  map(reps, area, isHome, heat) {
    const [cLat, cLon] = area.center || CFG.mapCenter || [0, 0];
    const R = Number(area.radiusMi) || 40;
    const k = Math.cos(cLat * Math.PI / 180);
    const rLat = R / 69.05, rLon = R / (69.17 * k);         // radius in degrees
    // window: the radius ring plus a little margin, and any pin that falls outside it
    let hLat = rLat * 1.08, hLon = rLon * 1.08;
    reps.forEach((r) => { if (r.latitude != null) { hLat = Math.max(hLat, Math.abs(r.latitude - cLat) + 0.04); hLon = Math.max(hLon, Math.abs(r.longitude - cLon) + 0.05); } });
    const W = 520, H = Math.round(W * hLat / (hLon * k));
    const lat0 = cLat - hLat, lat1 = cLat + hLat, lon0 = cLon - hLon, lon1 = cLon + hLon;
    const px = (lo) => ((lo - lon0) / (lon1 - lon0)) * W;
    const py = (la) => ((lat1 - la) / (lat1 - lat0)) * H;
    const path = (pts, close = true) => "M" + pts.map(([lo, la]) => `${px(lo).toFixed(1)},${py(la).toFixed(1)}`).join("L") + (close ? "Z" : "");

    let s = `<svg viewBox="0 0 ${W} ${H}" class="gridmap" role="img" aria-label="Repeaters within ${esc(R)} miles of ${esc(area.name || CFG.mapCenterName)}">
      <defs><clipPath id="mapclip"><rect width="${W}" height="${H}" rx="10"/></clipPath></defs><g clip-path="url(#mapclip)">`;
    // lat/lon graticule every 0.5°
    for (let lo = Math.ceil(lon0 * 2) / 2; lo <= lon1; lo += 0.5) s += `<line x1="${px(lo)}" y1="0" x2="${px(lo)}" y2="${H}" class="gl${lo % 1 === 0 ? " gl-b" : ""}"/>`;
    for (let la = Math.ceil(lat0 * 2) / 2; la <= lat1; la += 0.5) s += `<line x1="0" y1="${py(la)}" x2="${W}" y2="${py(la)}" class="gl${la % 1 === 0 ? " gl-b" : ""}"/>`;
    // Great Lakes / Niagara (rough outlines, Western NY)
    const erie = [[-81.2, 42.45], [-80.2, 42.78], [-79.6, 42.87], [-79.25, 42.88], [-78.93, 42.9], [-78.88, 42.88], [-78.95, 42.78], [-79.05, 42.65], [-79.33, 42.49], [-79.6, 42.33], [-80.08, 42.13], [-81.2, 41.75]];
    const ontario = [[-79.85, 43.27], [-79.75, 43.24], [-79.56, 43.2], [-79.25, 43.2], [-79.06, 43.26], [-78.72, 43.34], [-78.3, 43.37], [-77.9, 43.36], [-77.6, 43.26], [-76.5, 43.3], [-76.5, 44.6], [-78.9, 44.6], [-78.9, 43.9], [-79.08, 43.8], [-79.2, 43.72], [-79.38, 43.63], [-79.55, 43.55], [-79.67, 43.45], [-79.8, 43.32]];
    const niagara = [[-78.9, 42.89], [-78.93, 42.95], [-79.0, 43.03], [-79.04, 43.08], [-79.06, 43.15], [-79.06, 43.26]];
    s += `<path class="lake" d="${path(erie)}"/><path class="lake" d="${path(ontario)}"/><path class="river" d="${path(niagara, false)}"/>`;
    s += `<text class="lake-t" text-anchor="middle" x="${px(-79.5)}" y="${py(42.68)}">LAKE ERIE</text><text class="lake-t" text-anchor="middle" x="${px(-78.45)}" y="${py(43.43)}">LAKE ONTARIO</text>`;
    // radius rings (every 10 mi, labelled outer ring)
    const rx = px(cLon + rLon) - px(cLon), ry = py(cLat - rLat) - py(cLat);
    for (let m = 10; m < R; m += 10) s += `<ellipse class="ring-in" cx="${px(cLon)}" cy="${py(cLat)}" rx="${(rx * m / R).toFixed(1)}" ry="${(ry * m / R).toFixed(1)}"/>`;
    s += `<ellipse class="ring-out" cx="${px(cLon)}" cy="${py(cLat)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}"/>`;
    s += `<text class="ring-t" x="${(px(cLon) + rx * 0.72).toFixed(1)}" y="${(py(cLat) + ry * 0.72 + 12).toFixed(1)}">${esc(R)} mi</text>`;
    // towns: configured, or the most common "nearest city" names in the list
    let towns = CFG.mapTowns;
    if (!towns || !towns.length) {
      const by = {};
      reps.forEach((r) => { if (r.nearestCity && r.latitude != null) (by[r.nearestCity] = by[r.nearestCity] || []).push(r); });
      const centerName = String(area.name || "").replace(/,.*$/, "").toLowerCase();
      towns = Object.entries(by)
        .filter(([name]) => name.toLowerCase() !== centerName)
        .sort((p, q) => q[1].length - p[1].length).slice(0, 8)
        .map(([name, rs]) => [name, rs.reduce((n, r) => n + r.latitude, 0) / rs.length, rs.reduce((n, r) => n + r.longitude, 0) / rs.length]);
    }
    for (const [name, la, lo] of towns) {
      if (la < lat0 || la > lat1 || lo < lon0 || lo > lon1) continue;
      s += `<circle class="city" cx="${px(lo)}" cy="${py(la)}" r="2.2"/><text class="city-t" x="${px(lo) + 6}" y="${py(la) + 3.5}">${esc(name)}</text>`;
    }
    // center marker
    s += `<g class="ctr" transform="translate(${px(cLon).toFixed(1)},${py(cLat).toFixed(1)})"><circle r="16"/><path d="M-22 0h-8M22 0h8M0 -22v-8M0 22v8"/></g>`;
    s += `<text class="ctr-t" x="${(px(cLon) - 10).toFixed(1)}" y="${(py(cLat) + 30).toFixed(1)}" text-anchor="end">${esc(String(area.name || CFG.mapCenterName || "").replace(/,.*$/, ""))}</text>`;
    // pins: cold first so recent ones draw on top
    const order = [...reps].sort((a, b) => (a.live - b.live) || (b.ago ?? 1e12) - (a.ago ?? 1e12));
    let homeLabel = "";
    for (const r of order) {
      if (r.latitude == null) continue;
      const x = px(r.longitude), y = py(r.latitude), h = heat(r.ago, r), home = isHome(r);
      s += `<g class="pin h-${h}${home ? " home" : ""}" data-rid="${esc(r.repeaterId)}" transform="translate(${x.toFixed(1)},${y.toFixed(1)})">
        ${h === "now" || home ? `<circle class="ring" r="6"/>` : ""}
        <circle class="core" r="${home ? 5.5 : 4}"/>
        <title>${esc(r.callsign)} ${Number(r.outputFrequency).toFixed(3)} · ${esc(r.nearestCity || "")}${r.ago != null ? " · " + rel(r.ago) : ""}</title>
      </g>`;
      if (home) homeLabel = `<text class="home-t" x="${(x + 9).toFixed(1)}" y="${(y - 8).toFixed(1)}">${esc(r.callsign)} ${Number(r.outputFrequency).toFixed(3)}</text>`;
    }
    s += homeLabel + `</g></svg><div class="map-legend"><span><i class="r-dot h-now"></i>active now</span><span><i class="r-dot h-hot"></i>&lt;1h</span><span><i class="r-dot h-warm"></i>today</span><span><i class="r-dot h-cold"></i>older</span><span><i class="gsw"></i>${esc(R)} mi radius</span></div>`;
    return s;
  },
};
