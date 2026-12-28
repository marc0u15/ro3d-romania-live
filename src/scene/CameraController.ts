import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

interface FlyTransition {
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
  startTime: number;
  durationMs: number;
  resolve: () => void;
}

export const OVERVIEW_CAMERA_POS = new THREE.Vector3(0.55, 8.6, 11.4);
export const OVERVIEW_CAMERA_TARGET = new THREE.Vector3(0.05, 0.12, 0.15);

/**
 * Computes responsive overview camera position so Romania's full east-west span
 * (Banat `X = -6` through Danube Delta `X = +6`) never clips on narrower viewports (`aspect < 1.15`).
 */
export function computeOverviewCameraPos(aspect: number): THREE.Vector3 {
  if (aspect >= 1.15) {
    return OVERVIEW_CAMERA_POS.clone();
  }
  const safeAspect = Math.max(aspect, 0.48);
  const scale = Math.min(1.85, Math.max(1.06, 1.26 / safeAspect));
  const offset = OVERVIEW_CAMERA_POS.clone().sub(OVERVIEW_CAMERA_TARGET);
  offset.x *= 0.35; // Center horizontally on narrower screens so Banat has full left margin
  offset.multiplyScalar(scale);
  return OVERVIEW_CAMERA_TARGET.clone().add(offset);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private activeFly: FlyTransition | null = null;
  private readonly onControlStart: () => void;

  constructor(domElement: HTMLElement, width: number, height: number) {
    const aspect = width / Math.max(height, 1);
    this.camera = new THREE.PerspectiveCamera(40, aspect, 0.1, 240);
    this.camera.position.copy(computeOverviewCameraPos(aspect));

    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.85;
    this.controls.panSpeed = 0.6;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 38;
    this.controls.minPolarAngle = 0.18;
    this.controls.maxPolarAngle = Math.PI * 0.455;
    this.controls.target.copy(OVERVIEW_CAMERA_TARGET);
    this.controls.update();

    this.onControlStart = () => {
      this.cancelFlyTo();
    };
    this.controls.addEventListener('start', this.onControlStart);
  }

  public flyTo(
    position: THREE.Vector3,
    target: THREE.Vector3,
    durationMs = 1100,
  ): Promise<void> {
    this.cancelFlyTo();

    return new Promise<void>((resolve) => {
      this.activeFly = {
        startPos: this.camera.position.clone(),
        endPos: position.clone(),
        startTarget: this.controls.target.clone(),
        endTarget: target.clone(),
        startTime: performance.now(),
        durationMs: Math.max(durationMs, 1),
        resolve,
      };
    });
  }

  public resetOverview(durationMs = 1100): Promise<void> {
    return this.flyTo(computeOverviewCameraPos(this.camera.aspect), OVERVIEW_CAMERA_TARGET, durationMs);
  }

  public cancelFlyTo(): void {
    if (!this.activeFly) return;
    const finished = this.activeFly;
    this.activeFly = null;
    finished.resolve();
  }

  public resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }

  public update(nowMs: number): void {
    if (this.activeFly) {
      const elapsed = nowMs - this.activeFly.startTime;
      const rawT = Math.min(Math.max(elapsed / this.activeFly.durationMs, 0), 1);
      const easedT = easeInOutCubic(rawT);

      this.camera.position.lerpVectors(this.activeFly.startPos, this.activeFly.endPos, easedT);
      this.controls.target.lerpVectors(
        this.activeFly.startTarget,
        this.activeFly.endTarget,
        easedT,
      );

      if (rawT >= 1) {
        const completed = this.activeFly;
        this.activeFly = null;
        completed.resolve();
      }
    }

    this.controls.update();
  }

  public dispose(): void {
    this.cancelFlyTo();
    this.controls.removeEventListener('start', this.onControlStart);
    this.controls.dispose();
  }
}
