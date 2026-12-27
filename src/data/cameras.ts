export interface VerifiedYouTubeCam {
  kind: 'youtube';
  id: string;
  cityId: string;
  title: string;
  shortLabel: string;
  locationLabel: string;
  provider: string;
  videoId: string;
  /** Optional exact București zone or sector id when this stream genuinely films that exact spot */
  bucurestiZoneId?: string;
  bucurestiSectorId?: string;
}

export interface OfficialCamFallback {
  kind: 'external';
  label: string;
  provider: string;
  url: string;
  note: string;
}

export type CityCamSource = VerifiedYouTubeCam | OfficialCamFallback;

/**
 * Browser-verified, embed-permitted (YouTube oEmbed HTTP 200 + live watch confirmed)
 * 24/7 real-time public Romanian YouTube webcam streams.
 *
 * Honesty Rule: Every entry lists the EXACT city / square / mountain location it films.
 */
export const VERIFIED_YOUTUBE_STREAMS: readonly VerifiedYouTubeCam[] = [
  // --- BUCUREȘTI (Exact Neighborhoods Only) ---
  {
    kind: 'youtube',
    id: 'cam-buc-athenee',
    cityId: 'bucuresti',
    bucurestiZoneId: 'calea-victoriei',
    bucurestiSectorId: 'sector-1',
    title: 'Calea Victoriei & Athénée Palace — București',
    shortLabel: 'Calea Victoriei',
    locationLabel: 'București · Sector 1 (Piața George Enescu)',
    provider: 'Caught on Camera 24/7',
    videoId: '2HyR_MyWmGE',
  },
  {
    kind: 'youtube',
    id: 'cam-buc-victoriei',
    cityId: 'bucuresti',
    bucurestiZoneId: 'calea-victoriei',
    bucurestiSectorId: 'sector-1',
    title: 'Calea Victoriei City Cam — București',
    shortLabel: 'Victoriei Cam',
    locationLabel: 'București · Sector 1',
    provider: 'Caught on Camera 24/7',
    videoId: 'arGCq4rwvLM',
  },
  {
    kind: 'youtube',
    id: 'cam-buc-obor',
    cityId: 'bucuresti',
    bucurestiSectorId: 'sector-2',
    title: 'Piața Obor Traffic Cam — București',
    shortLabel: 'Piața Obor',
    locationLabel: 'București · Sector 2',
    provider: 'Caught on Camera 24/7',
    videoId: 'ZV8Z4m_8tYo',
  },

  // --- CLUJ-NAPOCA ---
  {
    kind: 'youtube',
    id: 'cam-cluj-unirii',
    cityId: 'cluj-napoca',
    title: 'Piața Unirii — Cluj-Napoca',
    shortLabel: 'Piața Unirii',
    locationLabel: 'Cluj-Napoca · Transilvania',
    provider: 'Primăria Cluj-Napoca (Official)',
    videoId: 'LwVRtycuJaU',
  },
  {
    kind: 'youtube',
    id: 'cam-cluj-blaga',
    cityId: 'cluj-napoca',
    title: 'Piața Lucian Blaga — Cluj-Napoca',
    shortLabel: 'Lucian Blaga',
    locationLabel: 'Cluj-Napoca · Transilvania',
    provider: 'Primăria Cluj-Napoca (Official)',
    videoId: 'MMHk1MFS4I8',
  },

  // --- BRAȘOV ---
  {
    kind: 'youtube',
    id: 'cam-brasov-sfatului',
    cityId: 'brasov',
    title: 'Piața Sfatului — Brașov',
    shortLabel: 'Piața Sfatului',
    locationLabel: 'Brașov · Centrul Istoric',
    provider: 'See Transylvania Live',
    videoId: 'HmBsPGMdxwY',
  },
  {
    kind: 'youtube',
    id: 'cam-brasov-360',
    cityId: 'brasov',
    title: 'Brașov 360° Panoramic — Ceasu Rău',
    shortLabel: 'Ceasu Rău 360°',
    locationLabel: 'Brașov · Centru',
    provider: 'See Transylvania Live',
    videoId: 'xxDwVG0TvJ0',
  },
  {
    kind: 'youtube',
    id: 'cam-poiana-brasov',
    cityId: 'brasov',
    title: 'Poiana Brașov — Gondola 24/7',
    shortLabel: 'Poiana Gondola',
    locationLabel: 'Poiana Brașov · Carpații Meridionali',
    provider: 'Webcam Poiana Brașov Gondola',
    videoId: 'JAbsKM4CvpE',
  },
  {
    kind: 'youtube',
    id: 'cam-postavarul',
    cityId: 'brasov',
    title: 'Masivul Postăvarul — Yager Chalet (1,700 m)',
    shortLabel: 'Postăvarul',
    locationLabel: 'Poiana Brașov · 1,700 m Alpine Ridge',
    provider: 'Yager Chalet Live',
    videoId: 'ksADnQTFs3Y',
  },

  // --- SIBIU ---
  {
    kind: 'youtube',
    id: 'cam-sibiu-piata-mare',
    cityId: 'sibiu',
    title: 'Piața Mare — Sibiu',
    shortLabel: 'Piața Mare',
    locationLabel: 'Sibiu · Transilvania',
    provider: 'Piața Mare Sibiu Live',
    videoId: 't1J1L0V5Zoo',
  },

  // --- CONSTANȚA / LITORAL ---
  {
    kind: 'youtube',
    id: 'cam-mamaia-malibu',
    cityId: 'constanta',
    title: 'Mamaia Beach — Hotel Malibu',
    shortLabel: 'Mamaia Beach',
    locationLabel: 'Constanța · Mamaia Litoral',
    provider: 'Webcam Romania',
    videoId: 'uz7EnXT_MLw',
  },
  {
    kind: 'youtube',
    id: 'cam-eforie-nord',
    cityId: 'constanta',
    title: 'Eforie Nord — Hotel Europa Beach',
    shortLabel: 'Eforie Nord',
    locationLabel: 'Constanța · Marea Neagră',
    provider: 'Webcam Romania',
    videoId: 'nsEFNYps670',
  },

  // --- IAȘI ---
  {
    kind: 'youtube',
    id: 'cam-iasi-usv',
    cityId: 'iasi',
    title: 'USV Iași Campus Panorama',
    shortLabel: 'USV Iași',
    locationLabel: 'Iași · Moldova',
    provider: 'USV Iași (Official)',
    videoId: 'htn22VODe8c',
  },

  // --- BACĂU ---
  {
    kind: 'youtube',
    id: 'cam-bacau-parc',
    cityId: 'bacau',
    title: 'Parcul Catedralei — Bacău',
    shortLabel: 'Parcul Catedralei',
    locationLabel: 'Bacău · Moldova',
    provider: 'Bacaul.ro Live',
    videoId: 'sfRgx0OBZrU',
  },

  // --- PITEȘTI ---
  {
    kind: 'youtube',
    id: 'cam-pitesti-lac',
    cityId: 'pitesti',
    title: 'Lac Argeș Mall — Pitești',
    shortLabel: 'Lac Argeș',
    locationLabel: 'Pitești · Muntenia',
    provider: 'SeeRomania.ro',
    videoId: 'nyrqDkiOyRw',
  },

  // --- BAIA MARE / MARAMUREȘ ---
  {
    kind: 'youtube',
    id: 'cam-ignis-maramures',
    cityId: 'baia-mare',
    title: 'Vârful Igniș (1,307 m) — Baia Mare',
    shortLabel: 'Vârful Igniș',
    locationLabel: 'Baia Mare · Maramureș',
    provider: 'Vârful Igniș Live',
    videoId: '8XcKeRco2FQ',
  },

  // --- SINAIA / BUCEGI (Honest Valea Prahovei alpine cams) ---
  {
    kind: 'youtube',
    id: 'cam-busteni-babele',
    cityId: 'sinaia',
    title: 'Bușteni–Babele Cable Car · Munții Bucegi',
    shortLabel: 'Bușteni–Babele',
    locationLabel: 'Valea Prahovei · Munții Bucegi (7 km N of Sinaia)',
    provider: 'AlpinExpert.ro',
    videoId: '7yNkd6_Vo5E',
  },
  {
    kind: 'youtube',
    id: 'cam-azuga-bucegi',
    cityId: 'sinaia',
    title: 'Azuga Panorama · Munții Bucegi',
    shortLabel: 'Azuga Bucegi',
    locationLabel: 'Valea Prahovei · Munții Bucegi',
    provider: 'Visit Valea Prahovei',
    videoId: 'qQh5na_o9qk',
  },

  // --- TRANSFĂGĂRĂȘAN / BÂLEA LAC ---
  {
    kind: 'youtube',
    id: 'cam-balea-lac',
    cityId: 'transfagarasan',
    title: 'Cabana Bâlea Lac (2,034 m)',
    shortLabel: 'Bâlea Lac',
    locationLabel: 'Transfăgărășan · Munții Făgăraș',
    provider: 'Cabana Bâlea Lac Live',
    videoId: '87D-GzRNOq4',
  },
];

