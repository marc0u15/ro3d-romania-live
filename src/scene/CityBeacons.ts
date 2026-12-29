import * as THREE from 'three';
import type { RomanianCity } from '../data/types';
import { latLonToScene } from '../data/projection';
import type { MapLayer } from './MapLayer';
import { computeCityNightGlow, type SolarState } from './SolarLight';
import { hasVerifiedLive247Stream } from '../data/cameras';

export interface CityBeaconRecord {
  index: number;
  city: RomanianCity;
  position: THREE.Vector3;
}

// Warm Editorial 3-Phase Pin / Lantern Palette
const PIN_DAY_TERRACOTTA = new THREE.Color(0xd97757);
const PIN_DAY_HERO = new THREE.Color(0xb85234);
const PIN_DUSK_CHAMPAGNE = new THREE.Color(0xe6b87a);
const PIN_NIGHT_LANTERN = new THREE.Color(0xf2b35a);
const PIN_SELECTED_WARM = new THREE.Color(0xffdfa0);

export class CityBeacons implements MapLayer {
  public readonly group = new THREE.Group();
  public readonly records: CityBeaconRecord[] = [];
  public readonly hitMesh: THREE.InstancedMesh;

  private readonly coreMesh: THREE.InstancedMesh;
  private readonly pillarMesh: THREE.InstancedMesh;
  private readonly ringMesh: THREE.InstancedMesh;

  private readonly ringUniforms: {
    uTime: { value: number };
    uDayFactor: { value: number };
    uReducedMotion: { value: number };
  };
  private readonly pillarUniforms: {
    uTime: { value: number };
    uDayFactor: { value: number };
    uReducedMotion: { value: number };
  };
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private readonly cityNightGlow: Float32Array;
  private centerDayFactor = 0;
  private live247Only = false;
  private reducedMotion = false;
  private hoveredIndex = -1;
  private selectedIndex = -1;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(cities: readonly RomanianCity[], terrainMesh: THREE.Mesh) {
    this.group.name = 'RomanianCityBeacons';

    const count = cities.length;
    this.cityNightGlow = new Float32Array(count).fill(1.0);
    terrainMesh.updateWorldMatrix(true, false);

    const raycaster = new THREE.Raycaster();
    const downDir = new THREE.Vector3(0, -1, 0);
    const origin = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      const city = cities[i];
      const projected = latLonToScene(city.coords.lat, city.coords.lon, city.elevationM);
      origin.set(projected.x, 4.5, projected.z);
      raycaster.set(origin, downDir);

      const hits = raycaster.intersectObject(terrainMesh, false);
      const groundY = hits.length > 0 ? hits[0].point.y : projected.y;

      this.records.push({
        index: i,
        city,
        position: new THREE.Vector3(projected.x, groundY, projected.z),
      });
    }

