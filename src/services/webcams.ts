export interface WindyWebcam {
  id: string;
  title: string;
  city: string;
  distanceKm: number;
  previewUrl: string;
  dayPlayerUrl: string;
  monthPlayerUrl: string;
  webcamUrl: string;
}

export interface WindyWebcamsResponse {
  configured: boolean;
  cams: WindyWebcam[];
  fetchedAtMs: number;
}

const CLIENT_CACHE_TTL_MS = 4 * 60 * 1000; // 4 minutes (stays well within Windy URL expiry)
const clientCache = new Map<string, { expiresAt: number; data: WindyWebcamsResponse }>();

/**
 * Fetches active nearby Windy Webcams via our server-side `/api/webcams` proxy.
 * Never exposes API keys to the client; degrades cleanly to `{ configured: false, cams: [] }`
 * with zero uncaught errors if offline or unconfigured.
 */
export async function fetchNearbyWindyWebcams(
  lat: number,
  lon: number,
  radiusKm = 25,
  signal?: AbortSignal,
): Promise<WindyWebcamsResponse> {
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)},${Math.round(radiusKm)}`;
  const now = Date.now();
  const cached = clientCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const url =
    `/api/webcams?lat=${encodeURIComponent(lat.toFixed(4))}` +
    `&lon=${encodeURIComponent(lon.toFixed(4))}` +
    `&radius=${encodeURIComponent(String(Math.round(radiusKm)))}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) {
      return { configured: false, cams: [], fetchedAtMs: Date.now() };
    }
    const raw = (await res.json()) as {
      configured?: boolean;
      cams?: WindyWebcam[];
    };

    const data: WindyWebcamsResponse = {
      configured: Boolean(raw.configured),
      cams: Array.isArray(raw.cams) ? raw.cams : [],
      fetchedAtMs: Date.now(),
    };

    clientCache.set(cacheKey, {
      expiresAt: now + CLIENT_CACHE_TTL_MS,
      data,
    });

    return data;
  } catch {
    return { configured: false, cams: [], fetchedAtMs: Date.now() };
  }
}

export function formatSnapshotTimestamp(ms: number): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Bucharest',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
}
