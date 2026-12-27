import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const RELIEF_MODEL_URL = '/models/romania_relief.glb';

export class RomaniaMap {
  public readonly group = new THREE.Group();
  public terrainMesh: THREE.Mesh | null = null;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private danubeMaterial: THREE.MeshStandardMaterial | null = null;
  private terrainUniforms: {
    uTime: { value: number };
    uMinorInterval: { value: number };
    uMajorInterval: { value: number };
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
  } | null = null;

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
    this.disposables.push(terrainMat, plinthMat, borderRimMat, danubeMat, blackSeaMat);

    gltf.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;

      // Dispose imported default material before swapping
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

        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vElevation;
        varying float vFogDepth;

        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);

          // Normalized elevation [0..1] across Romania's relief (0.035 plain -> 1.15 peak)
          float elevNorm = clamp((vElevation - 0.035) / 1.115, 0.0, 1.0);

          // Deep matte obsidian-slate (#0A1120) -> elevated basin -> slate-blue peaks (#172540+)
          vec3 plainCol = vec3(0.039, 0.067, 0.125);   // #0A1120
          vec3 basinCol = vec3(0.058, 0.098, 0.180);   // #0F192E
          vec3 peakCol  = vec3(0.090, 0.145, 0.251);   // #172540
          vec3 crestCol = vec3(0.145, 0.235, 0.385);   // cool alpine ridge highlight

          vec3 baseAlbedo = mix(plainCol, basinCol, smoothstep(0.04, 0.24, elevNorm));
          baseAlbedo = mix(baseAlbedo, peakCol, smoothstep(0.24, 0.72, elevNorm));
          baseAlbedo = mix(baseAlbedo, crestCol, smoothstep(0.70, 1.0, elevNorm));

          // Directional night hillshading (NW cool moonlight + SE subtle cyan coastal rim)
          vec3 moonDir = normalize(vec3(-0.62, 0.56, -0.55));
          vec3 rimDir  = normalize(vec3(0.68, 0.32, 0.66));
          vec3 fillDir = normalize(vec3(-0.25, 0.45, 0.85));

          float moonDiff = max(dot(N, moonDir), 0.0);
          float rimDiff  = max(dot(N, rimDir), 0.0);
          float fillDiff = max(dot(N, fillDir), 0.0);

          // Subtle specular ridge catchlight for crisp nocturnal relief sculpting
          vec3 halfVec = normalize(moonDir + V);
          float spec = pow(max(dot(N, halfVec), 0.0), 28.0) * (0.14 + 0.28 * elevNorm);

          // Gentle Fresnel atmospheric sheen on steep Carpathian faces
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
          float slope = 1.0 - clamp(N.y, 0.0, 1.0);

          vec3 litColor =
            baseAlbedo * (0.42 + 0.92 * moonDiff + 0.22 * fillDiff) +
            vec3(0.09, 0.48, 0.62) * rimDiff * (0.12 + 0.24 * slope) +
            vec3(0.45, 0.66, 0.92) * spec +
            vec3(0.06, 0.26, 0.36) * fresnel * (0.14 + 0.25 * elevNorm);

          // Anti-aliased analytical topographic contour lines via fract() + fwidth() + smoothstep()
          float minorCoord = vElevation / uMinorInterval;
          float minorDist = abs(fract(minorCoord - 0.5) - 0.5) / max(fwidth(minorCoord), 0.0001);
          float minorLine = 1.0 - smoothstep(0.0, 1.35, minorDist);

          float majorCoord = vElevation / uMajorInterval;
          float majorDist = abs(fract(majorCoord - 0.5) - 0.5) / max(fwidth(majorCoord), 0.0001);
          float majorLine = 1.0 - smoothstep(0.0, 1.55, majorDist);

          // Fade contours cleanly on near-flat plains so only rolling hills, basin & Carpathians sing
          float reliefMask = smoothstep(0.058, 0.135, vElevation);
          float ridgeBoost = mix(0.65, 1.25, smoothstep(0.25, 0.92, elevNorm));

          vec3 contourCyan = vec3(0.133, 0.827, 0.933); // #22D3EE
          float contourStrength =
            (minorLine * 0.20 + majorLine * 0.44) * reliefMask * ridgeBoost;

          // Keep terrain strictly below HDR bloom threshold (~0.92) so lines remain razor-sharp
          vec3 finalColor = litColor + contourCyan * contourStrength * 0.82;
          finalColor = min(finalColor, vec3(0.84));

          // Exponential distance fog matching OBSIDIAN_BG
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
          finalColor = mix(finalColor, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(finalColor, 1.0);
        }
      `,
    });
  }

  public update(elapsedSec: number): void {
    if (this.terrainUniforms) {
      this.terrainUniforms.uTime.value = elapsedSec;
    }
    if (this.danubeMaterial) {
      this.danubeMaterial.emissiveIntensity = 1.48 + 0.22 * Math.sin(elapsedSec * 1.45);
    }
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
