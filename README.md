# Allmon3 NX

A modern, drop-in web console for **[Allmon3](https://github.com/AllStarLink/Allmon3)** on **AllStarLink 3** nodes.

It replaces Allmon3's web page with a live operations console. Allmon3 itself is untouched: NX talks to the same Allmon3 service and API as the stock page, and the stock page stays one click away.

![Allmon3 NX console](docs/console.png)

## Features

- **Live node cards.** Each node shows whether it's idle, receiving local RF, passing network audio or sending telemetry, plus who's talking and a talk timer. A 15-minute activity strip shows recent traffic at a glance.
- **Fits the screen.** Your main node gets a full-width card and the rest sit in a compact grid. Connection tables adapt to the width they have, so nothing is cut off on a laptop or a phone.
- **ON AIR sign** in the top bar that lights red whenever the repeater is keyed.
- **Everything Allmon3 does:** connect, disconnect and monitor links, Asterisk CLI commands, login, custom menus from `menu.ini`, and per-node panels from `allmon3.ini`, which open as collapsible sections.
- **Dark and light themes**, a compact mode and a phone layout.

### Optional extras

These turn on by themselves when they're available:

| Extra | What you get | How to turn it on |
|---|---|---|
| [ASL3 Deviation Meter](https://github.com/einsteine77/asl3-deviation-meter) | One-line RX/TX meter on the node card, **Listen live** button, **Recent transmissions** table and a saved **7-day transmission log** | Install the meter on the same node |
| Nearby repeaters ([Feedline Labs](https://app.feedlinelabs.com/) directory) | Map and list of repeaters within a radius of you, with distance and live "active now" status | Give the installer your location |

| | |
|---|---|
| ![Meter strip and node card](docs/meter.png) | ![Transmission log](docs/log.png) |
| ![Nearby repeaters](docs/repeaters.png) | ![Phone layout](docs/phone.png) |

## Requirements

- An **AllStarLink 3** node (Debian 12 or Raspberry Pi OS Bookworm) with root or sudo access
- **Allmon3** installed and working (`apt install allmon3`), served by Apache at `/allmon3/` (the ASL3 default)
- `python3`, which ASL3 already has. Nothing else to install: no pip, no Node.js, no database.

## Install

On the node, as root:

```bash
cd /root
git clone https://github.com/einsteine77/allmon3-nx.git
cd allmon3-nx
bash install.sh
```

No git? Run `apt install -y git` first, or use the zip method below.

The first time you run it, the installer asks whether you want the nearby-repeaters panel:

```
  Location (e.g. 42.8864,-78.8784): 42.8864,-78.8784
  Area name [e.g. Buffalo, NY]: Buffalo, NY
  Radius in miles [40]: 40
  Your repeater's callsign, to highlight it [none]: WA2HKS
```

Press Enter at the first question to skip it. Then open `http://<your-node>/allmon3/` and hard-refresh the page (Ctrl+F5).

### Or: copy a zip to the node

On GitHub, click **Code → Download ZIP**, then from Windows PowerShell, Mac or Linux (use your node's address):

```bash
scp allmon3-nx-main.zip root@192.168.1.50:/root/
ssh root@192.168.1.50
cd /root
apt install -y unzip          # only if unzip isn't installed
unzip allmon3-nx-main.zip
cd allmon3-nx-main
bash install.sh
```

### Installing without questions

Pass everything as options instead, for example over SSH or in a script:

```bash
bash install.sh --yes --location 42.8864,-78.8784 --name "Buffalo, NY" --radius 40 --callsign WA2HKS
```

### What the installer does

1. Saves the stock Allmon3 page, plus a timestamped backup, and keeps it available at `/allmon3/classic.html`. Allmon3's scripts expect the page to be named `index.html`, so `classic.html` loads corrected copies of two of them from `nx/`; Allmon3's own files are never changed.
2. Copies the console into `/usr/share/allmon3` (`index.html` and the `nx/` folder)
3. Adds an Apache proxy at `/allmon3/meter/` so the page can reach the deviation meter, if you have one. Its live stream and audio are passed through unbuffered.
4. Installs a small background service, `nx-feedline`, which saves the transmission log and, if you set a location, keeps the nearby-repeaters list current
5. Saves your settings in `/etc/allmon3-nx.conf`, so updates keep them

## Update

```bash
cd /root/allmon3-nx
git pull
bash install.sh
```

Your settings and transmission log are kept.

> **After `apt upgrade`:** an Allmon3 package update replaces `/usr/share/allmon3/index.html` with the stock page. Run `bash install.sh` again afterward to put NX back.

## Options

| Option | What it does |
|---|---|
| `--location LAT,LON` | Turn on the nearby-repeaters panel, centered here (decimal degrees) |
| `--name "TEXT"` | Name shown for the area, e.g. `"Buffalo, NY"` |
| `--radius MILES` | Radius of the area (default 40) |
| `--callsign CALL` | Your repeater's callsign, highlighted in the repeater list |
| `--no-repeaters` | Turn the nearby-repeaters panel off |
| `--live-sec N` | Seconds between live "active now" checks (default 20) |
| `--directory-min N` | Minutes between repeater directory refreshes (default 30) |
| `--meter-url URL` | Where the deviation meter runs on this node (default: found automatically from the meter's settings, then ports 8090 and 8088) |
| `--meter-link URL` | Address for the "open the full meter" link (default `http://<node>:<meter port>`) |
| `--yes` | Don't ask questions; use options and saved settings only |
| `--uninstall` | Put the stock Allmon3 page back and remove the service |

Run `bash install.sh` again with new options at any time to change settings.

### Page settings (`nx/config.json`)

The installer writes `/usr/share/allmon3/nx/config.json`. You can add your own keys there; the installer only updates `homeCallsign`, `meterPublicUrl` and `meterPort` and keeps everything else.

| Key | Default | Meaning |
|---|---|---|
| `primaryNode` | the meter's node, or the first node | Node that gets the full-width card |
| `homeCallsign` | `""` | Callsign highlighted in the repeater list |
| `meterPublicUrl` | `http://<node>:<meterPort>` | "Open the full meter" link |
| `meterPort` | found by the installer | The meter's own web port |
| `meterWarnKhz` / `meterLimitKhz` / `meterMaxKhz` | `4.5` / `5` / `6` | Deviation colors (amber / red) and bar full scale |
| `panelsOpen` | `false` | Start Allmon3's per-node panels expanded |
| `panelMaxHeight` | `380` | Height in pixels of those panels before they scroll |
| `txRailRows` | `25` | Rows in the Recent transmissions table |
| `timelineMinutes` | `15` | Length of each node's activity strip |
| `mapTowns` | from the repeater list | Town labels on the map: `[["Town", lat, lon], ...]` |

## Uninstall

```bash
cd /root/allmon3-nx
bash install.sh --uninstall
```

This puts the stock Allmon3 page back and removes the service and Apache settings. Your transmission log (`/usr/share/allmon3/nx/`) and settings (`/etc/allmon3-nx.conf`) are left in place; delete them if you want everything gone.

## How it works

```
browser ── /allmon3/                 index.html + nx/  (this project)
        ── /allmon3/master/*, ws/*   Allmon3 service (stock API: node status, commands, login)
        ── /allmon3/meter/*          Apache proxy → ASL3 Deviation Meter, usually :8090 (optional)
        ── /allmon3/nx/*.json        files written by nx-feedline (transmission log, nearby repeaters)

nx-feedline (systemd, runs as www-data)
        ── reads the meter every 5 s       → nx/txlog.json      (7 days, up to 500 transmissions)
        ── Feedline Labs directory, 30 min → nx/repeaters.json  (only with --location)
        ── Feedline Labs live feed, 20 s   → nx/activity.json   (only with --location)
```

The repeater data is fetched by the node rather than the browser, because the Feedline Labs API can't be called from other websites. The nearby-repeaters panel relies on Feedline Labs' public website data, which isn't a documented API and could change.

## Troubleshooting

**The page still looks like stock Allmon3.** Hard-refresh with Ctrl+F5. If an `apt upgrade` updated Allmon3, run `bash install.sh` again.

**No meter, Listen live or transmission log.** These need the [ASL3 Deviation Meter](https://github.com/einsteine77/asl3-deviation-meter). Check that it answers on the node with `curl -s http://127.0.0.1:8090/api/status` (use your meter's port if you changed it), then run `bash install.sh` again. The installer reports whether the meter, the proxy and the live stream are working.

**The meter updates slowly.** The installer prints `live stream not flowing` when the web server buffers the meter's live stream. The page then polls instead, which still works. With Apache, the installer's `flushpackets=on` setting normally prevents this. With nginx, add `proxy_buffering off;` to the `/allmon3/meter/` location.

**No nearby-repeaters panel.** Run `bash install.sh --location LAT,LON`, then check the service with `journalctl -u nx-feedline -n 20`. If Feedline Labs can't be reached, the panel keeps the last data it had.

**HTTPS with a self-signed certificate.** The console works the same over HTTPS. Browsers will warn about the certificate until you trust it or use a real one, for example from Let's Encrypt.

**Service logs:** `journalctl -u nx-feedline -f`

**Preview without a node:** open `index.html?demo` from any web server (for example `python3 -m http.server` in this folder) to see the console with simulated data.

## Credits

- [Allmon3](https://github.com/AllStarLink/Allmon3) by AllStarLink. NX is a front end for its service and API.
- Repeater data from the [Feedline Labs](https://app.feedlinelabs.com/) Amateur Repeater Directory
- Fonts: [Inter Tight](https://fonts.google.com/specimen/Inter+Tight) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (Google Fonts)

Built by N2UGS. Bug reports and suggestions are welcome as GitHub issues.

## License

[GNU Affero General Public License v3.0](LICENSE), the same license as Allmon3.

---

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/jmedinacs)