/** Fast set of country city IDs that have at least one verified 24/7 live video stream */
export const LIVE_247_CITY_IDS: ReadonlySet<string> = new Set(
  VERIFIED_YOUTUBE_STREAMS.map((s) => s.cityId),
);

export function hasVerifiedLive247Stream(cityId: string): boolean {
  return LIVE_247_CITY_IDS.has(cityId);
}

export function getVerifiedLiveStreamsForCity(cityId: string): VerifiedYouTubeCam[] {
  return VERIFIED_YOUTUBE_STREAMS.filter((s) => s.cityId === cityId);
}

/**
 * Returns verified 24/7 live streams ONLY if they genuinely film that exact București zone or sector.
 * Landmarks without an exact-location stream (e.g., Politehnica UPB, AFI Cotroceni, Drumul Taberei)
 * intentionally return an empty array so we NEVER pretend a distant cam is that landmark.
 */
export function getVerifiedLiveStreamsForBucurestiZone(zoneId: string): VerifiedYouTubeCam[] {
  return VERIFIED_YOUTUBE_STREAMS.filter((s) => s.bucurestiZoneId === zoneId);
}

export function getVerifiedLiveStreamsForBucurestiSector(sectorId: string): VerifiedYouTubeCam[] {
  return VERIFIED_YOUTUBE_STREAMS.filter((s) => s.bucurestiSectorId === sectorId);
}

