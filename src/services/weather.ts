import type { RomanianCity } from '../data/types';

export type WeatherCategory = 'clear' | 'cloudy' | 'fog' | 'rain' | 'snow';
export type AqiTone = 'good' | 'fair' | 'moderate' | 'poor';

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
  europeanAqi?: number;
  pm25?: number;
  aqiLabel?: string;
  aqiTone?: AqiTone;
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

interface OpenMeteoAqiEntry {
  current?: {
    european_aqi?: number;
    pm2_5?: number;
  };
}

const CACHE_TTL_MS = 10 * 60 * 1000; // 10-minute in-memory cache
const weatherCache = new Map<string, CityWeather>();
let cacheExpiresAtMs = 0;
let inFlightFetch: Promise<Map<string, CityWeather>> | null = null;

export function decodeWmoCode(
  code: number,
  isDay = true,
): { label: string; category: WeatherCategory } {
  if (code === 0) return { label: isDay ? 'Clear Sky' : 'Clear Night', category: 'clear' };
  if (code === 1) return { label: isDay ? 'Mainly Clear' : 'Mostly Clear', category: 'clear' };
  if (code === 2) return { label: 'Partly Cloudy', category: 'cloudy' };
  if (code === 3) return { label: 'Overcast', category: 'cloudy' };
  if (code === 45 || code === 48) return { label: 'Fog / Mist', category: 'fog' };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', category: 'rain' };
  if (code >= 61 && code <= 67) return { label: 'Rain', category: 'rain' };
  if (code >= 71 && code <= 77) return { label: 'Snowfall', category: 'snow' };
  if (code >= 80 && code <= 82) return { label: 'Rain Showers', category: 'rain' };
  if (code >= 85 && code <= 86) return { label: 'Snow Showers', category: 'snow' };
  if (code >= 95 && code <= 99) return { label: 'Thunderstorm', category: 'rain' };
  return { label: 'Cloudy', category: 'cloudy' };
}

export function classifyEuropeanAqi(aqi: number): { label: string; tone: AqiTone } {
  if (aqi <= 20) return { label: 'Good', tone: 'good' };
  if (aqi <= 40) return { label: 'Fair', tone: 'fair' };
  if (aqi <= 60) return { label: 'Moderate', tone: 'moderate' };
  return { label: 'Poor', tone: 'poor' };
}

function extractTimeHHMM(isoString: string | undefined): string {
  if (!isoString) return '--:--';
  const tIdx = isoString.indexOf('T');
  if (tIdx >= 0 && isoString.length >= tIdx + 6) {
    return isoString.slice(tIdx + 1, tIdx + 6);
  }
  return '--:--';
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 9000): Promise<unknown | null> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Fetches live Open-Meteo Forecast + Air Quality (`european_aqi`, `pm2_5`) for all 26 Romanian cities
 * in parallel batched requests, cached in memory for 10 minutes. Degrades gracefully if offline.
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

      const forecastUrl =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${lats}&longitude=${lons}` +
        `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day` +
        `&daily=sunrise,sunset&forecast_days=1&timezone=Europe%2FBucharest`;

      const aqiUrl =
        `https://air-quality-api.open-meteo.com/v1/air-quality` +
        `?latitude=${lats}&longitude=${lons}` +
        `&current=european_aqi,pm2_5&timezone=Europe%2FBucharest`;

      const [rawForecast, rawAqi] = await Promise.all([
        fetchJsonWithTimeout(forecastUrl, 9000),
        fetchJsonWithTimeout(aqiUrl, 9000),
      ]);

      const entries: OpenMeteoEntry[] = Array.isArray(rawForecast)
        ? (rawForecast as OpenMeteoEntry[])
        : rawForecast && typeof rawForecast === 'object'
          ? [rawForecast as OpenMeteoEntry]
          : [];

      const aqiEntries: OpenMeteoAqiEntry[] = Array.isArray(rawAqi)
        ? (rawAqi as OpenMeteoAqiEntry[])
        : rawAqi && typeof rawAqi === 'object'
          ? [rawAqi as OpenMeteoAqiEntry]
          : [];

      const fetchedAtMs = Date.now();
      for (let i = 0; i < Math.min(entries.length, cities.length); i++) {
        const entry = entries[i];
        const cur = entry.current;
        if (!cur || typeof cur.temperature_2m !== 'number') continue;

        const isDay = cur.is_day === 1;
        const code = typeof cur.weather_code === 'number' ? cur.weather_code : 0;
        const decoded = decodeWmoCode(code, isDay);

        const aqiCur = aqiEntries[i]?.current;
        const rawEaqi = typeof aqiCur?.european_aqi === 'number' ? Math.round(aqiCur.european_aqi) : undefined;
        const rawPm25 =
          typeof aqiCur?.pm2_5 === 'number'
            ? Math.round(aqiCur.pm2_5 * 10) / 10
            : undefined;
        const aqiClass = rawEaqi !== undefined ? classifyEuropeanAqi(rawEaqi) : undefined;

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
          isDay,
          sunrise: extractTimeHHMM(entry.daily?.sunrise?.[0]),
          sunset: extractTimeHHMM(entry.daily?.sunset?.[0]),
          europeanAqi: rawEaqi,
          pm25: rawPm25,
          aqiLabel: aqiClass?.label,
          aqiTone: aqiClass?.tone,
          fetchedAtMs,
        });
      }

      if (weatherCache.size > 0) {
        cacheExpiresAtMs = fetchedAtMs + CACHE_TTL_MS;
      }
      return weatherCache;
    } catch {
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
