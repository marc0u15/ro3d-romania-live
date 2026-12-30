import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { City3DConfig, CityCameraZone } from '../data/types';
import type { SolarState } from './SolarLight';
import type { WindyWebcam } from '../services/webcams';

const EXPECTED_GLB_BYTES: Record<string, number> = {
  '/models/city_bucuresti.glb': 1_400_176,
  '/models/city_bucuresti_s6.glb': 1_053_068,
  '/models/city_brasov.glb': 1_434_140,
  '/models/city_cluj.glb': 1_362_132,
};

export interface CityZonePinRecord {
  index: number;
  zone: CityCameraZone;
  position: THREE.Vector3;
}

export interface CityWindyCamPinRecord {
  index: number;
  cam: WindyWebcam;
  position: THREE.Vector3;
}

export interface ProjectedSectorLabel {
  id: string;
  name: string;
  screenX: number;
  screenY: number;
  opacity: number;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

// 3-Phase Warm Editorial Palette for 3D București & Sector 6 (Zero Matrix neon cyan)
const BASE_NIGHT = new THREE.Color(0x13151d);
const BASE_DUSK = new THREE.Color(0x211b16);
const BASE_DAY = new THREE.Color(0xd5c9b6);

const PARK_NIGHT = new THREE.Color(0x13221d);
const PARK_DUSK = new THREE.Color(0x1d261d);
const PARK_DAY = new THREE.Color(0xa6b69d);
const PARK_EMISSIVE_NIGHT = new THREE.Color(0x162e26);
const PARK_EMISSIVE_DUSK = new THREE.Color(0x24281b);

const RIVER_NIGHT = new THREE.Color(0x2e4e6a);
const RIVER_DUSK = new THREE.Color(0x3a5670);
const RIVER_DAY = new THREE.Color(0x5b7c99);
const RIVER_EMISSIVE_NIGHT = new THREE.Color(0x6e9bc2);
const RIVER_EMISSIVE_DUSK = new THREE.Color(0x5c82a4);

const MAJOR_NIGHT = new THREE.Color(0x6e4a1e);
const MAJOR_DUSK = new THREE.Color(0x885428);
const MAJOR_DAY = new THREE.Color(0xc47e5a);
const MAJOR_EMISSIVE_NIGHT = new THREE.Color(0xf2b35a);
const MAJOR_EMISSIVE_DUSK = new THREE.Color(0xe6a25c);

const MINOR_NIGHT = new THREE.Color(0x3e3429);
const MINOR_DUSK = new THREE.Color(0x543f2d);
const MINOR_DAY = new THREE.Color(0x9a8c7b);
const MINOR_EMISSIVE_NIGHT = new THREE.Color(0xc8a472);
const MINOR_EMISSIVE_DUSK = new THREE.Color(0xd9925c);

const SECTOR_NIGHT = new THREE.Color(0x4f6076);
const SECTOR_DUSK = new THREE.Color(0x7c5e44);
const SECTOR_DAY = new THREE.Color(0x8b7e6d);
const SECTOR_EMISSIVE_NIGHT = new THREE.Color(0x8ea6c2);
const SECTOR_EMISSIVE_DUSK = new THREE.Color(0xd6a26c);

const LM_BODY_NIGHT = new THREE.Color(0x2a3140);
const LM_BODY_DUSK = new THREE.Color(0x3c3128);
const LM_BODY_DAY = new THREE.Color(0xe7dfd2);
const LM_BODY_EMISSIVE_NIGHT = new THREE.Color(0x1d2332);
const LM_BODY_EMISSIVE_DUSK = new THREE.Color(0x342419);

const LM_GOLD_NIGHT = new THREE.Color(0xf2b35a);
const LM_GOLD_DUSK = new THREE.Color(0xe6b87a);
const LM_GOLD_DAY = new THREE.Color(0xd97757);

// Former "Cyan" architectural glass/water accent (e.g. Parcul Drumul Taberei greenhouse domes, AFI glass atrium)
// Restyled to serene moonlight-blue at night and architectural slate-glass in daylight
const LM_GLASS_NIGHT = new THREE.Color(0x6e9bc2);
const LM_GLASS_DUSK = new THREE.Color(0x86a3be);
const LM_GLASS_DAY = new THREE.Color(0x5b7c99);

interface SharedCityMaterials {
  baseMat: THREE.MeshStandardMaterial;
  parksMat: THREE.MeshStandardMaterial;
  riverMat: THREE.MeshStandardMaterial;
  majorRoadsMat: THREE.MeshStandardMaterial;
  minorRoadsMat: THREE.MeshStandardMaterial;
  sectorBordersMat: THREE.MeshStandardMaterial;
  buildingsMat: THREE.ShaderMaterial;
  landmarkBodyMat: THREE.MeshStandardMaterial;
  landmarkGoldMat: THREE.MeshStandardMaterial;
  landmarkGlassMat: THREE.MeshStandardMaterial;
}

export class CityScene {
  public readonly group = new THREE.Group();
  public readonly config: City3DConfig;
  public readonly zoneRecords: CityZonePinRecord[] = [];
  public zoneHitMesh: THREE.InstancedMesh | null = null;
  public readonly windyCamRecords: CityWindyCamPinRecord[] = [];
  public windyCamHitMesh: THREE.InstancedMesh | null = null;
  private windyCamCoreMesh: THREE.InstancedMesh | null = null;
  private windyCamCoreMat: THREE.MeshBasicMaterial | null = null;
  private hoveredWindyCamIndex = -1;
  private selectedWindyCamIndex = -1;

