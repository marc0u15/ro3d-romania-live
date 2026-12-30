import * as THREE from 'three';
import { MAP_EXTENTS, elevationMToReliefHeight, latLonToScene } from '../data/projection';
import type { RomanianCity } from '../data/types';
import type { MapLayer } from './MapLayer';
import type { SolarState } from './SolarLight';

export interface RouteSamplePoint {
  t: number;
  distanceKm: number;
  elevationM: number;
  terrainY: number;
  position: THREE.Vector3;
  arcPosition: THREE.Vector3;
}

export interface RouteProfileData {
  from: RomanianCity;
  to: RomanianCity;
  totalDistanceKm: number;
  peakElevationM: number;
  peakT: number;
  totalClimbM: number;
  samples: readonly RouteSamplePoint[];
}

const SAMPLE_COUNT = 96;

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Inverts `elevationMToReliefHeight()` cleanly via monotonic binary search,
 * normalized against the actual loaded `Romania_Terrain` mesh Y extents.
 */
function reliefHeightToElevationM(
  terrainY: number,
  meshMinY: number,
  meshMaxY: number,
): number {
  const span = Math.max(meshMaxY - meshMinY, 0.25);
  const norm = Math.min(Math.max((terrainY - meshMinY) / span, 0), 1);
  const calibratedY = MAP_EXTENTS.baseElevationZ + MAP_EXTENTS.reliefAmplitudeZ * norm;

  let lo = 0;
  let hi: number = MAP_EXTENTS.maxElevationM;
  for (let i = 0; i < 14; i++) {
    const mid = 0.5 * (lo + hi);
    if (elevationMToReliefHeight(mid) < calibratedY) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return Math.max(0, 0.5 * (lo + hi));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

// 3-Phase Warm Editorial palette for route arc (terracotta -> champagne/gold)
const ARC_START_NIGHT = new THREE.Color(0xe07852);
const ARC_END_NIGHT = new THREE.Color(0xf2b35a);
const ARC_START_DUSK = new THREE.Color(0xd97757);
const ARC_END_DUSK = new THREE.Color(0xe6b87a);
const ARC_START_DAY = new THREE.Color(0xc85d3e);
const ARC_END_DAY = new THREE.Color(0xc48a3b);

const TRACE_NIGHT = new THREE.Color(0x6e9bc2);
const TRACE_DUSK = new THREE.Color(0xe6b87a);
const TRACE_DAY = new THREE.Color(0x5b7c99);

/**
 * Modular 3D Route Arc & Real Carpathian Elevation Profile Layer.
 * Implements `MapLayer` (`setVisible`, `update`, `dispose`). OFF by default.
 * Raycasts directly onto `Romania_Terrain` (real NASA SRTM mesh) — zero external API calls.
 */
export class RouteArcLayer implements MapLayer {
  public readonly group = new THREE.Group();

  private readonly terrainMesh: THREE.Mesh;
  private readonly meshMinY: number;
  private readonly meshMaxY: number;

  private readonly routeDisposables: Array<{ dispose: () => void }> = [];
  private readonly staticDisposables: Array<{ dispose: () => void }> = [];

  private tubeMesh: THREE.Mesh | null = null;
  private tubeMat: THREE.MeshStandardMaterial | null = null;
  private traceLine: THREE.Line | null = null;
  private traceMat: THREE.LineBasicMaterial | null = null;
  private ringsGroup: THREE.Group | null = null;
  private ringMat: THREE.MeshBasicMaterial | null = null;

  private readonly hoverGroup = new THREE.Group();
  private readonly hoverTerrainDot: THREE.Mesh;
  private readonly hoverArcDot: THREE.Mesh;
  private readonly hoverStemLine: THREE.Line;
  private readonly hoverStemPositions: Float32Array;
  private readonly hoverDotMat: THREE.MeshBasicMaterial;
  private readonly hoverStemMat: THREE.LineBasicMaterial;

  private currentProfile: RouteProfileData | null = null;
  private countryVisible = true;
  private active = false;
  private hoverRatio: number | null = null;
  private reducedMotion = false;
  private duskFactor = 0;
  private dayFactor = 0;

  private readonly tmpColorA = new THREE.Color();
  private readonly tmpColorB = new THREE.Color();
  private readonly tmpColorMix = new THREE.Color();

  constructor(terrainMesh: THREE.Mesh) {
    this.terrainMesh = terrainMesh;
    this.group.name = 'RouteArcLayer';
    this.group.visible = false;

    this.terrainMesh.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(this.terrainMesh);
    this.meshMinY = Number.isFinite(box.min.y) ? box.min.y : MAP_EXTENTS.baseElevationZ;
    this.meshMaxY = Number.isFinite(box.max.y)
      ? box.max.y
      : MAP_EXTENTS.baseElevationZ + MAP_EXTENTS.reliefAmplitudeZ;

    // Reusable hover indicator (terrain sphere + arc sphere + subtle vertical connector stem)
    const dotGeom = new THREE.SphereGeometry(0.056, 14, 14);
    const arcDotGeom = new THREE.SphereGeometry(0.044, 12, 12);
    this.hoverDotMat = new THREE.MeshBasicMaterial({
      color: 0xf2b35a,
      toneMapped: false,
    });
    this.hoverTerrainDot = new THREE.Mesh(dotGeom, this.hoverDotMat);
    this.hoverArcDot = new THREE.Mesh(arcDotGeom, this.hoverDotMat);

    this.hoverStemPositions = new Float32Array(6);
    const stemGeom = new THREE.BufferGeometry();
    stemGeom.setAttribute('position', new THREE.BufferAttribute(this.hoverStemPositions, 3));
    this.hoverStemMat = new THREE.LineBasicMaterial({
      color: 0xf2b35a,
      transparent: true,
      opacity: 0.72,
    });
    this.hoverStemLine = new THREE.Line(stemGeom, this.hoverStemMat);

    this.hoverGroup.visible = false;
    this.hoverGroup.add(this.hoverTerrainDot, this.hoverArcDot, this.hoverStemLine);
    this.group.add(this.hoverGroup);

    this.staticDisposables.push(
      dotGeom,
      arcDotGeom,
      stemGeom,
      this.hoverDotMat,
      this.hoverStemMat,
    );
  }

  public setVisible(visible: boolean): void {
    this.countryVisible = visible;
    this.group.visible = this.countryVisible && this.active && this.currentProfile !== null;
  }

  public isActive(): boolean {
    return this.active && this.currentProfile !== null;
  }

  public getProfile(): RouteProfileData | null {
    return this.currentProfile;
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
  }

  public setSolarState(solar: SolarState): void {
    const elev = solar.centerSunElevDeg;
    this.duskFactor = smoothstep(-7.0, 0.5, elev);
    this.dayFactor = smoothstep(0.5, 8.5, elev);
    this.applyThemeColors();
  }

  public setRoute(from: RomanianCity, to: RomanianCity): RouteProfileData {
    this.clearRouteGeometry();
    this.terrainMesh.updateWorldMatrix(true, false);

    const raycaster = new THREE.Raycaster();
    const downDir = new THREE.Vector3(0, -1, 0);
    const origin = new THREE.Vector3();

    const totalDistanceKm = Math.max(1, haversineKm(from.coords.lat, from.coords.lon, to.coords.lat, to.coords.lon));
    const rawSamples: Array<{
      t: number;
      distanceKm: number;
      elevationM: number;
      terrainY: number;
      position: THREE.Vector3;
    }> = [];

    let maxTerrainY = 0;
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const t = i / (SAMPLE_COUNT - 1);
      const lat = from.coords.lat + (to.coords.lat - from.coords.lat) * t;
      const lon = from.coords.lon + (to.coords.lon - from.coords.lon) * t;
      const projected = latLonToScene(lat, lon, 0);

      origin.set(projected.x, 5.5, projected.z);
      raycaster.set(origin, downDir);
      const hits = raycaster.intersectObject(this.terrainMesh, false);
      const terrainY = hits.length > 0 ? hits[0].point.y : MAP_EXTENTS.baseElevationZ;

      let elevationM = reliefHeightToElevationM(terrainY, this.meshMinY, this.meshMaxY);
      // Smoothly anchor exact endpoints to verified city elevations while preserving interior SRTM peaks
      if (i === 0) elevationM = Math.max(0, from.elevationM);
      else if (i === SAMPLE_COUNT - 1) elevationM = Math.max(0, to.elevationM);
      else if (t < 0.06) {
        const w = t / 0.06;
        elevationM = Math.max(0, from.elevationM * (1 - w) + elevationM * w);
      } else if (t > 0.94) {
        const w = (1 - t) / 0.06;
        elevationM = Math.max(0, to.elevationM * (1 - w) + elevationM * w);
      }

      if (terrainY > maxTerrainY) maxTerrainY = terrainY;
      rawSamples.push({
        t,
        distanceKm: totalDistanceKm * t,
        elevationM: Math.round(elevationM),
        terrainY,
        position: new THREE.Vector3(projected.x, terrainY, projected.z),
      });
    }

    const startY = rawSamples[0].terrainY;
    const endY = rawSamples[rawSamples.length - 1].terrainY;
    const chordDist = rawSamples[0].position.distanceTo(rawSamples[rawSamples.length - 1].position);
    const arcLift = Math.max(0.55, Math.min(1.45, chordDist * 0.16 + (maxTerrainY - Math.min(startY, endY)) * 0.55));

    let peakElevationM = 0;
    let peakT = 0;
    let totalClimbM = 0;

    const samples: RouteSamplePoint[] = [];
    const arcCurvePts: THREE.Vector3[] = [];
    const tracePts: THREE.Vector3[] = [];

    for (let i = 0; i < rawSamples.length; i++) {
      const s = rawSamples[i];
      if (s.elevationM > peakElevationM) {
        peakElevationM = s.elevationM;
        peakT = s.t;
      }
      if (i > 0) {
        const delta = s.elevationM - rawSamples[i - 1].elevationM;
        if (delta > 12) totalClimbM += delta;
      }

      const baselineY = startY + (endY - startY) * s.t;
      const parabolicY = baselineY + Math.sin(Math.PI * s.t) * arcLift;
      const arcY = Math.max(parabolicY, s.terrainY + 0.08 + Math.sin(Math.PI * s.t) * 0.16);
      const arcPos = new THREE.Vector3(s.position.x, arcY, s.position.z);

      arcCurvePts.push(arcPos);
      tracePts.push(new THREE.Vector3(s.position.x, s.terrainY + 0.02, s.position.z));
      samples.push({
        t: s.t,
        distanceKm: s.distanceKm,
        elevationM: s.elevationM,
        terrainY: s.terrainY,
        position: s.position,
        arcPosition: arcPos,
      });
    }

    // 1. Elevated terracotta-to-gold parabolic spline tube
    const curve = new THREE.CatmullRomCurve3(arcCurvePts);
    const tubeGeom = new THREE.TubeGeometry(curve, 88, 0.024, 8, false);
    const posAttr = tubeGeom.attributes.position;
    const uvAttr = tubeGeom.attributes.uv;
    const colors = new Float32Array(posAttr.count * 3);
    tubeGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const tubeMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.32,
      metalness: 0.12,
      emissive: new THREE.Color(0xd97757),
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.96,
    });
    this.tubeMat = tubeMat;
    this.tubeMesh = new THREE.Mesh(tubeGeom, tubeMat);
    this.tubeMesh.name = 'RouteArcTube';
    this.group.add(this.tubeMesh);
    this.routeDisposables.push(tubeGeom, tubeMat);
    // Keep reference to UV attribute for gradient updates
    void uvAttr;

    // 2. Terrain-hugging ground trace across the Carpathian ridge
    const traceGeom = new THREE.BufferGeometry().setFromPoints(tracePts);
    const traceMat = new THREE.LineBasicMaterial({
      color: 0xe6b87a,
      transparent: true,
      opacity: 0.78,
    });
    this.traceMat = traceMat;
    this.traceLine = new THREE.Line(traceGeom, traceMat);
    this.traceLine.name = 'RouteGroundTrace';
    this.group.add(this.traceLine);
    this.routeDisposables.push(traceGeom, traceMat);

    // 3. Endpoint accent rings on Romania_Terrain
    const ringsGroup = new THREE.Group();
    const ringGeom = new THREE.RingGeometry(0.11, 0.165, 28);
    ringGeom.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf2b35a,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.ringMat = ringMat;

    const first = samples[0];
    const last = samples[samples.length - 1];
    for (const pt of [first, last]) {
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.position.set(pt.position.x, pt.terrainY + 0.025, pt.position.z);
      ringsGroup.add(ring);
    }
    this.ringsGroup = ringsGroup;
    this.group.add(ringsGroup);
    this.routeDisposables.push(ringGeom, ringMat);

    this.currentProfile = {
      from,
      to,
      totalDistanceKm: Math.round(totalDistanceKm),
      peakElevationM,
      peakT,
      totalClimbM: Math.round(totalClimbM),
      samples,
    };

    this.active = true;
    this.hoverRatio = null;
    this.hoverGroup.visible = false;
    this.group.visible = this.countryVisible;
    this.applyThemeColors();

    return this.currentProfile;
  }

  public clearRoute(): void {
    this.active = false;
    this.currentProfile = null;
    this.hoverRatio = null;
    this.hoverGroup.visible = false;
    this.group.visible = false;
    this.clearRouteGeometry();
  }

  public setHoverRatio(t: number | null): void {
    this.hoverRatio = t;
    if (t === null || !this.currentProfile || !this.active) {
      this.hoverGroup.visible = false;
      return;
    }

    const samples = this.currentProfile.samples;
    const clamped = Math.min(Math.max(t, 0), 1);
    const fIdx = clamped * (samples.length - 1);
    const i0 = Math.floor(fIdx);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = fIdx - i0;

    const s0 = samples[i0];
    const s1 = samples[i1];

    const tx = THREE.MathUtils.lerp(s0.position.x, s1.position.x, frac);
    const ty = THREE.MathUtils.lerp(s0.terrainY, s1.terrainY, frac) + 0.036;
    const tz = THREE.MathUtils.lerp(s0.position.z, s1.position.z, frac);

    const ax = THREE.MathUtils.lerp(s0.arcPosition.x, s1.arcPosition.x, frac);
    const ay = THREE.MathUtils.lerp(s0.arcPosition.y, s1.arcPosition.y, frac);
    const az = THREE.MathUtils.lerp(s0.arcPosition.z, s1.arcPosition.z, frac);

    this.hoverTerrainDot.position.set(tx, ty, tz);
    this.hoverArcDot.position.set(ax, ay, az);

    this.hoverStemPositions[0] = tx;
    this.hoverStemPositions[1] = ty;
    this.hoverStemPositions[2] = tz;
    this.hoverStemPositions[3] = ax;
    this.hoverStemPositions[4] = ay;
    this.hoverStemPositions[5] = az;
    const posAttr = this.hoverStemLine.geometry.attributes.position as THREE.BufferAttribute;
    posAttr.needsUpdate = true;

    this.hoverGroup.visible = this.countryVisible && this.active;
  }

  private applyThemeColors(): void {
    const dsk = this.duskFactor;
    const day = this.dayFactor;

    this.tmpColorA.copy(ARC_START_NIGHT).lerp(ARC_START_DUSK, dsk).lerp(ARC_START_DAY, day);
    this.tmpColorB.copy(ARC_END_NIGHT).lerp(ARC_END_DUSK, dsk).lerp(ARC_END_DAY, day);

    if (this.tubeMesh) {
      const geom = this.tubeMesh.geometry;
      const uvAttr = geom.attributes.uv as THREE.BufferAttribute | undefined;
      const colAttr = geom.attributes.color as THREE.BufferAttribute | undefined;
      if (uvAttr && colAttr) {
        for (let i = 0; i < colAttr.count; i++) {
          const u = uvAttr.getX(i);
          this.tmpColorMix.copy(this.tmpColorA).lerp(this.tmpColorB, u);
          colAttr.setXYZ(i, this.tmpColorMix.r, this.tmpColorMix.g, this.tmpColorMix.b);
        }
        colAttr.needsUpdate = true;
      }
    }

    if (this.tubeMat) {
      this.tubeMat.emissive.copy(this.tmpColorA).lerp(this.tmpColorB, 0.5);
      this.tubeMat.emissiveIntensity = THREE.MathUtils.lerp(0.95, 0.12, day);
    }

    if (this.traceMat) {
      this.traceMat.color.copy(TRACE_NIGHT).lerp(TRACE_DUSK, dsk).lerp(TRACE_DAY, day);
      this.traceMat.opacity = THREE.MathUtils.lerp(0.76, 0.68, day);
    }

    if (this.ringMat) {
      this.ringMat.color.copy(this.tmpColorB);
    }

    this.hoverDotMat.color.copy(day > 0.5 ? this.tmpColorA : this.tmpColorB);
    this.hoverStemMat.color.copy(day > 0.5 ? this.tmpColorA : this.tmpColorB);
  }

  public update(_dt: number, elapsedSec: number): void {
    if (!this.group.visible) return;
    if (this.ringsGroup) {
      const pulse = this.reducedMotion ? 1.0 : 1.0 + Math.sin(elapsedSec * 2.6) * 0.11;
      for (const child of this.ringsGroup.children) {
        child.scale.setScalar(pulse);
      }
    }
    if (this.hoverGroup.visible && this.hoverRatio !== null) {
      const s = this.reducedMotion ? 1.0 : 1.0 + Math.sin(elapsedSec * 4.2) * 0.12;
      this.hoverTerrainDot.scale.setScalar(s);
    }
  }

  private clearRouteGeometry(): void {
    if (this.tubeMesh) {
      this.group.remove(this.tubeMesh);
      this.tubeMesh = null;
    }
    if (this.traceLine) {
      this.group.remove(this.traceLine);
      this.traceLine = null;
    }
    if (this.ringsGroup) {
      this.group.remove(this.ringsGroup);
      this.ringsGroup = null;
    }
    this.tubeMat = null;
    this.traceMat = null;
    this.ringMat = null;

    for (const d of this.routeDisposables) d.dispose();
    this.routeDisposables.length = 0;
  }

  public dispose(): void {
    this.clearRouteGeometry();
    for (const d of this.staticDisposables) d.dispose();
    this.staticDisposables.length = 0;
  }
}
