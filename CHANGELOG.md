# Changelog

## 1.0.1 — 2026-11-28

- The installer now finds the ASL3 Deviation Meter automatically: it reads the meter's port from `/etc/m444-meter.json`, then tries 8090 (the meter's default) and 8088. Before, it only looked on 8088, so a standard meter install wasn't found.

## 1.0.0 — 2026-11-28

First public release.

- Drop-in replacement for the Allmon3 web page on AllStarLink 3 (uses the stock Allmon3 API; nothing in Allmon3 is modified)
- Node cards with live status (RX local RF / TX network / telemetry), talk timer, 15-minute activity strip and a connection table that adapts to the card's width
- The main node gets a full-width card; other nodes sit in a compact grid
- ON AIR sign in the top bar, red while the repeater is keyed
- Link control and Asterisk CLI commands, login/logout, Allmon3 menus and custom panels (iframepre / iframepost, collapsible)
- Optional ASL3 Deviation Meter integration: one-line meter strip, Listen live, recent transmissions table and a 7-day saved transmission log
- Optional nearby-repeaters panel from the Feedline Labs directory: map, distance, live "active now" status
- Dark and light themes, compact mode, phone layout
- `install.sh` with saved settings, first-run questions, updates and `--uninstall`
