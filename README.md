# <img src="public/icon.svg" alt="" width="34"> HamHQ

**[hamHQ.app](https://hamhq.app/)**

A full-screen dashboard for radio amateurs that answers one question: **what should I look for, and when?**

Which bands are open from your station right now, and where to point the antenna. Which rare station is on the air, and when you can work it. When the next satellite rises, when a contest will fill the bands, and whether the sun is about to spoil it all. It runs in any current browser, fills whatever screen it finds, from a phone to a 4K television, and needs no account and no API key.

![The whole screen on a 1080p monitor: the next 24 hours of sky across the top, the world map in the middle, panels all around](docs/screen-dark.webp)

| Light colours, map centred on the station | On a phone |
|---|---|
| ![The same screen in light colours with a round map: every direction from the middle is a beam heading](docs/screen-light.webp) | <img src="docs/screen-phone.webp" alt="The phone version: clock, sky, map and list in one column" width="240"> |

| Your own log on the map, with a banner |
|---|
| ![The stone age colours: a banner with a callsign carved into a slab, lines on the map from the station to every contact, and the newest contacts in a list](docs/screen-log.webp) |

## What it shows

**The day ahead, across the top.** The clock flows into a drawing of the next 24 hours of sky over your station, with sunrise, sunset and flags for what is coming. Below it runs the best band to a place you choose, hour by hour. Drag along it and the whole screen moves to that time: the map, the bands, the night side of the Earth.

**What to look for.** Up to 14 suggestions, the best first, picked from everything on the screen for *your* station, bands and modes: an opening that is being heard at this moment, a rare station that should reach you, a satellite pass, a net, a thunderstorm on the way. Each one says why, where to point, how long it lasts, and whether it was heard, spotted or only forecast.

**The map.** Every part of the world carries the bands that reach it now: the green ones have been heard, the plain ones are the forecast, the grey ones a maybe. The shading shows where the chosen band should reach, bright dots where stations near you were really heard in the last half hour. Add the greyline, the night side with its city lights, the aurora, DX spots and the ISS. Flat, or round with your station in the middle, so that every direction is the heading to turn to. Click anywhere to plan the path there.

**Eighteen panels:**

| Panel | The question it answers |
|-------|-------------------------|
| What to look for | I have half an hour. What should I do? |
| Next 24 hours | When is the path to a chosen place open, and on which band? |
| Bands now | Which band reaches which part of the world at this moment? |
| DX on the air | Who has been spotted, and who of them should reach me? |
| Space weather | Is it a good day for HF, and will it stay one? |
| DXpeditions | Who is worth waiting for, and when can I work them from here? |
| Contests | When will the bands be full, and what can I enter? |
| Parks and summits | Which POTA, SOTA and WWFF stations can I really work? |
| Satellites | What rises next, where do I point, and on which frequency, Doppler included? |
| 27 days | Which days should I plan for? |
| Greyline | Who shares my sunrise and sunset? |
| 6 m and up | Is anything open by sporadic E, tropo, aurora, meteors or the moon? |
| Flares | Is there a blackout, or was there one? |
| Weather | Is the antenna safe, and is static on the way? |
| Nets | Where can I check in now, and what meets later? |
| Beacons | Which NCDXF beacon should I hear this very second? |
| Moon | Is it a day for moon bounce? |
| Sun | What is coming round the edge of the sun? |

**Your own log.** Connect your logbook at QRZ.com, and a tab next to "Next 24 hours" lists your newest contacts while the map shows where they were: a line to every station, in its own colour and shape for voice, CW and digital, for one band or all. A contact logged anywhere appears about two minutes later. Opened large, it counts stations, countries and confirmations, and every contact can be searched. See [Connecting your QRZ logbook](#connecting-your-qrz-logbook).

### It fits the screen

- The layout is worked out for the window it is in. A bigger screen gets larger type *and* more panels, each column is filled from top to bottom, and on a phone it becomes one column.
- Panels that don't fit share a place and take turns, and wait while you are looking at one. Click a panel's name to open it large, with everything it knows.
- In the settings: the order of the panels and which ones you want, your bands and modes, calls and places to watch for, miles or kilometres, UTC or local time, text size.
- **Eleven sets of colours**, among them Black for OLED screens, Red light for a dark shack or an observatory, Outdoors for bright sun, the Amber and Green screens of old terminals, Neon and Stone age. Or light by day and dark by night, following the sun.
- **A banner across the top**, if you want one: your callsign and a line of your own in one of five drawn scenes, or your own picture.

### How far to trust it

- **Heard** means measured: reports of the last half hour from [WSPR](https://www.wsprnet.org/), automatic stations that announce their own power, scaled to what a 100 W station would get.
- **Forecast** is [KC2G's](https://prop.kc2g.com/) model of the ionosphere, which is fed by ionosondes around the world, put right by what was heard on the same path at the same hour yesterday. In a first check against a day of WSPR reports, a band it called open was open 8 times out of 10, and one it called closed was open 1 time in 20.
- What isn't known is left blank, never shown as 0 or "good". When a source stops answering, the last data stays and says how old it is.

### Privacy

The page loads nothing from anywhere but its own server: no trackers, no outside fonts, no map tiles. Your station is stored in your browser. For the weather and for reception reports the page tells its server where you are; the server rounds that to about 10 km, uses it for that one answer and doesn't log it. The weather services see the rounded place, but not who asked.

The key to your QRZ logbook and your banner picture are stored in your browser too. The key goes to the server with every question about your log; the server passes it on to QRZ, and neither keeps nor logs the key or the contacts. The picture never leaves the browser.

---

## Connecting your QRZ logbook

1. QRZ lets other programs read a logbook only with a paid subscription, XML or higher. That is their rule, not ours.
2. Get the API key of your logbook as [QRZ describes](https://www.qrz.com/docs/logbook30/api). It looks like `1A2B-3C4D-5E6F-7A8B`.
3. In HamHQ, open the tab **My log** and click **Connect your QRZ logbook**, or find "Your logbook at QRZ" in the settings. Paste the key.

The key would also allow changes to your log, so treat it like a password. HamHQ only ever reads: its server knows two questions, "which contacts" and "how many". On a screen that others use, "Disconnect" in the settings removes the key from that browser.

A contact is drawn at the place your log has for it. When there is none, the line goes to the middle of the state or country, and its distance has a ~.

## Installation

On any computer with [Docker](https://docs.docker.com/get-docker/):

```bash
git clone https://github.com/Atvriders/hamhq.git
cd hamhq
docker compose up -d
```

Open `http://localhost:3012`. There is nothing to configure. The first data arrives within half a minute; the reception history of the last 24 hours fills up over some 10 minutes.

Without Docker, see [Native Install](#option-1-native-install-no-docker). The same steps work on other Linux computers and on a Mac, with Node.js 20 or newer.

## Raspberry Pi Installation

### Supported Models

| Model | RAM | OS | Install Method | Notes |
|-------|-----|-----|---------------|-------|
| Pi 5 | 4-8GB | 64-bit | Docker or Native | Recommended |
| Pi 4 | 2-8GB | 64-bit or 32-bit | Docker or Native | Full support |
| Pi 3 B/B+ | 1GB | 64-bit or 32-bit | Docker or Native | Add swap recommended |
| Pi 2 | 1GB | 32-bit | Docker or Native | Add swap recommended |
| Pi Zero 2 W | 512MB | 64-bit or 32-bit | Native recommended | Add swap, Docker possible but tight |
| Pi Zero W | 512MB | 32-bit | Native only | ARM6 unofficial Node.js, add swap |
| **Pi 1** | 512MB | 32-bit | **[HamHQ Lite](https://github.com/Atvriders/hamhq-lite)** | Lightweight version — see below |

Docker images support amd64, arm64 (64-bit), and arm/v7 (32-bit). All Pi models except Pi Zero W and Pi 1 can use Docker.


### Raspberry Pi 1 — Lightweight Version

The Pi 1 (700MHz ARMv6, 512MB RAM) cannot run the full version. A dedicated lightweight build is available:

**[HamHQ Lite](https://github.com/Atvriders/hamhq-lite)** boots straight into a full-screen dashboard on the Pi's own monitor, with solar conditions, HF band conditions, DX spots, maps and clocks. It needs only Python: no Node.js, no browser, no build step.

**One-line install** (no GitHub needed):
```bash
curl -sL https://hamhq.app/downloads/pi1-install.sh | bash
```

---

### Option 1: Native Install (No Docker)

Works on all Pi models including Pi Zero W.

#### Step 1: Flash Raspberry Pi OS

Use [Raspberry Pi Imager](https://www.raspberrypi.com/software/) to flash:
- **Pi 5 / Pi 4 / Pi 3 / Pi Zero 2 W:** Raspberry Pi OS Lite (64-bit recommended, 32-bit also works)
- **Pi 2:** Raspberry Pi OS Lite (32-bit)
- **Pi Zero W:** Raspberry Pi OS Lite (32-bit)

In Imager settings, enable SSH and configure WiFi before flashing.

#### Step 2: SSH In and Update

```bash
ssh pi@<your-pi-ip>
sudo apt update && sudo apt upgrade -y
```

#### Step 3: Install Dependencies

```bash
# Build tools and git
sudo apt install -y git curl build-essential

# For Pi Zero W / Pi Zero 2 W: add swap before installing (512MB RAM is tight)
sudo fallocate -l 1G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

#### Step 4: Install Node.js 20

**Pi 5, Pi 4, Pi 3, Pi Zero 2 W (64-bit or 32-bit OS):**

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node --version   # Should show v20.x
npm --version    # Should show 10.x
```

> NodeSource supports both armhf (32-bit) and arm64 (64-bit) on Pi 2/3/4/5/Zero 2 W.

**Pi Zero W (32-bit ARM6 — requires unofficial Node.js build):**

```bash
wget https://unofficial-builds.nodejs.org/download/release/v20.11.0/node-v20.11.0-linux-armv6l.tar.xz
tar -xf node-v20.11.0-linux-armv6l.tar.xz
sudo cp -r node-v20.11.0-linux-armv6l/* /usr/local/
rm -rf node-v20.11.0-linux-armv6l*
node --version   # Should show v20.11.0
```

#### Step 5: Clone and Install HamHQ

```bash
git clone https://github.com/Atvriders/hamhq.git
cd hamhq

# What the page is built from
npm install

# What the server needs
cd server && npm install && cd ..
```

> **Pi Zero W / Pi 3 note:** `npm install` may take 10-15 minutes. Don't worry if it seems slow.

#### Step 6: Build the Page

```bash
npm run build
```

> **Pi Zero W note:** Building needs about 400MB of memory. If it runs out, make sure swap is enabled (Step 3).

#### Step 7: Install PM2 (Process Manager)

PM2 keeps HamHQ running in the background and auto-starts on boot:

```bash
sudo npm install -g pm2
```

#### Step 8: Start HamHQ

One process serves both the page and its data:

```bash
PORT=3012 pm2 start server/src/server.js --name hamhq

# Save PM2 config so it survives reboots
pm2 save

# Set up auto-start on boot
pm2 startup systemd
# ^^^ Run the command PM2 prints out (starts with sudo)
pm2 save
```

#### Step 9: Open in Browser

```
http://<your-pi-ip>:3012
```

Find your Pi's IP with `hostname -I`.

#### Updating

```bash
cd ~/hamhq
git pull
npm install
cd server && npm install && cd ..
npm run build
pm2 restart hamhq
```

If `pm2 list` still shows it under its old name, replace that once:

```bash
pm2 delete hamclock      # from version 1: pm2 delete hamclock-backend hamclock-frontend
PORT=3012 pm2 start server/src/server.js --name hamhq
pm2 save
```

---

### Option 2: Docker Install

Works on Pi 5, Pi 4, Pi 3, and Pi 2 — both 64-bit and 32-bit OS. **Not recommended for Pi Zero W** (512MB RAM is not enough for Docker).

#### Step 1: Flash Raspberry Pi OS

Use [Raspberry Pi Imager](https://www.raspberrypi.com/software/) to flash **Raspberry Pi OS Lite (64-bit)**.

Enable SSH and configure WiFi in Imager settings.

#### Step 2: SSH In and Update

```bash
ssh pi@<your-pi-ip>
sudo apt update && sudo apt upgrade -y
```

#### Step 3: Install Docker

```bash
# Install Docker using the official script
curl -fsSL https://get.docker.com | sh

# Add your user to the docker group (so you don't need sudo)
sudo usermod -aG docker $USER

# Log out and back in for group changes to take effect
exit
```

SSH back in:

```bash
ssh pi@<your-pi-ip>

# Verify Docker is working
docker --version
docker run hello-world
```

#### Step 4: Install Docker Compose

Docker Compose may already be included. Check:

```bash
docker compose version
```

If not installed:

```bash
sudo apt install -y docker-compose-plugin
```

Or install standalone:

```bash
sudo curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
sudo chmod +x /usr/local/bin/docker-compose
docker-compose --version
```

#### Step 5: Clone and Start

```bash
git clone https://github.com/Atvriders/hamhq.git
cd hamhq
docker compose up -d
```

This pulls pre-built multi-arch images (amd64, arm64, arm/v7) from GitHub Container Registry.

#### Step 6: Open in Browser

```
http://<your-pi-ip>:3012
```

#### Docker Commands

```bash
# View logs
docker logs hamhq-backend
docker logs hamhq-frontend

# Restart
docker compose restart

# Update to latest version
docker compose pull
docker compose up -d

# Stop
docker compose down

# Check health
curl http://localhost:3012/api/health
```

---

## Server Settings

All optional; everything works without them. The names from before, beginning with `HAMCLOCK_`, still work.

| Variable | What it does | Default |
|----------|--------------|---------|
| `PORT` | Port the server listens on | `3013` |
| `HAMHQ_CLIENT_NAME` | How the server introduces itself to the data sources. If you run a public copy, give it a name and address of its own, so that they reach you and not us: `MyShack/1.0 (+https://example.org)` | `HamHQ/2.0 (+https://hamhq.app)` |
| `HAMHQ_CACHE_DIR` | Where the last good data is kept, so that a restart doesn't begin with an empty screen | `server/data/cache` |
| `HAMHQ_WEB_DIR` | The built page, for running without nginx | `dist` |
| `HAMHQ_TELEMETRY_DIR` | Where diagnostics reports from Pi 1 clients are kept | `server/data/telemetry` |
| `HAMHQ_DISABLE_POLLING` | `1` keeps the server off the network, for tests | – |

## API Endpoints

The page's own data, as JSON. A source is asked once for everybody, on its own timetable, no matter how many people have the page open. Every part says when it was fetched, how long it counts as fresh, who it comes from, and what went wrong if anything did. The exact shapes are in [src/data/types.ts](src/data/types.ts).

| Endpoint | Description |
|----------|-------------|
| `GET /api/v2/now` | Everything small that is the same for everybody: space weather, notices, 27-day outlook, aurora, band ratings, contests, DXpeditions, space events, nets |
| `GET /api/v2/spots` | DX, POTA, SOTA and WWFF spots of the last hour, repeats merged, with country, place, band and mode |
| `GET /api/v2/forecast` | The ionosphere for the next 24 hours, as a grid |
| `GET /api/v2/sats` | Amateur satellites: orbits, frequencies, and whether they were heard lately |
| `GET /api/v2/reception?lat=&lon=` | Who hears whom around a place: the last 30 minutes, and hour by hour for the last day |
| `GET /api/v2/weather?lat=&lon=` | Weather, official warnings (USA) and tropo conditions for a place |
| `GET /api/v2/country?call=` | The country a callsign belongs to |
| `GET /api/v2/sun/:kind` | Latest picture of the sun: `0193`, `0171`, `0304`, `HMIB` or `HMIIC` |
| `POST /api/v2/log` | Contacts from the QRZ logbook whose key is in the question, as JSON: `{ "key", "from", "to", "after" }`. Nothing is kept |
| `POST /api/v2/logbook` | The callsign and the totals of that logbook: `{ "key" }` |
| `GET /api/v2/status` | Every source, when it last answered, and what is wrong with it if anything is |

The addresses of version 1 still work, with the same fields:

| Endpoint | Description |
|----------|-------------|
| `GET /api/solar` | Solar/space weather (Kp, SFI, SSN, A-Index, X-Ray, Solar Wind) |
| `GET /api/bands` | HF band ratings for day and night (N0NBH, HamQSL) |
| `GET /api/dxspots` | The 30 newest DX spots. HamHQ Lite shows them while HamQTH has none |
| `GET /api/pota/spots`, `GET /api/sota/spots` | Parks and summits on the air |
| `GET /api/satellites`, `GET /api/satellites/tles` | Satellite positions, orbital elements |
| `GET /api/iss-pass?lat=&lng=` | Next ISS pass |
| `GET /api/callsign/:call` | Callsign lookup (callook.info, HamDB.org) |
| `GET /api/propagation?fromLat=&fromLng=&toLat=&toLng=&band=` | HF path forecast |
| `GET /api/maps/muf`, `/drap`, `/aurora`, `/foF2` | Addresses of maps drawn elsewhere, and the aurora as data |
| `GET /api/solar/image`, `GET /api/solar/proxy/:type` | Pictures of the sun |
| `GET /api/status`, `GET /api/health` | State of the data, state of the server |
| `POST /api/telemetry` | Receive one opt-in Pi 1 diagnostics report |
| `GET /api/telemetry/reports?limit=N` | List received reports (metadata only) |

### Pi 1 Diagnostics Reports

This backend accepts the optional diagnostics reports sent by [HamHQ
Lite](https://github.com/Atvriders/hamhq-lite) on a Pi 1. The project has
no ARMv6 hardware, so these reports are how real Pi 1 display drivers, colour
depths, frame times, and MUF rasterize durations get measured at all.

Reports are **only** sent when a Pi operator presses the report key and then
confirms an on-screen dialog. Nothing is collected automatically, and this
server never initiates contact with a Pi.

**Where the data lands** (`server/data/telemetry/`, override with
`HAMHQ_TELEMETRY_DIR`):

- `reports.jsonl` — one JSON line per accepted report. Holds the metadata, the
  Pi's own `/api/diagnostics` body, a salted **hash** of the sender IP and a
  truncated `/24` form. The raw IP is never written.
- `shots/*.png` — screenshots, written as files (mode `0600`) and referenced
  from the log line by filename. The base64 never enters the log.
- `ip-salt` — per-install random salt for the IP hash, mode `0600`.

Storage is bounded: reports are capped per device and in total, screenshots
orphaned by a crash are swept at startup, and the log is pruned oldest-first.

**`GET /api/telemetry/reports` is unauthenticated**, because nginx proxies
`/api/` straight through. It therefore exposes metadata only — report ID,
timestamps, hardware, display, versions, timings. It never returns screenshots,
the raw `server` diagnostics blob, the IP in any form, or the user agent. From
Pi 1.0.12 on, exactly two numbers are taken from that blob, each published only
if it is a finite number: the Pi's local server's uptime and how far its clock
has been stepped since it started (`server.boot.uptime_s`, `clock_step_s`).
Anything added to that projection must stay harmless to a stranger.

Ingest is hardened against abuse: 1 MB body cap, JSON-only, strict allow-list of
top-level keys (unknown fields are rejected outright), schema pinning,
screenshots validated as real PNGs by magic bytes, and per-IP rate limits on
both the write and read routes. Relevant env vars:
`HAMHQ_TELEMETRY_RATE_HOUR`, `HAMHQ_TELEMETRY_RATE_DAY`,
`HAMHQ_TELEMETRY_MAX_PER_DEVICE`, `HAMHQ_TELEMETRY_MAX_REPORTS`.

Note that a screenshot shows the operator's callsign in the header, so a report
with one attached is not anonymous. The Pi client states this plainly in its
confirm dialog before anything is sent; treat the screenshot folder as
personally identifying data.

## Data Sources

All free, no API keys, and most of them run by volunteers. Thank you. The one exception is your own log, if you connect it.

| Source | Data | Asked |
|--------|------|-------|
| [NOAA SWPC](https://www.swpc.noaa.gov/) | Kp, solar wind, X-rays, flares, storm scales, HF absorption, aurora, solar flux, sunspots, forecasts | every 3-60 min |
| [KC2G](https://prop.kc2g.com/) | The ionosphere for the next 24 hours | 45 min |
| [WSPR.live](https://wspr.live/) | Who hears whom, from WSPRnet's reports | 10 min |
| [Spothole](https://spothole.app/) | Spots: DX clusters, POTA, SOTA, WWFF; satellite activations and ARISS contacts | 75 s |
| [HamQTH](https://www.hamqth.com/), [POTA](https://pota.app/), [SOTA](https://www.sota.org.uk/), [WWFF](https://wwff.co/) | Spots, when Spothole doesn't answer | 2 min, only then |
| [NG3K ADXO](https://www.ng3k.com/) | Announced DXpeditions | 6 h |
| [WA7BNM Contest Calendar](https://www.contestcalendar.com/) | Contests | 6 h |
| [NetLogger](https://www.netlogger.org/) | Nets on the air | 3 min |
| [AMSAT](https://www.amsat.org/) | Orbits, and which satellites were heard ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) | 1-6 h |
| [N0NBH, HamQSL](https://www.hamqsl.com/) | Band ratings | 1 h |
| [Club Log](https://clublog.org/), [country-files.com](https://www.country-files.com/) | Most wanted countries, prefixes | weekly |
| [NASA SDO](https://sdo.gsfc.nasa.gov/), and [LMSAL](https://sdowww.lmsal.com/) while NASA's server is down | Pictures of the sun | when someone looks |
| [Open-Meteo](https://open-meteo.com/), [National Weather Service](https://www.weather.gov/) | Weather and warnings | when someone looks |
| [callook.info](https://callook.info/), [HamDB.org](https://hamdb.org/) | Callsign to grid square | when a callsign is entered |
| [QRZ.com](https://logbook.qrz.com/) | Your own log, with your own key | 2 min while it is on the screen, only if you connect it |
| [Natural Earth](https://www.naturalearthdata.com/) | Coastlines, city lights | built in |

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Page | React 18, TypeScript, Vite, Zustand |
| Map and charts | Drawn on canvas and as SVG, with d3-geo for the map |
| Satellites | satellite.js (SGP4) |
| Server | Node.js, Express |
| Type | Saira and Atkinson Hyperlegible Next (SIL Open Font License), served by the site itself |
| Deployment | Docker (amd64, arm64, arm/v7) built by GitHub Actions |

### Working on it

```bash
npm install && (cd server && npm install)
npm start          # server on 3013, page with live reload on 3012
npm test           # Node 24; the tests in server/ also run on Node 20
```

[docs/DESIGN.md](docs/DESIGN.md) explains how the pieces fit together and how to add a source or a panel.

## Troubleshooting

**Something is blank or old:**
- Settings, "Where the data comes from" lists every source and what is wrong with it. The same as JSON: `curl http://localhost:3012/api/v2/status`
- Sources do go down now and then. The server keeps asking, more and more slowly, and shows the last good data with its age meanwhile.

**The page says it can't reach its server, or 502 Bad Gateway:**
- The server isn't running or is still starting
- Docker: `docker logs hamhq-backend`
- Native: `pm2 logs hamhq`

**The page looks like an old version after an update:**
- Reload it once with Ctrl+Shift+R (Cmd+Shift+R on a Mac)

**Docker DNS issues:**
- The backend container uses explicit DNS servers (`8.8.8.8`, `1.1.1.1`)
- Check `docker logs hamhq-backend` for DNS errors

**My log stays empty, or QRZ turns the key away:**
- The panel says what QRZ answered. "Doesn't know this key": copy it again, or make a new one at QRZ. "Only with a paid subscription": QRZ opens a logbook to other programs only with XML or higher.
- The log shows the last 90 days unless you choose another period, in the settings or in the large view.

**The grid square is wrong:**
- The lookup uses the address you registered with the FCC (callook.info) or HamDB.org
- Click your callsign at the top left and type the right grid square

**Dragging the map or the time is slow:**
- The map is drawn by the browser, which needs a working graphics driver to be smooth. A smaller window, or a lower screen resolution, helps on small computers.

## The name

HQ as in headquarters: the one screen in the shack that knows what is going on. Until December 2026 this was HamClock Reborn, inspired by the original HamClock by WB0OEW (Elwood Downey).

If you installed it under the old name, update as usual. Nothing is lost:

- **Docker:** `git pull`, then `docker compose up -d`. Leave your folder's name as it is, because Docker finds the stored data by it. The containers are now called `hamhq-frontend` and `hamhq-backend`. The old image names, `hamclock-reborn-…`, get the same updates.
- **Without Docker:** see [Updating](#updating).
- **HamHQ Lite on a Pi 1:** it finds the new version by itself. If it doesn't, run the [one-line install](#raspberry-pi-1--lightweight-version) again; your settings stay.
- Your callsign and settings stay in your browser, and server settings that begin with `HAMCLOCK_` still work.

73 de the HamHQ team

---

*Built entirely with [Claude Code](https://claude.ai/code) by Anthropic — AI-powered software engineering from concept to deployment.*
