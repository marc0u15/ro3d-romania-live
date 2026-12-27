# AGENTS.md — RO3D // România Live

Non-negotiable engineering, visual, 3D craft, and milestone rules for every agent working in `D:\projects\Romania3DLive`.

## 1. Visual Reference Bar
- Full-viewport `100vw x 100vh` dark cinematic WebGL experience (`overflow: hidden`, zero page scrollbars).
- Palette:
  - Deep obsidian space backdrop: `#05070C`
  - Warm gold/amber city beacons: `#F5B742`
  - Phosphor cyan Danube & Black Sea coastline glow: `#22D3EE`
  - Subtle topographic contour lines and volumetric night atmosphere.
- ACES Filmic tone mapping (`THREE.ACESFilmicToneMapping`) with selective `UnrealBloomPass` post-processing so luminous beacons and coastal/river accents glow cleanly without washing out terrain detail or UI legibility.

## 2. Ultra-Minimal Floating Glassmorphic HUD
- Zero heavy sidebars, zero scrollbars, zero boxy dashboard forms.
- Only slim frosted-glass floating pills:
  - `backdrop-filter: blur(16px)`
  - `background: rgba(10, 14, 23, 0.72)`
  - `border: 1px solid rgba(255, 255, 255, 0.10)`
- Typography: crisp `Inter` for UI labels + `JetBrains Mono` with `font-variant-numeric: tabular-nums` for coordinates, telemetry, clocks, and weather readings.
- HUD chrome must remain `pointer-events: none` on its root container with `pointer-events: auto` only on interactive pills/cards so camera orbit and zoom never feel obstructed.

## 3. Real Blender 3D Craft (Zero Flat Primitive Slop)
- Romania's 3D relief map — accurate border silhouette, Carpathian Mountains arc elevation, carved Danube path, Black Sea coastal shelf, and beveled obsidian plinth — MUST be modeled in **Blender** (`blender/`), never faked with primitive boxes, flat planes, or low-effort placeholders in Three.js.
- Every Blender asset MUST be visually verified from multiple angles using `blender.look` before export.
- Exported `.glb` assets in `public/models/` MUST stay strictly optimized:
  - **Triangle budget:** `< 50,000` triangles
  - **File size budget:** `< 1.5 MB` (near-instant network load)

## 4. Locked 60 FPS & Fast Load
- Cap pixel ratio at `Math.min(window.devicePixelRatio, 2)`.
- Dispose all WebGL/GPU resources (geometries, materials, textures, render targets, composer passes, event listeners, animation frames) cleanly on teardown.
- Camera choreography: smooth damped `OrbitControls` paired with cubic-eased `flyTo(city)` transitions that gracefully pause/yield to user input.
- Strict TypeScript (`strict: true`, `noUnusedLocals`, `noUnusedParameters`) — zero `any` leaks and zero runtime console warnings/errors.

## 5. Deployment Target
- Production container targets **Google Cloud Run** listening on `PORT=8080` via a multi-stage `Dockerfile` (Vite production build served by a lightweight static server/nginx).

## 6. Milestone Discipline
- Never jump ahead into future milestones.
- At the end of EVERY milestone:
  1. Run `npm run build` (must pass `tsc --noEmit` + Vite production bundle cleanly).
  2. Visually verify in a real browser at `1440x900` with **`0` console errors** and **`0` uncaught exceptions**.
  3. Stop and wait for user review before starting the next milestone.
