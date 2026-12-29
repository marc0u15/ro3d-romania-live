import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { SolarState } from './SolarLight';

const RELIEF_MODEL_URL = '/models/romania_relief.glb';
const RELIEF_EXPECTED_BYTES = 1_210_676;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

// 3-Phase Warm Editorial Palette constants
const PLINTH_NIGHT = new THREE.Color(0x13151d);
const PLINTH_DUSK = new THREE.Color(0x211b16);
const PLINTH_DAY = new THREE.Color(0xcfc2ac);

const DANUBE_NIGHT_BASE = new THREE.Color(0x2d4e6b);
const DANUBE_DUSK_BASE = new THREE.Color(0x3a5670);
const DANUBE_DAY_BASE = new THREE.Color(0x5b7c99);
const DANUBE_NIGHT_EMISSIVE = new THREE.Color(0x6e9bc2);
const DANUBE_DUSK_EMISSIVE = new THREE.Color(0x5b82a6);

const BORDER_NIGHT_BASE = new THREE.Color(0x3a4d64);
const BORDER_DUSK_BASE = new THREE.Color(0x70563c);
const BORDER_DAY_BASE = new THREE.Color(0x9a8d7a);
const BORDER_NIGHT_EMISSIVE = new THREE.Color(0x7898b8);
const BORDER_DUSK_EMISSIVE = new THREE.Color(0xd19b60);

const SEA_NIGHT_BASE = new THREE.Color(0x0f1622);
const SEA_DUSK_BASE = new THREE.Color(0x171c22);
const SEA_DAY_BASE = new THREE.Color(0x9fb8c9);
const SEA_NIGHT_EMISSIVE = new THREE.Color(0x162438);
const SEA_DUSK_EMISSIVE = new THREE.Color(0x241d18);

export class RomaniaMap {
  public readonly group = new THREE.Group();
  public terrainMesh: THREE.Mesh | null = null;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private plinthMaterial: THREE.MeshStandardMaterial | null = null;
  private danubeMaterial: THREE.MeshStandardMaterial | null = null;
  private borderRimMaterial: THREE.MeshStandardMaterial | null = null;
  private blackSeaMaterial: THREE.MeshStandardMaterial | null = null;

  private terrainUniforms: {
    uTime: { value: number };
    uMinorInterval: { value: number };
    uMajorInterval: { value: number };
    uContourIntensity: { value: number };
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
    uHourUtc: { value: number };
    uSolarDecl: { value: number };
    uEqTimeMin: { value: number };
  } | null = null;

  private contourIntensity = 0.75;

  private centerDayFactor = 0;
  private centerTwilightFactor = 0;
  private readonly tmpColor = new THREE.Color();

  constructor() {
    this.group.name = 'RomaniaReliefRoot';
  }

