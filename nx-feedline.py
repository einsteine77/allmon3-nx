#!/usr/bin/env python3
"""
nx-feedline: background helper for the Allmon3 NX console.

  * every --meter-sec seconds (default 5): if the ASL3 Deviation Meter is installed,
    saves each transmission it reports to txlog.json (the console's history)
  * only when --center is given (the "Area repeaters" panel):
    every --directory-min minutes (default 30): pulls the Feedline Labs repeater
    directory, keeps repeaters within --radius-mi of --center, writes repeaters.json
  * every --live-sec seconds (default 20): pulls Feedline Labs' live activity
    snapshot (which repeaters are active on RF, nets running) for those repeaters
    and writes activity.json, including a "last heard" time per repeater that this
    service keeps itself, so it stays fresh between directory updates.

Runs as a systemd service (nx-feedline.service). Files are written atomically;
on any network error the previous files are left in place and it retries.
"""
import argparse
import json
import math
import os
import signal
import sys
import tempfile
import time
import urllib.request
from datetime import datetime, timezone

BASE = "https://app.feedlinelabs.com/api/"
UA = "Allmon3-NX/1.0 (+https://github.com/einsteine77/allmon3-nx)"
KEEP = [
    "repeaterId", "callsign", "outputFrequency", "inputFrequency", "offsetSign", "band",
    "toneMode", "ctcssTx", "ctcssRx", "dtcsTx", "dtcsRx", "operationalStatus", "statusMessage",
    "nearestCity", "county", "state", "latitude", "longitude", "isOpen", "isCoordinated",
    "ares", "races", "skywarn", "lastActiveUtc", "serviceType", "aboveGroundLevel", "elevation",
]
RUN = True


def log(msg):
    print(f"nx-feedline: {msg}", flush=True)


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def miles(lat1, lon1, lat2, lon2):
    r = math.radians
    h = math.sin(r(lat2 - lat1) / 2) ** 2 + math.cos(r(lat1)) * math.cos(r(lat2)) * math.sin(r(lon2 - lon1) / 2) ** 2
    return 2 * 3958.8 * math.asin(math.sqrt(h))