/** 4 diverse verified 24/7 live Romanian cams featured in the click-to-play 2×2 Multi-Cam Wall */
export const MULTI_CAM_WALL_STREAMS: readonly VerifiedYouTubeCam[] = [
  VERIFIED_YOUTUBE_STREAMS.find((s) => s.id === 'cam-buc-athenee')!,
  VERIFIED_YOUTUBE_STREAMS.find((s) => s.id === 'cam-cluj-unirii')!,
  VERIFIED_YOUTUBE_STREAMS.find((s) => s.id === 'cam-brasov-sfatului')!,
  VERIFIED_YOUTUBE_STREAMS.find((s) => s.id === 'cam-balea-lac')!,
];

/** Verified official public Romanian webcam portal links (strictly used as honest fallbacks) */
const OFFICIAL_FALLBACKS: Readonly<Record<string, OfficialCamFallback>> = {
  bucuresti: {
    kind: 'external',
    label: 'București Public Webcams',
    provider: 'WebcamRomania.ro',
    url: 'https://webcamromania.ro/webcam-orase/',
    note: 'Official public urban camera directory across București squares & boulevards.',
  },
  timisoara: {
    kind: 'external',
    label: 'Timișoara Public Cams',
    provider: 'FreeCam.ro',
    url: 'https://www.freecam.ro/',
    note: 'Public camera directory covering Piața Victoriei & central Timișoara.',
  },
  oradea: {
    kind: 'external',
    label: 'Oradea Public Cams',
    provider: 'FreeCam.ro',
    url: 'https://www.freecam.ro/',
    note: 'Public camera directory covering Piața Unirii & Crișul Repede.',
  },
  craiova: {
    kind: 'external',
    label: 'Craiova Public Cams',
    provider: 'WebcamRomania.ro',
    url: 'https://webcamromania.ro/webcam-orase/',
    note: 'Public camera directory & live conditions for Craiova.',
  },
};

export function getCameraSourceForCity(cityId: string, displayName: string): CityCamSource {
  const liveStreams = getVerifiedLiveStreamsForCity(cityId);
  if (liveStreams.length > 0) return liveStreams[0];

  const fallback = OFFICIAL_FALLBACKS[cityId];
  if (fallback) return fallback;

  return {
    kind: 'external',
    label: `${displayName} Public Cameras`,
    provider: 'WebcamRomania.ro',
    url: 'https://webcamromania.ro/webcam-orase/',
    note: `Explore official public webcam directories & live conditions for ${displayName}.`,
  };
}

export function getCameraSourceForBucurestiZone(
  zoneName: string,
  sectorName: string,
): OfficialCamFallback {
  return {
    kind: 'external',
    label: `${zoneName} · ${sectorName}`,
    provider: 'WebcamRomania.ro',
    url: 'https://webcamromania.ro/webcam-orase/',
    note: `Nearby București public webcams directory.`,
  };
}

export function getYouTubeEmbedUrl(videoId: string, autoplay = false, mute = false): string {
  const auto = autoplay ? '1' : '0';
  const muteParam = mute ? '&mute=1' : '';
  return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=${auto}${muteParam}&rel=0&modestbranding=1`;
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
