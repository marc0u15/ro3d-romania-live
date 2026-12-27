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

/** Dramatic low-angle SW aerial framing sweeping Drumul Taberei -> AFI Cotroceni -> Politehnica UPB */
export const SECTOR_6_FOCUS_CAMERA = {
  position: { x: -6.2, y: 2.85, z: 6.45 },
  target: { x: -3.25, y: 0.15, z: 2.25 },
} as const;

const SECTOR_CAMERA_PROFILES: Record<
  string,
  {
    tagline: string;
    focusCameraPos: MapPosition3D;
    focusCameraTarget: MapPosition3D;
    detailChunkId?: string;
  }
> = {
  'sector-1': {
    tagline: 'Piața Victoriei · Ateneul Român · Arcul de Triumf',
    focusCameraPos: { x: 2.4, y: 3.1, z: 2.4 },
    focusCameraTarget: { x: 1.6, y: 0.16, z: -1.6 },
  },
  'sector-2': {
    tagline: 'Ștefan cel Mare · Floreasca · Obor',
    focusCameraPos: { x: 6.2, y: 3.0, z: 2.0 },
    focusCameraTarget: { x: 4.5, y: 0.14, z: -1.4 },
  },
  'sector-3': {
    tagline: 'Piața Unirii Fountains · Bd. Unirii · Centrul Vechi',
    focusCameraPos: { x: 5.8, y: 2.8, z: 5.6 },
    focusCameraTarget: { x: 4.2, y: 0.14, z: 2.9 },
  },
  'sector-4': {
    tagline: 'Parcul Carol I · Parcul Tineretului · Splaiul Unirii',
    focusCameraPos: { x: 4.8, y: 2.9, z: 7.4 },
    focusCameraTarget: { x: 3.8, y: 0.14, z: 4.3 },
  },
  'sector-5': {
    tagline: 'Palatul Parlamentului · Dealul Arsenalului · Cotroceni',
    focusCameraPos: { x: 3.6, y: 2.65, z: 5.6 },
    focusCameraTarget: { x: 1.9, y: 0.22, z: 2.9 },
  },
  'sector-6': {
    tagline: 'Drumul Taberei · AFI Cotroceni · Politehnica UPB / ETTI',
    focusCameraPos: SECTOR_6_FOCUS_CAMERA.position,
    focusCameraTarget: SECTOR_6_FOCUS_CAMERA.target,
    detailChunkId: 'sector-6',
  },
};

/** Real OSM-verified Sector 1–6 clickable anchors with curated camera framing */
export const BUCURESTI_SECTORS: readonly CitySectorLabel[] = generatedData.sectors.map((s) => {
  const profile = SECTOR_CAMERA_PROFILES[s.id];
  const fallbackAnchor = bucurestiLatLonToScene(s.lat, s.lon, 0.15);
  return {
    id: s.id,
    name: s.name,
    tagline: profile?.tagline ?? s.name,
    coords: { lat: s.lat, lon: s.lon },
    focusCameraPos: profile?.focusCameraPos ?? {
      x: fallbackAnchor.x + 1.6,
      y: 2.9,
      z: fallbackAnchor.z + 2.8,
    },
    focusCameraTarget: profile?.focusCameraTarget ?? fallbackAnchor,
    detailChunkId: profile?.detailChunkId,
  };
});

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
