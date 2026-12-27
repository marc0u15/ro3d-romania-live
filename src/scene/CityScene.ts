import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { City3DConfig, CityCameraZone } from '../data/types';

export interface CityZonePinRecord {
  index: number;
  zone: CityCameraZone;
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
  landmarkCyanMat: THREE.MeshStandardMaterial;
}

export class CityScene {
  public readonly group = new THREE.Group();
  public readonly config: City3DConfig;
  public readonly zoneRecords: CityZonePinRecord[] = [];
  public zoneHitMesh: THREE.InstancedMesh | null = null;

  private readonly loader = new GLTFLoader();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly minorRoadsMeshes: THREE.Mesh[] = [];
  private readonly loadedChunks = new Set<string>();
  private readonly chunkLoadPromises = new Map<string, Promise<void>>();

  private baseLoadPromise: Promise<void> | null = null;
  private isBaseLoaded = false;
  private materials: SharedCityMaterials | null = null;

  private pinCoreMesh: THREE.InstancedMesh | null = null;
  private pinPillarMesh: THREE.InstancedMesh | null = null;
  private pinRingMesh: THREE.InstancedMesh | null = null;
  private pinRingUniforms = { uTime: { value: 0 }, uLodOpacity: { value: 0 } };
  private pinPillarUniforms = { uTime: { value: 0 }, uLodOpacity: { value: 0 } };
  private pinCoreMat: THREE.MeshBasicMaterial | null = null;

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
      const p = config.latLonToScene(s.coords.lat, s.coords.lon, 0.36);
      return {
        id: s.id,
        name: s.name,
        pos: new THREE.Vector3(p.x, p.y, p.z),
      };
    });
  }

  private ensureSharedMaterials(fogColor: number, fogDensity: number): SharedCityMaterials {
    if (this.materials) return this.materials;

    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x070b14,
      metalness: 0.06,
      roughness: 0.86,
    });
    const parksMat = new THREE.MeshStandardMaterial({
      color: 0x08221b,
      emissive: new THREE.Color(0x0d3d30),
      emissiveIntensity: 0.36,
      metalness: 0.08,
      roughness: 0.72,
    });
    const riverMat = new THREE.MeshStandardMaterial({
      color: 0x0e4e6e,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 1.62,
      metalness: 0.12,
      roughness: 0.18,
    });
    const majorRoadsMat = new THREE.MeshStandardMaterial({
      color: 0x5c3c12,
      emissive: new THREE.Color(0xf5b742),
      emissiveIntensity: 1.26,
      metalness: 0.1,
      roughness: 0.32,
    });
    const minorRoadsMat = new THREE.MeshStandardMaterial({
      color: 0x0e3446,
      emissive: new THREE.Color(0x22d3ee),
      emissiveIntensity: 0.92,
      metalness: 0.1,
      roughness: 0.35,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sectorBordersMat = new THREE.MeshStandardMaterial({
      color: 0x1e5c78,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 0.98,
      metalness: 0.12,
      roughness: 0.3,
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
    });
    const buildingsMat = this.createBuildingsShaderMaterial(fogColor, fogDensity);
    const landmarkBodyMat = new THREE.MeshStandardMaterial({
      color: 0x1b2b46,
      emissive: new THREE.Color(0x101f36),
      emissiveIntensity: 0.42,
      metalness: 0.36,
      roughness: 0.32,
    });
    const landmarkGoldMat = new THREE.MeshStandardMaterial({
      color: 0xf5b742,
      emissive: new THREE.Color(0xf5b742),
      emissiveIntensity: 1.82,
      metalness: 0.18,
      roughness: 0.22,
    });
    const landmarkCyanMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: new THREE.Color(0x22d3ee),
      emissiveIntensity: 1.72,
      metalness: 0.18,
      roughness: 0.2,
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
      landmarkCyanMat,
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
      landmarkCyanMat,
    );

    return this.materials;
  }

  public ensureBaseLoaded(fogColor: number, fogDensity: number): Promise<void> {
    if (this.isBaseLoaded) return Promise.resolve();
    if (this.baseLoadPromise) return this.baseLoadPromise;

    this.baseLoadPromise = this.loadGlbIntoGroup(this.config.baseModelUrl, fogColor, fogDensity).then(() => {
      if (this.zoneRecords.length === 0) {
        this.buildCameraZonePins();
      }
      this.group.updateMatrixWorld(true);
      this.isBaseLoaded = true;
    });
    return this.baseLoadPromise;
  }

  public ensureDetailChunkLoaded(
    chunkId: string,
    fogColor: number,
    fogDensity: number,
  ): Promise<void> {
    if (this.loadedChunks.has(chunkId)) return Promise.resolve();
    const existing = this.chunkLoadPromises.get(chunkId);
    if (existing) return existing;

    const chunk = this.config.detailChunks.find((c) => c.id === chunkId);
    if (!chunk) return Promise.resolve();

    const task = this.loadGlbIntoGroup(chunk.url, fogColor, fogDensity).then(() => {
      this.loadedChunks.add(chunkId);
      this.group.updateMatrixWorld(true);
    });
    this.chunkLoadPromises.set(chunkId, task);
    return task;
  }

  public ensureAllDetailChunksLoaded(fogColor: number, fogDensity: number): Promise<void[]> {
    return Promise.all(
      this.config.detailChunks.map((c) => this.ensureDetailChunkLoaded(c.id, fogColor, fogDensity)),
    );
  }

  private async loadGlbIntoGroup(
    url: string,
    fogColor: number,
    fogDensity: number,
  ): Promise<void> {
    const mats = this.ensureSharedMaterials(fogColor, fogDensity);
    const gltf = await this.loader.loadAsync(url);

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
          if (matName.includes('Cyan')) return mats.landmarkCyanMat;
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
    return new THREE.ShaderMaterial({
      uniforms: {
        uFogColor: { value: new THREE.Color(fogColor) },
        uFogDensity: { value: fogDensity },
      },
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

        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vHeight;
        varying float vFogDepth;

        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);

          float hNorm = clamp(vHeight / 0.44, 0.0, 1.0);
          float isRoof = smoothstep(0.65, 0.92, N.y);

          vec3 baseWall = vec3(0.036, 0.052, 0.088);
          vec3 tallWall = vec3(0.082, 0.122, 0.205);
          vec3 roofTint = vec3(0.115, 0.168, 0.275);

          vec3 albedo = mix(baseWall, tallWall, hNorm);
          albedo = mix(albedo, roofTint, isRoof * (0.45 + 0.45 * hNorm));

          float floorBand = smoothstep(0.35, 0.85, sin(vHeight * 115.0) * 0.5 + 0.5);
          float windowGlow = (1.0 - isRoof) * floorBand * smoothstep(0.04, 0.20, vHeight) * 0.055;

          vec3 moonDir = normalize(vec3(-0.62, 0.58, -0.52));
          vec3 rimDir  = normalize(vec3(0.68, 0.32, 0.65));
          float moonDiff = max(dot(N, moonDir), 0.0);
          float rimDiff  = max(dot(N, rimDir), 0.0);
          float fresnel  = pow(1.0 - max(dot(N, V), 0.0), 3.0);

          float streetBounce = exp(-vHeight * 9.5) * (1.0 - isRoof) * 0.11;

          vec3 lit =
            albedo * (0.42 + 0.88 * moonDiff) +
            vec3(0.08, 0.42, 0.58) * rimDiff * 0.16 +
            vec3(0.18, 0.34, 0.56) * fresnel * isRoof * 0.26 +
            vec3(0.96, 0.72, 0.26) * (streetBounce + windowGlow);

          lit = min(lit, vec3(0.82));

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
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vInstanceCol;
        void main() {
          vUv = uv;
          #ifdef USE_INSTANCING_COLOR
            vInstanceCol = instanceColor;
          #else
            vInstanceCol = vec3(0.133, 0.827, 0.933);
          #endif
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uLodOpacity;
        varying vec2 vUv;
        varying vec3 vInstanceCol;
        void main() {
          float fade = pow(1.0 - vUv.y, 1.4) * smoothstep(0.0, 0.08, vUv.y);
          float pulse = 0.88 + 0.12 * sin(uTime * 2.8 - vUv.y * 6.0);
          gl_FragColor = vec4(vInstanceCol * 1.4, fade * pulse * 0.65 * uLodOpacity);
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
      blending: THREE.AdditiveBlending,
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
            vInstanceCol = vec3(0.133, 0.827, 0.933);
          #endif
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uLodOpacity;
        varying vec2 vUv;
        varying float vPhase;
        varying vec3 vInstanceCol;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float inner = smoothstep(0.26, 0.19, abs(r - 0.24)) * 0.55;
          float waveT = fract(uTime * 0.48 + vPhase);
          float pulseR = mix(0.22, 0.96, waveT);
          float wave = smoothstep(0.09, 0.0, abs(r - pulseR)) * (1.0 - waveT) * 0.9;
          gl_FragColor = vec4(vInstanceCol * 1.45, clamp(inner + wave, 0.0, 1.0) * 0.82 * uLodOpacity);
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

  public getCloseLod(): number {
    return this.closeLod;
  }

  public getProjectedSectors(
    camera: THREE.Camera,
    width: number,
    height: number,
  ): ProjectedSectorLabel[] {
    // True OSM Sector 1–6 labels shine in Macro Zoom (dist > 8) and fade completely out in Street Close Zoom
    const labelOpacity = Math.max(0, 1.0 - this.closeLod * 1.25);
    const result: ProjectedSectorLabel[] = [];
    if (labelOpacity <= 0.01) return result;

    for (const s of this.sectorAnchors) {
      this.tmpVec.copy(s.pos);
      this.tmpVec.project(camera);
      if (this.tmpVec.z > 1) continue;
      const sx = (this.tmpVec.x * 0.5 + 0.5) * width;
      const sy = (-this.tmpVec.y * 0.5 + 0.5) * height;
      if (sx < 40 || sx > width - 40 || sy < 64 || sy > height - 86) continue;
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

    this.materials.riverMat.emissiveIntensity = 1.48 + 0.24 * Math.sin(elapsedSec * 1.5);
    this.materials.majorRoadsMat.emissiveIntensity = 1.2 + 0.1 * Math.sin(elapsedSec * 0.9);
    // Keep OSM Sector 1–6 borders crisp in macro view and subtle in close street view
    this.materials.sectorBordersMat.opacity = 0.78 - this.closeLod * 0.42;

    const showMinor = this.closeLod > 0.01;
    this.materials.minorRoadsMat.opacity = this.closeLod * 0.84;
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

    for (let i = 0; i < this.zoneRecords.length; i++) {
      const { position, zone } = this.zoneRecords[i];
      const isHovered = i === this.hoveredZoneIndex;
      const isSelected = i === this.selectedZoneIndex;
      const isS6 = zone.sector === 'Sector 6';
      const emphasis = (isSelected ? 1.38 : isHovered ? 1.26 : 1.0) * lodScale;
      const bob = Math.sin(elapsedSec * 2.4 + i * 1.1) * 0.018;

      this.dummy.position.set(position.x, position.y + 0.16 + bob, position.z);
      this.dummy.rotation.set(0, elapsedSec * 0.9 + i, 0);
      this.dummy.scale.setScalar(emphasis);
      this.dummy.updateMatrix();
      this.pinCoreMesh.setMatrixAt(i, this.dummy.matrix);

      if (isSelected) {
        this.tmpColor.setRGB(2.4, 1.95, 0.95);
      } else if (isHovered) {
        this.tmpColor.setRGB(1.15, 2.35, 2.55);
      } else if (isS6) {
        this.tmpColor.setRGB(0.65, 2.15, 2.35);
      } else {
        this.tmpColor.setRGB(0.42, 1.9, 2.2);
      }
      this.pinCoreMesh.setColorAt(i, this.tmpColor);

      this.dummy.position.set(position.x, Math.max(0.02, position.y - 0.3), position.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(
        isSelected || isHovered ? 1.3 : 1.0,
        lodScale,
        isSelected || isHovered ? 1.3 : 1.0,
      );
      this.dummy.updateMatrix();
      this.pinPillarMesh.setMatrixAt(i, this.dummy.matrix);
      this.pinPillarMesh.setColorAt(
        i,
        this.tmpColor.setHex(isSelected ? 0xf5b742 : 0x22d3ee),
      );

      this.dummy.position.set(position.x, 0.028, position.z);
      this.dummy.scale.setScalar(emphasis);
      this.dummy.updateMatrix();
      this.pinRingMesh.setMatrixAt(i, this.dummy.matrix);
      this.pinRingMesh.setColorAt(
        i,
        this.tmpColor.setHex(isSelected ? 0xf5b742 : 0x22d3ee),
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
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
