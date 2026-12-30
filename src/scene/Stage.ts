import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Atmosphere } from './Atmosphere';
import { CameraController } from './CameraController';
import { RomaniaMap } from './RomaniaMap';
import { CityBeacons } from './CityBeacons';
import { CityScene, type ProjectedSectorLabel } from './CityScene';
import { WeatherFX } from './WeatherFX';
import { SeismicLayer } from './SeismicLayer';
import { RouteArcLayer, type RouteProfileData } from './RouteArcLayer';
import { computeSolarState, type SolarState } from './SolarLight';
import {
  fetchRecentRomaniaEarthquakes,
  formatSeismicTimeAgo,
} from '../services/seismic';
import type { MapLayer } from './MapLayer';
import { ROMANIAN_CITIES } from '../data/cities';
import { getCity3DConfig } from '../data/cityRegistry';
import {
  getVerifiedLiveStreamsForCityZone,
  hasVerifiedLive247Stream,
} from '../data/cameras';
import { fetchNearbyWindyWebcams, type WindyWebcam } from '../services/webcams';
import type {
  City3DConfig,
  CityCameraZone,
  CitySectorLabel,
  RomanianCity,
} from '../data/types';
import {
  fetchAllCitiesWeather,
  getBucharestNowParts,
  type CityWeather,
} from '../services/weather';
import type { GraphicsQuality, MoodOverride } from '../services/settings';

const BG_NIGHT = new THREE.Color(0x0e1017);
const BG_DUSK = new THREE.Color(0x181614);
const BG_DAY = new THREE.Color(0xf7efe2);
const INITIAL_BG_HEX = 0x0e1017;
const FOG_DENSITY = 0.0115;

const TOUR_CITY_IDS = [
  'bucuresti',
  'brasov',
  'cluj-napoca',
  'sibiu',
  'transfagarasan',
  'timisoara',
  'constanta',
] as const;
const TOUR_DWELL_MS = 6500;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

function detectMobileDevice(): boolean {
  return (
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches) ||
    window.innerWidth < 768
  );
}

export type SceneMode = 'country' | 'city';
export type CitySubView = 'overview' | 'sector' | 'zone';

export interface HoverTooltipState {
  kind: 'country-city' | 'city-zone';
  title: string;
  subtitle: string;
  metaLeft: string;
  metaRight: string;
  weatherLine?: string;
  badge?: string;
  screenX: number;
  screenY: number;
}

export interface CityLodHudState {
  cameraDist: number;
  closeLod: number;
  sectors: ProjectedSectorLabel[];
}

export interface LoadingProgressState {
  visible: boolean;
  label: string;
  percent: number;
}

export interface TourState {
  active: boolean;
  paused: boolean;
  index: number;
  total: number;
  cityName: string;
  region: string;
}

export interface PostcardMeta {
  title: string;
  subtitle: string;
  slug?: string;
}

