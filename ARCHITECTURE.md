# ARCHITECTURE.md — RO3D // România Live

System architecture, directory boundaries, rendering pipeline, and milestone roadmap for **RO3D // România Live**.

## 1. Project Layout

```text
D:\projects\Romania3DLive
├── AGENTS.md                 # Non-negotiable visual, 3D craft, performance, and milestone rules
├── ARCHITECTURE.md           # System design, pipeline contracts, and milestone plan
├── index.html                # Full-viewport entry shell + Inter / JetBrains Mono fonts
├── package.json              # Vite + TypeScript (strict) + Three.js dependencies
├── tsconfig.json             # Strict TypeScript compiler configuration
├── vite.config.ts            # Vite dev/build/preview configuration
├── blender/                  # Blender .blend sources & reproducible Python modeling scripts
├── public/
│   └── models/               # Optimized exported .glb relief & landmark assets (<50k tris, <1.5 MB)
└── src/
    ├── main.ts               # Application bootstrap, lifecycle wiring, and clean teardown
    ├── styles.css            # Full-viewport reset, obsidian theme tokens, glassmorphic HUD styles
    ├── scene/
    │   ├── Stage.ts          # WebGLRenderer, Scene, Fog, ACES Filmic, EffectComposer + UnrealBloomPass
    │   ├── Atmosphere.ts     # Night sky starfield, atmospheric dust/horizon glow, lighting rig
    │   └── CameraController.ts # PerspectiveCamera, damped OrbitControls, cubic-eased flyTo choreography
    ├── data/
    │   └── types.ts          # Strongly typed contracts for Romanian cities, coordinates, webcams & weather
    └── ui/
        └── Hud.ts            # Minimal floating glassmorphic HUD (brand pill, interaction hint, future city/cam pills)
```

## 2. Rendering & Post-Processing Pipeline

1. **WebGLRenderer (`src/scene/Stage.ts`)**
   - `antialias: true`, `powerPreference: 'high-performance'`, `alpha: false`
   - `pixelRatio`: strictly clamped to `Math.min(window.devicePixelRatio, 2)`
   - `toneMapping`: `THREE.ACESFilmicToneMapping` (`toneMappingExposure` tuned for obsidian night contrast)
   - `outputColorSpace`: `THREE.SRGBColorSpace`
2. **Post-Processing (`EffectComposer`)**
   - `RenderPass` → `UnrealBloomPass` (high threshold selective bloom targeting emissive city beacons `#F5B742` and cyan Danube/coastline glow `#22D3EE`) → `OutputPass`
   - Synchronized resize handling across camera aspect, renderer dimensions, and composer targets.
3. **Camera Choreography (`src/scene/CameraController.ts`)**
   - `OrbitControls` with smooth damping (`enableDamping = true`, polar angle clamps so the camera never clips below the obsidian horizon, bounded zoom distances).
   - Built-in cubic ease-in-out `flyTo(position, target, durationMs)` cancellable immediately on user pointer/wheel interaction.
4. **GPU Resource Hygiene**
   - Every scene module implements a `dispose()` method releasing `BufferGeometry`, `Material`, `Texture`, `EffectComposer`, `OrbitControls`, `ResizeObserver`/window listeners, and `requestAnimationFrame`.

## 3. Blender-to-WebGL Asset Pipeline

- Source scripts and `.blend` files live exclusively in `blender/`.
- All terrain relief geometry (Romania border, Carpathian arc, Danube channel, Black Sea shelf, beveled obsidian plinth) is authored in Blender via Blender MCP, inspected from multiple angles with `blender.look`, and exported as compressed/optimized `.glb` files into `public/models/`.
- Loaded at runtime via `GLTFLoader` with explicit vertex-normal/material validation and strict budgets (`< 50,000` triangles, `< 1.5 MB` per `.glb`).

## 4. Data & Live Feeds Architecture (Upcoming Milestones)

- `src/data/` holds canonical Romanian city coordinates (WGS84 lat/lon projected to the Blender plinth coordinate frame), verified public webcam streams/embeds, and real-time weather adapters.
- `src/ui/` renders slim frosted-glass floating pills (`backdrop-filter: blur(16px)`, `rgba(10, 14, 23, 0.72)`, `1px solid rgba(255,255,255,0.10)`) synchronized with camera focus and live telemetry.

## 5. Deployment Architecture (Cloud Run)

- Multi-stage `Dockerfile`:
  - Stage 1 (`node`): installs dependencies and runs `npm run build` producing `dist/`.
  - Stage 2 (lightweight static server / `nginx:alpine`): serves `dist/` on `${PORT:-8080}` with immutable caching for hashed assets and `.glb` models, plus SPA fallback.

## 6. Milestone Roadmap

- **Milestone 0 — Bootstrap (Current):** Vite + strict TypeScript + Three.js scaffolding, `AGENTS.md`, `ARCHITECTURE.md`, dark ACES Filmic stage with starfield/fog/bloom/damped `OrbitControls`, minimal glass header & drag hint, verified at `1440x900` with 0 console errors.
- **Milestone 1 — Blender 3D Relief Modeling:** Author and verify Romania's 3D topographic relief, Carpathian Mountains arc, carved Danube, Black Sea shelf, and obsidian plinth in Blender (`< 50k` tris, `< 1.5 MB`), export `.glb`, integrate into Three.js stage.
- **Milestone 2 — Lighting, Contours & City Beacons:** Topographic contour shader/overlays, cyan Danube/coastline glow, gold/amber interactive city beacons, and smooth cubic-eased `flyTo(city)` choreography.
- **Milestone 3 — Live Webcams & Real-Time Weather:** Verified Romanian public webcams, live weather telemetry, ultra-minimal floating glassmorphic inspection pills.
- **Milestone 4 — Production Polish & Cloud Run Deployment:** Performance audit (locked 60 FPS), multi-stage `Dockerfile` (`PORT=8080`), final end-to-end verification.