def get_json(path, timeout=60):
    req = urllib.request.Request(BASE + path, headers={"User-Agent": UA, "Accept": "application/json", "Cache-Control": "no-cache"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def write_json(path, doc):
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".nx.")
    with os.fdopen(fd, "w") as f:
        json.dump(doc, f, separators=(",", ":"))
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def read_json(path):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return None


def get_local_json(url, timeout=5):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def tx_key(x):
    # one transmission = its start time (falls back to end time) to 0.1 s
    t = x.get("started") or x.get("ended") or 0
    return f"{float(t):.1f}:{x.get('direction')}"


def refresh_txlog(a, log):
    """Merge the meter's recent transmissions into the persistent log. Returns True if it grew."""
    st = get_local_json(a.meter_url.rstrip("/") + "/api/status")
    hist = st.get("tx_history") or []
    seen = {tx_key(e) for e in log}
    added = 0
    for x in hist:
        if not x.get("ended"):
            continue
        k = tx_key(x)
        if k in seen:
            continue
        log.append({
            "ended": round(float(x["ended"]), 2),
            "started": round(float(x.get("started") or x["ended"] - (x.get("duration_s") or 0)), 2),
            "duration_s": round(float(x.get("duration_s") or 0), 2),
            "direction": x.get("direction"),
            "talkers": x.get("talkers") or [],
            "average_deviation_khz": x.get("average_deviation_khz"),
            "max_deviation_khz": x.get("max_deviation_khz"),
            "peak_dbfs": x.get("peak_dbfs"),
        })
        seen.add(k)
        added += 1
    if not added:
        return False
    cutoff = time.time() - a.log_days * 86400
    log[:] = sorted((e for e in log if e["ended"] >= cutoff), key=lambda e: e["ended"], reverse=True)[: a.log_max]
    write_json(os.path.join(a.dir, "txlog.json"), {"updated": now_iso(), "node": st.get("node"), "count": len(log), "entries": log})
    return True


def refresh_directory(a, clat, clon):
    allrep = get_json("repeaters/getAll", timeout=120)
    try:
        nets = [n.get("repeaterId") for n in get_json("net/getActive")]
    except Exception:
        nets = []
    out = []
    for r in allrep:
        lat, lon = r.get("latitude"), r.get("longitude")
        if lat is None or lon is None:
            continue
        d = miles(clat, clon, lat, lon)
        if d > a.radius_mi:
            continue
        if not a.include_offline and r.get("operationalStatus") not in (None, "Online"):
            continue
        row = {k: r.get(k) for k in KEEP}
        row["distanceMi"] = round(d, 1)
        out.append(row)
    ids = {r["repeaterId"] for r in out}
    doc = {
        "source": "https://app.feedlinelabs.com/",
        "area": {"name": a.name, "center": [clat, clon], "radiusMi": a.radius_mi},
        "updated": now_iso(),
        "count": len(out),
        "activeNets": [i for i in nets if i in ids],
        "repeaters": out,
    }
    write_json(os.path.join(a.dir, "repeaters.json"), doc)
    log(f"directory: {len(out)} repeaters within {a.radius_mi:g} mi of {a.name}")
    return ids


def refresh_live(a, ids, heard):
    snap = get_json("greylineFabric/activity-state", timeout=20)
    rf = [i for i in (snap.get("rf") or []) if i in ids]
    nets = {k: v for k, v in (snap.get("nets") or {}).items() if k in ids}
    t = now_iso()
    for i in rf:
        heard[i] = t
    doc = {"updated": t, "pollSec": a.live_sec, "rf": rf, "nets": nets, "heard": heard}
    write_json(os.path.join(a.dir, "activity.json"), doc)
    return rf


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--center", default="", help="lat,lon of the area-repeaters center (omit to turn the panel off)")
    ap.add_argument("--radius-mi", type=float, default=40)
    ap.add_argument("--name", default="", help='area name shown in the panel, e.g. "Buffalo, NY"')
    ap.add_argument("--dir", default="/usr/share/allmon3/nx")
    ap.add_argument("--directory-min", type=float, default=30)
    ap.add_argument("--live-sec", type=float, default=20)
    ap.add_argument("--include-offline", action="store_true")
    ap.add_argument("--meter-url", default="http://127.0.0.1:8088", help="ASL3 Deviation Meter base URL ('' to turn the history log off)")
    ap.add_argument("--meter-sec", type=float, default=5)
    ap.add_argument("--log-days", type=float, default=7)
    ap.add_argument("--log-max", type=int, default=500)
    ap.add_argument("--once", action="store_true", help="refresh both files once and exit")
    a = ap.parse_args()
    clat = clon = None
    if a.center.strip():
        try:
            clat, clon = (float(v) for v in a.center.split(","))
        except ValueError:
            log(f"--center must be lat,lon (got {a.center!r}); area repeaters turned off")
    repeaters_on = clat is not None
    if not a.name:
        a.name = f"{clat:.3f}, {clon:.3f}" if repeaters_on else ""
    log(f"started: area repeaters {'within %g mi of %s' % (a.radius_mi, a.name) if repeaters_on else 'off'}; "
        f"transmission log {'from ' + a.meter_url if a.meter_url else 'off'}")

    def stop(*_):
        global RUN
        RUN = False
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    prev = read_json(os.path.join(a.dir, "activity.json")) or {}
    heard = prev.get("heard") or {}
    cur = read_json(os.path.join(a.dir, "repeaters.json")) or {}
    ids = {r["repeaterId"] for r in cur.get("repeaters", [])}
    txlog = (read_json(os.path.join(a.dir, "txlog.json")) or {}).get("entries") or []
    next_meter = 0.0
    meter_fail = 0
    next_dir = 0.0
    next_live = 0.0
    dir_fail = 0
    live_fail = 0
    last_rf = None

    while RUN:
        t = time.monotonic()
        if repeaters_on and t >= next_dir:
            try:
                ids = refresh_directory(a, clat, clon)
                heard = {k: v for k, v in heard.items() if k in ids}
                dir_fail = 0
                next_dir = t + a.directory_min * 60
            except Exception as e:
                dir_fail += 1
                wait = min(600, 30 * dir_fail)
                log(f"directory fetch failed ({e}); retry in {wait}s")
                next_dir = t + wait
        if repeaters_on and t >= next_live and ids:
            try:
                rf = refresh_live(a, ids, heard)
                if rf != last_rf:
                    log(f"live: {len(rf)} active on RF")
                    last_rf = rf
                live_fail = 0
                next_live = t + a.live_sec
            except Exception as e:
                live_fail += 1
                wait = min(300, a.live_sec * (2 ** min(live_fail, 5)))
                if live_fail in (1, 5) or live_fail % 20 == 0:
                    log(f"live fetch failed ({e}); retry in {wait:.0f}s")
                next_live = t + wait
        if a.meter_url and t >= next_meter:
            try:
                if refresh_txlog(a, txlog):
                    log(f"txlog: {len(txlog)} transmissions")
                meter_fail = 0
                next_meter = t + a.meter_sec
            except Exception as e:
                meter_fail += 1
                if meter_fail in (1, 10) or meter_fail % 120 == 0:
                    log(f"meter read failed ({e})")
                next_meter = t + min(60, a.meter_sec * (1 + meter_fail))
        if a.once:
            return 0
        time.sleep(1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
