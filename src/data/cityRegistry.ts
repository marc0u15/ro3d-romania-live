import {
  BUCURESTI_CAMERA_ZONES,
  BUCURESTI_PROJECTION,
  BUCURESTI_SECTORS,
  SECTOR_6_FOCUS_CAMERA,
  bucurestiLatLonToScene,
} from './bucuresti';
import {
  BRASOV_CAMERA_ZONES,
  BRASOV_DISTRICTS,
  BRASOV_PROJECTION,
  brasovLatLonToScene,
} from './brasov';
import {
  CLUJ_CAMERA_ZONES,
  CLUJ_DISTRICTS,
  CLUJ_PROJECTION,
  clujLatLonToScene,
} from './cluj';
import type { City3DConfig } from './types';

/**
 * Modular registry of lazy-loaded 3D urban maquettes keyed by city slug.
 * Adding Cluj-Napoca or Constanța 3D cities requires 1 entry + 1 .glb file.
 */
export const CITY_3D_REGISTRY: Readonly<Record<string, City3DConfig>> = {
  bucuresti: {
    id: 'bucuresti',
    name: 'București',
    elevationM: 85,
    baseModelUrl: '/models/city_bucuresti.glb',
    lodMacroLabel: 'MACRO · SECTORS 1–6',
    plinthHalfX: BUCURESTI_PROJECTION.plinthHalfX,
    plinthHalfY: BUCURESTI_PROJECTION.plinthHalfY,
    liveFallbackZoneId: 'calea-victoriei',
    liveFallbackLabel: '● Switch to Calea Victoriei 24/7 Live Cam →',
    detailChunks: [
      {
        id: 'sector-6',
        label: 'Sector 6',
        url: '/models/city_bucuresti_s6.glb',
        focusCameraPos: SECTOR_6_FOCUS_CAMERA.position,
        focusCameraTarget: SECTOR_6_FOCUS_CAMERA.target,
      },
    ],
    // Framed cleanly so ALL 6 clickable Sector 1–6 labels sit visibly inside 1440x900 overview
    macroCameraPos: { x: 0.45, y: 9.8, z: 11.2 },
    macroCameraTarget: { x: -0.25, y: 0.1, z: 0.72 },
    sectors: BUCURESTI_SECTORS,
    zones: BUCURESTI_CAMERA_ZONES,
    latLonToScene: bucurestiLatLonToScene,
  },
  brasov: {
    id: 'brasov',
    name: 'Brașov',
    elevationM: 600,
    baseModelUrl: '/models/city_brasov.glb',
    lodMacroLabel: 'MACRO · 4 DISTRICTS',
    plinthHalfX: BRASOV_PROJECTION.plinthHalfX,
    plinthHalfY: BRASOV_PROJECTION.plinthHalfY,
    liveFallbackZoneId: 'piata-sfatului',
    liveFallbackLabel: '● Switch to Piața Sfatului 24/7 Live Cam →',
    detailChunks: [],
    // Hero NNW aerial looking SSE across Old Town directly toward Mount Tâmpa & glowing BRAȘOV sign!
    macroCameraPos: { x: -4.2, y: 5.8, z: -7.6 },
    macroCameraTarget: { x: 0.05, y: 0.42, z: 0.75 },
    sectors: BRASOV_DISTRICTS,
    zones: BRASOV_CAMERA_ZONES,
    latLonToScene: brasovLatLonToScene,
  },
  'cluj-napoca': {
    id: 'cluj-napoca',
    name: 'Cluj-Napoca',
    elevationM: 340,
    baseModelUrl: '/models/city_cluj.glb',
    lodMacroLabel: 'MACRO · 4 DISTRICTS',
    plinthHalfX: CLUJ_PROJECTION.plinthHalfX,
    plinthHalfY: CLUJ_PROJECTION.plinthHalfY,
    liveFallbackZoneId: 'piata-unirii',
    liveFallbackLabel: '● Switch to Piața Unirii 24/7 Live Cam →',
    detailChunks: [],
    // Hero SSW aerial looking NNE across Cluj Arena, Parcul Central, Piața Unirii & Cetățuia hill!
    macroCameraPos: { x: -2.6, y: 5.4, z: 7.4 },
    macroCameraTarget: { x: -0.45, y: 0.25, z: -0.15 },
    sectors: CLUJ_DISTRICTS,
    zones: CLUJ_CAMERA_ZONES,
    latLonToScene: clujLatLonToScene,
  },
};

export function getCity3DConfig(citySlug: string): City3DConfig | undefined {
  return CITY_3D_REGISTRY[citySlug];
}
