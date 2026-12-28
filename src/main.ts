import './styles.css';
import { Stage } from './scene/Stage';
import { Hud } from './ui/Hud';
import { ROMANIAN_CITIES } from './data/cities';
import { syncLiveStreamStatus } from './data/cameras';
import { SoundEngine } from './services/audio';
import { loadSettings, saveSettings, type AppSettings } from './services/settings';

const webglMount = document.getElementById('webgl-mount');
const hudRoot = document.getElementById('hud-root');

if (!webglMount || !hudRoot) {
  throw new Error('RO3D bootstrap failed: missing #webgl-mount or #hud-root container.');
}

let settings: AppSettings = loadSettings();
const sound = new SoundEngine();

function applyAudioSettings(s: AppSettings): void {
  sound.setMuted(s.muted);
  sound.setVolume(s.volume / 100);
  sound.setSfxEnabled(s.sfxEnabled);
  sound.setAmbientEnabled(s.ambientEnabled);
}

applyAudioSettings(settings);

let hud: Hud | null = null;

const stage = new Stage(webglMount, {
  onModeChange: (mode, cityConfig) => {
    hud?.setMode(mode, cityConfig);
  },
  onCitySubViewChange: (subView) => {
    hud?.setCitySubView(subView);
  },
  onTransitionVeil: (opacity) => {
    hud?.setTransitionVeil(opacity);
  },
  onHoverChange: (tooltip) => {
    hud?.updateTooltip(tooltip);
  },
  onSelectCityChange: (city, weather) => {
    hud?.setSelectedCity(city, weather);
  },
  onSelectSectorChange: (sector, weather) => {
    hud?.setSelectedSector(sector, weather);
  },
  onSelectZoneChange: (zone, weather) => {
    hud?.setSelectedZone(zone, weather);
  },
  onSelectWindyGpsCam: (cam, weather) => {
    hud?.setSelectedWindyGpsCam(cam, weather);
  },
  onCityLodFrame: (lod) => {
    hud?.updateCityLod(lod);
  },
  onSolarChange: (solar) => {
    hud?.setSolarState(solar);
  },
  onWeatherLoaded: (weatherMap) => {
    hud?.setWeatherMap(weatherMap);
  },
  onMoodOverrideReset: () => {
    if (settings.moodOverride !== 'auto') {
      settings = { ...settings, moodOverride: 'auto' };
      saveSettings(settings);
      hud?.syncSettings(settings);
    }
  },
  onAudioSelectTap: () => sound.playSelectTap(),
  onAudioFlyIn: () => sound.playFlyInWhoosh(),
  onAudioZoomOut: () => sound.playZoomOutSwoop(),
  onAudioCityEnter: () => sound.playCityEnterSwell(),
});

function applyStageSettings(s: AppSettings): void {
  stage.setGraphicsQuality(s.graphicsQuality);
  stage.setContourIntensity(s.contourIntensity);
  stage.setWeatherFxEnabled(s.weatherFxEnabled);
  stage.setSeismicEnabled(s.seismicEnabled);
  stage.setMoodOverride(s.moodOverride);
}

hud = new Hud(hudRoot, {
  cities: ROMANIAN_CITIES,
  initialSettings: settings,
  onSelectCity: (cityId) => {
    stage.selectCountryCity(cityId);
  },
  onHoverCity: (cityId) => {
    stage.setExternalHoverCity(cityId);
  },
  onFocusSector: (sectorId) => {
    void stage.focusCitySector(sectorId);
  },
  onSelectZone: (zoneId) => {
    void stage.flyToCityZone(zoneId);
  },
  onHoverZone: (zoneId) => {
    stage.setExternalHoverZone(zoneId);
  },
  onSolarHourInput: (hour) => {
    stage.setSimulatedSolarHour(hour);
  },
  onResetLiveSolar: () => {
    sound.playSelectTap();
    stage.setLiveSolarMode();
  },
  onToggleWeatherFx: (enabled) => {
    settings = { ...settings, weatherFxEnabled: enabled };
    saveSettings(settings);
    stage.setWeatherFxEnabled(enabled);
  },
  onToggleSeismic: (enabled) => {
    settings = { ...settings, seismicEnabled: enabled };
    saveSettings(settings);
    stage.setSeismicEnabled(enabled);
  },
  onToggleLive247Only: (enabled) => {
    stage.setLive247Only(enabled);
  },
  onEnterBucuresti3D: () => {
    stage.enterBucuresti3D();
  },
  onToggleMute: () => {
    const nextMuted = !settings.muted;
    const nextVolume = !nextMuted && settings.volume === 0 ? 65 : settings.volume;
    settings = { ...settings, muted: nextMuted, volume: nextVolume };
    saveSettings(settings);
    applyAudioSettings(settings);
    hud?.syncSettings(settings);
    if (!nextMuted) {
      sound.playSelectTap();
    }
  },
  onSettingsChange: (next) => {
    const prevMood = settings.moodOverride;
    const prevQuality = settings.graphicsQuality;
    settings = { ...next };
    saveSettings(settings);
    applyAudioSettings(settings);

    stage.setContourIntensity(settings.contourIntensity);
    stage.setWeatherFxEnabled(settings.weatherFxEnabled);
    stage.setSeismicEnabled(settings.seismicEnabled);
    if (settings.graphicsQuality !== prevQuality) {
      stage.setGraphicsQuality(settings.graphicsQuality);
    }
    if (settings.moodOverride !== prevMood) {
      stage.setMoodOverride(settings.moodOverride);
    }
  },
  onSelectTap: () => {
    sound.playSelectTap();
  },
  onRandomTeleport: () => {
    stage.randomTeleport();
  },
  onResetOverview: () => {
    stage.resetOverview();
  },
  onCityBackStep: (isPanelOpen) => {
    stage.handleCityBackStep(isPanelOpen);
  },
});

stage.start();
void stage.init().then(() => {
  applyStageSettings(settings);
});

// Self-healing live status check & channel failover on boot
void syncLiveStreamStatus().then((updated) => {
  if (updated) {
    hud?.refreshLiveStreams();
  }
});

window.addEventListener('beforeunload', () => {
  hud?.dispose();
  stage.dispose();
  sound.dispose();
});
