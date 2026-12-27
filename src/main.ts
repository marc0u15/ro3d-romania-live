import './styles.css';
import { Stage } from './scene/Stage';
import { Hud } from './ui/Hud';
import { ROMANIAN_CITIES } from './data/cities';

const webglMount = document.getElementById('webgl-mount');
const hudRoot = document.getElementById('hud-root');

if (!webglMount || !hudRoot) {
  throw new Error('RO3D bootstrap failed: missing #webgl-mount or #hud-root container.');
}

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
  onCityLodFrame: (lod) => {
    hud?.updateCityLod(lod);
  },
  onSolarChange: (solar) => {
    hud?.setSolarState(solar);
  },
  onWeatherLoaded: (weatherMap) => {
    hud?.setWeatherMap(weatherMap);
  },
});

hud = new Hud(hudRoot, {
  cities: ROMANIAN_CITIES,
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
    stage.setLiveSolarMode();
  },
  onToggleWeatherFx: (enabled) => {
    stage.setWeatherFxEnabled(enabled);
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
void stage.init();

window.addEventListener('beforeunload', () => {
  hud?.dispose();
  stage.dispose();
});
