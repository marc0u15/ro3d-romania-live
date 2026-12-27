import type { GeoCoordinate, MapPosition3D } from './types';

/**
 * Canonical geographic bounds of Romania used identically by
 * `blender/build_romania_relief.py` and the Three.js runtime.
 */
export const ROMANIA_BOUNDS = {
  latMin: 43.62,
  latMax: 48.27,
  lonMin: 20.26,
  lonMax: 29.72,
} as const;

/**
 * Centered Blender coordinate extents (Z-up, grounded at Z = 0):
 * - X in [-6.0, +6.0] (West -> East)
 * - Y in [-4.2, +4.2] (South -> North)
 * - Z in [0.0, 1.15]  (Datum -> Carpathian / Moldoveanu peak)
 */
export const MAP_EXTENTS = {
  halfWidthX: 6.0,
  halfDepthY: 4.2,
  baseElevationZ: 0.035,
  reliefAmplitudeZ: 1.115,
  maxElevationM: 2544,
  plinthBottomZ: -0.45,
} as const;

export interface BlenderPosition3D {
  x: number;
  y: number;
  z: number;
}

/**
 * Converts real elevation in meters (NASA SRTM / EU-DEM) into Blender Z
 * (and identically Three.js Y after glTF Y-up export).
 *
 * Matches `elevation_m_to_blender_z()` in `blender/build_romania_relief.py`.
 */
export function elevationMToReliefHeight(elevationM: number): number {
  const h = Math.min(Math.max(elevationM / MAP_EXTENTS.maxElevationM, 0), 1);
  const sculpted = 0.45 * Math.pow(h, 0.78) + 0.55 * Math.pow(h, 1.25);
  return MAP_EXTENTS.baseElevationZ + MAP_EXTENTS.reliefAmplitudeZ * sculpted;
}

/**
 * Maps WGS84 (lat, lon) + optional elevation in meters into centered
 * Blender space (Z-up): X in [-6, +6], Y in [-4.2, +4.2].
 */
export function latLonToBlender(lat: number, lon: number, elevationM = 0): BlenderPosition3D {
  const u = (lon - ROMANIA_BOUNDS.lonMin) / (ROMANIA_BOUNDS.lonMax - ROMANIA_BOUNDS.lonMin);
  const v = (lat - ROMANIA_BOUNDS.latMin) / (ROMANIA_BOUNDS.latMax - ROMANIA_BOUNDS.latMin);

  return {
    x: (u - 0.5) * (MAP_EXTENTS.halfWidthX * 2),
    y: (v - 0.5) * (MAP_EXTENTS.halfDepthY * 2),
    z: elevationM > 0 ? elevationMToReliefHeight(elevationM) : MAP_EXTENTS.baseElevationZ,
  };
}

/**
 * Maps WGS84 (lat, lon) + optional elevation in meters into Three.js
 * scene coordinates matching glTF 2.0 Y-up export (`x = bx, y = bz, z = -by`).
 */
export function latLonToScene(lat: number, lon: number, elevationM = 0): MapPosition3D {
  const b = latLonToBlender(lat, lon, elevationM);
  return {
    x: b.x,
    y: b.z,
    z: -b.y,
  };
}

/**
 * Inverse projection from Three.js world (x, z) back to approximate WGS84 (lat, lon).
 */
export function sceneToLatLon(sceneX: number, sceneZ: number): GeoCoordinate {
  const u = sceneX / (MAP_EXTENTS.halfWidthX * 2) + 0.5;
  const v = -sceneZ / (MAP_EXTENTS.halfDepthY * 2) + 0.5;
  return {
    lat: ROMANIA_BOUNDS.latMin + v * (ROMANIA_BOUNDS.latMax - ROMANIA_BOUNDS.latMin),
    lon: ROMANIA_BOUNDS.lonMin + u * (ROMANIA_BOUNDS.lonMax - ROMANIA_BOUNDS.lonMin),
  };
}
