export interface SeismicEvent {
  id: string;
  lat: number;
  lon: number;
  depthKm: number;
  magnitude: number;
  region: string;
  timeMs: number;
}

interface EmscFeature {
  id?: string;
  geometry?: {
    coordinates?: number[];
  };
  properties?: {
    mag?: number;
    depth?: number;
    lat?: number;
    lon?: number;
    flynn_region?: string;
    time?: string;
  };
}

interface EmscResponse {
  features?: EmscFeature[];
}

const SEISMIC_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedEvents: SeismicEvent[] = [];
let cacheExpiresAtMs = 0;
let inFlightSeismic: Promise<SeismicEvent[]> | null = null;

function classifyRomanianSeismicRegion(lat: number, lon: number, rawRegion?: string): string {
  // Vrancea intermediate-depth seismic zone
  if (lat >= 45.35 && lat <= 46.18 && lon >= 26.18 && lon <= 27.2) {
    return 'Vrancea';
  }
  if (lat >= 44.8 && lat <= 45.4 && lon >= 22.8 && lon <= 23.8) {
    return 'Oltenia · Gorj';
  }
  if (lat >= 45.0 && lat <= 46.2 && lon <= 22.1) {
    return 'Banat';
  }
  if (lat >= 43.7 && lat <= 45.4 && lon >= 27.8) {
    return 'Dobrogea';
  }
  if (lat >= 45.6 && lat <= 47.2 && lon >= 23.0 && lon <= 26.1) {
    return 'Transilvania';
  }
  if (lat >= 46.2 && lon >= 26.2) {
    return 'Moldova';
  }
  if (rawRegion && rawRegion.trim()) {
    return rawRegion
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
  }
  return 'România';
}

export function formatSeismicTimeAgo(timeMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timeMs) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/**
 * Fetches real recent Romanian earthquakes (last 14 days, M >= 2.0) from the public
 * EMSC SeismicPortal FDSN API. Cached in memory for 10 minutes; degrades gracefully offline.
 */
export async function fetchRecentRomaniaEarthquakes(): Promise<SeismicEvent[]> {
  const now = Date.now();
  if (cachedEvents.length > 0 && now < cacheExpiresAtMs) {
    return cachedEvents;
  }
  if (inFlightSeismic) {
    return inFlightSeismic;
  }

  inFlightSeismic = (async () => {
    try {
      const startIso = new Date(now - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 19);
      const url =
        `https://www.seismicportal.eu/fdsnws/event/1/query` +
        `?format=json&start=${encodeURIComponent(startIso)}` +
        `&minlat=43.5&maxlat=48.3&minlon=20.2&maxlon=29.8&minmag=2.0&limit=25`;

      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 9000);
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timer);
      }

      if (res.status === 204 || !res.ok) {
        return cachedEvents;
      }

      const data = (await res.json()) as EmscResponse;
      const features = Array.isArray(data.features) ? data.features : [];
      const parsed: SeismicEvent[] = [];

      for (const f of features) {
        const props = f.properties ?? {};
        const coords = f.geometry?.coordinates ?? [];
        const lon = typeof props.lon === 'number' ? props.lon : coords[0];
        const lat = typeof props.lat === 'number' ? props.lat : coords[1];
        const depthKm =
          typeof props.depth === 'number'
            ? Math.abs(props.depth)
            : typeof coords[2] === 'number'
              ? Math.abs(coords[2])
              : 10;
        const mag = typeof props.mag === 'number' ? props.mag : 2.0;
        const timeMs = props.time ? Date.parse(props.time) : now;

        if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(timeMs)) continue;

        parsed.push({
          id: String(f.id ?? `${lat.toFixed(3)}-${lon.toFixed(3)}-${timeMs}`),
          lat,
          lon,
          depthKm: Math.round(depthKm),
          magnitude: Math.round(mag * 10) / 10,
          region: classifyRomanianSeismicRegion(lat, lon, props.flynn_region),
          timeMs,
        });
      }

      cachedEvents = parsed;
      cacheExpiresAtMs = Date.now() + SEISMIC_CACHE_TTL_MS;
      return cachedEvents;
    } catch {
      return cachedEvents;
    } finally {
      inFlightSeismic = null;
    }
  })();

  return inFlightSeismic;
}
