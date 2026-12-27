import generatedData from './bucuresti_landmarks.generated.json';
import type { CityCameraZone, CitySectorLabel, MapPosition3D } from './types';

/**
 * Canonical projection constants loaded directly from the Blender OSM export
 * (`bucuresti_landmarks.generated.json`) so pins & sector labels align dead-center.
 */
export const BUCURESTI_PROJECTION = generatedData.projection;

/**
 * Maps WGS84 (lat, lon) inside București into Three.js Y-up coordinates
 * matching both `city_bucuresti.glb` and `city_bucuresti_s6.glb`.
 */
export function bucurestiLatLonToScene(lat: number, lon: number, y = 0): MapPosition3D {
  const dxKm = (lon - BUCURESTI_PROJECTION.lonCenter) * BUCURESTI_PROJECTION.kmPerDegLon;
  const dyKm = (lat - BUCURESTI_PROJECTION.latCenter) * BUCURESTI_PROJECTION.kmPerDegLat;
  return {
    x: dxKm * BUCURESTI_PROJECTION.scenePerKm,
    y,
    z: -(dyKm * BUCURESTI_PROJECTION.scenePerKm),
  };
}

/** Real OSM-verified Sector 1–6 label anchors */
export const BUCURESTI_SECTORS: readonly CitySectorLabel[] = generatedData.sectors.map((s) => ({
  id: s.id,
  name: s.name,
  coords: { lat: s.lat, lon: s.lon },
}));

const SHORT_NAME_MAP: Record<string, string> = {
  'piata-universitatii': 'Universitate',
  'piata-unirii': 'Unirii',
  'palatul-parlamentului': 'Parlament',
  'arcul-de-triumf': 'Arcul de Triumf',
  'calea-victoriei': 'Ateneu',
  'parcul-cismigiu': 'Cișmigiu',
  'politehnica-upb': 'Politehnica UPB',
  'afi-cotroceni': 'AFI Cotroceni',
  'parcul-drumul-taberei': 'Drumul Taberei',
};

/** 9 interactive in-city camera zones positioned strictly from real OSM coordinates */
export const BUCURESTI_CAMERA_ZONES: readonly CityCameraZone[] = generatedData.zones.map((z) => ({
  id: z.id,
  name: z.name,
  shortName: SHORT_NAME_MAP[z.id] ?? z.name,
  sector: z.sector,
  tagline: z.tagline,
  coords: { lat: z.lat, lon: z.lon },
  pinHeight: z.pinHeight,
  cameraOffset: z.cameraOffset,
  chunk: z.chunk,
}));

/** Dramatic low-angle SW aerial framing sweeping Drumul Taberei -> AFI Cotroceni -> Politehnica UPB */
export const SECTOR_6_FOCUS_CAMERA = {
  position: { x: -6.2, y: 2.85, z: 6.45 },
  target: { x: -3.25, y: 0.15, z: 2.25 },
} as const;