  private readonly loader = new GLTFLoader();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly minorRoadsMeshes: THREE.Mesh[] = [];
  private readonly loadedChunks = new Set<string>();
  private readonly chunkLoadPromises = new Map<string, Promise<void>>();

  private baseLoadPromise: Promise<void> | null = null;
  private isBaseLoaded = false;
  private materials: SharedCityMaterials | null = null;

  private buildingsUniforms: {
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
    uDuskFactor: { value: number };
    uDayFactor: { value: number };
    uSunDir: { value: THREE.Vector3 };
  } | null = null;

  private pinCoreMesh: THREE.InstancedMesh | null = null;
  private pinPillarMesh: THREE.InstancedMesh | null = null;
  private pinRingMesh: THREE.InstancedMesh | null = null;
  private pinRingUniforms = {
    uTime: { value: 0 },
    uLodOpacity: { value: 0 },
    uDayFactor: { value: 0 },
    uReducedMotion: { value: 0 },
  };
  private pinPillarUniforms = {
    uTime: { value: 0 },
    uLodOpacity: { value: 0 },
    uDayFactor: { value: 0 },
    uReducedMotion: { value: 0 },
  };
  private pinCoreMat: THREE.MeshBasicMaterial | null = null;
  private reducedMotion = false;

  private duskFactor = 0;
  private dayFactor = 0;
  private twilightFactor = 0;
  private lastSolar: SolarState | null = null;
  private currentFogColor = new THREE.Color(0x0e1017);

  private hoveredZoneIndex = -1;
  private selectedZoneIndex = -1;
  private closeLod = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpVec = new THREE.Vector3();

  private readonly sectorAnchors: Array<{ id: string; name: string; pos: THREE.Vector3 }>;

  constructor(config: City3DConfig) {
    this.config = config;
    this.group.name = `City3D_${config.id}`;
    this.group.visible = false;

    this.sectorAnchors = config.sectors.map((s) => {
      const p = config.latLonToScene(s.coords.lat, s.coords.lon, (s.terrainY ?? 0) + 0.36);
      return {
        id: s.id,
        name: s.name,
        pos: new THREE.Vector3(p.x, p.y, p.z),
      };
    });
  }

