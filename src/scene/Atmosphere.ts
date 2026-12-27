import * as THREE from 'three';
import type { SolarState } from './SolarLight';

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

// 3-Phase Editorial Lighting Colors
const HEMI_SKY_NIGHT = new THREE.Color(0x9fb8d8);
const HEMI_SKY_DUSK = new THREE.Color(0xdba878);
const HEMI_SKY_DAY = new THREE.Color(0xfffaf2);

const HEMI_GND_NIGHT = new THREE.Color(0x11131a);
const HEMI_GND_DUSK = new THREE.Color(0x241b15);
const HEMI_GND_DAY = new THREE.Color(0xd8cbb8);

const KEY_NIGHT = new THREE.Color(0xcbdcf2);
const KEY_DUSK = new THREE.Color(0xf4b26c);
const KEY_DAY = new THREE.Color(0xfff4e4);

const RIM_NIGHT = new THREE.Color(0x6e9bc2);
const RIM_DUSK = new THREE.Color(0xd97757);
const RIM_DAY = new THREE.Color(0xd8c7b2);

const FILL_NIGHT = new THREE.Color(0xe6b87a);
const FILL_DUSK = new THREE.Color(0xd97757);
const FILL_DAY = new THREE.Color(0xece4d8);

export class Atmosphere {
  public readonly group = new THREE.Group();

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly starUniforms: {
    uTime: { value: number };
    uPixelRatio: { value: number };
    uStarVisibility: { value: number };
  };
  private readonly horizonUniforms: {
    uTime: { value: number };
    uDuskFactor: { value: number };
    uDayFactor: { value: number };
  };
  private readonly starPoints: THREE.Points;
  private hemiLight: THREE.HemisphereLight | null = null;
  private keyLight: THREE.DirectionalLight | null = null;
  private rimLight: THREE.DirectionalLight | null = null;
  private fillLight: THREE.DirectionalLight | null = null;
  private readonly tmpColor = new THREE.Color();

  constructor(pixelRatio: number) {
    this.group.name = 'EditorialAtmosphere';

    this.starUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uStarVisibility: { value: 1.0 },
    };

    this.horizonUniforms = {
      uTime: { value: 0 },
      uDuskFactor: { value: 0 },
      uDayFactor: { value: 0 },
    };

