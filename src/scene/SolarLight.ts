import * as THREE from 'three';
import { getBucharestNowParts, type BucharestClockParts } from '../services/weather';

export type HudSolarTheme = 'night' | 'twilight' | 'day';

/** Exact center of Romania used solely for global HUD theme sync */
export const ROMANIA_CENTER_COORDS = {
  lat: 45.9,
  lon: 24.9,
} as const;

export interface SolarState {
  isLive: boolean;
  localHour: number;
  hourUtc: number;
  tzOffsetHours: number;
  tzLabel: string;
  dayOfYear: number;
  declinationRad: number;
  eqTimeMin: number;
  centerSunElevDeg: number;
  centerSunDir: THREE.Vector3;
  hudTheme: HudSolarTheme;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

function computeDayOfYear(year: number, month: number, day: number): number {
  const start = Date.UTC(year, 0, 0);
  const current = Date.UTC(year, month - 1, day);
  return Math.max(1, Math.min(366, Math.floor((current - start) / 86400000)));
}

/**
 * Computes real astronomical solar state for today's date in `Europe/Bucharest`.
 * Matches the exact NOAA/Spencer equations evaluated per fragment in `RomaniaMap.ts`.
 */
export function computeSolarState(
  localHour: number,
  isLive: boolean,
  nowParts: BucharestClockParts = getBucharestNowParts(),
): SolarState {
  const wrappedLocal = ((localHour % 24) + 24) % 24;
  const hourUtc = (((wrappedLocal - nowParts.tzOffsetHours) % 24) + 24) % 24;
  const dayOfYear = computeDayOfYear(nowParts.year, nowParts.month, nowParts.day);

  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (hourUtc - 12) / 24);
  const declinationRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  const partial = {
    hourUtc,
    declinationRad,
    eqTimeMin,
  };

  const centerSunElevDeg = computeSolarElevationDeg(
    ROMANIA_CENTER_COORDS.lat,
    ROMANIA_CENTER_COORDS.lon,
    partial,
  );
  const centerSunDir = computeSolarDirectionVector(
    ROMANIA_CENTER_COORDS.lat,
    ROMANIA_CENTER_COORDS.lon,
    partial,
  );

  let hudTheme: HudSolarTheme;
  if (centerSunElevDeg <= -4.0) {
    hudTheme = 'night';
  } else if (centerSunElevDeg < 7.0) {
    hudTheme = 'twilight';
  } else {
    hudTheme = 'day';
  }

  return {
    isLive,
    localHour: wrappedLocal,
    hourUtc,
    tzOffsetHours: nowParts.tzOffsetHours,
    tzLabel: nowParts.tzLabel,
    dayOfYear,
    declinationRad,
    eqTimeMin,
    centerSunElevDeg,
    centerSunDir,
    hudTheme,
  };
}

/**
 * Computes real solar elevation angle in degrees at a specific WGS84 `(lat, lon)`.
 * East-to-west longitudinal offset across Romania (~9.46° lon) yields ~37.8 minutes
 * of real terminator sweep from Danube Delta to Banat.
 */
export function computeSolarElevationDeg(
  latDeg: number,
  lonDeg: number,
  solar: Pick<SolarState, 'hourUtc' | 'declinationRad' | 'eqTimeMin'>,
): number {
  const solarMinutes = solar.hourUtc * 60 + solar.eqTimeMin + 4.0 * lonDeg;
  const hourAngleRad = (solarMinutes / 4.0 - 180.0) * DEG2RAD;
  const latRad = latDeg * DEG2RAD;
  const sinElev =
    Math.sin(latRad) * Math.sin(solar.declinationRad) +
    Math.cos(latRad) * Math.cos(solar.declinationRad) * Math.cos(hourAngleRad);
  return Math.asin(Math.min(Math.max(sinElev, -1), 1)) * RAD2DEG;
}

/**
 * Returns normalized sun direction vector in Three.js map coordinates
 * (`+X = East`, `+Y = Up`, `+Z = South`).
 */
export function computeSolarDirectionVector(
  latDeg: number,
  lonDeg: number,
  solar: Pick<SolarState, 'hourUtc' | 'declinationRad' | 'eqTimeMin'>,
): THREE.Vector3 {
  const solarMinutes = solar.hourUtc * 60 + solar.eqTimeMin + 4.0 * lonDeg;
  const hourAngleRad = (solarMinutes / 4.0 - 180.0) * DEG2RAD;
  const latRad = latDeg * DEG2RAD;
  const d = solar.declinationRad;

  const east = -Math.cos(d) * Math.sin(hourAngleRad);
  const up = Math.sin(latRad) * Math.sin(d) + Math.cos(latRad) * Math.cos(d) * Math.cos(hourAngleRad);
  const south = Math.sin(latRad) * Math.cos(d) * Math.cos(hourAngleRad) - Math.cos(latRad) * Math.sin(d);

  return new THREE.Vector3(east, up, south).normalize();
}

/**
 * Per-city night glow factor `[0.0 = bright day .. 1.0 = full night]`
 * computed from THAT city's own local solar elevation.
 */
export function computeCityNightGlow(
  latDeg: number,
  lonDeg: number,
  solar: Pick<SolarState, 'hourUtc' | 'declinationRad' | 'eqTimeMin'>,
): number {
  const elevDeg = computeSolarElevationDeg(latDeg, lonDeg, solar);
  return 1.0 - smoothstep(-5.5, 4.5, elevDeg);
}
