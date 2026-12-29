import * as THREE from 'three';
import { latLonToScene } from '../data/projection';
import type { MapLayer } from './MapLayer';
import type { SolarState } from './SolarLight';
import type { SeismicEvent } from '../services/seismic';

export interface SeismicRecord {
  index: number;
  event: SeismicEvent;
  position: THREE.Vector3;
}

/**
 * Modular toggleable 3D Vrancea / Romania Seismic Layer (EMSC SeismicPortal).
 * Implements `MapLayer` (`setVisible`, `update`, `dispose`).
 * OFF by default so the map remains serene and uncluttered until the user toggles it ON.
 */
export class SeismicLayer implements MapLayer {
  public readonly group = new THREE.Group();
  public readonly records: SeismicRecord[] = [];
  public hitMesh: THREE.InstancedMesh | null = null;

  private readonly terrainMesh: THREE.Mesh;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private coreMesh: THREE.InstancedMesh | null = null;
  private ringMesh: THREE.InstancedMesh | null = null;
  private readonly ringUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uDayFactor: { value: 0 },
    uReducedMotion: { value: 0 },
  };
  private coreMat: THREE.MeshBasicMaterial | null = null;

  private countryVisible = true;
  private userEnabled = false;
  private currentOpacity = 0;
  private hoveredIndex = -1;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(terrainMesh: THREE.Mesh) {
    this.terrainMesh = terrainMesh;
    this.group.name = 'SeismicLayer';
    this.group.visible = false;
  }

  public setVisible(visible: boolean): void {
    this.countryVisible = visible;
    if (!visible) {
      this.currentOpacity = 0;
      this.ringUniforms.uOpacity.value = 0;
      this.group.visible = false;
    }
  }

  public setUserEnabled(enabled: boolean): void {
    this.userEnabled = enabled;
  }

  public isUserEnabled(): boolean {
    return this.userEnabled;
  }

  public isInteractive(): boolean {
    return this.countryVisible && this.userEnabled && this.currentOpacity > 0.2 && this.hitMesh !== null;
  }

  public setHovered(index: number): void {
    this.hoveredIndex = index;
  }

  public setSolarState(solar: SolarState): void {
    const t = Math.min(Math.max((solar.centerSunElevDeg - 0.5) / 8.0, 0), 1);
    this.ringUniforms.uDayFactor.value = t * t * (3 - 2 * t);
  }

  public setReducedMotion(enabled: boolean): void {
    this.ringUniforms.uReducedMotion.value = enabled ? 1.0 : 0.0;
  }

  public applyEvents(events: readonly SeismicEvent[]): void {
    this.clearMeshes();
    this.records.length = 0;

    if (events.length === 0) return;

    this.terrainMesh.updateWorldMatrix(true, false);
    const raycaster = new THREE.Raycaster();
    const downDir = new THREE.Vector3(0, -1, 0);
    const origin = new THREE.Vector3();

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const projected = latLonToScene(ev.lat, ev.lon, 0);
      origin.set(projected.x, 4.5, projected.z);
      raycaster.set(origin, downDir);
      const hits = raycaster.intersectObject(this.terrainMesh, false);
      const groundY = hits.length > 0 ? hits[0].point.y : Math.max(0.05, projected.y);

      this.records.push({
        index: i,
        event: ev,
        position: new THREE.Vector3(projected.x, groundY, projected.z),
      });
    }

    const count = this.records.length;

    // 1. Epicenter core dot
    const coreGeom = new THREE.SphereGeometry(0.036, 12, 12);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      toneMapped: false,
    });
    this.coreMat = coreMat;
    this.coreMesh = new THREE.InstancedMesh(coreGeom, coreMat, count);
    this.coreMesh.name = 'SeismicEpicenterCores';
    this.group.add(this.coreMesh);
    this.disposables.push(coreGeom, coreMat);

    // 2. Concentric terracotta/crimson pulsing seismic wave rings
    const ringGeom = new THREE.PlaneGeometry(0.68, 0.68, 1, 1);
    ringGeom.rotateX(-Math.PI / 2);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) phases[i] = i * 0.43;
    ringGeom.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));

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
            vInstanceCol = vec3(0.86, 0.34, 0.28);
          #endif
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        uniform float uDayFactor;
        uniform float uReducedMotion;
        varying vec2 vUv;
        varying float vPhase;
        varying vec3 vInstanceCol;

        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;

          float wave1T = fract(uTime * 0.36 + vPhase);
          float wave2T = fract(uTime * 0.36 + vPhase + 0.5);

          float r1 = mix(0.14, 0.96, wave1T);
          float r2 = mix(0.14, 0.96, wave2T);

          float ring1 = smoothstep(0.08, 0.0, abs(r - r1)) * (1.0 - wave1T);
          float ring2 = smoothstep(0.075, 0.0, abs(r - r2)) * (1.0 - wave2T) * 0.72;
          float staticRing = smoothstep(0.07, 0.0, abs(r - 0.48)) * 0.65 + smoothstep(0.06, 0.0, abs(r - 0.80)) * 0.34;
          float centerDot = smoothstep(0.18, 0.08, r) * 0.42;

          float waves = mix(ring1 + ring2, staticRing, uReducedMotion);
          float alpha = clamp(waves + centerDot, 0.0, 1.0) * uOpacity * mix(0.88, 0.78, uDayFactor);
          float gain = mix(1.34, 0.96, uDayFactor);
          gl_FragColor = vec4(vInstanceCol * gain, alpha);
        }
      `,
    });
    this.ringMesh = new THREE.InstancedMesh(ringGeom, ringMat, count);
    this.ringMesh.name = 'SeismicWaveRings';
    this.group.add(this.ringMesh);
    this.disposables.push(ringGeom, ringMat);

    // 3. Invisible hover hit targets
    const hitGeom = new THREE.SphereGeometry(0.18, 8, 8);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    this.hitMesh = new THREE.InstancedMesh(hitGeom, hitMat, count);
    this.hitMesh.name = 'SeismicHitTargets';
    this.group.add(this.hitMesh);
    this.disposables.push(hitGeom, hitMat);

    this.applyTransforms();
  }

  private applyTransforms(): void {
    if (!this.coreMesh || !this.ringMesh || !this.hitMesh) return;
    const isLight = this.ringUniforms.uDayFactor.value > 0.5;

    for (let i = 0; i < this.records.length; i++) {
      const { event, position } = this.records[i];
      const isHovered = i === this.hoveredIndex;
      const magNorm = Math.max(0, Math.min(1, (event.magnitude - 2.0) / 3.2));
      const ringScale = (0.55 + magNorm * 1.15) * (isHovered ? 1.28 : 1.0);
      const coreScale = (0.85 + magNorm * 0.85) * (isHovered ? 1.45 : 1.0);

      // Terracotta for M2.0–2.9 -> deep crimson for M3.5+
      if (isLight) {
        this.tmpColor.setHex(event.magnitude >= 3.5 ? 0xb5342a : 0xd05842);
      } else {
        this.tmpColor.setHex(event.magnitude >= 3.5 ? 0xe85346 : 0xd97757);
      }

      this.dummy.position.set(position.x, position.y + 0.04, position.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(coreScale);
      this.dummy.updateMatrix();
      this.coreMesh.setMatrixAt(i, this.dummy.matrix);
      this.coreMesh.setColorAt(i, this.tmpColor);

      this.dummy.position.set(position.x, position.y + 0.022, position.z);
      this.dummy.scale.setScalar(ringScale);
      this.dummy.updateMatrix();
      this.ringMesh.setMatrixAt(i, this.dummy.matrix);
      this.ringMesh.setColorAt(i, this.tmpColor);

      this.dummy.position.set(position.x, position.y + 0.08, position.z);
      this.dummy.scale.setScalar(0.9 + magNorm * 0.55);
      this.dummy.updateMatrix();
      this.hitMesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.coreMesh.instanceMatrix.needsUpdate = true;
    this.ringMesh.instanceMatrix.needsUpdate = true;
    this.hitMesh.instanceMatrix.needsUpdate = true;
    if (this.coreMesh.instanceColor) this.coreMesh.instanceColor.needsUpdate = true;
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
  }

  public update(dt: number, elapsedSec: number): void {
    this.ringUniforms.uTime.value = elapsedSec;

    const target = this.countryVisible && this.userEnabled && this.records.length > 0 ? 1.0 : 0.0;
    const step = Math.min(1, Math.max(0.05, dt * 5.0));
    this.currentOpacity += (target - this.currentOpacity) * step;
    if (Math.abs(target - this.currentOpacity) < 0.004) {
      this.currentOpacity = target;
    }

    this.ringUniforms.uOpacity.value = this.currentOpacity;
    if (this.coreMat) this.coreMat.opacity = this.currentOpacity;
    this.group.visible = this.currentOpacity > 0.005;

    if (this.group.visible) {
      this.applyTransforms();
    }
  }

  private clearMeshes(): void {
    for (const m of [this.coreMesh, this.ringMesh, this.hitMesh]) {
      if (m && m.parent === this.group) {
        this.group.remove(m);
      }
    }
    this.coreMesh = null;
    this.ringMesh = null;
    this.hitMesh = null;
    this.coreMat = null;

    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }

  public dispose(): void {
    this.clearMeshes();
    this.records.length = 0;
  }
}
