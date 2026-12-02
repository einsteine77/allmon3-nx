#!/bin/bash
# Allmon3 NX — installer / updater / uninstaller
# https://github.com/einsteine77/allmon3-nx
#
# Run on the AllStarLink 3 node as root:
#   bash install.sh                         install or update (keeps your saved settings)
#   bash install.sh --location 42.886,-78.878 --name "Buffalo, NY" --callsign WA2HKS
#   bash install.sh --no-repeaters          turn the nearby-repeaters panel off
#   bash install.sh --uninstall             put the stock Allmon3 page back
#   bash install.sh --help
set -euo pipefail

WEB=/usr/share/allmon3
CONF=/etc/allmon3-nx.conf
HERE="$(cd "$(dirname "$0")" && pwd)"
VERSION="$(cat "$HERE/VERSION" 2>/dev/null || echo dev)"

usage() {
  cat <<'HELP'
Allmon3 NX installer

  bash install.sh [options]

Nearby repeaters panel (Feedline Labs directory, optional):
  --location LAT,LON     center of the area, decimal degrees (e.g. 42.8864,-78.8784)
  --name "TEXT"          name shown for the area (e.g. "Buffalo, NY")
  --radius MILES         radius in miles (default 40)
  --callsign CALL        your repeater's callsign, highlighted in the list
  --no-repeaters         turn the panel off
  --live-sec N           seconds between live-activity checks (default 20)
  --directory-min N      minutes between directory refreshes (default 30)

ASL3 Deviation Meter (optional, separate project):
  --meter-url URL        where the meter runs on this node (default: found automatically
                         from /etc/m444-meter.json, then ports 8090 and 8088)
  --meter-link URL       link for "open the full meter" (default http://<node>:<meter port>)

Other:
  --yes                  don't ask questions (use flags and saved settings only)
  --uninstall            restore the stock Allmon3 page and remove the service
  --help                 this text

Settings are saved in /etc/allmon3-nx.conf and reused on the next run.
HELP
}

say()  { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33m  ! \033[0m%s\n' "$*"; }
die()  { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- settings
NX_LOCATION=""; NX_AREA_NAME=""; NX_RADIUS_MI=40; NX_CALLSIGN=""
NX_LIVE_SEC=20; NX_DIRECTORY_MIN=30
NX_METER_URL=""; NX_METER_LINK=""     # empty meter URL = find it automatically
NX_REPEATERS=""        # "on" / "off"; empty = not decided yet
# shellcheck disable=SC1090
[ -f "$CONF" ] && . "$CONF"

# carry settings over from installs made before /etc/allmon3-nx.conf existed
if [ ! -f "$CONF" ] && [ -f /etc/systemd/system/nx-feedline.service ]; then
  OLD="$(grep -o 'ExecStart=.*' /etc/systemd/system/nx-feedline.service || true)"
  c="$(sed -n 's/.*--center \([^ ]*\).*/\1/p' <<<"$OLD")"
  if [ -n "$c" ]; then
    NX_LOCATION="$c"; NX_REPEATERS=on
    r="$(sed -n 's/.*--radius-mi \([^ ]*\).*/\1/p' <<<"$OLD")"; [ -n "$r" ] && NX_RADIUS_MI="$r"
    n="$(sed -n 's/.*--name "\([^"]*\)".*/\1/p' <<<"$OLD")"; [ -n "$n" ] && NX_AREA_NAME="$n"
  fi
  if [ -f "$WEB/nx/config.json" ]; then
    hc="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("homeCallsign",""))' "$WEB/nx/config.json" 2>/dev/null || true)"
    [ -n "$hc" ] && NX_CALLSIGN="$hc"
  fi
fi

ACTION=install; ASK=1
while [ $# -gt 0 ]; do
  case "$1" in
    --location|--center) NX_LOCATION="${2:-}"; NX_REPEATERS=on; shift 2 ;;
    --name) NX_AREA_NAME="${2:-}"; shift 2 ;;
    --radius) NX_RADIUS_MI="${2:-}"; shift 2 ;;
    --callsign) NX_CALLSIGN="${2:-}"; shift 2 ;;
    --no-repeaters) NX_REPEATERS=off; shift ;;
    --live-sec) NX_LIVE_SEC="${2:-}"; shift 2 ;;
    --directory-min) NX_DIRECTORY_MIN="${2:-}"; shift 2 ;;
    --meter-url) NX_METER_URL="${2:-}"; shift 2 ;;
    --meter-link) NX_METER_LINK="${2:-}"; shift 2 ;;
    --yes|-y) ASK=0; shift ;;
    --uninstall) ACTION=uninstall; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage; die "unknown option: $1" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "run as root (sudo bash install.sh)"

