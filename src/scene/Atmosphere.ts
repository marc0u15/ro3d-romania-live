import * as THREE from 'three';
import type { SolarState } from './SolarLight';

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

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
  };
  private readonly starPoints: THREE.Points;
  private keyLight: THREE.DirectionalLight | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;

  constructor(pixelRatio: number) {
    this.group.name = 'NightAtmosphere';

    this.starUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uStarVisibility: { value: 1.0 },
    };

    this.horizonUniforms = {
      uTime: { value: 0 },
    };

    this.setupLighting();
    this.starPoints = this.createStarfield();
    this.createHorizonAura();
  }

  private setupLighting(): void {
    const hemiLight = new THREE.HemisphereLight(0x8bb8ed, 0x050811, 0.46);
    this.hemiLight = hemiLight;
    this.group.add(hemiLight);

    const moonLight = new THREE.DirectionalLight(0xcde2ff, 1.85);
    moonLight.position.set(-12, 14, -10);
    this.keyLight = moonLight;
    this.group.add(moonLight);

    const cyanRim = new THREE.DirectionalLight(0x22d3ee, 0.72);
    cyanRim.position.set(14, 7, 10);
    this.group.add(cyanRim);

    const warmFill = new THREE.DirectionalLight(0xf5b742, 0.28);
    warmFill.position.set(-5, 5, 14);
    this.group.add(warmFill);
  }

  public setSolarState(solar: SolarState): void {
    const t = Math.min(Math.max((solar.centerSunElevDeg + 5.5) / 13.0, 0), 1);
    const dayFactor = t * t * (3 - 2 * t);
    this.starUniforms.uStarVisibility.value = 1.0 - dayFactor * 0.72;

    if (this.hemiLight) {
      this.hemiLight.intensity = THREE.MathUtils.lerp(0.46, 0.78, dayFactor);
    }
    if (this.keyLight) {
      if (dayFactor > 0.15) {
        this.keyLight.position.copy(solar.centerSunDir).multiplyScalar(20);
        this.keyLight.position.y = Math.max(4.5, this.keyLight.position.y);
        this.keyLight.intensity = THREE.MathUtils.lerp(1.85, 2.35, dayFactor);
      } else {
        this.keyLight.position.set(-12, 14, -10);
        this.keyLight.intensity = 1.85;
      }
    }
  }

  private createStarfield(): THREE.Points {
    const count = 1500;
    const rand = createSeededRandom(452901);

    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    const coolStar = new THREE.Color(0xdbeafe);
    const cyanStar = new THREE.Color(0x22d3ee);
    const goldStar = new THREE.Color(0xf5b742);
    const tmpColor = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const radius = 48 + rand() * 88;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(1 - rand() * 1.35);

      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.cos(phi) - 10;
      positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

      const tintRoll = rand();
      if (tintRoll < 0.78) {
        tmpColor.copy(coolStar).multiplyScalar(0.5 + rand() * 0.45);
      } else if (tintRoll < 0.91) {
        tmpColor.copy(cyanStar).lerp(coolStar, 0.45).multiplyScalar(0.7 + rand() * 0.25);
      } else {
        tmpColor.copy(goldStar).lerp(coolStar, 0.35).multiplyScalar(0.75 + rand() * 0.2);
      }

      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;

      sizes[i] = 1.0 + Math.pow(rand(), 3.2) * 3.2;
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
          float twinkle = 0.72 + 0.28 * sin(uTime * 0.85 + aPhase);
          vColor = aColor;
          vAlpha = twinkle;
          gl_PointSize = aSize * uPixelRatio * (52.0 / max(-mvPosition.z, 1.0));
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
          gl_FragColor = vec4(vColor, glow * vAlpha * uStarVisibility * 0.88);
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
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;

        void main() {
          vec2 centered = (vUv - 0.5) * 2.0;
          float r = length(centered);

          float outerMist = exp(-r * r * 3.4) * 0.18;
          float innerCyan = exp(-r * r * 8.2) * 0.10;
          float pulse = 0.94 + 0.06 * sin(uTime * 0.45);

          vec3 deepBlue = vec3(0.048, 0.105, 0.205);
          vec3 cyanGlow = vec3(0.133, 0.827, 0.933);

          vec3 col = deepBlue * outerMist + cyanGlow * innerCyan * pulse;
          float alpha = clamp((outerMist + innerCyan) * smoothstep(1.0, 0.35, r), 0.0, 0.34);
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
    this.starPoints.rotation.y = elapsedSec * 0.004;
  }

  public dispose(): void {
    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables.length = 0;
  }
}