  private ensureSharedMaterials(fogColor: number, fogDensity: number): SharedCityMaterials {
    if (this.materials) return this.materials;
    this.currentFogColor.setHex(fogColor);

    const baseMat = new THREE.MeshStandardMaterial({
      color: BASE_NIGHT.clone(),
      metalness: 0.05,
      roughness: 0.84,
    });
    const parksMat = new THREE.MeshStandardMaterial({
      color: PARK_NIGHT.clone(),
      emissive: PARK_EMISSIVE_NIGHT.clone(),
      emissiveIntensity: 0.24,
      metalness: 0.05,
      roughness: 0.78,
    });
    const riverMat = new THREE.MeshStandardMaterial({
      color: RIVER_NIGHT.clone(),
      emissive: RIVER_EMISSIVE_NIGHT.clone(),
      emissiveIntensity: 1.02,
      metalness: 0.08,
      roughness: 0.26,
    });
    const majorRoadsMat = new THREE.MeshStandardMaterial({
      color: MAJOR_NIGHT.clone(),
      emissive: MAJOR_EMISSIVE_NIGHT.clone(),
      emissiveIntensity: 1.18,
      metalness: 0.08,
      roughness: 0.36,
    });
    const minorRoadsMat = new THREE.MeshStandardMaterial({
      color: MINOR_NIGHT.clone(),
      emissive: MINOR_EMISSIVE_NIGHT.clone(),
      emissiveIntensity: 0.62,
      metalness: 0.08,
      roughness: 0.42,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sectorBordersMat = new THREE.MeshStandardMaterial({
      color: SECTOR_NIGHT.clone(),
      emissive: SECTOR_EMISSIVE_NIGHT.clone(),
      emissiveIntensity: 0.68,
      metalness: 0.08,
      roughness: 0.38,
      transparent: true,
      opacity: 0.74,
      depthWrite: false,
    });
    const buildingsMat = this.createBuildingsShaderMaterial(fogColor, fogDensity);
    const landmarkBodyMat = new THREE.MeshStandardMaterial({
      color: LM_BODY_NIGHT.clone(),
      emissive: LM_BODY_EMISSIVE_NIGHT.clone(),
      emissiveIntensity: 0.32,
      metalness: 0.16,
      roughness: 0.48,
    });
    const landmarkGoldMat = new THREE.MeshStandardMaterial({
      color: LM_GOLD_NIGHT.clone(),
      emissive: LM_GOLD_NIGHT.clone(),
      emissiveIntensity: 1.48,
      metalness: 0.14,
      roughness: 0.28,
    });
    const landmarkGlassMat = new THREE.MeshStandardMaterial({
      color: LM_GLASS_NIGHT.clone(),
      emissive: LM_GLASS_NIGHT.clone(),
      emissiveIntensity: 1.12,
      metalness: 0.14,
      roughness: 0.24,
    });

    this.materials = {
      baseMat,
      parksMat,
      riverMat,
      majorRoadsMat,
      minorRoadsMat,
      sectorBordersMat,
      buildingsMat,
      landmarkBodyMat,
      landmarkGoldMat,
      landmarkGlassMat,
    };

    this.disposables.push(
      baseMat,
      parksMat,
      riverMat,
      majorRoadsMat,
      minorRoadsMat,
      sectorBordersMat,
      buildingsMat,
      landmarkBodyMat,
      landmarkGoldMat,
      landmarkGlassMat,
    );

    if (this.lastSolar) {
      this.applySolarToMaterials(this.lastSolar);
    }

    return this.materials;
  }

  public setFogColor(color: THREE.Color): void {
    this.currentFogColor.copy(color);
    if (this.buildingsUniforms) {
      this.buildingsUniforms.uFogColor.value.copy(color);
    }
  }

  public setSolarState(solar: SolarState): void {
    this.lastSolar = solar;
    const elev = solar.centerSunElevDeg;
    this.duskFactor = smoothstep(-7.0, 0.5, elev);
    this.dayFactor = smoothstep(0.5, 8.5, elev);
    this.twilightFactor = Math.exp(-Math.pow((elev - 0.5) / 4.2, 2));

    this.pinRingUniforms.uDayFactor.value = this.dayFactor;
    this.pinPillarUniforms.uDayFactor.value = this.dayFactor;

    if (this.materials) {
      this.applySolarToMaterials(solar);
    }
  }

  private applySolarToMaterials(solar: SolarState): void {
    const mats = this.materials;
    if (!mats) return;

    const dsk = this.duskFactor;
    const day = this.dayFactor;

    if (this.buildingsUniforms) {
      this.buildingsUniforms.uDuskFactor.value = dsk;
      this.buildingsUniforms.uDayFactor.value = day;
      this.buildingsUniforms.uSunDir.value.copy(solar.centerSunDir);
      this.buildingsUniforms.uFogColor.value.copy(this.currentFogColor);
    }

    mats.baseMat.color.copy(BASE_NIGHT).lerp(BASE_DUSK, dsk).lerp(BASE_DAY, day);
    mats.baseMat.roughness = THREE.MathUtils.lerp(0.84, 0.78, day);

    mats.parksMat.color.copy(PARK_NIGHT).lerp(PARK_DUSK, dsk).lerp(PARK_DAY, day);
    mats.parksMat.emissive.copy(PARK_EMISSIVE_NIGHT).lerp(PARK_EMISSIVE_DUSK, dsk);
    mats.parksMat.emissiveIntensity = THREE.MathUtils.lerp(0.24, 0.0, day);

    mats.riverMat.color.copy(RIVER_NIGHT).lerp(RIVER_DUSK, dsk).lerp(RIVER_DAY, day);
    mats.riverMat.emissive.copy(RIVER_EMISSIVE_NIGHT).lerp(RIVER_EMISSIVE_DUSK, dsk);

    mats.majorRoadsMat.color.copy(MAJOR_NIGHT).lerp(MAJOR_DUSK, dsk).lerp(MAJOR_DAY, day);
    mats.majorRoadsMat.emissive.copy(MAJOR_EMISSIVE_NIGHT).lerp(MAJOR_EMISSIVE_DUSK, dsk);

    mats.minorRoadsMat.color.copy(MINOR_NIGHT).lerp(MINOR_DUSK, dsk).lerp(MINOR_DAY, day);
    mats.minorRoadsMat.emissive.copy(MINOR_EMISSIVE_NIGHT).lerp(MINOR_EMISSIVE_DUSK, dsk);
    mats.minorRoadsMat.emissiveIntensity = THREE.MathUtils.lerp(0.62, 0.0, day);

    mats.sectorBordersMat.color.copy(SECTOR_NIGHT).lerp(SECTOR_DUSK, dsk).lerp(SECTOR_DAY, day);
    mats.sectorBordersMat.emissive.copy(SECTOR_EMISSIVE_NIGHT).lerp(SECTOR_EMISSIVE_DUSK, dsk);
    mats.sectorBordersMat.emissiveIntensity = THREE.MathUtils.lerp(0.68, 0.0, day);

    mats.landmarkBodyMat.color.copy(LM_BODY_NIGHT).lerp(LM_BODY_DUSK, dsk).lerp(LM_BODY_DAY, day);
    mats.landmarkBodyMat.emissive.copy(LM_BODY_EMISSIVE_NIGHT).lerp(LM_BODY_EMISSIVE_DUSK, dsk);
    mats.landmarkBodyMat.emissiveIntensity = THREE.MathUtils.lerp(0.32, 0.0, day);
    mats.landmarkBodyMat.roughness = THREE.MathUtils.lerp(0.46, 0.62, day);

    mats.landmarkGoldMat.color.copy(LM_GOLD_NIGHT).lerp(LM_GOLD_DUSK, dsk).lerp(LM_GOLD_DAY, day);
    mats.landmarkGoldMat.emissive.copy(LM_GOLD_NIGHT).lerp(LM_GOLD_DUSK, dsk);
    mats.landmarkGoldMat.emissiveIntensity = THREE.MathUtils.lerp(1.48, 0.0, day);

    mats.landmarkGlassMat.color.copy(LM_GLASS_NIGHT).lerp(LM_GLASS_DUSK, dsk).lerp(LM_GLASS_DAY, day);
    mats.landmarkGlassMat.emissive.copy(LM_GLASS_NIGHT).lerp(LM_GLASS_DUSK, dsk);
    mats.landmarkGlassMat.emissiveIntensity = THREE.MathUtils.lerp(1.05, 0.0, day);
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    const val = enabled ? 1.0 : 0.0;
    this.pinRingUniforms.uReducedMotion.value = val;
    this.pinPillarUniforms.uReducedMotion.value = val;
  }

  public isBaseReady(): boolean {
    return this.isBaseLoaded;
  }

  public isDetailChunkLoaded(chunkId: string): boolean {
    return this.loadedChunks.has(chunkId);
  }

  public ensureBaseLoaded(
    fogColor: number,
    fogDensity: number,
    onProgress?: (ratio01: number) => void,
  ): Promise<void> {
    if (this.isBaseLoaded) {
      onProgress?.(1.0);
      return Promise.resolve();
    }
    if (this.baseLoadPromise) return this.baseLoadPromise;

    this.baseLoadPromise = this.loadGlbIntoGroup(
      this.config.baseModelUrl,
      fogColor,
      fogDensity,
      onProgress,
    ).then(() => {
      if (this.zoneRecords.length === 0) {
        this.buildCameraZonePins();
      }
      this.group.updateMatrixWorld(true);
      this.isBaseLoaded = true;
      if (this.lastSolar) {
        this.applySolarToMaterials(this.lastSolar);
      }
    });
    return this.baseLoadPromise;
  }

  public ensureDetailChunkLoaded(
    chunkId: string,
    fogColor: number,
    fogDensity: number,
    onProgress?: (ratio01: number) => void,
  ): Promise<void> {
    if (this.loadedChunks.has(chunkId)) {
      onProgress?.(1.0);
      return Promise.resolve();
    }
    const existing = this.chunkLoadPromises.get(chunkId);
    if (existing) return existing;

    const chunk = this.config.detailChunks.find((c) => c.id === chunkId);
    if (!chunk) return Promise.resolve();

    const task = this.loadGlbIntoGroup(chunk.url, fogColor, fogDensity, onProgress).then(() => {
      this.loadedChunks.add(chunkId);
      this.group.updateMatrixWorld(true);
    });
    this.chunkLoadPromises.set(chunkId, task);
    return task;
  }

  public ensureAllDetailChunksLoaded(
    fogColor: number,
    fogDensity: number,
    onProgress?: (ratio01: number) => void,
  ): Promise<void[]> {
    return Promise.all(
      this.config.detailChunks.map((c) =>
        this.ensureDetailChunkLoaded(c.id, fogColor, fogDensity, onProgress),
      ),
    );
  }

  private async loadGlbIntoGroup(
    url: string,
    fogColor: number,
    fogDensity: number,
    onProgress?: (ratio01: number) => void,
  ): Promise<void> {
    const mats = this.ensureSharedMaterials(fogColor, fogDensity);
    const expectedBytes = EXPECTED_GLB_BYTES[url] ?? 1_100_000;
    onProgress?.(0.05);
    const gltf = await this.loader.loadAsync(url, (event) => {
      if (!onProgress) return;
      const denom = event.lengthComputable && event.total > 0 ? event.total : expectedBytes;
      const rawRatio = event.loaded / Math.max(denom, 1);
      onProgress(Math.max(0.05, Math.min(0.98, rawRatio)));
    });
    onProgress?.(1.0);

    gltf.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;

      const origMaterials = Array.isArray(child.material) ? child.material : [child.material];
      const origNames = origMaterials.map((m) => (m ? m.name : ''));

      for (const m of origMaterials) {
        if (m) m.dispose();
      }
      this.disposables.push(child.geometry);

      const meshName = child.name;
      const parentName = child.parent ? child.parent.name : '';

      const matches = (target: string): boolean =>
        meshName === target ||
        meshName.startsWith(`${target}_`) ||
        parentName === target ||
        parentName.startsWith(`${target}_`);

      if (matches('City_Base')) {
        child.material = mats.baseMat;
      } else if (matches('City_Sector_Borders')) {
        child.material = mats.sectorBordersMat;
      } else if (matches('City_Parks')) {
        child.material = mats.parksMat;
      } else if (matches('City_River')) {
        child.material = mats.riverMat;
      } else if (matches('City_Roads_Major')) {
        child.material = mats.majorRoadsMat;
      } else if (matches('City_Roads_Minor')) {
        child.material = mats.minorRoadsMat;
        child.visible = this.closeLod > 0.01;
        this.minorRoadsMeshes.push(child);
      } else if (matches('City_Buildings')) {
        child.material = mats.buildingsMat;
      } else if (matches('City_Landmarks')) {
        const pickLandmarkMat = (matName: string): THREE.MeshStandardMaterial => {
          if (matName.includes('Cyan')) return mats.landmarkGlassMat;
          if (matName.includes('Accent') || matName.includes('Gold')) return mats.landmarkGoldMat;
          return mats.landmarkBodyMat;
        };
        if (origNames.length > 1) {
          child.material = origNames.map(pickLandmarkMat);
        } else {
          child.material = pickLandmarkMat(origNames[0] ?? '');
        }
      } else {
        child.material = mats.baseMat;
      }
    });

    this.group.add(gltf.scene);
  }

