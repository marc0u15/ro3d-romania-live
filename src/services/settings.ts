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
}

const STORAGE_KEY = 'ro3d_romania_live_settings_v1';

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
};

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;

    const mood: MoodOverride =
      parsed.moodOverride === 'day' ||
      parsed.moodOverride === 'twilight' ||
      parsed.moodOverride === 'night' ||
      parsed.moodOverride === 'auto'
        ? parsed.moodOverride
        : DEFAULT_SETTINGS.moodOverride;

    const quality: GraphicsQuality =
      parsed.graphicsQuality === 'high' ||
      parsed.graphicsQuality === 'performance' ||
      parsed.graphicsQuality === 'auto'
        ? parsed.graphicsQuality
        : DEFAULT_SETTINGS.graphicsQuality;

    return {
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : DEFAULT_SETTINGS.muted,
      volume:
        typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
          ? Math.max(0, Math.min(100, Math.round(parsed.volume)))
          : DEFAULT_SETTINGS.volume,
      sfxEnabled:
        typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : DEFAULT_SETTINGS.sfxEnabled,
      ambientEnabled:
        typeof parsed.ambientEnabled === 'boolean'
          ? parsed.ambientEnabled
          : DEFAULT_SETTINGS.ambientEnabled,
      moodOverride: mood,
      graphicsQuality: quality,
      weatherFxEnabled:
        typeof parsed.weatherFxEnabled === 'boolean'
          ? parsed.weatherFxEnabled
          : DEFAULT_SETTINGS.weatherFxEnabled,
      seismicEnabled:
        typeof parsed.seismicEnabled === 'boolean'
          ? parsed.seismicEnabled
          : DEFAULT_SETTINGS.seismicEnabled,
      contourIntensity:
        typeof parsed.contourIntensity === 'number' && Number.isFinite(parsed.contourIntensity)
          ? Math.max(0, Math.min(100, Math.round(parsed.contourIntensity)))
          : DEFAULT_SETTINGS.contourIntensity,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}
