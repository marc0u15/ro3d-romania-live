import * as THREE from 'three';
import type { CityBeaconRecord } from './CityBeacons';
import type { MapLayer } from './MapLayer';
import type { CityWeather } from '../services/weather';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Modular LIVE-only 3D Weather FX overlay above Romanian cities.
 * Implements `MapLayer` using 3 lightweight GPU Points draw calls (Snow, Rain, Mist).
 * Smoothly fades out whenever the Solar Time Slider leaves LIVE mode or user toggles off.
 */
export class WeatherFX implements MapLayer {
  public readonly group = new THREE.Group();

  private readonly records: readonly CityBeaconRecord[];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private snowPoints: THREE.Points | null = null;
  private rainPoints: THREE.Points | null = null;
  private mistPoints: THREE.Points | null = null;

  private readonly uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uOpacity: { value: 0 },
  };

  private countryVisible = true;
  private isLiveMode = true;
  private userEnabled = true;
  private currentOpacity = 0;

  constructor(records: readonly CityBeaconRecord[], pixelRatio: number) {
    this.records = records;
    this.group.name = 'WeatherFXLayer';
    this.uniforms.uPixelRatio.value = pixelRatio;
  }

  public setPixelRatio(pixelRatio: number): void {
    this.uniforms.uPixelRatio.value = pixelRatio;
  }

  public setVisible(visible: boolean): void {
    this.countryVisible = visible;
    if (!visible) {
      this.currentOpacity = 0;
      this.uniforms.uOpacity.value = 0;
      this.group.visible = false;
    }
  }

  public setLiveMode(isLive: boolean): void {
    this.isLiveMode = isLive;
  }

  public setUserEnabled(enabled: boolean): void {
    this.userEnabled = enabled;
  }

  public isUserEnabled(): boolean {
    return this.userEnabled;
  }

  public applyWeather(weatherMap: ReadonlyMap<string, CityWeather>): void {
    this.clearParticles();

    const snowAnchors: CityBeaconRecord[] = [];
    const rainAnchors: CityBeaconRecord[] = [];
    const mistAnchors: CityBeaconRecord[] = [];

    for (const rec of this.records) {
      const w = weatherMap.get(rec.city.id);
      if (!w) continue;
      if (w.category === 'snow') {
        snowAnchors.push(rec);
      } else if (w.category === 'rain') {
        rainAnchors.push(rec);
      } else if (w.category === 'cloudy' || w.category === 'fog') {
        mistAnchors.push(rec);
      }
      // 'clear' intentionally gets 0 particles so the golden beacon glows unobstructed
    }

    if (snowAnchors.length > 0) {
      this.snowPoints = this.createSnowSystem(snowAnchors);
      this.group.add(this.snowPoints);
    }
    if (rainAnchors.length > 0) {
      this.rainPoints = this.createRainSystem(rainAnchors);
      this.group.add(this.rainPoints);
    }
    if (mistAnchors.length > 0) {
      this.mistPoints = this.createMistSystem(mistAnchors);
      this.group.add(this.mistPoints);
    }
  }

  private createSnowSystem(anchors: CityBeaconRecord[]): THREE.Points {
    const perCity = 26;
    const total = anchors.length * perCity;
    const rand = seededRand(7101);

    const origins = new Float32Array(total * 3);
    const offsets = new Float32Array(total * 3);
    const phases = new Float32Array(total);
    const sizes = new Float32Array(total);

    let idx = 0;
    for (const rec of anchors) {
      for (let i = 0; i < perCity; i++) {
        origins[idx * 3] = rec.position.x;
        origins[idx * 3 + 1] = rec.position.y + 0.08;
        origins[idx * 3 + 2] = rec.position.z;

        const ang = rand() * Math.PI * 2;
        const rad = 0.04 + Math.sqrt(rand()) * 0.24;
        offsets[idx * 3] = Math.cos(ang) * rad;
        offsets[idx * 3 + 1] = rand() * 0.62;
        offsets[idx * 3 + 2] = Math.sin(ang) * rad;

        phases[idx] = rand() * Math.PI * 2;
        sizes[idx] = 2.6 + rand() * 2.4;
        idx++;
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(origins, 3));
    geom.setAttribute('aOffset', new THREE.BufferAttribute(offsets, 3));
    geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute float aPhase;
        attribute float aSize;

        uniform float uTime;
        uniform float uPixelRatio;

        varying float vLifeAlpha;

        void main() {
          float fallT = fract(aOffset.y / 0.62 - uTime * 0.24 + aPhase * 0.15);
          float yPos = fallT * 0.62;
          float swayX = sin(uTime * 1.4 + aPhase) * 0.045;
          float swayZ = cos(uTime * 1.15 + aPhase * 1.3) * 0.045;

          vec3 worldPos = position + vec3(aOffset.x + swayX, yPos, aOffset.z + swayZ);
          vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);

          vLifeAlpha = smoothstep(0.0, 0.14, fallT) * smoothstep(1.0, 0.78, fallT);
          gl_PointSize = aSize * uPixelRatio * (14.5 / max(-mvPos.z, 1.0));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying float vLifeAlpha;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv);
          if (d > 0.5) discard;
          float soft = pow(smoothstep(0.5, 0.05, d), 1.6);
          vec3 snowCol = mix(vec3(0.45, 0.88, 0.98), vec3(0.92, 0.97, 1.0), soft);
          gl_FragColor = vec4(snowCol, soft * vLifeAlpha * uOpacity * 0.82);
        }
      `,
    });

    this.disposables.push(geom, mat);
    const pts = new THREE.Points(geom, mat);
    pts.name = 'WeatherFX_Snow';
    pts.frustumCulled = false;
    return pts;
  }

  private createRainSystem(anchors: CityBeaconRecord[]): THREE.Points {
    const perCity = 30;
    const total = anchors.length * perCity;
    const rand = seededRand(6102);

    const origins = new Float32Array(total * 3);
    const offsets = new Float32Array(total * 3);
    const phases = new Float32Array(total);
    const sizes = new Float32Array(total);

    let idx = 0;
    for (const rec of anchors) {
      for (let i = 0; i < perCity; i++) {
        origins[idx * 3] = rec.position.x;
        origins[idx * 3 + 1] = rec.position.y + 0.06;
        origins[idx * 3 + 2] = rec.position.z;

        const ang = rand() * Math.PI * 2;
        const rad = 0.03 + Math.sqrt(rand()) * 0.23;
        offsets[idx * 3] = Math.cos(ang) * rad;
        offsets[idx * 3 + 1] = rand() * 0.68;
        offsets[idx * 3 + 2] = Math.sin(ang) * rad;

        phases[idx] = rand();
        sizes[idx] = 6.5 + rand() * 3.5;
        idx++;
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(origins, 3));
    geom.setAttribute('aOffset', new THREE.BufferAttribute(offsets, 3));
    geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute float aPhase;
        attribute float aSize;

        uniform float uTime;
        uniform float uPixelRatio;

        varying float vLifeAlpha;

        void main() {
          float fallT = fract(aOffset.y / 0.68 - uTime * 1.35 + aPhase);
          float yPos = fallT * 0.68;
          // Slight wind slant
          float slantX = (1.0 - fallT) * 0.09;

          vec3 worldPos = position + vec3(aOffset.x + slantX, yPos, aOffset.z);
          vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);

          vLifeAlpha = smoothstep(0.0, 0.12, fallT) * smoothstep(1.0, 0.82, fallT);
          gl_PointSize = aSize * uPixelRatio * (14.5 / max(-mvPos.z, 1.0));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying float vLifeAlpha;

        void main() {
          // Angled slim vertical rain streak inside point quad
          vec2 uv = gl_PointCoord - vec2(0.5);
          float tiltX = uv.x + uv.y * 0.22;
          float streak = smoothstep(0.11, 0.015, abs(tiltX)) * smoothstep(0.5, 0.12, abs(uv.y));
          if (streak < 0.01) discard;
          vec3 rainCol = vec3(0.28, 0.78, 0.98);
          gl_FragColor = vec4(rainCol, streak * vLifeAlpha * uOpacity * 0.72);
        }
      `,
    });

    this.disposables.push(geom, mat);
    const pts = new THREE.Points(geom, mat);
    pts.name = 'WeatherFX_Rain';
    pts.frustumCulled = false;
    return pts;
  }

  private createMistSystem(anchors: CityBeaconRecord[]): THREE.Points {
    const perCity = 10;
    const total = anchors.length * perCity;
    const rand = seededRand(4503);

    const origins = new Float32Array(total * 3);
    const offsets = new Float32Array(total * 3);
    const phases = new Float32Array(total);
    const sizes = new Float32Array(total);

    let idx = 0;
    for (const rec of anchors) {
      for (let i = 0; i < perCity; i++) {
        origins[idx * 3] = rec.position.x;
        origins[idx * 3 + 1] = rec.position.y + 0.22;
        origins[idx * 3 + 2] = rec.position.z;

        const ang = rand() * Math.PI * 2;
        const rad = 0.03 + Math.sqrt(rand()) * 0.21;
        offsets[idx * 3] = Math.cos(ang) * rad;
        offsets[idx * 3 + 1] = rand() * 0.18;
        offsets[idx * 3 + 2] = Math.sin(ang) * rad;

        phases[idx] = rand() * Math.PI * 2;
        sizes[idx] = 15.0 + rand() * 11.0;
        idx++;
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(origins, 3));
    geom.setAttribute('aOffset', new THREE.BufferAttribute(offsets, 3));
    geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute float aPhase;
        attribute float aSize;

        uniform float uTime;
        uniform float uPixelRatio;

        varying float vPulse;

        void main() {
          float driftX = sin(uTime * 0.35 + aPhase) * 0.06;
          float driftZ = cos(uTime * 0.28 + aPhase * 1.4) * 0.05;
          vec3 worldPos = position + vec3(aOffset.x + driftX, aOffset.y, aOffset.z + driftZ);
          vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);

          vPulse = 0.72 + 0.28 * sin(uTime * 0.55 + aPhase);
          gl_PointSize = aSize * uPixelRatio * (14.0 / max(-mvPos.z, 1.0));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying float vPulse;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv);
          if (d > 0.5) discard;
          float wisp = exp(-d * d * 10.5) * smoothstep(0.5, 0.15, d);
          vec3 mistCol = vec3(0.54, 0.68, 0.82);
          gl_FragColor = vec4(mistCol, wisp * vPulse * uOpacity * 0.24);
        }
      `,
    });

    this.disposables.push(geom, mat);
    const pts = new THREE.Points(geom, mat);
    pts.name = 'WeatherFX_Mist';
    pts.frustumCulled = false;
    return pts;
  }

  public update(dt: number, elapsedSec: number): void {
    this.uniforms.uTime.value = elapsedSec;

    // Strict Mode Rule: Weather FX appear ONLY in LIVE mode (when userEnabled & country visible)
    const target = this.countryVisible && this.isLiveMode && this.userEnabled ? 1.0 : 0.0;
    const step = Math.min(1, Math.max(0.05, dt * 5.0));
    this.currentOpacity += (target - this.currentOpacity) * step;

    if (Math.abs(target - this.currentOpacity) < 0.004) {
      this.currentOpacity = target;
    }

    this.uniforms.uOpacity.value = this.currentOpacity;
    this.group.visible = this.currentOpacity > 0.005;
  }

  private clearParticles(): void {
    for (const child of [this.snowPoints, this.rainPoints, this.mistPoints]) {
      if (child && child.parent === this.group) {
        this.group.remove(child);
      }
    }
    this.snowPoints = null;
    this.rainPoints = null;
    this.mistPoints = null;

    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }

  public dispose(): void {
    this.clearParticles();
  }
}
