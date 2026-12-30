export interface GeoCoordinate {
  lat: number;
  lon: number;
}

export interface MapPosition3D {
  x: number;
  y: number;
  z: number;
}

export interface CityCameraFeed {
  id: string;
  label: string;
  provider: string;
  streamUrl: string;
  kind: 'hls' | 'iframe' | 'image';
}

export interface RomanianCity {
  id: string;
  name: string;
  shortName: string;
  region: string;
  coords: GeoCoordinate;
  elevationM: number;
  /** Whether this city has a registered Level-2 sculpted 3D urban maquette */
  has3DCity?: boolean;
  /** Featured in the compact quick-jump chips next to the search pill */
  featured?: boolean;
  /** Optional custom camera offset (dx, dy, dz) for hero framing on flyTo */
  cameraOffset?: MapPosition3D;
  cameraFeed?: CityCameraFeed;
}

export interface CitySectorLabel {
  id: string;
  name: string;
  tagline: string;
  coords: GeoCoordinate;
  terrainY?: number;
  focusCameraPos: MapPosition3D;
  focusCameraTarget: MapPosition3D;
  detailChunkId?: string;
}

export interface CityCameraZone {
  id: string;
  name: string;
  shortName: string;
  sector: string;
  tagline: string;
  coords: GeoCoordinate;
  terrainY?: number;
  pinHeight: number;
  cameraOffset: MapPosition3D;
  chunk: string;
}

export interface CityDetailChunkConfig {
  id: string;
  label: string;
  url: string;
  focusCameraPos: MapPosition3D;
  focusCameraTarget: MapPosition3D;
}

export interface City3DConfig {
  id: string;
  name: string;
  elevationM: number;
  baseModelUrl: string;
  lodMacroLabel: string;
  plinthHalfX: number;
  plinthHalfY: number;
  liveFallbackZoneId?: string;
  liveFallbackLabel?: string;
  detailChunks: readonly CityDetailChunkConfig[];
  macroCameraPos: MapPosition3D;
  macroCameraTarget: MapPosition3D;
  sectors: readonly CitySectorLabel[];
  zones: readonly CityCameraZone[];
  latLonToScene: (lat: number, lon: number, y?: number) => MapPosition3D;
}
