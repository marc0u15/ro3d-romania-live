import {
  BUCURESTI_CAMERA_ZONES,
  BUCURESTI_SECTORS,
  SECTOR_6_FOCUS_CAMERA,
  bucurestiLatLonToScene,
} from './bucuresti';
import type { City3DConfig } from './types';

/**
 * Modular registry of lazy-loaded 3D urban maquettes keyed by city slug.
 * Adding Brașov, Cluj-Napoca, or Constanța 3D cities requires 1 entry + 1 .glb file.
 */
export const CITY_3D_REGISTRY: Readonly<Record<string, City3DConfig>> = {
  bucuresti: {
    id: 'bucuresti',
    name: 'București',
    baseModelUrl: '/models/city_bucuresti.glb',
    detailChunks: [
      {
        id: 'sector-6',
        label: 'Sector 6',
        url: '/models/city_bucuresti_s6.glb',
        focusCameraPos: SECTOR_6_FOCUS_CAMERA.position,
        focusCameraTarget: SECTOR_6_FOCUS_CAMERA.target,
      },
    ],
    macroCameraPos: { x: 0.85, y: 8.2, z: 9.8 },
    macroCameraTarget: { x: -0.25, y: 0.12, z: 0.45 },
    sectors: BUCURESTI_SECTORS,
    zones: BUCURESTI_CAMERA_ZONES,
    latLonToScene: bucurestiLatLonToScene,
  },
};

export function getCity3DConfig(citySlug: string): City3DConfig | undefined {
  return CITY_3D_REGISTRY[citySlug];
}