    this.setupLighting();
    this.starPoints = this.createStarfield();
    this.createHorizonAura();
  }

  private setupLighting(): void {
    const hemiLight = new THREE.HemisphereLight(HEMI_SKY_NIGHT, HEMI_GND_NIGHT, 0.52);
    this.hemiLight = hemiLight;
    this.group.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(KEY_NIGHT, 1.75);
    keyLight.position.set(-12, 14, -10);
    this.keyLight = keyLight;
    this.group.add(keyLight);

    const rimLight = new THREE.DirectionalLight(RIM_NIGHT, 0.52);
    rimLight.position.set(14, 7, 10);
    this.rimLight = rimLight;
    this.group.add(rimLight);

    const fillLight = new THREE.DirectionalLight(FILL_NIGHT, 0.34);
    fillLight.position.set(-5, 5, 14);
    this.fillLight = fillLight;
    this.group.add(fillLight);
  }

  public setSolarState(solar: SolarState): void {
    const elev = solar.centerSunElevDeg;
    const duskBlend = smoothstep(-7.0, 0.5, elev);
    const dayBlend = smoothstep(0.5, 8.5, elev);
    const twilightPeak = Math.exp(-Math.pow((elev - 0.5) / 4.2, 2));

    // Stars fade out gracefully before daylight ceramic arrives
    const starVis = (1.0 - smoothstep(-5.0, 3.0, elev)) * 0.92;
    this.starUniforms.uStarVisibility.value = starVis;
    this.starPoints.visible = starVis > 0.01;

    this.horizonUniforms.uDuskFactor.value = duskBlend;
    this.horizonUniforms.uDayFactor.value = dayBlend;

    if (this.hemiLight) {
      this.tmpColor.copy(HEMI_SKY_NIGHT).lerp(HEMI_SKY_DUSK, duskBlend).lerp(HEMI_SKY_DAY, dayBlend);
      this.hemiLight.color.copy(this.tmpColor);
      this.tmpColor.copy(HEMI_GND_NIGHT).lerp(HEMI_GND_DUSK, duskBlend).lerp(HEMI_GND_DAY, dayBlend);
      this.hemiLight.groundColor.copy(this.tmpColor);
      this.hemiLight.intensity = THREE.MathUtils.lerp(0.52, 1.12, dayBlend);
    }

    if (this.keyLight) {
      this.tmpColor.copy(KEY_NIGHT).lerp(KEY_DUSK, duskBlend).lerp(KEY_DAY, dayBlend);
      this.keyLight.color.copy(this.tmpColor);

      if (duskBlend > 0.12) {
        this.keyLight.position.copy(solar.centerSunDir).multiplyScalar(20);
        this.keyLight.position.y = Math.max(5.0, this.keyLight.position.y);
      } else {
        this.keyLight.position.set(-12, 14, -10);
      }
      this.keyLight.intensity = THREE.MathUtils.lerp(1.72, 1.55, dayBlend) + twilightPeak * 0.25;
    }

    if (this.rimLight) {
      this.tmpColor.copy(RIM_NIGHT).lerp(RIM_DUSK, duskBlend).lerp(RIM_DAY, dayBlend);
      this.rimLight.color.copy(this.tmpColor);
      this.rimLight.intensity = THREE.MathUtils.lerp(0.52, 0.42, dayBlend) + twilightPeak * 0.22;
    }

    if (this.fillLight) {
      this.tmpColor.copy(FILL_NIGHT).lerp(FILL_DUSK, duskBlend).lerp(FILL_DAY, dayBlend);
      this.fillLight.color.copy(this.tmpColor);
      this.fillLight.intensity = THREE.MathUtils.lerp(0.32, 0.56, dayBlend);
    }
  }

  private createStarfield(): THREE.Points {
    const count = 1350;
    const rand = createSeededRandom(452901);

    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    // Subtle editorial warm-ivory, silver-blue, and soft champagne stars (zero neon cyan)
    const silverStar = new THREE.Color(0xd8e2f0);
    const ivoryStar = new THREE.Color(0xf4ead8);
    const champagneStar = new THREE.Color(0xe6b87a);
    const tmpColor = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const radius = 48 + rand() * 88;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(1 - rand() * 1.35);

      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.cos(phi) - 10;
      positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

      const tintRoll = rand();
      if (tintRoll < 0.7) {
        tmpColor.copy(silverStar).multiplyScalar(0.45 + rand() * 0.42);
      } else if (tintRoll < 0.9) {
        tmpColor.copy(ivoryStar).multiplyScalar(0.55 + rand() * 0.35);
      } else {
        tmpColor.copy(champagneStar).lerp(ivoryStar, 0.35).multiplyScalar(0.68 + rand() * 0.24);
      }

      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;

      sizes[i] = 1.0 + Math.pow(rand(), 3.4) * 2.8;
      phases[i] = rand() * Math.PI * 2;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: this.starUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aPhase;

        uniform float uTime;
        uniform float uPixelRatio;

        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          float twinkle = 0.74 + 0.26 * sin(uTime * 0.75 + aPhase);
          vColor = aColor;
          vAlpha = twinkle;
          gl_PointSize = aSize * uPixelRatio * (48.0 / max(-mvPosition.z, 1.0));
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uStarVisibility;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float dist = length(uv);
          if (dist > 0.5) discard;
          float core = smoothstep(0.5, 0.04, dist);
          float glow = pow(core, 2.2);
          gl_FragColor = vec4(vColor, glow * vAlpha * uStarVisibility * 0.78);
        }
      `,
    });

    const points = new THREE.Points(geometry, material);
    points.name = 'Starfield';
    this.group.add(points);
    this.disposables.push(geometry, material);
    return points;
  }

  private createHorizonAura(): void {
    const geometry = new THREE.PlaneGeometry(54, 46, 1, 1);
    geometry.rotateX(-Math.PI / 2);

    const material = new THREE.ShaderMaterial({
      uniforms: this.horizonUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uDuskFactor;
        uniform float uDayFactor;
        varying vec2 vUv;

        void main() {
          vec2 centered = (vUv - 0.5) * 2.0;
          float r = length(centered);
          float edgeFade = smoothstep(1.0, 0.32, r);
          float pulse = 0.95 + 0.05 * sin(uTime * 0.4);

          // Midnight: velvety indigo studio glow
          float outerMist = exp(-r * r * 3.6) * 0.22;
          float innerMist = exp(-r * r * 9.0) * 0.10;
          vec3 nightCol = vec3(0.10, 0.14, 0.24) * outerMist + vec3(0.32, 0.46, 0.64) * innerMist * pulse;
          float nightAlpha = clamp((outerMist + innerMist) * edgeFade, 0.0, 0.28);

          // Warm Dusk: subtle espresso-amber studio glow
          vec3 duskCol = vec3(0.22, 0.15, 0.10) * outerMist + vec3(0.68, 0.42, 0.24) * innerMist * pulse;
          float duskAlpha = clamp((outerMist + innerMist) * edgeFade, 0.0, 0.28);

          // Daylight Ceramic: subtle architectural contact shadow under the floating maquette
          float contactShadow = exp(-r * r * 11.5) * 0.18 + exp(-r * r * 4.5) * 0.06;
          vec3 dayShadowCol = vec3(0.36, 0.31, 0.25);
          float dayAlpha = clamp(contactShadow * edgeFade, 0.0, 0.20);

          vec3 col = mix(nightCol, duskCol, uDuskFactor);
          col = mix(col, dayShadowCol, uDayFactor);

          float alpha = mix(nightAlpha, duskAlpha, uDuskFactor);
          alpha = mix(alpha, dayAlpha, uDayFactor);

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = -0.52;
    mesh.name = 'HorizonAura';
    this.group.add(mesh);
    this.disposables.push(geometry, material);
  }

  public setPixelRatio(pixelRatio: number): void {
    this.starUniforms.uPixelRatio.value = pixelRatio;
  }

  public update(elapsedSec: number): void {
    this.starUniforms.uTime.value = elapsedSec;
    this.horizonUniforms.uTime.value = elapsedSec;
    this.starPoints.rotation.y = elapsedSec * 0.0035;
  }

  public dispose(): void {
    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables.length = 0;
  }
}
