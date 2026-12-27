import type { RomanianCity } from '../data/types';

export type WeatherCategory = 'clear' | 'cloudy' | 'fog' | 'rain' | 'snow';

export interface CityWeather {
  cityId: string;
  temperatureC: number;
  apparentTemperatureC: number;
  humidityPct: number;
  windSpeedKmh: number;
  weatherCode: number;
  conditionLabel: string;
  category: WeatherCategory;
  isDay: boolean;
  sunrise: string;
  sunset: string;
  fetchedAtMs: number;
}

export interface BucharestClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  fractionalHour: number;
  clockText: string;
  tzOffsetHours: number;
  tzLabel: string;
}

interface OpenMeteoEntry {
  current?: {
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    weather_code?: number;
    wind_speed_10m?: number;
    is_day?: number;
  };
  daily?: {
    sunrise?: string[];
    sunset?: string[];
  };
}

const CACHE_TTL_MS = 10 * 60 * 1000; // 10-minute in-memory cache
const weatherCache = new Map<string, CityWeather>();
let cacheExpiresAtMs = 0;
let inFlightFetch: Promise<Map<string, CityWeather>> | null = null;

export function decodeWmoCode(code: number): { label: string; category: WeatherCategory } {
  if (code === 0) return { label: 'Clear Sky', category: 'clear' };
  if (code === 1) return { label: 'Mainly Clear', category: 'clear' };
  if (code === 2) return { label: 'Partly Cloudy', category: 'cloudy' };
  if (code === 3) return { label: 'Overcast', category: 'cloudy' };
  if (code === 45 || code === 48) return { label: 'Fog / Mist', category: 'fog' };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', category: 'rain' };
  if (code >= 61 && code <= 67) return { label: 'Rain', category: 'rain' };
  if (code >= 71 && code <= 77) return { label: 'Snowfall', category: 'snow' };
  if (code >= 80 && code <= 82) return { label: 'Rain Showers', category: 'rain' };
  if (code === 85 || code === 86) return { label: 'Snow Showers', category: 'snow' };
  if (code >= 95 && code <= 99) return { label: 'Thunderstorm', category: 'rain' };
  return { label: 'Cloudy', category: 'cloudy' };
}

function extractTimeHHMM(isoString: string | undefined): string {
  if (!isoString) return '--:--';
  const tIdx = isoString.indexOf('T');
  if (tIdx >= 0 && isoString.length >= tIdx + 6) {
    return isoString.slice(tIdx + 1, tIdx + 6);
  }
  return '--:--';
}

/**
 * Fetches live Open-Meteo weather for all 26 Romanian cities in ONE batched request,
 * cached in memory for 10 minutes. Degrades gracefully with 0 uncaught errors if offline.
 */
export async function fetchAllCitiesWeather(
  cities: readonly RomanianCity[],
): Promise<Map<string, CityWeather>> {
  const now = Date.now();
  if (weatherCache.size > 0 && now < cacheExpiresAtMs) {
    return weatherCache;
  }
  if (inFlightFetch) {
    return inFlightFetch;
  }

  inFlightFetch = (async () => {
    try {
      const lats = cities.map((c) => c.coords.lat.toFixed(4)).join(',');
      const lons = cities.map((c) => c.coords.lon.toFixed(4)).join(',');
      const url =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${lats}&longitude=${lons}` +
        `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day` +
        `&daily=sunrise,sunset&forecast_days=1&timezone=Europe%2FBucharest`;

      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 9000);

      let response: Response;
      try {
        response = await fetch(url, { signal: controller.signal });
      } finally {
        window.clearTimeout(timeout);
      }

      if (!response.ok) {
        return weatherCache;
      }

      const raw: unknown = await response.json();
      const entries: OpenMeteoEntry[] = Array.isArray(raw)
        ? (raw as OpenMeteoEntry[])
        : raw && typeof raw === 'object'
          ? [raw as OpenMeteoEntry]
          : [];

      const fetchedAtMs = Date.now();
      for (let i = 0; i < Math.min(entries.length, cities.length); i++) {
        const entry = entries[i];
        const cur = entry.current;
        if (!cur || typeof cur.temperature_2m !== 'number') continue;

        const code = typeof cur.weather_code === 'number' ? cur.weather_code : 0;
        const decoded = decodeWmoCode(code);

        weatherCache.set(cities[i].id, {
          cityId: cities[i].id,
          temperatureC: cur.temperature_2m,
          apparentTemperatureC:
            typeof cur.apparent_temperature === 'number'
              ? cur.apparent_temperature
              : cur.temperature_2m,
          humidityPct:
            typeof cur.relative_humidity_2m === 'number'
              ? Math.round(cur.relative_humidity_2m)
              : 0,
          windSpeedKmh: typeof cur.wind_speed_10m === 'number' ? cur.wind_speed_10m : 0,
          weatherCode: code,
          conditionLabel: decoded.label,
          category: decoded.category,
          isDay: cur.is_day === 1,
          sunrise: extractTimeHHMM(entry.daily?.sunrise?.[0]),
          sunset: extractTimeHHMM(entry.daily?.sunset?.[0]),
          fetchedAtMs,
        });
      }

      if (weatherCache.size > 0) {
        cacheExpiresAtMs = fetchedAtMs + CACHE_TTL_MS;
      }
      return weatherCache;
    } catch {
      // Graceful offline/throttled degradation — zero uncaught errors
      return weatherCache;
    } finally {
      inFlightFetch = null;
    }
  })();

  return inFlightFetch;
}

export function getCachedCityWeather(cityId: string): CityWeather | undefined {
  return weatherCache.get(cityId);
}

const bucharestPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Bucharest',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function getBucharestNowParts(date: Date = new Date()): BucharestClockParts {
  const parts = bucharestPartsFormatter.formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type)?.value;
    return found ? Number.parseInt(found, 10) : 0;
  };

  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  const hour = pick('hour') % 24;
  const minute = pick('minute');
  const second = pick('second');

  const asUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const tzOffsetHours = Math.round((asUtcMs - date.getTime()) / 1800000) * 0.5;
  const tzLabel = tzOffsetHours >= 3 ? 'EEST' : 'EET';

  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    fractionalHour: hour + minute / 60 + second / 3600,
    clockText: `${pad(hour)}:${pad(minute)}`,
    tzOffsetHours,
    tzLabel,
  };
}

export function formatFractionalHour(hour: number): string {
  const wrapped = ((hour % 24) + 24) % 24;
  const totalMins = Math.round(wrapped * 60) % (24 * 60);
  const hh = Math.floor(totalMins / 60);
  const mm = totalMins % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
