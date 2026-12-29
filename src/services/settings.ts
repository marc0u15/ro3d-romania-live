export type MoodOverride = 'auto' | 'day' | 'twilight' | 'night';
export type GraphicsQuality = 'auto' | 'high' | 'performance';

export interface AppSettings {
  muted: boolean;
  volume: number; // 0..100
  sfxEnabled: boolean;
  ambientEnabled: boolean;
  moodOverride: MoodOverride;
  graphicsQuality: GraphicsQuality;
  weatherFxEnabled: boolean;
  seismicEnabled: boolean;
  contourIntensity: number; // 0..100
  reduceMotion: boolean;
  reduceTransparency: boolean;
}

const STORAGE_KEY = 'ro3d_romania_live_settings_v1';

function detectSystemReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

export const DEFAULT_SETTINGS: AppSettings = {
  muted: false,
  volume: 65,
  sfxEnabled: true,
  ambientEnabled: false,
  moodOverride: 'auto',
  graphicsQuality: 'auto',
  weatherFxEnabled: true,
  seismicEnabled: false,
  contourIntensity: 75,
  reduceMotion: false,
  reduceTransparency: false,
};

export function loadSettings(): AppSettings {
  const systemReduceMotion = detectSystemReducedMotion();
  const baseDefaults: AppSettings = {
    ...DEFAULT_SETTINGS,
    reduceMotion: systemReduceMotion,
  };

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return baseDefaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;

    const mood: MoodOverride =
      parsed.moodOverride === 'day' ||
      parsed.moodOverride === 'twilight' ||
      parsed.moodOverride === 'night' ||
      parsed.moodOverride === 'auto'
        ? parsed.moodOverride
        : baseDefaults.moodOverride;

    const quality: GraphicsQuality =
      parsed.graphicsQuality === 'high' ||
      parsed.graphicsQuality === 'performance' ||
      parsed.graphicsQuality === 'auto'
        ? parsed.graphicsQuality
        : baseDefaults.graphicsQuality;

    return {
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : baseDefaults.muted,
      volume:
        typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
          ? Math.max(0, Math.min(100, Math.round(parsed.volume)))
          : baseDefaults.volume,
      sfxEnabled:
        typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : baseDefaults.sfxEnabled,
      ambientEnabled:
        typeof parsed.ambientEnabled === 'boolean'
          ? parsed.ambientEnabled
          : baseDefaults.ambientEnabled,
      moodOverride: mood,
      graphicsQuality: quality,
      weatherFxEnabled:
        typeof parsed.weatherFxEnabled === 'boolean'
          ? parsed.weatherFxEnabled
          : baseDefaults.weatherFxEnabled,
      seismicEnabled:
        typeof parsed.seismicEnabled === 'boolean'
          ? parsed.seismicEnabled
          : baseDefaults.seismicEnabled,
      contourIntensity:
        typeof parsed.contourIntensity === 'number' && Number.isFinite(parsed.contourIntensity)
          ? Math.max(0, Math.min(100, Math.round(parsed.contourIntensity)))
          : baseDefaults.contourIntensity,
      reduceMotion:
        typeof parsed.reduceMotion === 'boolean' ? parsed.reduceMotion : systemReduceMotion,
      reduceTransparency:
        typeof parsed.reduceTransparency === 'boolean'
          ? parsed.reduceTransparency
          : baseDefaults.reduceTransparency,
    };
  } catch {
    return baseDefaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}
