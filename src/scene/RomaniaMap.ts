import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { SolarState } from './SolarLight';

const RELIEF_MODEL_URL = '/models/romania_relief.glb';

export class RomaniaMap {
  public readonly group = new THREE.Group();
  public terrainMesh: THREE.Mesh | null = null;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private danubeMaterial: THREE.MeshStandardMaterial | null = null;
  private borderRimMaterial: THREE.MeshStandardMaterial | null = null;
  private terrainUniforms: {
    uTime: { value: number };
    uMinorInterval: { value: number };
    uMajorInterval: { value: number };
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
    uHourUtc: { value: number };
    uSolarDecl: { value: number };
    uEqTimeMin: { value: number };
  } | null = null;

  private centerDayFactor = 0;

  constructor() {
    this.group.name = 'RomaniaReliefRoot';
  }

  public async load(fogColor: number, fogDensity: number): Promise<THREE.Mesh> {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(RELIEF_MODEL_URL);

    const terrainMat = this.createTerrainContourMaterial(fogColor, fogDensity);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x070a12,
      metalness: 0.28,
      roughness: 0.36,
    });
    const borderRimMat = new THREE.MeshStandardMaterial({
      color: 0x0c3c4c,
      emissive: new THREE.Color(0x22d3ee),
      emissiveIntensity: 1.4,
      metalness: 0.1,
      roughness: 0.28,
    });
    const danubeMat = new THREE.MeshStandardMaterial({
      color: 0x0d4a66,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 1.6,
      metalness: 0.1,
      roughness: 0.2,
    });
    const blackSeaMat = new THREE.MeshStandardMaterial({
      color: 0x050c18,
      metalness: 0.34,
      roughness: 0.14,
      emissive: new THREE.Color(0x092438),
      emissiveIntensity: 0.32,
    });

    this.danubeMaterial = danubeMat;
    this.borderRimMaterial = borderRimMat;
    this.disposables.push(terrainMat, plinthMat, borderRimMat, danubeMat, blackSeaMat);

    gltf.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;

      if (Array.isArray(child.material)) {
        for (const m of child.material) m.dispose();
      } else if (child.material) {
        child.material.dispose();
      }
      this.disposables.push(child.geometry);

      switch (child.name) {
        case 'Romania_Terrain':
          child.material = terrainMat;
          child.receiveShadow = false;
          this.terrainMesh = child;
          break;
        case 'Romania_Plinth':
          child.material = plinthMat;
          break;
        case 'Romania_BorderRim':
          child.material = borderRimMat;
          break;
        case 'Romania_Danube':
          child.material = danubeMat;
          break;
        case 'Romania_BlackSeaShelf':
          child.material = blackSeaMat;
          break;
        default:
          child.material = plinthMat;
          break;
      }
    });

    this.group.add(gltf.scene);
    this.group.updateMatrixWorld(true);

    if (!this.terrainMesh) {
      throw new Error('RO3D: Romania_Terrain sub-mesh was not found in romania_relief.glb.');
    }

    return this.terrainMesh;
  }

  private createTerrainContourMaterial(
    fogColor: number,
    fogDensity: number,
  ): THREE.ShaderMaterial {
    this.terrainUniforms = {
      uTime: { value: 0 },
      uMinorInterval: { value: 0.062 },
      uMajorInterval: { value: 0.248 },
      uFogColor: { value: new THREE.Color(fogColor) },
      uFogDensity: { value: fogDensity },
      uHourUtc: { value: 21.0 },
      uSolarDecl: { value: -0.405 },
      uEqTimeMin: { value: -1.0 },
    };

    return new THREE.ShaderMaterial({
      uniforms: this.terrainUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vElevation;
        varying float vFogDepth;

        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vElevation = position.y;

          vec4 mvPosition = viewMatrix * worldPos;
          vFogDepth = -mvPosition.z;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uMinorInterval;
        uniform float uMajorInterval;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uHourUtc;
        uniform float uSolarDecl;
        uniform float uEqTimeMin;

        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vElevation;
        varying float vFogDepth;

        const float DEG2RAD = 0.01745329252;
        const float RAD2DEG = 57.2957795131;

        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);

          // ------------------------------------------------------------------
          // PER-FRAGMENT REAL SOLAR TERMINATOR (lon 20.26°E -> 29.72°E, ~38m sweep)
          // ------------------------------------------------------------------
          float uGeo = clamp(vWorldPos.x / 12.0 + 0.5, 0.0, 1.0);
          float vGeo = clamp(-vWorldPos.z / 8.4 + 0.5, 0.0, 1.0);
          float fragLon = 20.26 + uGeo * 9.46;
          float fragLat = 43.62 + vGeo * 4.65;

          float solarMinutes = uHourUtc * 60.0 + uEqTimeMin + 4.0 * fragLon;
          float hourAngle = (solarMinutes * 0.25 - 180.0) * DEG2RAD;
          float latR = fragLat * DEG2RAD;

          float sinLat = sin(latR);
          float cosLat = cos(latR);
          float sinDecl = sin(uSolarDecl);
          float cosDecl = cos(uSolarDecl);
          float sinH = sin(hourAngle);
          float cosH = cos(hourAngle);

          float sinElev = clamp(sinLat * sinDecl + cosLat * cosDecl * cosH, -1.0, 1.0);
          float elevDeg = asin(sinElev) * RAD2DEG;

          // Real local sun vector in Three.js map frame (+X East, +Y Up, +Z South)
          vec3 sunDir = normalize(vec3(
            -cosDecl * sinH,
            max(sinElev, 0.05),
            sinLat * cosDecl * cosH - cosLat * sinDecl
          ));

          // Smooth solar regime transitions per fragment
          float dayFactor = smoothstep(-5.5, 6.5, elevDeg);
          // Warm golden-amber twilight terminator ribbon right around horizon (-4.5° .. +4.5°)
          float twilightBand = exp(-pow((elevDeg + 0.2) / 3.6, 2.0));

          float elevNorm = clamp((vElevation - 0.035) / 1.115, 0.0, 1.0);

          // 1. NIGHT PALETTE — Deep matte obsidian-slate (#0A1120 -> #172540)
          vec3 nightPlain = vec3(0.039, 0.067, 0.125);
          vec3 nightBasin = vec3(0.058, 0.098, 0.180);
          vec3 nightPeak  = vec3(0.090, 0.145, 0.251);
          vec3 nightCrest = vec3(0.145, 0.235, 0.385);

          vec3 nightAlbedo = mix(nightPlain, nightBasin, smoothstep(0.04, 0.24, elevNorm));
          nightAlbedo = mix(nightAlbedo, nightPeak, smoothstep(0.24, 0.72, elevNorm));
          nightAlbedo = mix(nightAlbedo, nightCrest, smoothstep(0.70, 1.0, elevNorm));

          vec3 moonDir = normalize(vec3(-0.62, 0.56, -0.55));
          vec3 rimDir  = normalize(vec3(0.68, 0.32, 0.66));
          float moonDiff = max(dot(N, moonDir), 0.0);
          float rimDiff  = max(dot(N, rimDir), 0.0);
          vec3 halfMoon = normalize(moonDir + V);
          float moonSpec = pow(max(dot(N, halfMoon), 0.0), 28.0) * (0.14 + 0.26 * elevNorm);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
          float slope = 1.0 - clamp(N.y, 0.0, 1.0);

          vec3 nightLit =
            nightAlbedo * (0.40 + 0.90 * moonDiff) +
            vec3(0.09, 0.48, 0.62) * rimDiff * (0.12 + 0.24 * slope) +
            vec3(0.45, 0.66, 0.92) * moonSpec +
            vec3(0.06, 0.26, 0.36) * fresnel * (0.14 + 0.25 * elevNorm);

          // 2. DAYLIGHT PALETTE — Refined dark-cartographic sunlit topographic relief
          vec3 dayPlain = vec3(0.095, 0.165, 0.245);
          vec3 dayBasin = vec3(0.135, 0.215, 0.305);
          vec3 dayPeak  = vec3(0.215, 0.300, 0.405);
          vec3 dayCrest = vec3(0.320, 0.425, 0.545);

          vec3 dayAlbedo = mix(dayPlain, dayBasin, smoothstep(0.04, 0.24, elevNorm));
          dayAlbedo = mix(dayAlbedo, dayPeak, smoothstep(0.24, 0.72, elevNorm));
          dayAlbedo = mix(dayAlbedo, dayCrest, smoothstep(0.70, 1.0, elevNorm));

          float sunDiff = max(dot(N, sunDir), 0.0);
          vec3 halfSun = normalize(sunDir + V);
          float sunSpec = pow(max(dot(N, halfSun), 0.0), 22.0) * (0.12 + 0.24 * elevNorm);

          vec3 sunTint = mix(vec3(1.0, 0.68, 0.36), vec3(0.95, 0.97, 1.0), smoothstep(2.0, 22.0, elevDeg));
          vec3 dayLit =
            dayAlbedo * (0.42 + 1.08 * sunDiff * sunTint) +
            sunTint * sunSpec * 0.38 +
            vec3(0.12, 0.30, 0.46) * fresnel * 0.16;

          // 3. GOLDEN-AMBER TWILIGHT TERMINATOR GLOW SWEEPING EAST -> WEST
          vec3 twilightGlow = vec3(0.96, 0.54, 0.16) * twilightBand * (0.16 + 0.38 * sunDiff + 0.18 * elevNorm);
          vec3 litColor = mix(nightLit, dayLit, dayFactor) + twilightGlow;

          // 4. ANTI-ALIASED ANALYTICAL TOPOGRAPHIC CONTOUR LINES
          float minorCoord = vElevation / uMinorInterval;
          float minorDist = abs(fract(minorCoord - 0.5) - 0.5) / max(fwidth(minorCoord), 0.0001);
          float minorLine = 1.0 - smoothstep(0.0, 1.35, minorDist);

          float majorCoord = vElevation / uMajorInterval;
          float majorDist = abs(fract(majorCoord - 0.5) - 0.5) / max(fwidth(majorCoord), 0.0001);
          float majorLine = 1.0 - smoothstep(0.0, 1.55, majorDist);

          float reliefMask = smoothstep(0.058, 0.135, vElevation);
          float ridgeBoost = mix(0.65, 1.25, smoothstep(0.25, 0.92, elevNorm));

          vec3 nightContour = vec3(0.133, 0.827, 0.933); // #22D3EE
          vec3 dayContour   = vec3(0.42, 0.78, 0.92);
          vec3 contourCol = mix(nightContour, dayContour, dayFactor);
          // Warm amber contour kiss right along the dawn/dusk terminator
          contourCol = mix(contourCol, vec3(0.98, 0.72, 0.28), twilightBand * 0.55);

          float contourVis = mix(0.82, 0.46, dayFactor);
          float contourStrength = (minorLine * 0.20 + majorLine * 0.44) * reliefMask * ridgeBoost;

          vec3 finalColor = litColor + contourCol * contourStrength * contourVis;
          // Keep terrain cleanly below HDR bloom threshold (0.92)
          finalColor = min(finalColor, vec3(0.84));

          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
          finalColor = mix(finalColor, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(finalColor, 1.0);
        }
      `,
    });
  }

  public setSolarState(solar: SolarState): void {
    if (this.terrainUniforms) {
      this.terrainUniforms.uHourUtc.value = solar.hourUtc;
      this.terrainUniforms.uSolarDecl.value = solar.declinationRad;
      this.terrainUniforms.uEqTimeMin.value = solar.eqTimeMin;
    }
    const t = Math.min(Math.max((solar.centerSunElevDeg + 5.5) / 12.0, 0), 1);
    this.centerDayFactor = t * t * (3 - 2 * t);
  }

  public update(elapsedSec: number): void {
    if (this.terrainUniforms) {
      this.terrainUniforms.uTime.value = elapsedSec;
    }
    if (this.danubeMaterial) {
      const baseInt = THREE.MathUtils.lerp(1.48, 0.95, this.centerDayFactor);
      this.danubeMaterial.emissiveIntensity = baseInt + 0.2 * Math.sin(elapsedSec * 1.45);
    }
    if (this.borderRimMaterial) {
      this.borderRimMaterial.emissiveIntensity = THREE.MathUtils.lerp(1.38, 0.86, this.centerDayFactor);
    }
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