# ---------------------------------------------------------------- uninstall
if [ "$ACTION" = uninstall ]; then
  say "Uninstalling Allmon3 NX"
  if [ -f "$WEB/classic.stock.html" ]; then cp "$WEB/classic.stock.html" "$WEB/index.html"; note "stock Allmon3 page restored"
  elif [ -f "$WEB/classic.html" ]; then
    # older installs: undo the script swap if there is one
    sed -E 's#nx/classic-index\.js#js/index.js#; s#nx/classic-functions\.js#js/functions.js#' "$WEB/classic.html" > "$WEB/index.html"
    note "stock Allmon3 page restored"
  fi
  systemctl disable --now nx-feedline.service nx-repeaters.timer >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/nx-feedline.service /etc/systemd/system/nx-repeaters.service /etc/systemd/system/nx-repeaters.timer
  rm -f /usr/local/bin/nx-feedline.py /usr/local/bin/nx-repeaters.py
  systemctl daemon-reload
  if [ -f /etc/apache2/conf-available/allmon3-nx.conf ]; then
    a2disconf -q allmon3-nx >/dev/null 2>&1 || true
    rm -f /etc/apache2/conf-available/allmon3-nx.conf
    systemctl reload apache2 || true
  fi
  note "left in place: $WEB/nx (your transmission log) and $CONF — delete them to remove everything"
  exit 0
fi

# ---------------------------------------------------------------- checks
say "Allmon3 NX $VERSION"
[ -d "$WEB" ] || die "$WEB not found. Install Allmon3 first (apt install allmon3 on ASL3)."
[ -f "$WEB/index.html" ] || die "$WEB/index.html not found — is Allmon3 installed correctly?"
command -v python3 >/dev/null || die "python3 is required (apt install python3)"
id www-data >/dev/null 2>&1 || die "the www-data user is missing — is Apache installed?"
for f in index.html nx/app.js nx/app.css nx-feedline.py; do [ -f "$HERE/$f" ] || die "missing $f — run install.sh from inside the allmon3-nx folder"; done

# ---------------------------------------------------------------- first-run questions
valid_loc() { [[ "$1" =~ ^-?[0-9]+(\.[0-9]+)?,-?[0-9]+(\.[0-9]+)?$ ]]; }
if [ "$ASK" = 1 ] && [ -t 0 ] && [ -z "$NX_REPEATERS" ]; then
  echo
  echo "  The console can show repeaters near you (from the Feedline Labs directory)."
  echo "  Enter the center as LAT,LON in decimal degrees, or press Enter to skip."
  read -r -p "  Location (e.g. 42.8864,-78.8784): " ans || ans=""
  if [ -n "$ans" ]; then
    ans="${ans// /}"
    valid_loc "$ans" || die "\"$ans\" isn't LAT,LON — run again, or use --location"
    NX_LOCATION="$ans"; NX_REPEATERS=on
    read -r -p "  Area name [${NX_AREA_NAME:-e.g. Buffalo, NY}]: " ans || ans=""; [ -n "$ans" ] && NX_AREA_NAME="$ans"
    read -r -p "  Radius in miles [$NX_RADIUS_MI]: " ans || ans=""; [ -n "$ans" ] && NX_RADIUS_MI="$ans"
    read -r -p "  Your repeater's callsign, to highlight it [${NX_CALLSIGN:-none}]: " ans || ans=""; [ -n "$ans" ] && NX_CALLSIGN="$ans"
  else
    NX_REPEATERS=off
  fi
  echo
fi
[ -z "$NX_REPEATERS" ] && NX_REPEATERS=off
if [ "$NX_REPEATERS" = on ]; then
  NX_LOCATION="${NX_LOCATION// /}"
  valid_loc "$NX_LOCATION" || die "--location must be LAT,LON (got \"$NX_LOCATION\")"
  [[ "$NX_RADIUS_MI" =~ ^[0-9]+(\.[0-9]+)?$ ]] || die "--radius must be a number of miles"
