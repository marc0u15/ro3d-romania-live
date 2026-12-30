import generatedData from './brasov_landmarks.generated.json';
import type { CityCameraZone, CitySectorLabel, MapPosition3D } from './types';

/**
 * Canonical projection constants loaded directly from the Blender NASA SRTM + OSM export
 * (`brasov_landmarks.generated.json`) so every Brașov pin & district label sits dead-center.
 */
export const BRASOV_PROJECTION = generatedData.projection;

/**
 * Maps WGS84 (lat, lon) inside Brașov into Three.js Y-up coordinates
 * matching `public/models/city_brasov.glb`.
 */
export function brasovLatLonToScene(lat: number, lon: number, y = 0): MapPosition3D {
  const dxKm = (lon - BRASOV_PROJECTION.lonCenter) * BRASOV_PROJECTION.kmPerDegLon;
  const dyKm = (lat - BRASOV_PROJECTION.latCenter) * BRASOV_PROJECTION.kmPerDegLat;
  return {
    x: dxKm * BRASOV_PROJECTION.scenePerKm,
    y,
    z: -(dyKm * BRASOV_PROJECTION.scenePerKm),
  };
}

const DISTRICT_CAMERA_PROFILES: Record<
  string,
  {
    focusCameraPos: MapPosition3D;
    focusCameraTarget: MapPosition3D;
  }
> = {
  'centrul-vechi': {
    // Low NW aerial framing sweeping Piața Sfatului & Biserica Neagră with Mount Tâmpa behind!
    focusCameraPos: { x: -2.6, y: 2.25, z: -2.85 },
    focusCameraTarget: { x: -0.45, y: 0.28, z: 0.12 },
  },
  'muntele-tampa': {
    // Dramatic front-on view of the glowing BRAȘOV sign & Telecabina Tâmpa on Mount Tâmpa cliff
    focusCameraPos: { x: -1.35, y: 2.55, z: -1.45 },
    focusCameraTarget: { x: 0.48, y: 1.38, z: 1.85 },
  },
  schei: {
    // Framing Poarta Ecaterinei, Bastionul Țesătorilor & medieval Șchei valley
    focusCameraPos: { x: -3.25, y: 2.05, z: -1.55 },
    focusCameraTarget: { x: -1.15, y: 0.25, z: 0.82 },
  },
  'centru-civic': {
    // Framing Ceasu Rău, Parcul Titulescu & modern Centru Civic looking SW toward Old Town & Tâmpa
    focusCameraPos: { x: 4.35, y: 2.65, z: -4.45 },
    focusCameraTarget: { x: 2.15, y: 0.22, z: -1.75 },
  },
};

/** 4 clickable Brașov districts positioned on true NASA SRTM terrain height */
export const BRASOV_DISTRICTS: readonly CitySectorLabel[] = generatedData.sectors.map((s) => {
  const profile = DISTRICT_CAMERA_PROFILES[s.id];
  const anchor = brasovLatLonToScene(s.lat, s.lon, (s.terrainY ?? 0) + 0.18);
  return {
    id: s.id,
    name: s.name,
    tagline: s.tagline,
    coords: { lat: s.lat, lon: s.lon },
    terrainY: s.terrainY ?? 0,
    focusCameraPos: profile?.focusCameraPos ?? {
      x: anchor.x - 1.8,
      y: anchor.y + 2.2,
      z: anchor.z - 2.4,
    },
    focusCameraTarget: profile?.focusCameraTarget ?? anchor,
  };
});

/** 6 interactive in-city Brașov landmark & camera zones grounded to exact terrain Z */
export const BRASOV_CAMERA_ZONES: readonly CityCameraZone[] = generatedData.zones.map((z) => ({
  id: z.id,
  name: z.name,
  shortName: z.shortName,
  sector: z.sector,
  tagline: z.tagline,
  coords: { lat: z.lat, lon: z.lon },
  terrainY: z.terrainY ?? 0,
  pinHeight: z.pinHeight,
  cameraOffset: z.cameraOffset,
  chunk: z.chunk,
}));