    const coreGeom = new THREE.SphereGeometry(0.046, 16, 16);
    const coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffffff),
      toneMapped: false,
    });
    this.coreMesh = new THREE.InstancedMesh(coreGeom, coreMat, count);
    this.coreMesh.name = 'CityBeaconCores';
    this.group.add(this.coreMesh);
    this.disposables.push(coreGeom, coreMat);

    // Subtle vertical light stem (NormalBlending so terracotta stays crisp on alabaster AND glows softly at night)
    const pillarGeom = new THREE.CylinderGeometry(0.005, 0.024, 0.34, 10, 1, true);
    pillarGeom.translate(0, 0.17, 0);
    this.pillarUniforms = { uTime: { value: 0 }, uDayFactor: { value: 0 }, uReducedMotion: { value: 0 } };
    const pillarMat = new THREE.ShaderMaterial({
      uniforms: this.pillarUniforms,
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
            vInstanceCol = vec3(0.95, 0.70, 0.35);
          #endif
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uDayFactor;
        uniform float uReducedMotion;
        varying vec2 vUv;
        varying vec3 vInstanceCol;
        void main() {
          float vertical = pow(1.0 - vUv.y, 1.85) * smoothstep(0.0, 0.08, vUv.y);
          float shimmer = mix(0.90 + 0.10 * sin(uTime * 2.0 - vUv.y * 4.5), 0.96, uReducedMotion);
          float gain = mix(1.32, 0.95, uDayFactor);
          float alphaScale = mix(0.58, 0.42, uDayFactor);
          gl_FragColor = vec4(vInstanceCol * gain, vertical * shimmer * alphaScale);
        }
      `,
    });
    this.pillarMesh = new THREE.InstancedMesh(pillarGeom, pillarMat, count);
    this.pillarMesh.name = 'CityBeaconPillars';
    this.group.add(this.pillarMesh);
    this.disposables.push(pillarGeom, pillarMat);

    const ringGeom = new THREE.PlaneGeometry(0.44, 0.44, 1, 1);
    ringGeom.rotateX(-Math.PI / 2);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      phases[i] = i * 0.61;
    }
    ringGeom.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));

    this.ringUniforms = { uTime: { value: 0 }, uDayFactor: { value: 0 }, uReducedMotion: { value: 0 } };
    const ringMat = new THREE.ShaderMaterial({
      uniforms: this.ringUniforms,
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
            vInstanceCol = vec3(0.95, 0.70, 0.35);
          #endif
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uDayFactor;
        uniform float uReducedMotion;
        varying vec2 vUv;
        varying float vPhase;
        varying vec3 vInstanceCol;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;

          float baseRing = smoothstep(0.30, 0.22, abs(r - 0.28)) * mix(0.46, 0.62, uDayFactor);
          float coreGlow = exp(-r * r * 14.0) * mix(0.56, 0.24, uDayFactor);

          float waveT = fract(uTime * 0.38 + vPhase);
          float pulseR = mix(0.22, 0.96, waveT);
          float pulseRing = smoothstep(0.09, 0.0, abs(r - pulseR)) * (1.0 - waveT) * mix(0.76, 0.52, uDayFactor) * (1.0 - uReducedMotion);

          float alpha = clamp(baseRing + coreGlow + pulseRing, 0.0, 1.0);
          float gain = mix(1.30, 0.96, uDayFactor);
          gl_FragColor = vec4(vInstanceCol * gain, alpha * mix(0.78, 0.68, uDayFactor));
        }
      `,
    });
    this.ringMesh = new THREE.InstancedMesh(ringGeom, ringMat, count);
    this.ringMesh.name = 'CityBeaconRings';
    this.group.add(this.ringMesh);
    this.disposables.push(ringGeom, ringMat);

    const hitGeom = new THREE.SphereGeometry(0.19, 10, 10);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    this.hitMesh = new THREE.InstancedMesh(hitGeom, hitMat, count);
    this.hitMesh.name = 'CityBeaconHitTargets';
    this.group.add(this.hitMesh);
    this.disposables.push(hitGeom, hitMat);

    this.applyInstanceTransforms(0);
  }

  /**
   * Updates each city's independent night glow factor from THAT city's own local
   * solar elevation so eastern cities (Danube Delta / Constanța) ignite before Banat.
   */
  public setSolarState(solar: SolarState): void {
    const t = Math.min(Math.max((solar.centerSunElevDeg - 0.5) / 8.0, 0), 1);
    this.centerDayFactor = t * t * (3 - 2 * t);
    this.ringUniforms.uDayFactor.value = this.centerDayFactor;
    this.pillarUniforms.uDayFactor.value = this.centerDayFactor;

    for (let i = 0; i < this.records.length; i++) {
      const { coords } = this.records[i].city;
      this.cityNightGlow[i] = computeCityNightGlow(coords.lat, coords.lon, solar);
    }
  }

  public getCityNightGlow(cityId: string): number {
    const rec = this.getRecordById(cityId);
    return rec ? this.cityNightGlow[rec.index] : 1.0;
  }

  public getRecordById(cityId: string): CityBeaconRecord | undefined {
    return this.records.find((r) => r.city.id === cityId);
  }

  public setHovered(index: number): void {
    this.hoveredIndex = index;
  }

  public setSelected(index: number): void {
    this.selectedIndex = index;
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public setLive247Only(enabled: boolean): void {
    this.live247Only = enabled;
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    const val = enabled ? 1.0 : 0.0;
    this.ringUniforms.uReducedMotion.value = val;
    this.pillarUniforms.uReducedMotion.value = val;
  }

  public update(_dt: number, elapsedSec: number): void {
    this.ringUniforms.uTime.value = elapsedSec;
    this.pillarUniforms.uTime.value = elapsedSec;
    this.applyInstanceTransforms(elapsedSec);
  }

  private applyInstanceTransforms(elapsedSec: number): void {
    for (let i = 0; i < this.records.length; i++) {
      const { city, position } = this.records[i];
      const isHovered = i === this.hoveredIndex;
      const isSelected = i === this.selectedIndex;
      const nightGlow = this.cityNightGlow[i];
      const hasLive247 = hasVerifiedLive247Stream(city.id);
      const isDimmedByFilter = this.live247Only && !hasLive247;

      const heroBoost = this.live247Only
        ? hasLive247
          ? 1.22
          : 0.42
        : city.has3DCity
          ? 1.38
          : city.featured
            ? 1.08
            : 0.88;
      const solarScale = 0.86 + 0.18 * nightGlow;
      const emphasis = (isSelected ? 1.46 : isHovered ? 1.34 : 1.0) * heroBoost * solarScale;

      const bob = isDimmedByFilter || this.reducedMotion ? 0 : Math.sin(elapsedSec * 1.9 + i * 0.85) * 0.008;

      // Core orb: crisp matte terracotta pin in Daylight Ceramic -> warm lantern-amber HDR glow at Midnight
      this.dummy.position.set(position.x, position.y + (isDimmedByFilter ? 0.032 : 0.056) + bob, position.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(emphasis);
      this.dummy.updateMatrix();
      this.coreMesh.setMatrixAt(i, this.dummy.matrix);

      if (isDimmedByFilter) {
        this.tmpColor.setHex(this.centerDayFactor > 0.5 ? 0xaba294 : 0x3b404d);
      } else if (isSelected) {
        if (nightGlow < 0.35) {
          this.tmpColor.setHex(0xb84828);
        } else {
          this.tmpColor.setRGB(2.25, 1.72, 0.92);
        }
      } else if (isHovered) {
        if (nightGlow < 0.35) {
          this.tmpColor.setHex(0xc85838);
        } else {
          this.tmpColor.setRGB(2.1, 1.56, 0.82);
        }
      } else {
        // Per-city smooth editorial color: Terracotta (day) -> Champagne (dusk) -> Lantern Amber (night)
        const baseDay = city.has3DCity || (this.live247Only && hasLive247) ? PIN_DAY_HERO : PIN_DAY_TERRACOTTA;
        const duskMix = Math.min(1, nightGlow * 2.0);
        const nightMix = Math.max(0, (nightGlow - 0.45) / 0.55);
        this.tmpColor
          .copy(baseDay)
          .lerp(PIN_DUSK_CHAMPAGNE, duskMix)
          .lerp(PIN_NIGHT_LANTERN, nightMix);
        // Multiply into HDR only when THIS city is in dusk/night so bloom triggers softly east-to-west
        const hdrGain = THREE.MathUtils.lerp(0.96, city.has3DCity ? 2.05 : 1.76, nightGlow);
        this.tmpColor.multiplyScalar(hdrGain);
      }
      this.coreMesh.setColorAt(i, this.tmpColor);

      // Vertical stem rises gently as dusk falls over THIS city (hidden when filtered out)
      const pillarGain = isDimmedByFilter ? 0 : isSelected || isHovered ? 1.0 : 0.28 + 0.72 * nightGlow;
      this.dummy.position.set(position.x, position.y + 0.01, position.z);
      this.dummy.scale.set(
        isDimmedByFilter ? 0 : (isSelected || isHovered ? 1.25 : 1.0) * (city.has3DCity ? 1.24 : 1.0),
        (isSelected ? 1.48 : isHovered ? 1.3 : 1.0) * heroBoost * pillarGain,
        isDimmedByFilter ? 0 : (isSelected || isHovered ? 1.25 : 1.0) * (city.has3DCity ? 1.24 : 1.0),
      );
      this.dummy.updateMatrix();
      this.pillarMesh.setMatrixAt(i, this.dummy.matrix);

      this.tmpColor
        .copy(city.has3DCity ? PIN_DAY_HERO : PIN_DAY_TERRACOTTA)
        .lerp(PIN_NIGHT_LANTERN, nightGlow);
      if (isSelected || isHovered) {
        this.tmpColor.lerp(PIN_SELECTED_WARM, 0.35 * nightGlow);
      }
      this.pillarMesh.setColorAt(i, this.tmpColor);

      // Pulsing ground ring: crisp terracotta halo in daylight -> cozy amber lantern ring at night
      const ringScale = isDimmedByFilter
        ? 0
        : (isSelected ? 1.42 : isHovered ? 1.26 : 0.64 + 0.38 * nightGlow) *
          (city.has3DCity || (this.live247Only && hasLive247) ? 1.32 : 0.94);
      this.dummy.position.set(position.x, position.y + 0.015, position.z);
      this.dummy.scale.setScalar(ringScale);
      this.dummy.updateMatrix();
      this.ringMesh.setMatrixAt(i, this.dummy.matrix);

      this.tmpColor
        .copy(city.has3DCity ? PIN_DAY_HERO : PIN_DAY_TERRACOTTA)
        .lerp(city.has3DCity ? PIN_DUSK_CHAMPAGNE : PIN_NIGHT_LANTERN, nightGlow);
      if (isSelected) {
        this.tmpColor.lerp(PIN_SELECTED_WARM, 0.45 * nightGlow);
      }
      this.ringMesh.setColorAt(i, this.tmpColor);

      // Hit sphere remains full size for active cities (and 0 for dimmed cities when Live 24/7 Only is active)
      this.dummy.position.set(position.x, position.y + 0.12, position.z);
      this.dummy.scale.setScalar(isDimmedByFilter ? 0 : city.has3DCity ? 1.35 : 1.0);
      this.dummy.updateMatrix();
      this.hitMesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.coreMesh.instanceMatrix.needsUpdate = true;
    this.pillarMesh.instanceMatrix.needsUpdate = true;
    this.ringMesh.instanceMatrix.needsUpdate = true;
    this.hitMesh.instanceMatrix.needsUpdate = true;

    if (this.coreMesh.instanceColor) this.coreMesh.instanceColor.needsUpdate = true;
    if (this.pillarMesh.instanceColor) this.pillarMesh.instanceColor.needsUpdate = true;
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