fi
[[ "$NX_LIVE_SEC" =~ ^[0-9]+$ ]] || die "--live-sec must be a whole number of seconds"
[[ "$NX_DIRECTORY_MIN" =~ ^[0-9]+$ ]] || die "--directory-min must be a whole number of minutes"
NX_CALLSIGN="$(tr '[:lower:]' '[:upper:]' <<<"$NX_CALLSIGN" | tr -cd 'A-Z0-9/-')"
NX_AREA_NAME="$(tr -d '"$`\\' <<<"$NX_AREA_NAME")"

umask 022
cat > "$CONF" <<EOF
# Allmon3 NX settings — written by install.sh, read again on every install/update.
# Edit and re-run install.sh, or pass flags (bash install.sh --help).
NX_REPEATERS="$NX_REPEATERS"
NX_LOCATION="$NX_LOCATION"
NX_AREA_NAME="$NX_AREA_NAME"
NX_RADIUS_MI="$NX_RADIUS_MI"
NX_CALLSIGN="$NX_CALLSIGN"
NX_LIVE_SEC="$NX_LIVE_SEC"
NX_DIRECTORY_MIN="$NX_DIRECTORY_MIN"
NX_METER_URL="$NX_METER_URL"
NX_METER_LINK="$NX_METER_LINK"
EOF

# ---------------------------------------------------------------- find the meter
METER_URL="$NX_METER_URL"
if [ -z "$METER_URL" ]; then
  port="$(python3 -c 'import json;print(int(json.load(open("/etc/m444-meter.json")).get("http_port",0)))' 2>/dev/null || echo 0)"
  for p in $port 8090 8088; do
    [ "$p" = 0 ] && continue
    if curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$p/api/status" 2>/dev/null; then METER_URL="http://127.0.0.1:$p"; break; fi
  done
  [ -z "$METER_URL" ] && METER_URL="http://127.0.0.1:${port/#0/8090}"
fi
METER_PORT="$(sed -n 's#.*:\([0-9][0-9]*\)/*$#\1#p' <<<"$METER_URL")"
[ -z "$METER_PORT" ] && METER_PORT=8090

# ---------------------------------------------------------------- web files
say "Installing the console into $WEB"
# classic.stock.html = an untouched copy of Allmon3's own page (refreshed whenever an
# Allmon3 update has put the stock page back in index.html)
if ! grep -q 'Allmon3 "NX" console' "$WEB/index.html" 2>/dev/null; then
  cp "$WEB/index.html" "$WEB/classic.stock.html"
  cp "$WEB/index.html" "$WEB/index.html.stock.$(date +%Y%m%d%H%M%S)"
  note "stock page saved"
elif [ ! -f "$WEB/classic.stock.html" ] && [ -f "$WEB/classic.html" ] && ! grep -q 'nx/classic-' "$WEB/classic.html"; then
  cp "$WEB/classic.html" "$WEB/classic.stock.html"        # installs from before 1.0.2
fi
install -d -m 0755 "$WEB/nx"
install -m 0644 "$HERE/index.html" "$WEB/index.html"
for f in "$HERE"/nx/*; do install -m 0644 "$f" "$WEB/nx/"; done

# classic.html: the stock page under another name. Allmon3's scripts assume the page is
# index.html (websocket path, sidebar node links), so classic.html loads corrected copies
# of those two scripts from nx/. Allmon3's own files are never modified.
if [ -f "$WEB/classic.stock.html" ]; then
  cp "$WEB/classic.stock.html" "$WEB/classic.html"
  if [ -f "$WEB/js/index.js" ]; then
    sed -E 's#window\.location\.pathname\.replace\("[^"]*\.html", ""\)#window.location.pathname.replace(/[^/]*$/, "")#' \
      "$WEB/js/index.js" > "$WEB/nx/classic-index.js"
    if grep -q 'replace(/\[^/\]\*\$/, "")' "$WEB/nx/classic-index.js"; then
      sed -i -E 's#(src=")js/index\.js#\1nx/classic-index.js#' "$WEB/classic.html"
    else
      warn "this Allmon3 version's js/index.js looks different; classic.html left as stock"
    fi
  fi
  if [ -f "$WEB/js/functions.js" ] && grep -q 'const pageName = "index.html";' "$WEB/js/functions.js"; then
    sed 's#const pageName = "index.html";#const pageName = "classic.html";#' "$WEB/js/functions.js" > "$WEB/nx/classic-functions.js"
    sed -i -E 's#(src=")js/functions\.js#\1nx/classic-functions.js#' "$WEB/classic.html"
  fi
  chmod 0644 "$WEB/classic.html" "$WEB/nx/classic-"*.js 2>/dev/null || true
  note "classic Allmon3 page: /allmon3/classic.html"
fi

# nx/config.json: update only the keys this installer manages, keep anything you added
python3 - "$WEB/nx/config.json" "$NX_CALLSIGN" "$NX_METER_LINK" "$METER_PORT" <<'PY'
import json, os, sys
path, call, link, port = sys.argv[1:5]
try:
    cfg = json.load(open(path))
except Exception:
    cfg = {}
cfg["homeCallsign"] = call
cfg["meterPublicUrl"] = link
cfg["meterPort"] = int(port)
tmp = path + ".tmp"
with open(tmp, "w") as f:
    json.dump(cfg, f, indent=2)
os.chmod(tmp, 0o644)
os.replace(tmp, path)
PY

# ---------------------------------------------------------------- web server
METER_PROXY_TARGET="${METER_URL%/}/"
if [ -d /etc/apache2 ]; then
  say "Apache: meter proxy /allmon3/meter/ -> $METER_PROXY_TARGET"
  cat > /etc/apache2/conf-available/allmon3-nx.conf <<EOF
# Allmon3 NX: same-origin access to the ASL3 Deviation Meter for the console.
# flushpackets: the live stream (api/stream) and Listen audio (api/audio) pass through unbuffered.
ProxyPass        /allmon3/meter/ $METER_PROXY_TARGET flushpackets=on keepalive=on
ProxyPassReverse /allmon3/meter/ $METER_PROXY_TARGET
<Location /allmon3/meter/>
    SetEnv no-gzip 1
    SetEnv proxy-sendchunked 1
</Location>
EOF
  a2enmod -q proxy proxy_http env >/dev/null
  a2enconf -q allmon3-nx >/dev/null
  if apache2ctl configtest >/dev/null 2>&1; then
    systemctl reload apache2
  else
    apache2ctl configtest || true
    die "Apache rejected the configuration above; nothing reloaded"
  fi
else
  warn "Apache not found. For nginx, add this inside your server block for the meter:"
  note "location /allmon3/meter/ { proxy_pass $METER_PROXY_TARGET; proxy_buffering off; }"
fi

# ---------------------------------------------------------------- background service
say "Background service nx-feedline"
systemctl disable --now nx-repeaters.timer >/dev/null 2>&1 || true
rm -f /etc/systemd/system/nx-repeaters.service /etc/systemd/system/nx-repeaters.timer /usr/local/bin/nx-repeaters.py
install -m 0755 "$HERE/nx-feedline.py" /usr/local/bin/nx-feedline.py
ARGS="--dir $WEB/nx --meter-url $METER_URL --live-sec $NX_LIVE_SEC --directory-min $NX_DIRECTORY_MIN"
if [ "$NX_REPEATERS" = on ]; then
  ARGS="$ARGS --center $NX_LOCATION --radius-mi $NX_RADIUS_MI"
  [ -n "$NX_AREA_NAME" ] && ARGS="$ARGS --name \"$NX_AREA_NAME\""
  note "nearby repeaters: ${NX_RADIUS_MI} mi around ${NX_AREA_NAME:-$NX_LOCATION}"
else
  rm -f "$WEB/nx/repeaters.json" "$WEB/nx/activity.json"
  note "nearby repeaters: off (turn on with --location LAT,LON)"
fi
cat > /etc/systemd/system/nx-feedline.service <<UNIT
[Unit]
Description=Allmon3 NX helper (transmission log, nearby repeaters)
Wants=network-online.target
After=network-online.target

[Service]
ExecStart=/usr/bin/python3 /usr/local/bin/nx-feedline.py $ARGS
Restart=always
RestartSec=15
User=www-data
Group=www-data

[Install]
WantedBy=multi-user.target
UNIT
chown www-data:www-data "$WEB/nx"
for f in repeaters.json activity.json txlog.json; do if [ -f "$WEB/nx/$f" ]; then chown www-data:www-data "$WEB/nx/$f"; fi; done
systemctl daemon-reload
systemctl enable nx-feedline.service >/dev/null 2>&1
systemctl restart nx-feedline.service
sleep 4
journalctl -u nx-feedline.service -n 3 --no-pager -o cat 2>/dev/null | sed 's/^/    /' || true

# ---------------------------------------------------------------- meter check
say "Checking for the ASL3 Deviation Meter"
fetch_local() { curl -fsS -m 3 "http://127.0.0.1$1" 2>/dev/null || curl -fsSk -m 3 "https://127.0.0.1$1" 2>/dev/null; }
if curl -fsS -m 3 -o /dev/null "${METER_URL%/}/api/status" 2>/dev/null; then
  note "meter found at $METER_URL"
  if fetch_local /allmon3/meter/api/status >/dev/null; then note "meter proxy OK"; else warn "meter proxy not answering (check: apache2ctl -S)"; fi
  S="$( { timeout 3 curl -sN http://127.0.0.1/allmon3/meter/api/stream 2>/dev/null || timeout 3 curl -sNk https://127.0.0.1/allmon3/meter/api/stream 2>/dev/null || true; } | head -c 300 || true)"
  case "$S" in *data:*) note "live stream OK" ;; *) warn "live stream not flowing through the web server (the console falls back to polling)" ;; esac
else
  note "not installed — optional. The console hides the meter, Listen live and the"
  note "transmission log until it's there: https://github.com/einsteine77/asl3-deviation-meter"
fi

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
say "Done. Open http://${IP:-your-node}/allmon3/ and hard-refresh (Ctrl+F5)."
note "Stock page: /allmon3/classic.html    Settings: $CONF    Undo: bash install.sh --uninstall"
