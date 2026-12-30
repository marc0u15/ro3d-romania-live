import curatedStreamsRaw from './curated_streams.json';

export interface VerifiedYouTubeCam {
  kind: 'youtube';
  id: string;
  cityId: string;
  title: string;
  shortLabel: string;
  locationLabel: string;
  provider: string;
  videoId: string;
  bucurestiZoneId?: string;
  bucurestiSectorId?: string;
  cityZoneId?: string;
  cityDistrictId?: string;
}

interface RawCuratedStream {
  id: string;
  cityId: string;
  bucurestiZoneId?: string;
  bucurestiSectorId?: string;
  cityZoneId?: string;
  cityDistrictId?: string;
  title: string;
  shortLabel: string;
  locationLabel: string;
  provider: string;
  videoId: string;
}

interface LiveStatusApiResponse {
  liveIds?: string[];
  replacements?: Record<string, string>;
  checkedAtMs?: number;
}

const baseStreams: VerifiedYouTubeCam[] = (curatedStreamsRaw as RawCuratedStream[]).map((raw) => ({
  kind: 'youtube',
  id: raw.id,
  cityId: raw.cityId,
  bucurestiZoneId: raw.bucurestiZoneId,
  bucurestiSectorId: raw.bucurestiSectorId,
  cityZoneId: raw.cityZoneId ?? raw.bucurestiZoneId,
  cityDistrictId: raw.cityDistrictId ?? raw.bucurestiSectorId,
  title: raw.title,
  shortLabel: raw.shortLabel,
  locationLabel: raw.locationLabel,
  provider: raw.provider,
  videoId: raw.videoId,
}));

/** Runtime mutable stream list updated with server-resolved self-healing replacements */
let runtimeStreams: VerifiedYouTubeCam[] = baseStreams.map((s) => ({ ...s }));
/** Null until `/api/live-status` completes; thereafter strictly filters to currently active live IDs */
let activeLiveIdSet: Set<string> | null = null;
let liveSyncPromise: Promise<boolean> | null = null;

function getActiveStreams(): VerifiedYouTubeCam[] {
  if (activeLiveIdSet === null) {
    return runtimeStreams;
  }
  return runtimeStreams.filter((s) => activeLiveIdSet!.has(s.videoId));
}

/**
 * Fetches `/api/live-status` from our server-side YouTube live checker & auto-failover service.
 * Applies any auto-resolved channel `/live` replacements and filters strictly to active streams
 * so finished 12-hour VODs are NEVER displayed.
 */
export async function syncLiveStreamStatus(): Promise<boolean> {
  if (liveSyncPromise) return liveSyncPromise;

  liveSyncPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 9500);
      let res: Response;
      try {
        res = await fetch('/api/live-status', {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timer);
      }

      if (!res.ok) return false;
      const data = (await res.json()) as LiveStatusApiResponse;
      const liveIds = Array.isArray(data.liveIds) ? data.liveIds : [];
      const replacements = data.replacements && typeof data.replacements === 'object' ? data.replacements : {};

      runtimeStreams = baseStreams.map((s) => {
        const replaced = replacements[s.videoId];
        return replaced ? { ...s, videoId: replaced } : { ...s };
      });
      activeLiveIdSet = new Set(liveIds);
      return true;
    } catch {
      return false;
    } finally {
      liveSyncPromise = null;
    }
  })();

  return liveSyncPromise;
}

export function getLive247CityIds(): Set<string> {
  return new Set(getActiveStreams().map((s) => s.cityId));
}

export function hasVerifiedLive247Stream(cityId: string): boolean {
  return getActiveStreams().some((s) => s.cityId === cityId);
}

/**
 * Returns currently LIVE 24/7 streams for a city, automatically failing over to the next
 * active stream if the city's primary stream is offline.
 */
export function getVerifiedLiveStreamsForCity(cityId: string): VerifiedYouTubeCam[] {
  return getActiveStreams().filter((s) => s.cityId === cityId);
}

/**
 * Returns currently LIVE 24/7 streams ONLY if they genuinely film that exact 3D city zone or district.
 */
export function getVerifiedLiveStreamsForCityZone(cityId: string, zoneId: string): VerifiedYouTubeCam[] {
  return getActiveStreams().filter(
    (s) => s.cityId === cityId && (s.cityZoneId === zoneId || s.bucurestiZoneId === zoneId),
  );
}

export function getVerifiedLiveStreamsForCityDistrict(cityId: string, districtId: string): VerifiedYouTubeCam[] {
  return getActiveStreams().filter(
    (s) => s.cityId === cityId && (s.cityDistrictId === districtId || s.bucurestiSectorId === districtId),
  );
}

export function getVerifiedLiveStreamsForBucurestiZone(zoneId: string): VerifiedYouTubeCam[] {
  return getVerifiedLiveStreamsForCityZone('bucuresti', zoneId);
}

export function getVerifiedLiveStreamsForBucurestiSector(sectorId: string): VerifiedYouTubeCam[] {
  return getVerifiedLiveStreamsForCityDistrict('bucuresti', sectorId);
}

/** Picks up to 4 diverse currently active 24/7 live streams for the Click-to-Play Multi-Cam Wall */
export function getMultiCamWallStreams(): VerifiedYouTubeCam[] {
  const active = getActiveStreams();
  const preferredOrder = [
    'cam-buc-athenee',
    'cam-cluj-unirii',
    'cam-brasov-sfatului',
    'cam-balea-lac',
    'cam-sibiu-piata-mare',
    'cam-mamaia-malibu',
    'cam-poiana-brasov',
    'cam-iasi-usv',
  ];

  const picked: VerifiedYouTubeCam[] = [];
  const usedIds = new Set<string>();

  for (const id of preferredOrder) {
    const found = active.find((s) => s.id === id);
    if (found && !usedIds.has(found.id)) {
      picked.push(found);
      usedIds.add(found.id);
      if (picked.length === 4) return picked;
    }
  }

  for (const s of active) {
    if (!usedIds.has(s.id)) {
      picked.push(s);
      usedIds.add(s.id);
      if (picked.length === 4) break;
    }
  }
  return picked;
}

export function getYouTubeEmbedUrl(videoId: string, autoplay = false, mute = false): string {
  const auto = autoplay ? '1' : '0';
  const muteParam = mute ? '&mute=1' : '';
  return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=${auto}${muteParam}&playsinline=1&rel=0&modestbranding=1`;
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
