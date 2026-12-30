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

function isWebGLSupported(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ||
      canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl');
    return gl !== null;
  } catch {
    return false;
  }
}

function renderWebGLFallback(mount: HTMLElement): void {
  document.documentElement.dataset.theme = 'day';
  mount.innerHTML = `
    <main class="webgl-fallback" role="main" aria-label="WebGL unavailable">
      <article class="webgl-fallback__card">
        <span class="webgl-fallback__kicker">RO3D · ROMÂNIA LIVE</span>
        <h1 class="webgl-fallback__title">3D Hardware Acceleration Unavailable</h1>
        <p class="webgl-fallback__copy">
          Your browser could not initialize a WebGL2 / WebGL graphics context required to render
          Romania’s interactive 3D topographic relief and sculpted urban maquettes.
        </p>
        <ul class="webgl-fallback__steps">
          <li>Enable <strong>Hardware Acceleration</strong> in your browser settings and reload.</li>
          <li>Try an updated desktop or mobile browser (Chrome, Edge, Safari, or Firefox).</li>
          <li>Check that GPU sandboxing or battery-saver restrictions are not blocking WebGL.</li>
        </ul>
        <div class="webgl-fallback__foot">
          <span>Crafted in Bucharest · ETTI UPB</span>
          <a href="https://open-meteo.com" target="_blank" rel="noopener noreferrer">Open-Meteo ↗</a>
        </div>
      </article>
    </main>
  `;
}

function bootstrap(): void {
  if (!isWebGLSupported()) {
    renderWebGLFallback(hudRoot!);
    return;
  }

  let settings: AppSettings = loadSettings();
  const sound = new SoundEngine();

  function applyAudioSettings(s: AppSettings): void {
    sound.setMuted(s.muted);
    sound.setVolume(s.volume / 100);
    sound.setSfxEnabled(s.sfxEnabled);
    sound.setAmbientEnabled(s.ambientEnabled);
  }

  function applyAccessibilityAttributes(s: AppSettings): void {
    document.documentElement.dataset.reduceMotion = String(s.reduceMotion);
    document.documentElement.dataset.reduceTransparency = String(s.reduceTransparency);
  }

  applyAudioSettings(settings);
  applyAccessibilityAttributes(settings);

  let hud: Hud | null = null;
  let stage: Stage;

  try {
    stage = new Stage(webglMount!, {
      onModeChange: (mode, cityConfig) => {
        hud?.setMode(mode, cityConfig);
      },
      onCitySubViewChange: (subView) => {
        hud?.setCitySubView(subView);
      },
      onTransitionVeil: (opacity) => {
        hud?.setTransitionVeil(opacity);
      },
      onLoadingProgress: (state) => {
        hud?.setLoadingProgress(state);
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
      onRouteChange: (profile) => {
        hud?.setRouteProfile(profile);
      },
      onTourStateChange: (tourState) => {
        hud?.setTourState(tourState);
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
  } catch {
    sound.dispose();
    renderWebGLFallback(hudRoot!);
    return;
  }

  function applyStageSettings(s: AppSettings): void {
    stage.setGraphicsQuality(s.graphicsQuality);
    stage.setContourIntensity(s.contourIntensity);
    stage.setWeatherFxEnabled(s.weatherFxEnabled);
    stage.setSeismicEnabled(s.seismicEnabled);
    stage.setReducedMotion(s.reduceMotion);
    stage.setMoodOverride(s.moodOverride);
  }

  hud = new Hud(hudRoot!, {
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
    onToggleRoute: (enabled) => {
      if (enabled) {
        const selected = stage.getSelectedCountryCityId();
        const fromId = selected ?? 'bucuresti';
        const toId = fromId === 'cluj-napoca' ? 'bucuresti' : 'cluj-napoca';
        stage.setRoute(fromId, toId);
      } else {
        stage.clearRoute();
      }
    },
    onSelectRoute: (fromId, toId) => {
      stage.setRoute(fromId, toId);
    },
    onHoverRouteRatio: (t) => {
      stage.setRouteHoverRatio(t);
    },
    onToggleTour: () => {
      if (stage.isTourActive()) {
        stage.stopTour(true);
      } else {
        stage.startTour();
      }
    },
    onTourTogglePause: () => {
      stage.toggleTourPause();
    },
    onTourNext: () => {
      stage.nextTourStop();
    },
    onTourStop: () => {
      stage.stopTour(true);
    },
    onCapturePostcard: (meta) => stage.capturePostcardPng(meta),
    onEnter3DCity: (cityId) => {
      stage.enter3DCityById(cityId);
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
      applyAccessibilityAttributes(settings);

      stage.setContourIntensity(settings.contourIntensity);
      stage.setWeatherFxEnabled(settings.weatherFxEnabled);
      stage.setSeismicEnabled(settings.seismicEnabled);
      stage.setReducedMotion(settings.reduceMotion);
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
    onResetOverview: () => {
      stage.resetOverview();
    },
    onCityBackStep: (isPanelOpen) => {
      stage.handleCityBackStep(isPanelOpen);
    },
  });

  // Apply reduced motion immediately before initial GLB load & camera animation
  stage.setReducedMotion(settings.reduceMotion);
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
}

bootstrap();
