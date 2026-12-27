export interface VerifiedYouTubeCam {
  kind: 'youtube';
  id: string;
  cityId: string;
  title: string;
  locationLabel: string;
  provider: string;
  videoId: string;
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
 * Verified live 24/7 official public Romanian YouTube webcam streams.
 * Every videoId below was checked against YouTube oEmbed + live embeddability
 * (`isLiveNow: true`, `playableInEmbed: true`) and verified in-browser via
 * `https://www.youtube-nocookie.com/embed/{videoId}`.
 */
export const VERIFIED_YOUTUBE_CAMS: Readonly<Record<string, VerifiedYouTubeCam>> = {
  'cluj-napoca': {
    kind: 'youtube',
    id: 'cam-cluj-unirii',
    cityId: 'cluj-napoca',
    title: 'Piața Unirii — Cluj-Napoca',
    locationLabel: 'Cluj-Napoca · Transilvania',
    provider: 'Primăria Cluj-Napoca (Official)',
    videoId: 'LwVRtycuJaU',
  },
  brasov: {
    kind: 'youtube',
    id: 'cam-poiana-brasov',
    cityId: 'brasov',
    title: 'Poiana Brașov — Gondola 24/7',
    locationLabel: 'Brașov · Carpații Meridionali',
    provider: 'Webcam Poiana Brașov Gondola',
    videoId: 'JAbsKM4CvpE',
  },
  transfagarasan: {
    kind: 'youtube',
    id: 'cam-balea-lac',
    cityId: 'transfagarasan',
    title: 'Cabana Bâlea Lac (2,034 m)',
    locationLabel: 'Transfăgărășan · Munții Făgăraș',
    provider: 'Cabana Bâlea Lac Live',
    videoId: '87D-GzRNOq4',
  },
  postavarul: {
    kind: 'youtube',
    id: 'cam-postavarul',
    cityId: 'brasov',
    title: 'Masivul Postăvarul — Yager Chalet',
    locationLabel: 'Brașov · 1,700 m Alpine Ridge',
    provider: 'Yager Chalet Live',
    videoId: 'ksADnQTFs3Y',
  },
};

/** 4 verified live Romanian cams featured in the click-to-play 2×2 Multi-Cam Wall */
export const MULTI_CAM_WALL_STREAMS: readonly VerifiedYouTubeCam[] = [
  VERIFIED_YOUTUBE_CAMS['cluj-napoca'],
  VERIFIED_YOUTUBE_CAMS.brasov,
  VERIFIED_YOUTUBE_CAMS.transfagarasan,
  VERIFIED_YOUTUBE_CAMS.postavarul,
];

/**
 * Verified official public Romanian webcam portal links for cities & București zones
 * without a permanently fixed 24/7 embeddable YouTube video ID.
 */
const OFFICIAL_FALLBACKS: Readonly<Record<string, OfficialCamFallback>> = {
  bucuresti: {
    kind: 'external',
    label: 'București Public Webcams',
    provider: 'WebcamRomania.ro',
    url: 'https://webcamromania.ro/webcam-orase/',
    note: 'Official public urban feeds across București squares & boulevards.',
  },
  sibiu: {
    kind: 'external',
    label: 'Sibiu · Piața Mare Live',
    provider: 'WebcamRomania.ro',
    url: 'https://webcamromania.ro/webcam-orase/',
    note: 'Public camera feeds overlooking Piața Mare & Turnul Sfatului.',
  },
  sinaia: {
    kind: 'external',
    label: 'Sinaia · Cota 1400 & Cota 2000',
    provider: 'AlpinExpert / Valea Prahovei',
    url: 'https://www.alpinexpert.ro/',
    note: 'Live Bucegi alpine & gondola station cameras.',
  },
  constanta: {
    kind: 'external',
    label: 'Constanța & Mamaia Litoral Cams',
    provider: 'WebcamRomania.ro',
    url: 'https://webcamromania.ro/webcam-litoral/',
    note: 'Public Black Sea coast & Mamaia promenade cameras.',
  },
  timisoara: {
    kind: 'external',
    label: 'Timișoara Public Cams',
    provider: 'FreeCam.ro',
    url: 'https://www.freecam.ro/',
    note: 'Public cameras covering Piața Victoriei & central Timișoara.',
  },
  iasi: {
    kind: 'external',
    label: 'Iași · Piața Unirii Live',
    provider: 'FreeCam.ro',
    url: 'https://www.freecam.ro/',
    note: 'Public panoramic cameras overlooking central Iași.',
  },
  oradea: {
    kind: 'external',
    label: 'Oradea · Piața Unirii Live',
    provider: 'FreeCam.ro',
    url: 'https://www.freecam.ro/',
    note: 'Public cameras covering central Oradea & Crișul Repede.',
  },
};

export function getCameraSourceForCity(cityId: string, displayName: string): CityCamSource {
  const yt = VERIFIED_YOUTUBE_CAMS[cityId];
  if (yt) return yt;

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
    note: `Official public webcam directory & live weather telemetry for ${zoneName} (${sectorName}).`,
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