  private createBuildingsShaderMaterial(
    fogColor: number,
    fogDensity: number,
  ): THREE.ShaderMaterial {
    this.buildingsUniforms = {
      uFogColor: { value: new THREE.Color(fogColor) },
      uFogDensity: { value: fogDensity },
      uDuskFactor: { value: this.duskFactor },
      uDayFactor: { value: this.dayFactor },
      uSunDir: { value: new THREE.Vector3(-0.45, 0.72, 0.52) },
    };

    return new THREE.ShaderMaterial({
      uniforms: this.buildingsUniforms,
      precision: 'highp',
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vHeight;
        varying float vFogDepth;

        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vHeight = position.y;

          vec4 mvPos = viewMatrix * worldPos;
          vFogDepth = -mvPos.z;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uDuskFactor;
        uniform float uDayFactor;
        uniform vec3 uSunDir;

        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vHeight;
        varying float vFogDepth;

        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);

          float hNorm = clamp(vHeight / 0.44, 0.0, 1.0);
          float isRoof = smoothstep(0.65, 0.92, N.y);
          float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.0);

          float floorBand = smoothstep(0.35, 0.85, sin(vHeight * 115.0) * 0.5 + 0.5);
          float windowGlow = (1.0 - isRoof) * floorBand * smoothstep(0.04, 0.20, vHeight) * 0.07;
          float streetBounce = exp(-vHeight * 9.5) * (1.0 - isRoof) * 0.13;

          // 1. WARM MIDNIGHT EDITORIAL — Matte limestone-slate blocks + cozy warm lantern glow
          vec3 nightWallLow  = vec3(0.088, 0.098, 0.128);
          vec3 nightWallHigh = vec3(0.155, 0.175, 0.222);
          vec3 nightRoof     = vec3(0.205, 0.232, 0.288);
          vec3 nightAlbedo = mix(nightWallLow, nightWallHigh, hNorm);
          nightAlbedo = mix(nightAlbedo, nightRoof, isRoof * (0.48 + 0.42 * hNorm));

          vec3 moonDir = normalize(vec3(-0.56, 0.60, -0.57));
          vec3 warmRim = normalize(vec3(0.65, 0.34, 0.67));
          float moonDiff = max(dot(N, moonDir), 0.0);
          float rimDiff  = max(dot(N, warmRim), 0.0);

          vec3 nightLit =
            nightAlbedo * (0.44 + 0.82 * moonDiff) +
            vec3(0.18, 0.23, 0.32) * rimDiff * 0.18 +
            vec3(0.32, 0.42, 0.56) * fresnel * isRoof * 0.22 +
            vec3(0.95, 0.70, 0.35) * (streetBounce + windowGlow);

          // 2. WARM DUSK EDITORIAL — Warm smoked espresso-limestone + golden hour grazing light
          vec3 duskWallLow  = vec3(0.145, 0.122, 0.104);
          vec3 duskWallHigh = vec3(0.245, 0.198, 0.158);
          vec3 duskRoof     = vec3(0.315, 0.252, 0.195);
          vec3 duskAlbedo = mix(duskWallLow, duskWallHigh, hNorm);
          duskAlbedo = mix(duskAlbedo, duskRoof, isRoof * (0.45 + 0.45 * hNorm));

          vec3 duskSun = normalize(vec3(uSunDir.x, max(uSunDir.y, 0.24), uSunDir.z));
          float duskDiff = max(dot(N, duskSun), 0.0);

          vec3 duskLit =
            duskAlbedo * (0.42 + 0.88 * duskDiff * vec3(1.12, 0.86, 0.60)) +
            vec3(0.88, 0.56, 0.32) * fresnel * isRoof * 0.20 +
            vec3(0.92, 0.64, 0.34) * (streetBounce * 0.85 + windowGlow * 0.72);

          // 3. DAYLIGHT CERAMIC — Tactile warm limestone architectural maquette blocks
          vec3 dayWallLow  = vec3(0.768, 0.725, 0.664);
          vec3 dayWallHigh = vec3(0.845, 0.806, 0.748);
          vec3 dayRoof     = vec3(0.905, 0.875, 0.825);
          vec3 dayAlbedo = mix(dayWallLow, dayWallHigh, hNorm);
          dayAlbedo = mix(dayAlbedo, dayRoof, isRoof * (0.55 + 0.38 * hNorm));

          vec3 daySun = normalize(mix(duskSun, vec3(-0.42, 0.78, 0.46), 0.45));
          float dayDiff = max(dot(N, daySun), 0.0);
          float dayWrap = clamp((dot(N, daySun) + 0.36) / 1.36, 0.0, 1.0);
          // Subtle base contact occlusion near street level
          float streetAO = mix(0.84, 1.0, smoothstep(0.0, 0.12, vHeight));

          vec3 dayLit = dayAlbedo * mix(vec3(0.72, 0.67, 0.61), vec3(1.02, 0.99, 0.94), dayWrap * 0.74 + dayDiff * 0.26) * streetAO;

          vec3 lit = mix(nightLit, duskLit, uDuskFactor);
          lit = mix(lit, dayLit, uDayFactor);

          float maxCap = mix(0.82, 0.96, uDayFactor);
          lit = min(lit, vec3(maxCap));

          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
          lit = mix(lit, uFogColor, clamp(fogFactor, 0.0, 1.0));
          gl_FragColor = vec4(lit, 1.0);
        }
      `,
    });
  }

  private buildCameraZonePins(): void {
    const zones = this.config.zones;
    const count = zones.length;
    this.zoneRecords.length = 0;

    for (let i = 0; i < count; i++) {
      const zone = zones[i];
      const p = this.config.latLonToScene(zone.coords.lat, zone.coords.lon, zone.pinHeight);
      this.zoneRecords.push({
        index: i,
        zone,
        position: new THREE.Vector3(p.x, p.y, p.z),
      });
    }

    const coreGeom = new THREE.OctahedronGeometry(0.068, 0);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      toneMapped: false,
    });
    this.pinCoreMat = coreMat;
    this.pinCoreMesh = new THREE.InstancedMesh(coreGeom, coreMat, count);
    this.pinCoreMesh.name = 'CityZonePinCores';
    this.pinCoreMesh.visible = false;
    this.group.add(this.pinCoreMesh);
    this.disposables.push(coreGeom, coreMat);

    const pillarGeom = new THREE.CylinderGeometry(0.008, 0.022, 0.48, 10, 1, true);
    pillarGeom.translate(0, 0.24, 0);
    const pillarMat = new THREE.ShaderMaterial({
      uniforms: this.pinPillarUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vInstanceCol;
        void main() {
          vUv = uv;
          #ifdef USE_INSTANCING_COLOR
            vInstanceCol = instanceColor;
          #else
            vInstanceCol = vec3(0.85, 0.47, 0.34);
          #endif
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uLodOpacity;
        uniform float uDayFactor;
        uniform float uReducedMotion;
        varying vec2 vUv;
        varying vec3 vInstanceCol;
        void main() {
          float fade = pow(1.0 - vUv.y, 1.4) * smoothstep(0.0, 0.08, vUv.y);
          float pulse = mix(0.88 + 0.12 * sin(uTime * 2.4 - vUv.y * 5.5), 0.96, uReducedMotion);
          float gain = mix(1.32, 0.96, uDayFactor);
          gl_FragColor = vec4(vInstanceCol * gain, fade * pulse * mix(0.68, 0.52, uDayFactor) * uLodOpacity);
        }
      `,
    });
    this.pinPillarMesh = new THREE.InstancedMesh(pillarGeom, pillarMat, count);
    this.pinPillarMesh.name = 'CityZonePinPillars';
    this.pinPillarMesh.visible = false;
    this.group.add(this.pinPillarMesh);
    this.disposables.push(pillarGeom, pillarMat);

    const ringGeom = new THREE.PlaneGeometry(0.54, 0.54, 1, 1);
    ringGeom.rotateX(-Math.PI / 2);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) phases[i] = i * 0.77;
    ringGeom.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));

    const ringMat = new THREE.ShaderMaterial({
      uniforms: this.pinRingUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute float aPhase;
        varying vec2 vUv;
        varying float vPhase;
        varying vec3 vInstanceCol;
        void main() {
          vUv = uv;
          vPhase = aPhase;
          #ifdef USE_INSTANCING_COLOR
            vInstanceCol = instanceColor;
          #else
            vInstanceCol = vec3(0.85, 0.47, 0.34);
          #endif
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uLodOpacity;
        uniform float uDayFactor;
        uniform float uReducedMotion;
        varying vec2 vUv;
        varying float vPhase;
        varying vec3 vInstanceCol;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float inner = smoothstep(0.26, 0.19, abs(r - 0.24)) * 0.58;
          float waveT = fract(uTime * 0.45 + vPhase);
          float pulseR = mix(0.22, 0.96, waveT);
          float wave = smoothstep(0.09, 0.0, abs(r - pulseR)) * (1.0 - waveT) * 0.85 * (1.0 - uReducedMotion);
          float gain = mix(1.36, 0.96, uDayFactor);
          gl_FragColor = vec4(vInstanceCol * gain, clamp(inner + wave, 0.0, 1.0) * mix(0.82, 0.68, uDayFactor) * uLodOpacity);
        }
      `,
    });
    this.pinRingMesh = new THREE.InstancedMesh(ringGeom, ringMat, count);
    this.pinRingMesh.name = 'CityZonePinRings';
    this.pinRingMesh.visible = false;
    this.group.add(this.pinRingMesh);
    this.disposables.push(ringGeom, ringMat);

    const hitGeom = new THREE.SphereGeometry(0.28, 10, 10);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    this.zoneHitMesh = new THREE.InstancedMesh(hitGeom, hitMat, count);
    this.zoneHitMesh.name = 'CityZonePinHits';
    this.zoneHitMesh.visible = false;
    this.group.add(this.zoneHitMesh);
    this.disposables.push(hitGeom, hitMat);
  }

  public getZoneRecordById(zoneId: string): CityZonePinRecord | undefined {
    return this.zoneRecords.find((r) => r.zone.id === zoneId);
  }

  public setHoveredZone(index: number): void {
    this.hoveredZoneIndex = index;
  }

  public setSelectedZone(index: number): void {
    this.selectedZoneIndex = index;
  }

  public setHoveredWindyCam(index: number): void {
    this.hoveredWindyCamIndex = index;
  }

  public setSelectedWindyCam(index: number): void {
    this.selectedWindyCamIndex = index;
  }

  /**
   * Plots real nearby Windy webcams at their TRUE WGS84 GPS coordinates inside 3D București,
   * strictly separate from our 3D architectural landmark pins.
   */
  public setWindyCameraPins(cams: readonly WindyWebcam[]): void {
    if (this.windyCamCoreMesh) {
      this.group.remove(this.windyCamCoreMesh);
      this.windyCamCoreMesh.geometry.dispose();
      this.windyCamCoreMesh = null;
    }
    if (this.windyCamCoreMat) {
      this.windyCamCoreMat.dispose();
      this.windyCamCoreMat = null;
    }
    if (this.windyCamHitMesh) {
      this.group.remove(this.windyCamHitMesh);
      this.windyCamHitMesh.geometry.dispose();
      if (!Array.isArray(this.windyCamHitMesh.material)) {
        this.windyCamHitMesh.material.dispose();
      }
      this.windyCamHitMesh = null;
    }

    this.windyCamRecords.length = 0;

    // Only plot cams whose true GPS falls inside this sculpted 3D city maquette's plinth extents
    const valid = cams.filter((c) => {
      if (typeof c.lat !== 'number' || typeof c.lon !== 'number') return false;
      const p = this.config.latLonToScene(c.lat, c.lon, 0);
      return (
        Math.abs(p.x) <= this.config.plinthHalfX - 0.18 &&
        Math.abs(p.z) <= this.config.plinthHalfY - 0.18
      );
    });
    if (valid.length === 0) return;

    for (let i = 0; i < valid.length; i++) {
      const cam = valid[i];
      const p = this.config.latLonToScene(cam.lat as number, cam.lon as number, 0.28);
      this.windyCamRecords.push({
        index: i,
        cam,
        position: new THREE.Vector3(p.x, p.y, p.z),
      });
    }

    const coreGeom = new THREE.SphereGeometry(0.056, 12, 12);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
    });
    this.windyCamCoreMat = coreMat;
    const coreMesh = new THREE.InstancedMesh(coreGeom, coreMat, valid.length);
    coreMesh.name = 'CityWindyGpsCamPins';
    this.windyCamCoreMesh = coreMesh;
    this.group.add(coreMesh);

    const hitGeom = new THREE.SphereGeometry(0.24, 10, 10);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    const hitMesh = new THREE.InstancedMesh(hitGeom, hitMat, valid.length);
    hitMesh.name = 'CityWindyGpsCamHits';
    this.windyCamHitMesh = hitMesh;
    this.group.add(hitMesh);
  }

  public getCloseLod(): number {
    return this.closeLod;
  }

  public getProjectedSectors(
    camera: THREE.Camera,
    width: number,
    height: number,
  ): ProjectedSectorLabel[] {
    // True OSM Sector 1–6 labels shine in Macro Zoom (dist > 8) and fade cleanly out in Street Close Zoom
    const labelOpacity = Math.max(0, 1.0 - this.closeLod * 1.25);
    const result: ProjectedSectorLabel[] = [];
    if (labelOpacity <= 0.01) return result;

    for (const s of this.sectorAnchors) {
      this.tmpVec.copy(s.pos);
      this.tmpVec.project(camera);
      if (this.tmpVec.z > 1) continue;
      const sx = (this.tmpVec.x * 0.5 + 0.5) * width;
      const sy = (-this.tmpVec.y * 0.5 + 0.5) * height;
      if (sx < 40 || sx > width - 40 || sy < 64 || sy > height - 118) continue;
      result.push({
        id: s.id,
        name: s.name,
        screenX: sx,
        screenY: sy,
        opacity: labelOpacity,
      });
    }
    return result;
  }

  public update(elapsedSec: number, cameraDist: number): void {
    if (!this.isBaseLoaded || !this.group.visible || !this.materials) return;

    this.closeLod = 1.0 - smoothstep(6.0, 8.2, cameraDist);

    const nightFactor = 1.0 - this.dayFactor;
    const riverBase = THREE.MathUtils.lerp(1.05, 0.72, this.twilightFactor);
    this.materials.riverMat.emissiveIntensity =
      Math.max(0, THREE.MathUtils.lerp(riverBase, 0.0, this.dayFactor) + nightFactor * 0.16 * Math.sin(elapsedSec * 1.4));

    const roadBase = THREE.MathUtils.lerp(1.22, 0.96, this.twilightFactor);
    this.materials.majorRoadsMat.emissiveIntensity =
      Math.max(0, THREE.MathUtils.lerp(roadBase, 0.0, this.dayFactor) + nightFactor * 0.08 * Math.sin(elapsedSec * 0.9));

    // Keep OSM Sector 1–6 borders crisp in macro view and subtle in close street view
    this.materials.sectorBordersMat.opacity = (0.76 - this.closeLod * 0.42) * THREE.MathUtils.lerp(1.0, 0.85, this.dayFactor);

    const showMinor = this.closeLod > 0.01;
    this.materials.minorRoadsMat.opacity = this.closeLod * THREE.MathUtils.lerp(0.76, 0.68, this.dayFactor);
    for (const m of this.minorRoadsMeshes) {
      m.visible = showMinor;
    }

    const showPins = this.closeLod > 0.03;
    this.pinRingUniforms.uTime.value = elapsedSec;
    this.pinRingUniforms.uLodOpacity.value = this.closeLod;
    this.pinPillarUniforms.uTime.value = elapsedSec;
    this.pinPillarUniforms.uLodOpacity.value = this.closeLod;

    if (this.pinCoreMat) this.pinCoreMat.opacity = this.closeLod;
    if (this.pinCoreMesh) this.pinCoreMesh.visible = showPins;
    if (this.pinPillarMesh) this.pinPillarMesh.visible = showPins;
    if (this.pinRingMesh) this.pinRingMesh.visible = showPins;
    if (this.zoneHitMesh) this.zoneHitMesh.visible = showPins;

    if (!showPins || !this.pinCoreMesh || !this.pinPillarMesh || !this.pinRingMesh || !this.zoneHitMesh) {
      return;
    }

    const lodScale = 0.45 + 0.55 * this.closeLod;
    const isLight = this.dayFactor > 0.5;

    for (let i = 0; i < this.zoneRecords.length; i++) {
      const { position, zone } = this.zoneRecords[i];
      const isHovered = i === this.hoveredZoneIndex;
      const isSelected = i === this.selectedZoneIndex;
      const isS6 = zone.sector === 'Sector 6';
      const emphasis = (isSelected ? 1.38 : isHovered ? 1.26 : 1.0) * lodScale;
      const bob = this.reducedMotion ? 0 : Math.sin(elapsedSec * 2.2 + i * 1.1) * 0.016;

      this.dummy.position.set(position.x, position.y + 0.16 + bob, position.z);
      this.dummy.rotation.set(0, this.reducedMotion ? 0 : elapsedSec * 0.8 + i, 0);
      this.dummy.scale.setScalar(emphasis);
      this.dummy.updateMatrix();
      this.pinCoreMesh.setMatrixAt(i, this.dummy.matrix);

      if (isLight) {
        this.tmpColor.setHex(isSelected ? 0xb0482a : isHovered ? 0xc85838 : isS6 ? 0xd97757 : 0x5b7c99);
      } else if (isSelected) {
        this.tmpColor.setRGB(2.25, 1.72, 0.92);
      } else if (isHovered) {
        this.tmpColor.setRGB(2.1, 1.56, 0.84);
      } else if (isS6) {
        this.tmpColor.setRGB(1.92, 1.36, 0.72);
      } else {
        this.tmpColor.setRGB(1.48, 1.12, 0.78);
      }
      this.pinCoreMesh.setColorAt(i, this.tmpColor);

      this.dummy.position.set(position.x, Math.max(0.02, position.y - 0.3), position.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(
        isSelected || isHovered ? 1.28 : 1.0,
        lodScale,
        isSelected || isHovered ? 1.28 : 1.0,
      );
      this.dummy.updateMatrix();
      this.pinPillarMesh.setMatrixAt(i, this.dummy.matrix);
      this.pinPillarMesh.setColorAt(
        i,
        this.tmpColor.setHex(
          isLight
            ? isS6 || isSelected
              ? 0xd97757
              : 0x5b7c99
            : isSelected
              ? 0xf2b35a
              : isS6
                ? 0xe6b87a
                : 0xd97757,
        ),
      );

      this.dummy.position.set(position.x, Math.max(0.028, (zone.terrainY ?? 0) + 0.028), position.z);
      this.dummy.scale.setScalar(emphasis);
      this.dummy.updateMatrix();
      this.pinRingMesh.setMatrixAt(i, this.dummy.matrix);
      this.pinRingMesh.setColorAt(
        i,
        this.tmpColor.setHex(
          isLight
            ? isS6 || isSelected
              ? 0xd97757
              : 0x5b7c99
            : isSelected
              ? 0xf2b35a
              : isS6
                ? 0xe6b87a
                : 0xd97757,
        ),
      );

      this.dummy.position.set(position.x, position.y + 0.14, position.z);
      this.dummy.scale.setScalar(1.0);
      this.dummy.updateMatrix();
      this.zoneHitMesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.pinCoreMesh.instanceMatrix.needsUpdate = true;
    this.pinPillarMesh.instanceMatrix.needsUpdate = true;
    this.pinRingMesh.instanceMatrix.needsUpdate = true;
    this.zoneHitMesh.instanceMatrix.needsUpdate = true;

    if (this.pinCoreMesh.instanceColor) this.pinCoreMesh.instanceColor.needsUpdate = true;
    if (this.pinPillarMesh.instanceColor) this.pinPillarMesh.instanceColor.needsUpdate = true;
    if (this.pinRingMesh.instanceColor) this.pinRingMesh.instanceColor.needsUpdate = true;

    // Update optional real-GPS Windy camera pins inside 3D București
    if (this.windyCamCoreMesh && this.windyCamHitMesh && this.windyCamRecords.length > 0) {
      for (let i = 0; i < this.windyCamRecords.length; i++) {
        const { position } = this.windyCamRecords[i];
        const isHov = i === this.hoveredWindyCamIndex;
        const isSel = i === this.selectedWindyCamIndex;
        const scale = isSel ? 1.42 : isHov ? 1.28 : 1.0;
        const bob = this.reducedMotion ? 0 : Math.sin(elapsedSec * 2.0 + i * 1.4) * 0.014;

        this.dummy.position.set(position.x, position.y + 0.12 + bob, position.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(scale);
        this.dummy.updateMatrix();
        this.windyCamCoreMesh.setMatrixAt(i, this.dummy.matrix);

        if (isLight) {
          this.tmpColor.setHex(isSel || isHov ? 0x3b6384 : 0x5b7c99);
        } else {
          this.tmpColor.setRGB(isSel || isHov ? 0.72 : 0.48, isSel || isHov ? 1.15 : 0.82, isSel || isHov ? 1.55 : 1.18);
        }
        this.windyCamCoreMesh.setColorAt(i, this.tmpColor);

        this.dummy.position.set(position.x, position.y + 0.12, position.z);
        this.dummy.scale.setScalar(1.0);
        this.dummy.updateMatrix();
        this.windyCamHitMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.windyCamCoreMesh.instanceMatrix.needsUpdate = true;
      this.windyCamHitMesh.instanceMatrix.needsUpdate = true;
      if (this.windyCamCoreMesh.instanceColor) this.windyCamCoreMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    if (this.windyCamCoreMesh) {
      this.windyCamCoreMesh.geometry.dispose();
      this.windyCamCoreMesh = null;
    }
    if (this.windyCamCoreMat) {
      this.windyCamCoreMat.dispose();
      this.windyCamCoreMat = null;
    }
    if (this.windyCamHitMesh) {
      this.windyCamHitMesh.geometry.dispose();
      if (!Array.isArray(this.windyCamHitMesh.material)) {
        this.windyCamHitMesh.material.dispose();
      }
      this.windyCamHitMesh = null;
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