  public async load(
    fogColor: number,
    fogDensity: number,
    onProgress?: (ratio01: number) => void,
  ): Promise<THREE.Mesh> {
    const loader = new GLTFLoader();
    onProgress?.(0.04);
    const gltf = await loader.loadAsync(RELIEF_MODEL_URL, (event) => {
      if (!onProgress) return;
      const denom =
        event.lengthComputable && event.total > 0 ? event.total : RELIEF_EXPECTED_BYTES;
      const rawRatio = event.loaded / Math.max(denom, 1);
      onProgress(Math.max(0.04, Math.min(0.98, rawRatio)));
    });
    onProgress?.(1.0);

    const terrainMat = this.createTerrainContourMaterial(fogColor, fogDensity);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: PLINTH_NIGHT.clone(),
      metalness: 0.08,
      roughness: 0.62,
    });
    const borderRimMat = new THREE.MeshStandardMaterial({
      color: BORDER_NIGHT_BASE.clone(),
      emissive: BORDER_NIGHT_EMISSIVE.clone(),
      emissiveIntensity: 0.72,
      metalness: 0.1,
      roughness: 0.42,
    });
    const danubeMat = new THREE.MeshStandardMaterial({
      color: DANUBE_NIGHT_BASE.clone(),
      emissive: DANUBE_NIGHT_EMISSIVE.clone(),
      emissiveIntensity: 1.05,
      metalness: 0.08,
      roughness: 0.28,
    });
    const blackSeaMat = new THREE.MeshStandardMaterial({
      color: SEA_NIGHT_BASE.clone(),
      metalness: 0.18,
      roughness: 0.28,
      emissive: SEA_NIGHT_EMISSIVE.clone(),
      emissiveIntensity: 0.22,
    });

    this.plinthMaterial = plinthMat;
    this.danubeMaterial = danubeMat;
    this.borderRimMaterial = borderRimMat;
    this.blackSeaMaterial = blackSeaMat;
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
      uMinorInterval: { value: 0.068 },
      uMajorInterval: { value: 0.272 },
      uContourIntensity: { value: this.contourIntensity * 1.33 },
      uFogColor: { value: new THREE.Color(fogColor) },
      uFogDensity: { value: fogDensity },
      uHourUtc: { value: 21.0 },
      uSolarDecl: { value: -0.405 },
      uEqTimeMin: { value: -1.0 },
    };

    return new THREE.ShaderMaterial({
      uniforms: this.terrainUniforms,
      precision: 'highp',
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
        uniform float uContourIntensity;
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
            max(sinElev, 0.12),
            sinLat * cosDecl * cosH - cosLat * sinDecl
          ));

          // Smooth per-fragment transitions across Midnight -> Warm Dusk -> Daylight Ceramic
          float duskBlend = smoothstep(-7.0, 0.5, elevDeg);
          float dayBlend  = smoothstep(0.5, 8.5, elevDeg);
          // Avoid pow(negative, 2.0) which produces NaN on strict mobile GLSL ES GPUs
          float twNorm = (elevDeg - 0.5) / 4.2;
          float twilightBand = exp(-(twNorm * twNorm));

          float elevNorm = clamp((vElevation - 0.035) / 1.115, 0.0, 1.0);
          float slope = 1.0 - clamp(N.y, 0.0, 1.0);
          float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.2);

          // ------------------------------------------------------------------
          // 1. WARM MIDNIGHT EDITORIAL — Velvety midnight-slate & silver moonlight
          // ------------------------------------------------------------------
          vec3 nightPlain = vec3(0.068, 0.084, 0.122);
          vec3 nightBasin = vec3(0.098, 0.122, 0.174);
          vec3 nightPeak  = vec3(0.155, 0.194, 0.270);
          vec3 nightCrest = vec3(0.245, 0.302, 0.402);

          vec3 nightAlbedo = mix(nightPlain, nightBasin, smoothstep(0.04, 0.24, elevNorm));
          nightAlbedo = mix(nightAlbedo, nightPeak, smoothstep(0.24, 0.72, elevNorm));
          nightAlbedo = mix(nightAlbedo, nightCrest, smoothstep(0.70, 1.0, elevNorm));

          vec3 moonDir = normalize(vec3(-0.56, 0.58, -0.59));
          vec3 warmBackDir = normalize(vec3(0.62, 0.36, 0.69));
          float moonDiff = max(dot(N, moonDir), 0.0);
          float backDiff = max(dot(N, warmBackDir), 0.0);
          vec3 halfMoon = normalize(moonDir + V);
          float moonSpec = pow(max(dot(N, halfMoon), 0.0001), 22.0) * (0.08 + 0.18 * elevNorm);

          vec3 nightLit =
            nightAlbedo * (0.42 + 0.86 * moonDiff) +
            vec3(0.14, 0.19, 0.29) * backDiff * (0.14 + 0.22 * slope) +
            vec3(0.68, 0.78, 0.92) * moonSpec +
            vec3(0.16, 0.22, 0.32) * fresnel * (0.14 + 0.24 * elevNorm);

          // ------------------------------------------------------------------
          // 2. WARM DUSK EDITORIAL — Espresso-bronze relief & golden-hour grazing sun
          // ------------------------------------------------------------------
          vec3 duskPlain = vec3(0.125, 0.104, 0.092);
          vec3 duskBasin = vec3(0.175, 0.142, 0.118);
          vec3 duskPeak  = vec3(0.275, 0.205, 0.150);
          vec3 duskCrest = vec3(0.410, 0.295, 0.195);

          vec3 duskAlbedo = mix(duskPlain, duskBasin, smoothstep(0.04, 0.24, elevNorm));
          duskAlbedo = mix(duskAlbedo, duskPeak, smoothstep(0.24, 0.72, elevNorm));
          duskAlbedo = mix(duskAlbedo, duskCrest, smoothstep(0.70, 1.0, elevNorm));

          float sunDiff = max(dot(N, sunDir), 0.0);
          vec3 halfSun = normalize(sunDir + V);
          float duskSpec = pow(max(dot(N, halfSun), 0.0001), 18.0) * (0.10 + 0.22 * elevNorm);

          vec3 duskLit =
            duskAlbedo * (0.38 + 0.96 * sunDiff * vec3(1.12, 0.84, 0.56)) +
            vec3(0.92, 0.58, 0.32) * duskSpec * 0.52 +
            vec3(0.85, 0.47, 0.34) * pow(max(sunDiff, 0.0001), 2.2) * (0.12 + 0.26 * elevNorm) +
            vec3(0.26, 0.18, 0.13) * fresnel * 0.18;

          // ------------------------------------------------------------------
          // 3. DAYLIGHT CERAMIC — Matte warm alabaster-sandstone gallery maquette
          // ------------------------------------------------------------------
          vec3 dayPlain = vec3(0.835, 0.780, 0.695); // warm sandstone plains (clean separation from alabaster backdrop)
          vec3 dayBasin = vec3(0.775, 0.708, 0.610); // Transylvanian limestone basin
          vec3 dayPeak  = vec3(0.665, 0.578, 0.468); // sculpted Carpathian clay-stone
          vec3 dayCrest = vec3(0.545, 0.452, 0.348); // warm alpine sienna ridge crest

          vec3 dayAlbedo = mix(dayPlain, dayBasin, smoothstep(0.04, 0.24, elevNorm));
          dayAlbedo = mix(dayAlbedo, dayPeak, smoothstep(0.24, 0.72, elevNorm));
          dayAlbedo = mix(dayAlbedo, dayCrest, smoothstep(0.72, 1.0, elevNorm));

          // Soft matte daylight hillshading with gentle warm-parchment sky bounce
          vec3 daySunDir = normalize(mix(sunDir, vec3(-0.42, 0.76, 0.49), 0.38));
          float dayDiff = max(dot(N, daySunDir), 0.0);
          float dayWrap = clamp((dot(N, daySunDir) + 0.34) / 1.34, 0.0, 1.0);
          float ambientOcc = 1.0 - slope * 0.28;

          vec3 warmShadow = vec3(0.64, 0.58, 0.50);
          vec3 warmSun    = vec3(1.04, 0.99, 0.92);
          vec3 dayLit = dayAlbedo * mix(warmShadow, warmSun, dayWrap * 0.72 + dayDiff * 0.28) * ambientOcc;

          // Combine the 3 editorial regimes smoothly per fragment
          vec3 litColor = mix(nightLit, duskLit, duskBlend);
          litColor = mix(litColor, dayLit, dayBlend);

          // Subtle golden-terracotta grazing kiss right along the moving dawn/dusk terminator
          vec3 terminatorKiss = vec3(0.88, 0.50, 0.24) * twilightBand * (0.08 + 0.24 * sunDiff + 0.14 * elevNorm);
          litColor += terminatorKiss * (1.0 - dayBlend * 0.85);

          // ------------------------------------------------------------------
          // 4. ANTI-ALIASED EDITORIAL TOPOGRAPHIC CONTOUR LINES (mobile-safe guards)
          // ------------------------------------------------------------------
          float minorStep = max(uMinorInterval, 0.001);
          float minorCoord = vElevation / minorStep;
          float minorFw = max(fwidth(minorCoord), 0.0005);
          float minorDist = abs(fract(minorCoord - 0.5) - 0.5) / minorFw;
          float minorLine = 1.0 - smoothstep(0.0, 1.25, minorDist);

          float majorStep = max(uMajorInterval, 0.001);
          float majorCoord = vElevation / majorStep;
          float majorFw = max(fwidth(majorCoord), 0.0005);
          float majorDist = abs(fract(majorCoord - 0.5) - 0.5) / majorFw;
          float majorLine = 1.0 - smoothstep(0.0, 1.45, majorDist);

          float reliefMask = smoothstep(0.036, 0.115, vElevation);
          float ridgeBoost = mix(0.68, 1.22, smoothstep(0.20, 0.90, elevNorm));
          float contourMask = (minorLine * 0.22 + majorLine * 0.44) * reliefMask * ridgeBoost * uContourIntensity;

          // Dark-mode luminous contours (silver-blue moonlight / champagne dusk)
          vec3 nightContour = vec3(0.46, 0.58, 0.72);
          vec3 duskContour  = vec3(0.84, 0.64, 0.42);
          vec3 darkContourCol = mix(nightContour, duskContour, duskBlend);
          vec3 darkWithContours = litColor + darkContourCol * contourMask * 0.52;

          // Daylight Ceramic carved-stone contours (subtle warm stone ink etched onto sandstone)
          vec3 dayStoneInk = vec3(0.38, 0.31, 0.23);
          vec3 dayWithContours = mix(litColor, dayStoneInk, clamp(contourMask * 0.78, 0.0, 0.52));

          vec3 finalColor = mix(darkWithContours, dayWithContours, dayBlend);

          // Keep night/dusk terrain cleanly below HDR bloom threshold (0.92);
          // in daylight bloom strength is 0.0 so matte ceramic tones breathe naturally.
          float maxCap = mix(0.82, 0.96, dayBlend);
          finalColor = min(finalColor, vec3(maxCap));

          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
          finalColor = mix(finalColor, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(finalColor, 1.0);
        }
      `,
    });
  }

  public setContourIntensity(normalized01: number): void {
    this.contourIntensity = Math.max(0, Math.min(1, normalized01));
    if (this.terrainUniforms) {
      // 75% default maps cleanly to 1.0x reference strength; 100% boosts slightly to 1.33x
      this.terrainUniforms.uContourIntensity.value = this.contourIntensity * 1.33;
    }
  }

  public setFogColor(color: THREE.Color): void {
    if (this.terrainUniforms) {
      this.terrainUniforms.uFogColor.value.copy(color);
    }
  }

  public setSolarState(solar: SolarState): void {
    if (this.terrainUniforms) {
      this.terrainUniforms.uHourUtc.value = solar.hourUtc;
      this.terrainUniforms.uSolarDecl.value = solar.declinationRad;
      this.terrainUniforms.uEqTimeMin.value = solar.eqTimeMin;
    }

    const elev = solar.centerSunElevDeg;
    const duskBlend = smoothstep(-7.0, 0.5, elev);
    const dayBlend = smoothstep(0.5, 8.5, elev);
    this.centerDayFactor = dayBlend;
    this.centerTwilightFactor = Math.exp(-Math.pow((elev - 0.5) / 4.2, 2));

    if (this.plinthMaterial) {
      this.tmpColor.copy(PLINTH_NIGHT).lerp(PLINTH_DUSK, duskBlend).lerp(PLINTH_DAY, dayBlend);
      this.plinthMaterial.color.copy(this.tmpColor);
      this.plinthMaterial.roughness = THREE.MathUtils.lerp(0.56, 0.76, dayBlend);
      this.plinthMaterial.metalness = THREE.MathUtils.lerp(0.12, 0.04, dayBlend);
    }

    if (this.danubeMaterial) {
      this.tmpColor.copy(DANUBE_NIGHT_BASE).lerp(DANUBE_DUSK_BASE, duskBlend).lerp(DANUBE_DAY_BASE, dayBlend);
      this.danubeMaterial.color.copy(this.tmpColor);
      this.danubeMaterial.emissive.copy(DANUBE_NIGHT_EMISSIVE).lerp(DANUBE_DUSK_EMISSIVE, duskBlend);
      this.danubeMaterial.roughness = THREE.MathUtils.lerp(0.24, 0.42, dayBlend);
    }

    if (this.borderRimMaterial) {
      this.tmpColor.copy(BORDER_NIGHT_BASE).lerp(BORDER_DUSK_BASE, duskBlend).lerp(BORDER_DAY_BASE, dayBlend);
      this.borderRimMaterial.color.copy(this.tmpColor);
      this.borderRimMaterial.emissive.copy(BORDER_NIGHT_EMISSIVE).lerp(BORDER_DUSK_EMISSIVE, duskBlend);
    }

    if (this.blackSeaMaterial) {
      this.tmpColor.copy(SEA_NIGHT_BASE).lerp(SEA_DUSK_BASE, duskBlend).lerp(SEA_DAY_BASE, dayBlend);
      this.blackSeaMaterial.color.copy(this.tmpColor);
      this.blackSeaMaterial.emissive.copy(SEA_NIGHT_EMISSIVE).lerp(SEA_DUSK_EMISSIVE, duskBlend);
      this.blackSeaMaterial.emissiveIntensity = THREE.MathUtils.lerp(0.22, 0.0, dayBlend);
      this.blackSeaMaterial.roughness = THREE.MathUtils.lerp(0.26, 0.46, dayBlend);
    }
  }

  public update(elapsedSec: number): void {
    if (this.terrainUniforms) {
      this.terrainUniforms.uTime.value = elapsedSec;
    }
    if (this.danubeMaterial) {
      const darkBase = THREE.MathUtils.lerp(1.05, 0.72, this.centerTwilightFactor);
      const baseInt = THREE.MathUtils.lerp(darkBase, 0.0, this.centerDayFactor);
      const breath = (1.0 - this.centerDayFactor) * 0.14 * Math.sin(elapsedSec * 1.25);
      this.danubeMaterial.emissiveIntensity = Math.max(0, baseInt + breath);
    }
    if (this.borderRimMaterial) {
      const darkRim = THREE.MathUtils.lerp(0.72, 0.58, this.centerTwilightFactor);
      this.borderRimMaterial.emissiveIntensity = THREE.MathUtils.lerp(
        darkRim,
        0.0,
        this.centerDayFactor,
      );
    }
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
