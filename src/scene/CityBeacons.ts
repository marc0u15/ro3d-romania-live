import * as THREE from 'three';
import type { RomanianCity } from '../data/types';
import { latLonToScene } from '../data/projection';
import type { MapLayer } from './MapLayer';
import { computeCityNightGlow, type SolarState } from './SolarLight';

export interface CityBeaconRecord {
  index: number;
  city: RomanianCity;
  position: THREE.Vector3;
}

export class CityBeacons implements MapLayer {
  public readonly group = new THREE.Group();
  public readonly records: CityBeaconRecord[] = [];
  public readonly hitMesh: THREE.InstancedMesh;

  private readonly coreMesh: THREE.InstancedMesh;
  private readonly pillarMesh: THREE.InstancedMesh;
  private readonly ringMesh: THREE.InstancedMesh;

  private readonly ringUniforms: { uTime: { value: number } };
  private readonly pillarUniforms: { uTime: { value: number } };
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private readonly cityNightGlow: Float32Array;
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

    const coreGeom = new THREE.SphereGeometry(0.044, 14, 14);
    const coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffffff),
      toneMapped: false,
    });
    this.coreMesh = new THREE.InstancedMesh(coreGeom, coreMat, count);
    this.coreMesh.name = 'CityBeaconCores';
    this.group.add(this.coreMesh);
    this.disposables.push(coreGeom, coreMat);

    const pillarGeom = new THREE.CylinderGeometry(0.006, 0.028, 0.35, 10, 1, true);
    pillarGeom.translate(0, 0.175, 0);
    this.pillarUniforms = { uTime: { value: 0 } };
    const pillarMat = new THREE.ShaderMaterial({
      uniforms: this.pillarUniforms,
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
            vInstanceCol = vec3(0.961, 0.718, 0.259);
          #endif
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vInstanceCol;
        void main() {
          float vertical = pow(1.0 - vUv.y, 1.85) * smoothstep(0.0, 0.08, vUv.y);
          float shimmer = 0.88 + 0.12 * sin(uTime * 2.2 - vUv.y * 5.0);
          gl_FragColor = vec4(vInstanceCol * 1.4, vertical * shimmer * 0.56);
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

    this.ringUniforms = { uTime: { value: 0 } };
    const ringMat = new THREE.ShaderMaterial({
      uniforms: this.ringUniforms,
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
            vInstanceCol = vec3(0.961, 0.718, 0.259);
          #endif
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        varying float vPhase;
        varying vec3 vInstanceCol;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;

          float baseRing = smoothstep(0.32, 0.24, abs(r - 0.26)) * 0.42;
          float coreGlow = exp(-r * r * 14.0) * 0.52;

          float waveT = fract(uTime * 0.40 + vPhase);
          float pulseR = mix(0.20, 0.96, waveT);
          float pulseRing = smoothstep(0.09, 0.0, abs(r - pulseR)) * (1.0 - waveT) * 0.80;

          float alpha = clamp(baseRing + coreGlow + pulseRing, 0.0, 1.0);
          gl_FragColor = vec4(vInstanceCol * 1.38, alpha * 0.72);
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

      const heroBoost = city.has3DCity ? 1.38 : city.featured ? 1.08 : 0.86;
      const solarScale = 0.72 + 0.34 * nightGlow;
      const emphasis = (isSelected ? 1.48 : isHovered ? 1.35 : 1.0) * heroBoost * solarScale;

      const bob = Math.sin(elapsedSec * 2.1 + i * 0.85) * 0.01;

      // Core orb: crisp non-blooming daytime pin -> HDR blooming amber-gold night beacon
      this.dummy.position.set(position.x, position.y + 0.056 + bob, position.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(emphasis);
      this.dummy.updateMatrix();
      this.coreMesh.setMatrixAt(i, this.dummy.matrix);

      if (isSelected) {
        this.tmpColor.setRGB(2.6, 2.08, 1.05);
      } else if (isHovered) {
        this.tmpColor.setRGB(2.45, 1.92, 0.9);
      } else {
        const gain = THREE.MathUtils.lerp(0.68, city.has3DCity ? 2.28 : 1.88, nightGlow);
        this.tmpColor.setRGB(gain, gain * 0.72, gain * 0.24);
      }
      this.coreMesh.setColorAt(i, this.tmpColor);

      // Vertical pillar rises cleanly as dusk falls over THIS city
      const pillarGain = isSelected || isHovered ? 1.0 : 0.22 + 0.78 * nightGlow;
      this.dummy.position.set(position.x, position.y + 0.01, position.z);
      this.dummy.scale.set(
        (isSelected || isHovered ? 1.3 : 1.0) * (city.has3DCity ? 1.28 : 1.0),
        (isSelected ? 1.55 : isHovered ? 1.35 : 1.0) * heroBoost * pillarGain,
        (isSelected || isHovered ? 1.3 : 1.0) * (city.has3DCity ? 1.28 : 1.0),
      );
      this.dummy.updateMatrix();
      this.pillarMesh.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor
        .setHex(isSelected || isHovered ? 0xffd578 : city.has3DCity ? 0xffca58 : 0xf5b742)
        .multiplyScalar(isSelected || isHovered ? 1.0 : 0.35 + 0.65 * nightGlow);
      this.pillarMesh.setColorAt(i, this.tmpColor);

      // Pulsing ground ring intensifies at night
      const ringScale =
        (isSelected ? 1.45 : isHovered ? 1.28 : 0.55 + 0.45 * nightGlow) *
        (city.has3DCity ? 1.42 : 0.95);
      this.dummy.position.set(position.x, position.y + 0.015, position.z);
      this.dummy.scale.setScalar(ringScale);
      this.dummy.updateMatrix();
      this.ringMesh.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor
        .setHex(city.has3DCity && !isSelected ? 0x22d3ee : isSelected ? 0xffe094 : 0xf5b742)
        .multiplyScalar(isSelected || isHovered ? 1.0 : 0.28 + 0.72 * nightGlow);
      this.ringMesh.setColorAt(i, this.tmpColor);

      // Hit sphere remains full size day and night for effortless picking
      this.dummy.position.set(position.x, position.y + 0.12, position.z);
      this.dummy.scale.setScalar(city.has3DCity ? 1.35 : 1.0);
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