export interface StageCallbacks {
  onModeChange?: (mode: SceneMode, cityConfig: City3DConfig | null) => void;
  onCitySubViewChange?: (subView: CitySubView) => void;
  onTransitionVeil?: (opacity: number) => void;
  onLoadingProgress?: (state: LoadingProgressState) => void;
  onHoverChange?: (tooltip: HoverTooltipState | null) => void;
  onSelectCityChange?: (city: RomanianCity | null, weather: CityWeather | undefined) => void;
  onSelectSectorChange?: (sector: CitySectorLabel | null, weather: CityWeather | undefined) => void;
  onSelectZoneChange?: (zone: CityCameraZone | null, weather: CityWeather | undefined) => void;
  onSelectWindyGpsCam?: (cam: WindyWebcam | null, weather: CityWeather | undefined) => void;
  onCityLodFrame?: (lod: CityLodHudState) => void;
  onSolarChange?: (solar: SolarState) => void;
  onWeatherLoaded?: (weatherMap: ReadonlyMap<string, CityWeather>) => void;
  onRouteChange?: (profile: RouteProfileData | null) => void;
  onTourStateChange?: (state: TourState) => void;
  onMoodOverrideReset?: () => void;
  onAudioFlyIn?: () => void;
  onAudioZoomOut?: () => void;
  onAudioCityEnter?: () => void;
  onAudioSelectTap?: () => void;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function syncUrlHash(slug: string | null): void {
  const targetHash = slug ? `#${slug}` : '';
  if (window.location.hash !== targetHash) {
    const nextUrl = targetHash
      ? `${window.location.pathname}${window.location.search}${targetHash}`
      : `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, '', nextUrl);
  }
}

export class Stage {
  public readonly scene: THREE.Scene;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly cameraController: CameraController;

  private readonly container: HTMLElement;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly atmosphere: Atmosphere;
  private readonly romaniaMap: RomaniaMap;
  private readonly callbacks: StageCallbacks;
  private readonly sceneBgColor = new THREE.Color(INITIAL_BG_HEX);
  private readonly sceneFog: THREE.FogExp2;

  private readonly countryLayers: MapLayer[] = [];
  private readonly cityScenes = new Map<string, CityScene>();

  private cityBeacons: CityBeacons | null = null;
  private weatherFX: WeatherFX | null = null;
  private seismicLayer: SeismicLayer | null = null;
  private routeArcLayer: RouteArcLayer | null = null;
  private seismicLoaded = false;
  private seismicEnabled = false;
  private weatherMap: ReadonlyMap<string, CityWeather> = new Map();

  private tourActive = false;
  private tourPaused = false;
  private tourIndex = 0;
  private tourTimerId: number | null = null;

  private activeCityScene: CityScene | null = null;
  private mode: SceneMode = 'country';
  private citySubView: CitySubView = 'overview';
  private isTransitioning = false;

  private isLiveSolar = true;
  private live247Only = false;
  private reducedMotion = false;
  private moodOverride: MoodOverride = 'auto';
  private graphicsQuality: GraphicsQuality = 'auto';
  private solarState: SolarState;
  private liveClockTimerId: number | null = null;

  private pointerHoverIndex = -1;
  private pointerHoverWindyIndex = -1;
  private pointerHoverSeismicIndex = -1;
  private externalHoverIndex = -1;
  private pendingCityId: string | null = null;
  private selectedCityId: string | null = null;
  private selectedSectorId: string | null = null;
  private selectedZoneId: string | null = null;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2(-99, -99);
  private readonly projectedVec = new THREE.Vector3();
  private pointerDownPos = { x: 0, y: 0 };
  private isPointerOverCanvas = false;

  private animationFrameId: number | null = null;
  private startTimeMs = 0;
  private lastFrameMs = 0;
  private isDisposed = false;

  private readonly onResizeBound: () => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onPointerLeaveBound: () => void;
  private readonly onHashChangeBound: () => void;

  constructor(container: HTMLElement, callbacks: StageCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const isMobile = detectMobileDevice();
    const initialProfile = this.computeGraphicsProfile('auto');
    const pixelRatio = initialProfile.dpr;

    this.scene = new THREE.Scene();
    this.scene.background = this.sceneBgColor;
    this.sceneFog = new THREE.FogExp2(INITIAL_BG_HEX, FOG_DENSITY);
    this.scene.fog = this.sceneFog;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    container.appendChild(this.renderer.domElement);

    this.cameraController = new CameraController(this.renderer.domElement, width, height);

    this.atmosphere = new Atmosphere(pixelRatio);
    this.scene.add(this.atmosphere.group);

    this.romaniaMap = new RomaniaMap();
    this.scene.add(this.romaniaMap.group);

    // Mobile-safe FBO: disable MSAA & HalfFloat on mobile GPUs (iOS Safari / Adreno / Mali)
    // so framebuffer completeness NEVER fails even if the user manually picks High quality.
    this.renderTarget = new THREE.WebGLRenderTarget(width, height, {
      type: isMobile ? THREE.UnsignedByteType : THREE.HalfFloatType,
      samples: isMobile ? 0 : 4,
    });

    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(this.scene, this.cameraController.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5))),
      0.38,
      0.36,
      0.92,
    );
    this.bloomPass.enabled = initialProfile.bloomEnabled;
    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);

    const nowParts = getBucharestNowParts();
    this.solarState = computeSolarState(nowParts.fractionalHour, true, nowParts);
    this.applySolarState(this.solarState);

    this.onResizeBound = this.handleResize.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onPointerLeaveBound = this.handlePointerLeave.bind(this);
    this.onHashChangeBound = () => {
      void this.applyDeepLinkHash(window.location.hash);
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('hashchange', this.onHashChangeBound);
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMoveBound);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDownBound);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUpBound);
    this.renderer.domElement.addEventListener('pointerleave', this.onPointerLeaveBound);
  }

  public async init(): Promise<void> {
    this.callbacks.onLoadingProgress?.({
      visible: true,
      label: 'Loading Romania relief…',
      percent: 4,
    });
    const terrainMesh = await this.romaniaMap.load(
      this.sceneBgColor.getHex(),
      FOG_DENSITY,
      (ratio) => {
        if (this.isDisposed) return;
        this.callbacks.onLoadingProgress?.({
          visible: true,
          label: 'Loading Romania relief…',
          percent: Math.round(ratio * 100),
        });
      },
    );
    if (this.isDisposed) return;

    this.cityBeacons = new CityBeacons(ROMANIAN_CITIES, terrainMesh);
    this.cityBeacons.setReducedMotion(this.reducedMotion);
    this.scene.add(this.cityBeacons.group);
    this.registerCountryLayer(this.cityBeacons);

    const pixelRatio = this.computeGraphicsProfile(this.graphicsQuality).dpr;
    this.weatherFX = new WeatherFX(this.cityBeacons.records, pixelRatio);
    this.scene.add(this.weatherFX.group);
    this.registerCountryLayer(this.weatherFX);

    this.seismicLayer = new SeismicLayer(terrainMesh);
    this.seismicLayer.setUserEnabled(this.seismicEnabled);
    this.seismicLayer.setReducedMotion(this.reducedMotion);
    this.scene.add(this.seismicLayer.group);
    this.registerCountryLayer(this.seismicLayer);
    if (this.seismicEnabled) {
      this.ensureSeismicLoaded();
    }

    this.routeArcLayer = new RouteArcLayer(terrainMesh);
    this.routeArcLayer.setReducedMotion(this.reducedMotion);
    this.scene.add(this.routeArcLayer.group);
    this.registerCountryLayer(this.routeArcLayer);

    this.applySolarState(this.solarState);
    this.callbacks.onLoadingProgress?.({
      visible: false,
      label: 'Loading Romania relief…',
      percent: 100,
    });

    this.liveClockTimerId = window.setInterval(() => {
      if (this.isLiveSolar && !this.isDisposed) {
        const parts = getBucharestNowParts();
        this.applySolarState(computeSolarState(parts.fractionalHour, true, parts));
      }
    }, 15_000);

    void fetchAllCitiesWeather(ROMANIAN_CITIES).then((map) => {
      if (this.isDisposed) return;
      this.weatherMap = map;
      this.weatherFX?.applyWeather(map);
      this.callbacks.onWeatherLoaded?.(map);

      if (this.mode === 'country' && this.selectedCityId) {
        const rec = this.cityBeacons?.getRecordById(this.selectedCityId);
        if (rec) {
          this.callbacks.onSelectCityChange?.(rec.city, map.get(rec.city.id));
        }
      }
    });

    if (this.pendingCityId) {
      const queued = this.pendingCityId;
      this.pendingCityId = null;
      this.selectCountryCity(queued);
    } else if (window.location.hash) {
      void this.applyDeepLinkHash(window.location.hash);
    }
  }

  public registerCountryLayer(layer: MapLayer): void {
    this.countryLayers.push(layer);
  }

  public start(): void {
    if (this.animationFrameId !== null || this.isDisposed) return;
    this.startTimeMs = performance.now();
    this.lastFrameMs = this.startTimeMs;
    this.tick(this.startTimeMs);
  }

  public getSolarState(): SolarState {
    return this.solarState;
  }

  public getCityWeather(cityId: string): CityWeather | undefined {
    return this.weatherMap.get(cityId);
  }

  public setSimulatedSolarHour(localHour: number): void {
    this.isLiveSolar = false;
    if (this.moodOverride !== 'auto') {
      this.moodOverride = 'auto';
      this.callbacks.onMoodOverrideReset?.();
    }
    const nowParts = getBucharestNowParts();
    this.applySolarState(computeSolarState(localHour, false, nowParts));
  }

  public setLiveSolarMode(): void {
    this.isLiveSolar = true;
    if (this.moodOverride !== 'auto') {
      this.moodOverride = 'auto';
      this.callbacks.onMoodOverrideReset?.();
    }
    const nowParts = getBucharestNowParts();
    this.applySolarState(computeSolarState(nowParts.fractionalHour, true, nowParts));
  }

  public setMoodOverride(mood: MoodOverride): void {
    this.moodOverride = mood;
    const nowParts = getBucharestNowParts();
    if (mood === 'auto') {
      this.isLiveSolar = true;
      this.applySolarState(computeSolarState(nowParts.fractionalHour, true, nowParts));
      return;
    }
    const presetHour = mood === 'day' ? 12.25 : mood === 'twilight' ? 16.5 : 22.5;
    this.isLiveSolar = false;
    this.applySolarState(computeSolarState(presetHour, false, nowParts));
  }

  private computeGraphicsProfile(quality: GraphicsQuality): { dpr: number; bloomEnabled: boolean } {
    const rawDpr = window.devicePixelRatio || 1;
    if (quality === 'performance') {
      return { dpr: 1, bloomEnabled: false };
    }
    if (quality === 'high') {
      return { dpr: Math.min(rawDpr, 2), bloomEnabled: true };
    }
    // Auto mode: detect mobile / touch / low-power devices -> disable bloom & cap DPR to 1.5
    const isMobile = detectMobileDevice();
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
    const isLowPowerCpu = typeof cores === 'number' && cores > 0 && cores <= 4;
    if (isMobile || isLowPowerCpu) {
      return { dpr: Math.min(rawDpr, 1.5), bloomEnabled: false };
    }
    return { dpr: Math.min(rawDpr, 2), bloomEnabled: true };
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.graphicsQuality = quality;
    const { dpr, bloomEnabled } = this.computeGraphicsProfile(quality);

    this.renderer.setPixelRatio(dpr);
    this.composer.setPixelRatio(dpr);
    this.atmosphere.setPixelRatio(dpr);
    this.weatherFX?.setPixelRatio(dpr);
    this.bloomPass.enabled = bloomEnabled;

    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(
      Math.max(1, Math.floor(width * 0.5)),
      Math.max(1, Math.floor(height * 0.5)),
    );
  }

  public setContourIntensity(percent0to100: number): void {
    this.romaniaMap.setContourIntensity(percent0to100 / 100);
  }

  public setWeatherFxEnabled(enabled: boolean): void {
    this.weatherFX?.setUserEnabled(enabled);
  }

  public setSeismicEnabled(enabled: boolean): void {
    this.seismicEnabled = enabled;
    this.seismicLayer?.setUserEnabled(enabled);
    if (enabled) {
      this.ensureSeismicLoaded();
    } else {
      this.pointerHoverSeismicIndex = -1;
      this.seismicLayer?.setHovered(-1);
    }
  }

  private ensureSeismicLoaded(): void {
    if (this.seismicLoaded || !this.seismicLayer) return;
    this.seismicLoaded = true;
    void fetchRecentRomaniaEarthquakes().then((events) => {
      if (this.isDisposed || !this.seismicLayer) return;
      this.seismicLayer.applyEvents(events);
      this.seismicLayer.setSolarState(this.solarState);
    });
  }

  public setLive247Only(enabled: boolean): void {
    this.live247Only = enabled;
    this.cityBeacons?.setLive247Only(enabled);
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    this.cameraController.setReducedMotion(enabled);
    this.cityBeacons?.setReducedMotion(enabled);
    this.seismicLayer?.setReducedMotion(enabled);
    this.routeArcLayer?.setReducedMotion(enabled);
    for (const cs of this.cityScenes.values()) {
      cs.setReducedMotion(enabled);
    }
  }

  public enter3DCityById(cityId: string): void {
    const city = ROMANIAN_CITIES.find((c) => c.id === cityId);
    if (city && getCity3DConfig(city.id)) {
      void this.enter3DCity(city, true);
    }
  }

  public enterBucuresti3D(): void {
    this.enter3DCityById('bucuresti');
  }

  private applySolarState(solar: SolarState): void {
    this.solarState = solar;

    const elev = solar.centerSunElevDeg;
    const duskBlend = smoothstep(-7.0, 0.5, elev);
    const dayBlend = smoothstep(0.5, 8.5, elev);

    // Smoothly transition backdrop & fog across Warm Midnight (#0E1017) -> Warm Dusk (#181614) -> Daylight Ceramic (#F4F0E8)
    this.sceneBgColor.copy(BG_NIGHT).lerp(BG_DUSK, duskBlend).lerp(BG_DAY, dayBlend);
    this.sceneFog.color.copy(this.sceneBgColor);

    // Modulate UnrealBloomPass cleanly down to 0.0 in Daylight Ceramic (and disabled in Performance / low-power Auto)
    const { bloomEnabled } = this.computeGraphicsProfile(this.graphicsQuality);
    const darkBloom = THREE.MathUtils.lerp(0.38, 0.34, duskBlend);
    this.bloomPass.strength = bloomEnabled ? THREE.MathUtils.lerp(darkBloom, 0.0, dayBlend) : 0;
    this.bloomPass.enabled = bloomEnabled;
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(1.14, 1.06, dayBlend);

    this.romaniaMap.setFogColor(this.sceneBgColor);
    this.romaniaMap.setSolarState(solar);
    this.cityBeacons?.setSolarState(solar);
    this.atmosphere.setSolarState(solar);
    this.weatherFX?.setLiveMode(solar.isLive);
    this.weatherFX?.setSolarState(solar);
    this.seismicLayer?.setSolarState(solar);
    this.routeArcLayer?.setSolarState(solar);

    for (const cs of this.cityScenes.values()) {
      cs.setFogColor(this.sceneBgColor);
      cs.setSolarState(solar);
    }

    document.documentElement.dataset.theme = solar.hudTheme;
    this.callbacks.onSolarChange?.(solar);
  }

  public async applyDeepLinkHash(rawHash: string): Promise<void> {
    const slug = rawHash.replace(/^#/, '').trim().toLowerCase();
    if (!slug) return;

    // Support `#sector-1..6` (București direct sector deep link)
    if (/^sector-[1-6]$/.test(slug)) {
      const buc = ROMANIAN_CITIES.find((c) => c.id === 'bucuresti');
      if (!buc) return;
      if (this.mode !== 'city' || this.activeCityScene?.config.id !== 'bucuresti') {
        if (this.mode === 'city') await this.exitToCountry();
        await this.enter3DCity(buc, false);
      }
      await this.focusCitySector(slug);
      return;
    }

    // Support `#<citySlug>/<zoneOrDistrictId>` (e.g. `#brasov/piata-sfatului`, `#brasov/muntele-tampa`)
    if (slug.includes('/')) {
      const [citySlug, subId] = slug.split('/', 2);
      const city = ROMANIAN_CITIES.find((c) => c.id === citySlug);
      const cfg = city ? getCity3DConfig(city.id) : undefined;
      if (city && cfg && subId) {
        if (this.mode !== 'city' || this.activeCityScene?.config.id !== city.id) {
          if (this.mode === 'city') await this.exitToCountry();
          await this.enter3DCity(city, false);
        }
        if (cfg.zones.some((z) => z.id === subId)) {
          await this.flyToCityZone(subId);
        } else if (cfg.sectors.some((s) => s.id === subId)) {
          await this.focusCitySector(subId);
        }
        return;
      }
    }

    const matchedCity = ROMANIAN_CITIES.find((c) => c.id === slug);
    if (matchedCity) {
      this.selectCountryCity(matchedCity.id);
    }
  }

  public getMode(): SceneMode {
    return this.mode;
  }

  public getCitySubView(): CitySubView {
    return this.citySubView;
  }

  private setCitySubView(next: CitySubView): void {
    this.citySubView = next;
    this.callbacks.onCitySubViewChange?.(next);
  }

  private getOrCreateCityScene(citySlug: string): CityScene | null {
    const existing = this.cityScenes.get(citySlug);
    if (existing) return existing;

    const config = getCity3DConfig(citySlug);
    if (!config) return null;

    const sceneInstance = new CityScene(config);
    sceneInstance.setFogColor(this.sceneBgColor);
    sceneInstance.setSolarState(this.solarState);
    sceneInstance.setReducedMotion(this.reducedMotion);
    this.scene.add(sceneInstance.group);
    this.cityScenes.set(citySlug, sceneInstance);
    return sceneInstance;
  }

  public selectCountryCity(cityId: string): void {
    if (this.isTransitioning) return;
    if (this.tourActive) {
      this.stopTour(false);
    }
    if (!this.cityBeacons) {
      this.pendingCityId = cityId;
      return;
    }
    const record = this.cityBeacons.getRecordById(cityId);
    if (!record) return;

    if (record.city.has3DCity && getCity3DConfig(record.city.id) && !this.live247Only) {
      void this.enter3DCity(record.city, true);
      return;
    }

    if (this.mode === 'city') {
      void this.exitToCountry(cityId);
      return;
    }

    this.selectedCityId = record.city.id;
    this.cityBeacons.setSelected(record.index);
    syncUrlHash(record.city.id);
    this.callbacks.onAudioSelectTap?.();
    this.callbacks.onAudioFlyIn?.();
    this.callbacks.onSelectCityChange?.(record.city, this.weatherMap.get(record.city.id));

    const offset = record.city.cameraOffset ?? { x: 0.6, y: 2.2, z: 2.85 };
    const targetPos = new THREE.Vector3(
      record.position.x,
      record.position.y + 0.14,
      record.position.z,
    );
    const cameraPos = new THREE.Vector3(
      record.position.x + offset.x,
      record.position.y + offset.y,
      record.position.z + offset.z,
    );

    void this.cameraController.flyTo(cameraPos, targetPos, 1100);
  }

  public getSelectedCountryCityId(): string | null {
    return this.mode === 'country' ? this.selectedCityId : null;
  }

  // ---------------------------------------------------------------------------
  // MODULAR 3D ROUTE ARC & CARPATHIAN ELEVATION PROFILE
  // ---------------------------------------------------------------------------
  public setRoute(fromCityId: string, toCityId: string): RouteProfileData | null {
    if (this.isTransitioning || this.mode !== 'country' || !this.routeArcLayer) return null;
    const fromCity = ROMANIAN_CITIES.find((c) => c.id === fromCityId);
    const toCity = ROMANIAN_CITIES.find((c) => c.id === toCityId);
    if (!fromCity || !toCity || fromCity.id === toCity.id) return null;

    if (this.tourActive) {
      this.stopTour(false);
    }

    const profile = this.routeArcLayer.setRoute(fromCity, toCity);
    this.routeArcLayer.setSolarState(this.solarState);
    this.callbacks.onRouteChange?.(profile);

    // Frame the midpoint of the route gracefully so the full Carpathian arc & ridges stand out
    const first = profile.samples[0].position;
    const last = profile.samples[profile.samples.length - 1].position;
    const mid = new THREE.Vector3().addVectors(first, last).multiplyScalar(0.5);
    const span = Math.max(2.4, first.distanceTo(last));
    const camPos = new THREE.Vector3(
      mid.x + 0.35,
      Math.max(5.2, span * 0.92 + 2.2),
      mid.z + Math.max(5.6, span * 1.05 + 2.4),
    );
    const lookTarget = new THREE.Vector3(mid.x, Math.max(0.25, mid.y + 0.15), mid.z);
    this.callbacks.onAudioFlyIn?.();
    void this.cameraController.flyTo(camPos, lookTarget, 950);

    return profile;
  }

  public clearRoute(): void {
    if (!this.routeArcLayer?.isActive()) return;
    this.routeArcLayer.clearRoute();
    this.callbacks.onRouteChange?.(null);
  }

  public setRouteHoverRatio(t: number | null): void {
    this.routeArcLayer?.setHoverRatio(t);
  }

  public isRouteActive(): boolean {
    return this.routeArcLayer?.isActive() ?? false;
  }

  // ---------------------------------------------------------------------------
  // CINEMATIC AUTO-TOUR (`Tur România`)
  // ---------------------------------------------------------------------------
  public isTourActive(): boolean {
    return this.tourActive;
  }

  public startTour(): void {
    if (this.isTransitioning || this.mode !== 'country' || !this.cityBeacons) return;
    if (this.isRouteActive()) {
      this.clearRoute();
    }
    this.tourActive = true;
    this.tourPaused = false;
    this.tourIndex = 0;
    this.selectedCityId = null;
    this.callbacks.onSelectCityChange?.(null, undefined);
    this.flyToTourStop(this.tourIndex);
  }

  public toggleTourPause(): void {
    if (!this.tourActive) return;
    this.tourPaused = !this.tourPaused;
    if (this.tourPaused) {
      this.clearTourTimer();
    } else {
      this.scheduleNextTourStop();
    }
    this.emitTourState();
  }

  public nextTourStop(): void {
    if (!this.tourActive) return;
    this.tourIndex = (this.tourIndex + 1) % TOUR_CITY_IDS.length;
    this.flyToTourStop(this.tourIndex);
  }

  public stopTour(resetCamera = false): void {
    if (!this.tourActive) return;
    this.clearTourTimer();
    this.tourActive = false;
    this.tourPaused = false;
    this.cityBeacons?.setSelected(-1);
    this.emitTourState();
    if (resetCamera && this.mode === 'country') {
      void this.cameraController.resetOverview(950);
    }
  }

  private clearTourTimer(): void {
    if (this.tourTimerId !== null) {
      window.clearTimeout(this.tourTimerId);
      this.tourTimerId = null;
    }
  }

  private scheduleNextTourStop(): void {
    this.clearTourTimer();
    if (!this.tourActive || this.tourPaused || this.isDisposed) return;
    this.tourTimerId = window.setTimeout(() => {
      if (!this.tourActive || this.tourPaused || this.isDisposed || this.mode !== 'country') {
        return;
      }
      this.tourIndex = (this.tourIndex + 1) % TOUR_CITY_IDS.length;
      this.flyToTourStop(this.tourIndex);
    }, TOUR_DWELL_MS);
  }

  private flyToTourStop(index: number): void {
    if (!this.cityBeacons || this.mode !== 'country') return;
    const cityId = TOUR_CITY_IDS[index % TOUR_CITY_IDS.length];
    const rec = this.cityBeacons.getRecordById(cityId);
    if (!rec) return;

    this.cityBeacons.setSelected(rec.index);
    this.emitTourState();

    const offset = rec.city.cameraOffset ?? { x: 0.75, y: 2.35, z: 3.1 };
    const targetPos = new THREE.Vector3(rec.position.x, rec.position.y + 0.14, rec.position.z);
    const cameraPos = new THREE.Vector3(
      rec.position.x + offset.x * 1.18,
      rec.position.y + offset.y * 1.15,
      rec.position.z + offset.z * 1.18,
    );
    const durationMs = this.reducedMotion ? 180 : 1250;
    this.callbacks.onAudioFlyIn?.();
    void this.cameraController.flyTo(cameraPos, targetPos, durationMs);
    if (!this.tourPaused) {
      this.scheduleNextTourStop();
    }
  }

  private emitTourState(): void {
    const cityId = TOUR_CITY_IDS[this.tourIndex % TOUR_CITY_IDS.length];
    const city = ROMANIAN_CITIES.find((c) => c.id === cityId);
    this.callbacks.onTourStateChange?.({
      active: this.tourActive,
      paused: this.tourPaused,
      index: this.tourIndex,
      total: TOUR_CITY_IDS.length,
      cityName: city?.name ?? 'România',
      region: city?.region ?? '',
    });
  }

  // ---------------------------------------------------------------------------
  // CLEAN POSTCARD PNG EXPORT (Synchronous single-frame render, zero FPS cost)
  // ---------------------------------------------------------------------------
  public capturePostcardPng(meta: PostcardMeta): boolean {
    if (this.isDisposed) return false;
    // Render one fresh frame synchronously right before reading the WebGL canvas
    this.renderFrame();

    const src = this.renderer.domElement;
    const width = src.width;
    const height = src.height;
    if (width <= 0 || height <= 0) return false;

    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    if (!ctx) return false;

    ctx.drawImage(src, 0, 0, width, height);

    const scale = Math.max(1, Math.min(2.2, width / 1100));
    const isDay = this.solarState.hudTheme === 'day';

    // Subtle corner scrim behind editorial stamp so text is effortless to read without boxing
    const scrimH = Math.round(148 * scale);
    const grad = ctx.createLinearGradient(0, height - scrimH, 0, height);
    if (isDay) {
      grad.addColorStop(0, 'rgba(244, 240, 232, 0)');
      grad.addColorStop(1, 'rgba(244, 240, 232, 0.78)');
    } else {
      grad.addColorStop(0, 'rgba(14, 16, 23, 0)');
      grad.addColorStop(1, 'rgba(14, 16, 23, 0.76)');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, height - scrimH, width, scrimH);

    const padX = Math.round(32 * scale);
    const padY = Math.round(28 * scale);
    const textPrimary = isDay ? '#1E1C1A' : '#F3EEE6';
    const textMuted = isDay ? 'rgba(46, 42, 38, 0.74)' : 'rgba(226, 218, 206, 0.76)';
    const accent = isDay ? '#D97757' : '#E6B87A';

    ctx.textBaseline = 'alphabetic';

    // Kicker line
    ctx.font = `600 ${Math.round(10.5 * scale)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = accent;
    ctx.fillText('RO3D · ROMÂNIA LIVE', padX, height - padY - Math.round(44 * scale));

    // Active view title
    ctx.font = `600 ${Math.round(24 * scale)}px "Newsreader", Georgia, serif`;
    ctx.fillStyle = textPrimary;
    ctx.fillText(meta.title, padX, height - padY - Math.round(16 * scale));

    // Subtitle + attribution line
    ctx.font = `500 ${Math.round(11 * scale)}px "Plus Jakarta Sans", -apple-system, sans-serif`;
    ctx.fillStyle = textMuted;
    ctx.fillText(
      `${meta.subtitle}  ·  ro3d-romania.cloud.run  ·  Crafted by gogomarco`,
      padX,
      height - padY,
    );

    const slug = (meta.slug ?? meta.title)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    const dataUrl = out.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `ro3d-romania-live-${slug || 'view'}.png`;
    document.body.append(link);
    link.click();
    link.remove();
    return true;
  }

  public async enter3DCity(city: RomanianCity, updateHash = true): Promise<void> {
    if (this.isTransitioning || !this.cityBeacons) return;
    if (this.mode === 'city') return;

    const cityScene = this.getOrCreateCityScene(city.id);
    if (!cityScene) return;

    const record = this.cityBeacons.getRecordById(city.id);
    if (!record) return;

    this.isTransitioning = true;
    this.clearHoverState();
    this.clearRoute();
    this.stopTour(false);
    this.callbacks.onAudioCityEnter?.();

    this.selectedCityId = city.id;
    this.cityBeacons.setSelected(record.index);
    if (updateHash) syncUrlHash(city.id);
    // Do NOT open the Country CityPanel when diving into 3D București overview
    this.callbacks.onSelectCityChange?.(null, undefined);

    const showBaseProgress = !cityScene.isBaseReady();
    const baseLabel = `Loading 3D ${city.name}…`;
    if (showBaseProgress) {
      this.callbacks.onLoadingProgress?.({ visible: true, label: baseLabel, percent: 5 });
    }
    const baseLoadTask = cityScene
      .ensureBaseLoaded(
        this.sceneBgColor.getHex(),
        FOG_DENSITY,
        showBaseProgress
          ? (ratio) => {
              if (this.isDisposed) return;
              this.callbacks.onLoadingProgress?.({
                visible: true,
                label: baseLabel,
                percent: Math.round(ratio * 100),
              });
            }
          : undefined,
      )
      .finally(() => {
        if (showBaseProgress && !this.isDisposed) {
          this.callbacks.onLoadingProgress?.({ visible: false, label: baseLabel, percent: 100 });
        }
      });

    const diveTarget = new THREE.Vector3(record.position.x, record.position.y + 0.05, record.position.z);
    const divePos = new THREE.Vector3(record.position.x + 0.25, record.position.y + 1.45, record.position.z + 1.85);
    const flyTask = this.cameraController.flyTo(divePos, diveTarget, 850);

    const veilDelay = this.reducedMotion ? 90 : 620;
    window.setTimeout(() => {
      if (!this.isDisposed && this.isTransitioning) {
        this.callbacks.onTransitionVeil?.(0.88);
      }
    }, veilDelay);

    await Promise.all([flyTask, baseLoadTask]);
    if (this.isDisposed) return;

    if (cityScene.config.detailChunks.length > 0) {
      void cityScene.ensureAllDetailChunksLoaded(this.sceneBgColor.getHex(), FOG_DENSITY);
    }

    // Fetch real nearby Windy webcams in the background and plot them at their TRUE GPS coordinates
    const camSearchRadius = city.id === 'bucuresti' ? 8 : 5;
    void fetchNearbyWindyWebcams(city.coords.lat, city.coords.lon, camSearchRadius).then((res) => {
      if (this.isDisposed) return;
      if (res.cams.length > 0) {
        cityScene.setWindyCameraPins(res.cams);
      }
    });

    this.romaniaMap.group.visible = false;
    for (const layer of this.countryLayers) layer.setVisible(false);

    cityScene.group.visible = true;
    this.activeCityScene = cityScene;
    this.mode = 'city';
    this.selectedSectorId = null;
    this.selectedZoneId = null;
    cityScene.setSelectedZone(-1);

    const { macroCameraPos, macroCameraTarget } = cityScene.config;
    const macroPosVec = new THREE.Vector3(macroCameraPos.x, macroCameraPos.y, macroCameraPos.z);
    const macroTargetVec = new THREE.Vector3(
      macroCameraTarget.x,
      macroCameraTarget.y,
      macroCameraTarget.z,
    );

    this.cameraController.cancelFlyTo();
    this.cameraController.camera.position.set(
      macroPosVec.x + 0.4,
      macroPosVec.y + 1.6,
      macroPosVec.z + 1.8,
    );
    this.cameraController.controls.target.copy(macroTargetVec);
    this.cameraController.controls.minDistance = 2.0;
    this.cameraController.controls.maxDistance = 21.0;
    this.cameraController.controls.update();

    this.callbacks.onModeChange?.('city', cityScene.config);
    this.setCitySubView('overview');
    this.callbacks.onSelectSectorChange?.(null, undefined);
    this.callbacks.onSelectZoneChange?.(null, undefined);

    await waitMs(45);
    this.callbacks.onTransitionVeil?.(0);
    await this.cameraController.flyTo(macroPosVec, macroTargetVec, 760);

    this.isTransitioning = false;
  }

  /** Clickable Sector 1–6 focus with smooth flyTo, lazy Sector 6 GLB check, and deep link `#sector-N` */
  public async focusCitySector(sectorId: string): Promise<void> {
    if (this.isTransitioning || this.mode !== 'city' || !this.activeCityScene) return;
    const sector = this.activeCityScene.config.sectors.find((s) => s.id === sectorId);
    if (!sector) return;

    // Emit panel selection synchronously inside the user gesture BEFORE awaiting any lazy GLB chunk
    // so mobile Safari/Chrome allow immediate muted autoplay on verified 24/7 YouTube streams.
    this.selectedSectorId = sector.id;
    this.selectedZoneId = null;
    this.activeCityScene.setSelectedZone(-1);
    const citySlug = this.activeCityScene.config.id;
    syncUrlHash(citySlug === 'bucuresti' ? sector.id : `${citySlug}/${sector.id}`);
    this.setCitySubView('sector');
    this.callbacks.onAudioSelectTap?.();
    this.callbacks.onAudioFlyIn?.();

    const bucWeather = this.weatherMap.get(this.activeCityScene.config.id);
    this.callbacks.onSelectZoneChange?.(null, undefined);
    this.callbacks.onSelectSectorChange?.(sector, bucWeather);

    if (sector.detailChunkId && !this.activeCityScene.isDetailChunkLoaded(sector.detailChunkId)) {
      const chunkLabel = `Loading ${sector.name} 3D detail…`;
      this.callbacks.onLoadingProgress?.({ visible: true, label: chunkLabel, percent: 5 });
      try {
        await this.activeCityScene.ensureDetailChunkLoaded(
          sector.detailChunkId,
          this.sceneBgColor.getHex(),
          FOG_DENSITY,
          (ratio) => {
            if (this.isDisposed) return;
            this.callbacks.onLoadingProgress?.({
              visible: true,
              label: chunkLabel,
              percent: Math.round(ratio * 100),
            });
          },
        );
      } finally {
        if (!this.isDisposed) {
          this.callbacks.onLoadingProgress?.({ visible: false, label: chunkLabel, percent: 100 });
        }
      }
      if (this.isDisposed) return;
    }

    const pos = new THREE.Vector3(
      sector.focusCameraPos.x,
      sector.focusCameraPos.y,
      sector.focusCameraPos.z,
    );
    const target = new THREE.Vector3(
      sector.focusCameraTarget.x,
      sector.focusCameraTarget.y,
      sector.focusCameraTarget.z,
    );
    void this.cameraController.flyTo(pos, target, 1000);
  }

  /** Step 1 of 2-Step ESC inside 3D București: smoothly return to București Overview (`#bucuresti`) */
  public returnToCityOverview(): void {
    if (this.isTransitioning || this.mode !== 'city' || !this.activeCityScene) return;

    this.selectedSectorId = null;
    this.selectedZoneId = null;
    this.activeCityScene.setSelectedZone(-1);
    this.activeCityScene.setSelectedWindyCam(-1);
    syncUrlHash(this.activeCityScene.config.id);
    this.setCitySubView('overview');
    this.callbacks.onAudioZoomOut?.();
    this.callbacks.onSelectSectorChange?.(null, undefined);
    this.callbacks.onSelectZoneChange?.(null, undefined);
    this.callbacks.onSelectWindyGpsCam?.(null, undefined);

    const { macroCameraPos, macroCameraTarget } = this.activeCityScene.config;
    void this.cameraController.flyTo(
      new THREE.Vector3(macroCameraPos.x, macroCameraPos.y, macroCameraPos.z),
      new THREE.Vector3(macroCameraTarget.x, macroCameraTarget.y, macroCameraTarget.z),
      880,
    );
  }

  /** Hierarchical 2-Step Back / ESC inside 3D București */
  public handleCityBackStep(isPanelOpen: boolean): void {
    if (this.isTransitioning || this.mode !== 'city') return;
    if (this.citySubView !== 'overview' || isPanelOpen) {
      this.returnToCityOverview();
    } else {
      void this.exitToCountry();
    }
  }

  public async exitToCountry(focusCityId?: string): Promise<void> {
    if (this.isTransitioning) return;

    if (this.mode === 'country') {
      this.resetOverview();
      return;
    }

    this.isTransitioning = true;
    this.clearHoverState();
    this.callbacks.onAudioZoomOut?.();

    const pullPos = this.cameraController.camera.position.clone().add(new THREE.Vector3(0, 2.2, 2.4));
    const pullTarget = this.cameraController.controls.target.clone();
    const pullTask = this.cameraController.flyTo(pullPos, pullTarget, 340);
    this.callbacks.onTransitionVeil?.(0.88);

    await pullTask;
    if (this.isDisposed) return;

    const exitCityId = this.activeCityScene?.config.id ?? this.selectedCityId ?? 'bucuresti';
    if (this.activeCityScene) {
      this.activeCityScene.group.visible = false;
      this.activeCityScene.setSelectedZone(-1);
    }
    this.activeCityScene = null;

    this.romaniaMap.group.visible = true;
    for (const layer of this.countryLayers) layer.setVisible(true);
    this.mode = 'country';
    this.citySubView = 'overview';
    this.selectedSectorId = null;
    this.selectedZoneId = null;

    this.cameraController.controls.minDistance = 2.6;
    this.cameraController.controls.maxDistance = 32;

    const anchorRec = this.cityBeacons?.getRecordById(exitCityId);
    if (anchorRec) {
      this.cameraController.camera.position.set(
        anchorRec.position.x + 0.35,
        anchorRec.position.y + 2.4,
        anchorRec.position.z + 3.2,
      );
      this.cameraController.controls.target.set(
        anchorRec.position.x,
        anchorRec.position.y + 0.1,
        anchorRec.position.z,
      );
      this.cameraController.controls.update();
    }

    this.selectedCityId = null;
    this.cityBeacons?.setSelected(-1);
    if (!focusCityId) syncUrlHash(null);
    this.callbacks.onSelectSectorChange?.(null, undefined);
    this.callbacks.onSelectZoneChange?.(null, undefined);
    this.callbacks.onSelectCityChange?.(null, undefined);
    this.callbacks.onModeChange?.('country', null);

    await waitMs(45);
    this.callbacks.onTransitionVeil?.(0);

    if (focusCityId) {
      this.isTransitioning = false;
      this.selectCountryCity(focusCityId);
      return;
    }

    await this.cameraController.resetOverview(900);
    this.isTransitioning = false;
  }

  public async flyToCityZone(zoneId: string): Promise<void> {
    if (this.isTransitioning || this.mode !== 'city' || !this.activeCityScene) return;
    const rec = this.activeCityScene.getZoneRecordById(zoneId);
    if (!rec) return;

    // Emit panel selection synchronously inside the click/tap gesture for mobile iframe autoplay
    const citySlug = this.activeCityScene.config.id;
    const sectorSlug = rec.zone.sector.toLowerCase().replace(/\s+/g, '-');
    syncUrlHash(citySlug === 'bucuresti' ? sectorSlug : `${citySlug}/${rec.zone.id}`);

    this.selectedSectorId = sectorSlug;
    this.selectedZoneId = rec.zone.id;
    this.activeCityScene.setSelectedZone(rec.index);
    this.setCitySubView('zone');
    this.callbacks.onAudioSelectTap?.();
    this.callbacks.onAudioFlyIn?.();

    const cityWeather = this.weatherMap.get(citySlug);
    this.callbacks.onSelectZoneChange?.(rec.zone, cityWeather);

    if (rec.zone.chunk !== 'central' && !this.activeCityScene.isDetailChunkLoaded(rec.zone.chunk)) {
      const chunkLabel = `Loading ${rec.zone.sector} 3D detail…`;
      this.callbacks.onLoadingProgress?.({ visible: true, label: chunkLabel, percent: 5 });
      try {
        await this.activeCityScene.ensureDetailChunkLoaded(
          rec.zone.chunk,
          this.sceneBgColor.getHex(),
          FOG_DENSITY,
          (ratio) => {
            if (this.isDisposed) return;
            this.callbacks.onLoadingProgress?.({
              visible: true,
              label: chunkLabel,
              percent: Math.round(ratio * 100),
            });
          },
        );
      } finally {
        if (!this.isDisposed) {
          this.callbacks.onLoadingProgress?.({ visible: false, label: chunkLabel, percent: 100 });
        }
      }
      if (this.isDisposed) return;
    }

    const off = rec.zone.cameraOffset;
    const baseTerrainY = rec.zone.terrainY ?? 0;
    const targetY = baseTerrainY + (rec.position.y - baseTerrainY) * 0.45;
    const target = new THREE.Vector3(rec.position.x, targetY, rec.position.z);
    const camPos = new THREE.Vector3(
      rec.position.x + off.x,
      rec.position.y + off.y,
      rec.position.z + off.z,
    );

    void this.cameraController.flyTo(camPos, target, 950);
  }

  public resetOverview(): void {
    if (this.isTransitioning) return;
    if (this.mode === 'city') {
      this.handleCityBackStep(false);
      return;
    }
    this.clearRoute();
    this.stopTour(false);
    const hadSelection = this.selectedCityId !== null;
    this.selectedCityId = null;
    this.cityBeacons?.setSelected(-1);
    syncUrlHash(null);
    if (hadSelection) this.callbacks.onAudioZoomOut?.();
    this.callbacks.onSelectCityChange?.(null, undefined);
    void this.cameraController.resetOverview(1050);
  }

  public setExternalHoverCity(cityId: string | null): void {
    if (this.mode !== 'country' || !this.cityBeacons) return;
    if (cityId === null) {
      this.externalHoverIndex = -1;
    } else {
      const rec = this.cityBeacons.getRecordById(cityId);
      this.externalHoverIndex = rec ? rec.index : -1;
    }
    this.syncHoverVisuals();
  }

  public setExternalHoverZone(zoneId: string | null): void {
    if (this.mode !== 'city' || !this.activeCityScene) return;
    if (zoneId === null) {
      this.externalHoverIndex = -1;
    } else {
      const rec = this.activeCityScene.getZoneRecordById(zoneId);
      this.externalHoverIndex = rec ? rec.index : -1;
    }
    this.syncHoverVisuals();
  }

  public getSelectedSectorId(): string | null {
    return this.selectedSectorId;
  }

  public getSelectedZoneId(): string | null {
    return this.selectedZoneId;
  }

  private clearHoverState(): void {
    this.pointerHoverIndex = -1;
    this.pointerHoverWindyIndex = -1;
    this.pointerHoverSeismicIndex = -1;
    this.externalHoverIndex = -1;
    this.cityBeacons?.setHovered(-1);
    this.seismicLayer?.setHovered(-1);
    this.activeCityScene?.setHoveredZone(-1);
    this.activeCityScene?.setHoveredWindyCam(-1);
    this.container.style.cursor = '';
    this.callbacks.onHoverChange?.(null);
  }

  private handlePointerMove(event: PointerEvent): void {
    if (this.isTransitioning) return;
    this.isPointerOverCanvas = true;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;

    this.updatePointerHover();
  }

  private handlePointerDown(event: PointerEvent): void {
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
    if (this.tourActive) {
      this.stopTour(false);
    }
  }

  private handlePointerUp(event: PointerEvent): void {
    if (this.isTransitioning) return;
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    if (dx * dx + dy * dy > 36) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;

    const hitIndex = this.pickInteractiveIndex();
    if (hitIndex >= 0) {
      if (this.mode === 'country' && this.cityBeacons) {
        this.selectCountryCity(this.cityBeacons.records[hitIndex].city.id);
      } else if (this.mode === 'city' && this.activeCityScene?.zoneRecords[hitIndex]) {
        void this.flyToCityZone(this.activeCityScene.zoneRecords[hitIndex].zone.id);
      }
      return;
    }

    const windyIdx = this.pickWindyGpsCamIndex();
    if (windyIdx >= 0 && this.mode === 'city' && this.activeCityScene?.windyCamRecords[windyIdx]) {
      const rec = this.activeCityScene.windyCamRecords[windyIdx];
      this.activeCityScene.setSelectedZone(-1);
      this.activeCityScene.setSelectedWindyCam(rec.index);
      this.setCitySubView('zone');
      this.callbacks.onAudioSelectTap?.();
      this.callbacks.onAudioFlyIn?.();
      const bucWeather = this.weatherMap.get(this.activeCityScene.config.id);
      this.callbacks.onSelectWindyGpsCam?.(rec.cam, bucWeather);
      const target = new THREE.Vector3(rec.position.x, rec.position.y * 0.45, rec.position.z);
      const camPos = new THREE.Vector3(rec.position.x + 1.4, rec.position.y + 1.9, rec.position.z + 2.2);
      void this.cameraController.flyTo(camPos, target, 900);
    }
  }

  private handlePointerLeave(): void {
    this.isPointerOverCanvas = false;
    this.pointerHoverIndex = -1;
    this.pointerHoverWindyIndex = -1;
    this.pointerHoverSeismicIndex = -1;
    this.syncHoverVisuals();
  }

  private pickSeismicIndex(): number {
    if (this.mode !== 'country' || !this.seismicLayer?.isInteractive() || !this.seismicLayer.hitMesh) {
      return -1;
    }
    this.raycaster.setFromCamera(this.pointerNdc, this.cameraController.camera);
    const hits = this.raycaster.intersectObject(this.seismicLayer.hitMesh, false);
    if (hits.length > 0 && hits[0].instanceId !== undefined) {
      return hits[0].instanceId;
    }
    return -1;
  }

  private pickWindyGpsCamIndex(): number {
    if (this.mode !== 'city' || !this.activeCityScene?.windyCamHitMesh) return -1;
    this.raycaster.setFromCamera(this.pointerNdc, this.cameraController.camera);
    const hits = this.raycaster.intersectObject(this.activeCityScene.windyCamHitMesh, false);
    if (hits.length > 0 && hits[0].instanceId !== undefined) {
      return hits[0].instanceId;
    }
    return -1;
  }

  private pickInteractiveIndex(): number {
    this.raycaster.setFromCamera(this.pointerNdc, this.cameraController.camera);

    if (this.mode === 'country' && this.cityBeacons) {
      const hits = this.raycaster.intersectObject(this.cityBeacons.hitMesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        return hits[0].instanceId;
      }
      return -1;
    }

    if (
      this.mode === 'city' &&
      this.activeCityScene?.zoneHitMesh &&
      this.activeCityScene.zoneHitMesh.visible
    ) {
      const hits = this.raycaster.intersectObject(this.activeCityScene.zoneHitMesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        return hits[0].instanceId;
      }
    }

    return -1;
  }

  private updatePointerHover(): void {
    if (!this.isPointerOverCanvas) return;
    const nextIdx = this.pickInteractiveIndex();
    const nextWindyIdx = nextIdx < 0 ? this.pickWindyGpsCamIndex() : -1;
    const nextSeismicIdx = nextIdx < 0 ? this.pickSeismicIndex() : -1;
    if (
      nextIdx !== this.pointerHoverIndex ||
      nextWindyIdx !== this.pointerHoverWindyIndex ||
      nextSeismicIdx !== this.pointerHoverSeismicIndex
    ) {
      this.pointerHoverIndex = nextIdx;
      this.pointerHoverWindyIndex = nextWindyIdx;
      this.pointerHoverSeismicIndex = nextSeismicIdx;
      this.syncHoverVisuals();
    }
  }

  private syncHoverVisuals(): void {
    const activeHover =
      this.pointerHoverIndex >= 0 ? this.pointerHoverIndex : this.externalHoverIndex;

    if (this.mode === 'country') {
      this.cityBeacons?.setHovered(activeHover);
      this.seismicLayer?.setHovered(this.pointerHoverSeismicIndex);
      this.activeCityScene?.setHoveredZone(-1);
      this.activeCityScene?.setHoveredWindyCam(-1);
    } else {
      this.activeCityScene?.setHoveredZone(activeHover);
      this.activeCityScene?.setHoveredWindyCam(this.pointerHoverWindyIndex);
      this.cityBeacons?.setHovered(-1);
      this.seismicLayer?.setHovered(-1);
    }

    this.container.style.cursor =
      this.pointerHoverIndex >= 0 ||
      this.pointerHoverWindyIndex >= 0 ||
      this.pointerHoverSeismicIndex >= 0
        ? 'pointer'
        : '';
    this.emitTooltipPosition();
  }

  private emitTooltipPosition(): void {
    const activeHover =
      this.pointerHoverIndex >= 0 ? this.pointerHoverIndex : this.externalHoverIndex;
    const activeWindy = this.mode === 'city' ? this.pointerHoverWindyIndex : -1;
    const activeSeismic = this.mode === 'country' ? this.pointerHoverSeismicIndex : -1;
    if (activeHover < 0 && activeWindy < 0 && activeSeismic < 0) {
      this.callbacks.onHoverChange?.(null);
      return;
    }

    const width = this.container.clientWidth;
    const height = this.container.clientHeight;

    if (this.mode === 'country' && activeHover < 0 && activeSeismic >= 0 && this.seismicLayer) {
      const sRec = this.seismicLayer.records[activeSeismic];
      if (!sRec) return;
      this.projectedVec.set(sRec.position.x, sRec.position.y + 0.24, sRec.position.z);
      this.projectedVec.project(this.cameraController.camera);
      if (this.projectedVec.z > 1) {
        this.callbacks.onHoverChange?.(null);
        return;
      }
      const ev = sRec.event;
      this.callbacks.onHoverChange?.({
        kind: 'country-city',
        title: `M${ev.magnitude.toFixed(1)} · ${ev.region}`,
        subtitle: 'EMSC Seismic Event',
        metaLeft: `Depth ${ev.depthKm} km`,
        metaRight: formatSeismicTimeAgo(ev.timeMs),
        weatherLine: `${ev.lat.toFixed(2)}°N, ${ev.lon.toFixed(2)}°E · Last 14 days`,
        badge: 'SEISMIC',
        screenX: (this.projectedVec.x * 0.5 + 0.5) * width,
        screenY: (-this.projectedVec.y * 0.5 + 0.5) * height,
      });
      return;
    }

    if (this.mode === 'country' && this.cityBeacons) {
      const record = this.cityBeacons.records[activeHover];
      if (!record) return;
      this.projectedVec.set(record.position.x, record.position.y + 0.3, record.position.z);
      this.projectedVec.project(this.cameraController.camera);
      if (this.projectedVec.z > 1) {
        this.callbacks.onHoverChange?.(null);
        return;
      }
      const w = this.weatherMap.get(record.city.id);
      const weatherLine = w
        ? `${Math.round(w.temperatureC)}°C · ${w.conditionLabel} · ${Math.round(w.windSpeedKmh)} km/h`
        : undefined;

      const hasLive247 = hasVerifiedLive247Stream(record.city.id);
      this.callbacks.onHoverChange?.({
        kind: 'country-city',
        title: record.city.name,
        subtitle: record.city.region,
        metaLeft: `${record.city.elevationM} m`,
        metaRight: `${record.city.coords.lat.toFixed(2)}°N, ${record.city.coords.lon.toFixed(2)}°E`,
        weatherLine,
        badge: record.city.has3DCity
          ? this.live247Only
            ? '● LIVE 24/7'
            : '3D CITY'
          : hasLive247
            ? '● LIVE 24/7'
            : undefined,
        screenX: (this.projectedVec.x * 0.5 + 0.5) * width,
        screenY: (-this.projectedVec.y * 0.5 + 0.5) * height,
      });
      return;
    }

    if (this.mode === 'city' && this.activeCityScene) {
      if (activeWindy >= 0) {
        const wRec = this.activeCityScene.windyCamRecords[activeWindy];
        if (!wRec) return;
        this.projectedVec.set(wRec.position.x, wRec.position.y + 0.28, wRec.position.z);
        this.projectedVec.project(this.cameraController.camera);
        if (this.projectedVec.z > 1) {
          this.callbacks.onHoverChange?.(null);
          return;
        }
        this.callbacks.onHoverChange?.({
          kind: 'city-zone',
          title: wRec.cam.title,
          subtitle: 'Real GPS Webcam · Windy',
          metaLeft: wRec.cam.livePlayerUrl ? '● LIVE 24/7' : '⏱ 24h TIME-LAPSE',
          metaRight: `${(wRec.cam.lat ?? 44.43).toFixed(4)}°N`,
          badge: 'GPS CAM',
          screenX: (this.projectedVec.x * 0.5 + 0.5) * width,
          screenY: (-this.projectedVec.y * 0.5 + 0.5) * height,
        });
        return;
      }

      const rec = this.activeCityScene.zoneRecords[activeHover];
      if (!rec) return;
      this.projectedVec.set(rec.position.x, rec.position.y + 0.32, rec.position.z);
      this.projectedVec.project(this.cameraController.camera);
      if (this.projectedVec.z > 1) {
        this.callbacks.onHoverChange?.(null);
        return;
      }
      const hasExactLive =
        getVerifiedLiveStreamsForCityZone(this.activeCityScene.config.id, rec.zone.id).length > 0;
      this.callbacks.onHoverChange?.({
        kind: 'city-zone',
        title: rec.zone.name,
        subtitle: rec.zone.sector,
        metaLeft: rec.zone.tagline,
        metaRight: `${rec.zone.coords.lat.toFixed(4)}°N`,
        badge: hasExactLive ? '● LIVE 24/7' : '3D LANDMARK',
        screenX: (this.projectedVec.x * 0.5 + 0.5) * width,
        screenY: (-this.projectedVec.y * 0.5 + 0.5) * height,
      });
    }
  }

  private renderFrame(): void {
    // Bypass EffectComposer completely whenever bloom is disabled or effectively 0 (mobile + Daylight Ceramic)
    // so rendering goes directly to the native WebGL canvas with zero offscreen FBO issues.
    if (!this.bloomPass.enabled || this.bloomPass.strength <= 0.005) {
      this.renderer.render(this.scene, this.cameraController.camera);
    } else {
      this.composer.render();
    }
  }

  private tick = (nowMs: number): void => {
    if (this.isDisposed) return;
    this.animationFrameId = window.requestAnimationFrame(this.tick);

    const dt = Math.min((nowMs - this.lastFrameMs) * 0.001, 0.1);
    this.lastFrameMs = nowMs;
    const elapsedSec = (nowMs - this.startTimeMs) * 0.001;

    this.atmosphere.update(elapsedSec);
    this.cameraController.update(nowMs);

    if (this.mode === 'country') {
      this.romaniaMap.update(elapsedSec);
      for (const layer of this.countryLayers) {
        layer.update(dt, elapsedSec);
      }
    } else if (this.activeCityScene) {
      const cameraDist = this.cameraController.camera.position.distanceTo(
        this.cameraController.controls.target,
      );
      this.activeCityScene.update(elapsedSec, cameraDist);

      const width = this.container.clientWidth;
      const height = this.container.clientHeight;
      this.callbacks.onCityLodFrame?.({
        cameraDist,
        closeLod: this.activeCityScene.getCloseLod(),
        sectors: this.activeCityScene.getProjectedSectors(
          this.cameraController.camera,
          width,
          height,
        ),
      });
    }

    if (
      this.pointerHoverIndex >= 0 ||
      this.pointerHoverWindyIndex >= 0 ||
      this.pointerHoverSeismicIndex >= 0 ||
      this.externalHoverIndex >= 0
    ) {
      this.emitTooltipPosition();
    }

    this.renderFrame();
  };

  private handleResize(): void {
    if (this.isDisposed) return;

    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const { dpr, bloomEnabled } = this.computeGraphicsProfile(this.graphicsQuality);

    this.cameraController.resize(width, height);
    this.atmosphere.setPixelRatio(dpr);
    this.weatherFX?.setPixelRatio(dpr);
    this.bloomPass.enabled = bloomEnabled;

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);

    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(
      Math.max(1, Math.floor(width * 0.5)),
      Math.max(1, Math.floor(height * 0.5)),
    );
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;

    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    if (this.liveClockTimerId !== null) {
      window.clearInterval(this.liveClockTimerId);
      this.liveClockTimerId = null;
    }
    this.clearTourTimer();

    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('hashchange', this.onHashChangeBound);
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMoveBound);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDownBound);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUpBound);
    this.renderer.domElement.removeEventListener('pointerleave', this.onPointerLeaveBound);

    for (const cs of this.cityScenes.values()) cs.dispose();
    this.cityScenes.clear();

    for (const layer of this.countryLayers) layer.dispose();
    this.countryLayers.length = 0;

    this.romaniaMap.dispose();
    this.atmosphere.dispose();
    this.cameraController.dispose();
    this.bloomPass.dispose();
    this.composer.dispose();
    this.renderTarget.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
