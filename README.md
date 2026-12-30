# RO3D // România Live

**Live Demo:** [https://ro3d-romania.cloud.run](https://ro3d-romania.cloud.run)

An interactive, real-time **3D topographic atlas of Romania** built with **Three.js, TypeScript, Vite, and Blender**. Explore Romania's sculpted Carpathian relief and **three lazy-loaded 3D urban maquettes — București (Sectors 1–6 & Sector 6 hero landmarks), Brașov (Mount Tâmpa, glowing `BRAȘOV` sign & medieval Old Town), and Cluj-Napoca (Dealul Cetățuia, Someșul Mic & Old Town)** — paired with per-fragment astronomical twilight, interactive 3D Carpathian route elevation profiles, Cinematic Auto-Tour, clean Postcard PNG exports, live batched Open-Meteo weather + European AQI, toggleable EMSC Vrancea seismic activity, and honest 24/7 public panoramic webcams.

---

## Highlights

- **Sculpted 3D Relief & Urban Maquettes (Blender Pipeline):**
  - **Romania Relief (`public/models/romania_relief.glb`):** `41,938` triangles, `1.15 MB` — sculpted from `geoBoundaries` ADM0 border geometry + 16 NASA SRTM / Mapzen Terrarium elevation tiles with Carpathian peaks, Transylvanian plateau, carved Danube & 3 Delta arms, Black Sea shelf, and beveled architectural plinth.
  - **Lazy-Loaded 3D București (`city_bucuresti.glb` + `city_bucuresti_s6.glb`):** `< 48,000` triangles and `< 1.5 MB` each — built from real OpenStreetMap (`ODbL`) footprints, roads, and true Sectors 1–6 administrative boundaries, with custom-sculpted central & **Sector 6** landmarks (*Palatul Parlamentului H-wings & colonnades*, *pierced Arcul de Triumf*, *Ateneul Român ribbed Baroque dome*, *curved Grand Hotel crescent*, *Parcul Drumul Taberei open-arch bridge & 7 Serele Exotice domes*, *AFI Cotroceni ribbed glass dome*, *Politehnica UPB Rectorat & Campus Leu ETTI*).
  - **Lazy-Loaded 3D Brașov & Mount Tâmpa (`city_brasov.glb`):** `35,058` triangles, `1.37 MB` — sculpted from NASA SRTM zoom-12 elevation tiles and real OpenStreetMap medieval Old Town footprints with pitched Saxon roofs, organic forested Mount Tâmpa (+365 m prominence) & Warthe Hill, glowing 3D **`BRAȘOV`** summit sign, *Telecabina Tâmpa* suspended cable car, *Piața Sfatului & Casa Sfatului*, *Biserica Neagră*, *Poarta Ecaterinei*, *Turnul Alb & Turnul Negru*, and *Bastionul Țesătorilor*.
  - **Lazy-Loaded 3D Cluj-Napoca (`city_cluj.glb`):** `32,459` triangles, `1.30 MB` — sculpted from NASA SRTM zoom-12 elevation data and real OpenStreetMap geometry featuring the carved *Someșul Mic* valley & OSM-snapped bridges (*Podul Garibaldi*, *Podul Napoca*, *Podul Elisabeta*), *Dealul Cetățuia* escarpment with zigzag stairs, Belvedere terrace & cross, ribbed *Cluj Arena* & *BTarena*, *Parcul Central & Lacul Chios* with *Cazinoul*, *Piața Unirii* (*Biserica Sfântul Mihail* 80 m spire & *Matei Corvin*), and *Piața Avram Iancu* (*Teatrul Național / Opera* & *Catedrala Mitropolitană*).
- **Interactive Spatial Tools (`v1.3.0`):**
  - **3D Route Arc & Real Carpathian Elevation Profile (`⛰ Route`):** Raycasts 96 points directly onto the NASA SRTM `Romania_Terrain` mesh (zero external elevation APIs) to render an elevated terracotta-to-gold spline arc, ground trace, and interactive SVG cross-section synced to a live 3D ridge scrubber.
  - **Cinematic Auto-Tour (`▶ Tour`):** Smoothly flies across 7 iconic Romanian highlights (*București, Brașov, Cluj-Napoca, Sibiu, Transfăgărășan, Timișoara, Constanța*) with pause/next/stop controls and `Reduce Motion` compliance.
  - **Clean Postcard PNG Export (`📷`) & Release Notes (`✦ What's New`):** One-click clean WebGL snapshot with an editorial corner stamp (zero HUD chrome, zero ongoing `preserveDrawingBuffer` FPS cost) plus an in-app changelog modal.
- **3-Phase Warm Editorial Visual System & Real Solar Terminator:**
  - Smooth per-fragment astronomical solar shading sweeping east-to-west across Romania (`20.26°E → 29.72°E`, ~38 minutes real sunset offset) with per-city beacon ignition.
  - Three cohesive editorial themes driven by center-of-Romania solar elevation (or manual override in Settings): **Daylight Ceramic**, **Warm Dusk Editorial**, and **Warm Midnight Editorial**, styled with `Newsreader`, `Plus Jakarta Sans`, and `JetBrains Mono` (`tabular-nums`).
- **Honest Live Cameras & Self-Healing Failover:**
  - Server-side `GET /api/live-status` uses the official **YouTube Data API v3** (30-minute cache when `YOUTUBE_API_KEY` is configured, with automatic keyless HTML fallback) to verify active live broadcast status (`actualStartTime && !actualEndTime && embeddable`) and automatically resolve rotated 24/7 channel streams by canonical `channelId` — zero dead 10h/12h VODs.
  - Strict **`1.2 km`** in-city landmark radius for Windy Webcams API v3 (`/api/webcams` server-side proxy) — distant cameras are never shown under unrelated landmarks; snapshots and 24h/30d timelapses are labeled honestly as `PHOTO · WINDY` / `⏱ 24h TIME-LAPSE`.
  - **`● Live 24/7 Only`** map filter + click-to-play 2×2 **Multi-Cam Wall** + synchronous mobile gesture-preserved muted autoplay (`playsinline=1`).
- **Live Environmental Layers & Procedural Spatial Audio:**
  - Batched **Open-Meteo Forecast + Air Quality** (`european_aqi`, `pm2_5`, sunrise/sunset daylight bar) + LIVE-only 3D Weather FX particles (snow, rain, mist).
  - Modular toggleable **3D Vrancea / Romania Seismic Layer** (OFF by default) powered by EMSC SeismicPortal FDSN API (`M ≥ 2.0`, last 14 days).
  - Zero-MP3 procedural Web Audio API sound effects (aerodynamic fly-in whoosh, muted marimba tap, city-enter harmonic swell, optional ambient wind bed) + visible Mute toggle and `localStorage`-persisted Settings popover.

---

## Architecture

```text
ro3d-romania-live/
├── Dockerfile                # Multi-stage node:22-alpine Cloud Run image (non-root, PORT=8080)
├── server.mjs                # Production Node HTTP server (gzip, CSP, security headers, SIGTERM)
├── server/
│   ├── windyProxy.mjs        # Server-side Windy API v3 proxy, Romania bounds validation & rate limits
│   ├── liveCheck.mjs         # Self-healing YouTube live status & channel auto-failover (10m cache)
│   └── curated_streams.json  # Curated Romanian 24/7 public webcam stream registry
├── public/models/            # Optimized GLB assets (<48k tris, <1.5 MB each)
├── blender/                  # Reproducible Blender Python sculpting scripts (excluded from Docker image)
└── src/
    ├── main.ts               # Bootstrap, WebGL fallback, audio & settings wiring
    ├── styles.css            # 3-phase warm editorial CSS design tokens & 5-slot floating HUD
    ├── data/                 # WGS84 projection math, 26 Romanian cities, 3D city registry, cameras
    ├── scene/                # Stage, RomaniaMap shader, CityScene, CityBeacons, WeatherFX, SeismicLayer, RouteArcLayer
    ├── services/             # Open-Meteo weather+AQI, EMSC seismic, Windy client, Web Audio, settings
    └── ui/                   # Hud, CityPanel, MultiCamWall, RouteCard, SettingsPopover, AboutModal, WhatsNewModal
```

---

## Local Development

**Requirements:** Node.js `>= 20` (tested on Node `22+`).

```bash
# 1. Install dependencies
npm install

# 2. (Optional) Configure API keys strictly on the server side
# Create a local `.env` file (never committed to Git):
# WINDY_API_KEY=your_windy_webcams_v3_key
# YOUTUBE_API_KEY=your_youtube_data_api_v3_key

# 3. Start Vite dev server (includes /api/health, /api/webcams, /api/live-status middleware)
npm run dev

# 4. Production build & local Cloud Run server preview (PORT=8080)
npm run build
npm start
```

Both `WINDY_API_KEY` and `YOUTUBE_API_KEY` are strictly server-side and optional (never exposed in client bundles or `VITE_*` variables). When `YOUTUBE_API_KEY` is omitted, `/api/live-status` automatically uses the keyless HTML verifier with datacenter fallback; when `WINDY_API_KEY` is omitted, the app runs seamlessly with verified 24/7 live streams, Open-Meteo weather + AQI, and EMSC seismic telemetry with zero errors.

---

## Deploying to Google Cloud Run

The multi-stage `Dockerfile` builds the Vite bundle, copies only `dist/`, `server.mjs`, `server/`, and `package.json` into a non-root `node:22-alpine` runtime, enables gzip + strict CSP + per-IP rate limiting, and listens on `PORT=8080`.

```bash
# Build & deploy directly from source to Google Cloud Run
gcloud run deploy ro3d-romania-live \
  --source . \
  --region europe-west1 \
  --allow-unauthenticated \
  --port 8080 \
  --memory 512Mi \
  --cpu 1 \
  --set-env-vars "NODE_ENV=production"

# Optional: attach WINDY_API_KEY and YOUTUBE_API_KEY securely via Secret Manager
gcloud run services update ro3d-romania-live \
  --region europe-west1 \
  --set-secrets "WINDY_API_KEY=WINDY_API_KEY:latest,YOUTUBE_API_KEY=YOUTUBE_API_KEY:latest"
```

Verify deployment health at `GET /api/health`.

---

## Open Data & Attributions

- **© OpenStreetMap contributors** ([openstreetmap.org/copyright](https://www.openstreetmap.org/copyright)) — București building footprints, roads, parks, and Sectors 1–6 administrative boundaries (`ODbL`).
- **geoBoundaries** ([geoboundaries.org](https://www.geoboundaries.org)) — Romania national ADM0 border geometry.
- **NASA SRTM / Mapzen Terrarium** — Elevation tiles used for 3D Carpathian topographic sculpting.
- **Weather & Air Quality data by Open-Meteo.com** ([open-meteo.com](https://open-meteo.com)) — Batched live forecast, sunrise/sunset, European AQI, and PM2.5 telemetry.
- **EMSC SeismicPortal** ([seismicportal.eu](https://www.seismicportal.eu)) — Recent Romanian & Vrancea earthquake catalog (FDSN API).
- **Webcams by Windy.com** ([windy.com](https://www.windy.com)) — Nearby panoramic snapshots and 24h / 30d time-lapse players.

---

*Crafted by gogomarco · Personal Student Project (Bucharest · ETTI UPB)*
