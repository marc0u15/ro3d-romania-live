import { normalizeSearchText } from '../data/cities';
import {
  getLive247CityIds,
  getVerifiedLiveStreamsForCity,
  getVerifiedLiveStreamsForCityDistrict,
  getVerifiedLiveStreamsForCityZone,
  hasVerifiedLive247Stream,
} from '../data/cameras';
import type { WindyWebcam } from '../services/webcams';
import type {
  City3DConfig,
  CityCameraZone,
  CitySectorLabel,
  RomanianCity,
} from '../data/types';
import type { SolarState } from '../scene/SolarLight';
import type {
  CityLodHudState,
  CitySubView,
  HoverTooltipState,
  LoadingProgressState,
  PostcardMeta,
  SceneMode,
  TourState,
} from '../scene/Stage';
import type { RouteProfileData } from '../scene/RouteArcLayer';
import {
  formatFractionalHour,
  getBucharestNowParts,
  type CityWeather,
} from '../services/weather';
import { CityPanel, MultiCamWall } from './CityPanel';
import {
  AboutModal,
  SettingsPopover,
  WhatsNewModal,
  hasUnseenWhatsNew,
} from './Overlays';
import { RouteCard } from './RouteCard';
import type { AppSettings } from '../services/settings';

export interface HudOptions {
  cities: readonly RomanianCity[];
  initialSettings: AppSettings;
  onSelectCity: (cityId: string) => void;
  onHoverCity: (cityId: string | null) => void;
  onFocusSector: (sectorId: string) => void;
  onSelectZone: (zoneId: string) => void;
  onHoverZone: (zoneId: string | null) => void;
  onSolarHourInput: (hour: number) => void;
  onResetLiveSolar: () => void;
  onToggleWeatherFx: (enabled: boolean) => void;
  onToggleSeismic: (enabled: boolean) => void;
  onToggleLive247Only: (enabled: boolean) => void;
  onToggleRoute: (enabled: boolean) => void;
  onSelectRoute: (fromId: string, toId: string) => void;
  onHoverRouteRatio: (t: number | null) => void;
  onToggleTour: () => void;
  onTourTogglePause: () => void;
  onTourNext: () => void;
  onTourStop: () => void;
  onCapturePostcard: (meta: PostcardMeta) => boolean;
  onEnter3DCity: (cityId: string) => void;
  onToggleMute: () => void;
  onSettingsChange: (settings: AppSettings) => void;
  onSelectTap: () => void;
  onResetOverview: () => void;
  onCityBackStep: (isPanelOpen: boolean) => void;
}

/**
 * Clean 5-Slot Floating Glassmorphic HUD:
 *   1. top-left      — Brand / Breadcrumbs / Live Bucharest Clock / LOD status
 *   2. top-right     — Random Teleport, Multi-Cam Wall, Weather FX, Share, Contextual Back/Reset
 *   3. bottom-center — Solar Time Slider + Search (Country) OR Sector 1–6 + Scrollable Zones (City)
 *   4. right         — Glassmorphic CityPanel live telemetry & webcam drawer
 *   5. bottom-left   — Clickable public-data attributions pill
 */
export class Hud {
  private readonly root: HTMLElement;
  private readonly options: HudOptions;

  private mode: SceneMode = 'country';
  private citySubView: CitySubView = 'overview';
  private activeCityConfig: City3DConfig | null = null;
  private searchOpen = false;
  private weatherFxEnabled = true;
  private seismicEnabled = false;
  private live247Only = false;
  private routeActive = false;
  private tourActive = false;
  private currentSolarMoodLabel = 'Warm Midnight';
  private isLiveSolar = true;
  private filteredCities: RomanianCity[] = [];
  private weatherMap: ReadonlyMap<string, CityWeather> = new Map();

  private cityPanel: CityPanel | null = null;
  private multiCamWall: MultiCamWall | null = null;
  private settingsPopover: SettingsPopover | null = null;
  private aboutModal: AboutModal | null = null;
  private whatsNewModal: WhatsNewModal | null = null;
  private routeCard: RouteCard | null = null;
  private currentSettings: AppSettings;

  private brandTitleEl: HTMLSpanElement | null = null;
  private clockEl: HTMLSpanElement | null = null;
  private lodBadgeEl: HTMLSpanElement | null = null;
  private liveFilterBtn: HTMLButtonElement | null = null;
  private routeBtn: HTMLButtonElement | null = null;
  private tourBtn: HTMLButtonElement | null = null;
  private quickRowEl: HTMLElement | null = null;

  private whatsNewBtn: HTMLButtonElement | null = null;
  private whatsNewDotEl: HTMLSpanElement | null = null;
  private weatherFxBtn: HTMLButtonElement | null = null;
  private seismicBtn: HTMLButtonElement | null = null;
  private multiCamBtn: HTMLButtonElement | null = null;
  private shareBtn: HTMLButtonElement | null = null;
  private postcardBtn: HTMLButtonElement | null = null;
  private muteBtn: HTMLButtonElement | null = null;
  private settingsBtn: HTMLButtonElement | null = null;
  private aboutBtn: HTMLButtonElement | null = null;
  private actionBtn: HTMLButtonElement | null = null;
  private actionIconEl: HTMLSpanElement | null = null;
  private actionLabelEl: HTMLSpanElement | null = null;

  private tourBarEl: HTMLDivElement | null = null;
  private tourStepEl: HTMLSpanElement | null = null;
  private tourCityEl: HTMLSpanElement | null = null;
  private tourPauseBtn: HTMLButtonElement | null = null;

  private countryDockEl: HTMLDivElement | null = null;
  private cityBottomDockEl: HTMLDivElement | null = null;
  private citySectorsBarEl: HTMLElement | null = null;
  private cityZonesBarEl: HTMLElement | null = null;

  private solarSliderEl: HTMLInputElement | null = null;
  private solarTimeEl: HTMLSpanElement | null = null;
  private solarPhaseEl: HTMLSpanElement | null = null;
  private solarLiveBtn: HTMLButtonElement | null = null;

  private searchInputEl: HTMLInputElement | null = null;
  private searchClearBtn: HTMLButtonElement | null = null;
  private searchDropdownEl: HTMLDivElement | null = null;

  private tooltipEl: HTMLDivElement | null = null;
  private tooltipNameEl: HTMLSpanElement | null = null;
  private tooltipRegionEl: HTMLSpanElement | null = null;
  private tooltipBadgeEl: HTMLSpanElement | null = null;
  private tooltipElevEl: HTMLSpanElement | null = null;
  private tooltipCoordsEl: HTMLSpanElement | null = null;
  private tooltipWeatherEl: HTMLDivElement | null = null;

  private sectorLayerEl: HTMLDivElement | null = null;
  private readonly sectorEls = new Map<string, HTMLButtonElement>();
  private transitionVeilEl: HTMLDivElement | null = null;
  private loadingPillEl: HTMLDivElement | null = null;
  private loadingLabelEl: HTMLSpanElement | null = null;
  private loadingPctEl: HTMLSpanElement | null = null;
  private loadingFillEl: HTMLDivElement | null = null;
  private loadingHideTimerId: number | null = null;

  private readonly quickCityButtons = new Map<string, HTMLButtonElement>();
  private readonly sectorPillButtons = new Map<string, HTMLButtonElement>();
  private readonly zoneButtons = new Map<string, HTMLButtonElement>();

  private clockIntervalId: number | null = null;
  private shareResetTimeoutId: number | null = null;
  private postcardResetTimeoutId: number | null = null;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onDocPointerDownBound: (e: PointerEvent) => void;

  constructor(root: HTMLElement, options: HudOptions) {
    this.root = root;
    this.options = options;
    this.currentSettings = { ...options.initialSettings };
    this.weatherFxEnabled = options.initialSettings.weatherFxEnabled;
    this.seismicEnabled = options.initialSettings.seismicEnabled;
    this.filteredCities = [...options.cities];

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onDocPointerDownBound = this.handleDocumentPointerDown.bind(this);

    this.render();
    this.refreshClock();
    this.clockIntervalId = window.setInterval(() => this.refreshClock(), 15_000);

    window.addEventListener('keydown', this.onKeyDownBound);
    document.addEventListener('pointerdown', this.onDocPointerDownBound);
  }

  private render(): void {
    this.root.innerHTML = '';
    this.quickCityButtons.clear();
    this.sectorPillButtons.clear();
    this.zoneButtons.clear();
    this.sectorEls.clear();

    const veil = document.createElement('div');
    veil.className = 'hud-transition-veil';
    veil.setAttribute('aria-hidden', 'true');
    this.transitionVeilEl = veil;

    // Determinate editorial GLB loading progress pill (initial boot + lazy 3D city transitions)
    const loadingPill = document.createElement('div');
    loadingPill.className = 'hud-loading-pill';
    loadingPill.setAttribute('role', 'progressbar');
    loadingPill.setAttribute('aria-valuemin', '0');
    loadingPill.setAttribute('aria-valuemax', '100');
    loadingPill.setAttribute('aria-valuenow', '0');
    loadingPill.setAttribute('aria-live', 'polite');

    const loadingMeta = document.createElement('div');
    loadingMeta.className = 'hud-loading-pill__meta';

    const loadingLabel = document.createElement('span');
    loadingLabel.className = 'hud-loading-pill__label';
    loadingLabel.textContent = 'Loading Romania relief…';

    const loadingPct = document.createElement('span');
    loadingPct.className = 'hud-loading-pill__pct';
    loadingPct.textContent = '0%';

    loadingMeta.append(loadingLabel, loadingPct);

    const loadingTrack = document.createElement('div');
    loadingTrack.className = 'hud-loading-pill__track';

    const loadingFill = document.createElement('div');
    loadingFill.className = 'hud-loading-pill__fill';
    loadingTrack.append(loadingFill);

    loadingPill.append(loadingMeta, loadingTrack);
    this.loadingPillEl = loadingPill;
    this.loadingLabelEl = loadingLabel;
    this.loadingPctEl = loadingPct;
    this.loadingFillEl = loadingFill;

    // Interactive floating OSM Sector 1–6 label buttons (3D București overview)
    const sectorLayer = document.createElement('div');
    sectorLayer.className = 'hud-sector-layer';
    this.sectorLayerEl = sectorLayer;

    // -------------------------------------------------------------------------
    // SLOT 1: TOP-LEFT (Brand / Live Clock / LOD)
    // -------------------------------------------------------------------------
    const slotTopLeft = document.createElement('div');
    slotTopLeft.className = 'hud-slot hud-slot-top-left';

    const brandPill = document.createElement('header');
    brandPill.className = 'hud-pill hud-brand';
    brandPill.setAttribute('aria-label', 'RO3D România Live');

    const dot = document.createElement('span');
    dot.className = 'hud-brand__dot';
    dot.setAttribute('aria-hidden', 'true');

    const code = document.createElement('span');
    code.className = 'hud-brand__code';
    code.textContent = 'RO3D';

    const sep = document.createElement('span');
    sep.className = 'hud-brand__sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '·';

    const title = document.createElement('span');
    title.className = 'hud-brand__title';
    title.textContent = 'România Live';
    this.brandTitleEl = title;

    const clockSep = document.createElement('span');
    clockSep.className = 'hud-pill-divider hud-pill-divider--sm hud-hide-compact';
    clockSep.setAttribute('aria-hidden', 'true');

    const clockEl = document.createElement('span');
    clockEl.className = 'hud-brand__clock hud-hide-compact';
    clockEl.title = 'Live Romania Time (Europe/Bucharest)';
    this.clockEl = clockEl;

    const lodBadge = document.createElement('span');
    lodBadge.className = 'hud-lod-badge';
    lodBadge.textContent = 'MACRO · SECTORS 1–6';
    this.lodBadgeEl = lodBadge;

    brandPill.append(dot, code, sep, title, clockSep, clockEl, lodBadge);

    const liveCount = getLive247CityIds().size;
    const liveFilterBtn = document.createElement('button');
    liveFilterBtn.type = 'button';
    liveFilterBtn.className = 'hud-pill hud-control-btn hud-live-filter-btn';
    liveFilterBtn.setAttribute('aria-pressed', 'false');
    liveFilterBtn.title = `Highlight only cities with real-time 24/7 live video streams (${liveCount} cities)`;
    liveFilterBtn.innerHTML = `<span class="hud-live-filter__dot" aria-hidden="true"></span><span>Live 24/7 Only</span><span class="hud-live-filter__count">${liveCount}</span>`;
    liveFilterBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      this.live247Only = !this.live247Only;
      this.syncLiveFilterButton();
      this.renderQuickCityChips();
      this.updateSearchResults(this.searchInputEl?.value ?? '');
      this.options.onToggleLive247Only(this.live247Only);
    });
    this.liveFilterBtn = liveFilterBtn;

    const routeBtn = document.createElement('button');
    routeBtn.type = 'button';
    routeBtn.className = 'hud-pill hud-control-btn hud-route-btn';
    routeBtn.setAttribute('aria-pressed', 'false');
    routeBtn.title = '3D Route Arc & Real Carpathian Elevation Profile';
    routeBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">⛰</span><span class="hud-btn-text">Route</span>`;
    routeBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      this.cityPanel?.close();
      this.options.onToggleRoute(!this.routeActive);
    });
    this.routeBtn = routeBtn;

    const tourBtn = document.createElement('button');
    tourBtn.type = 'button';
    tourBtn.className = 'hud-pill hud-control-btn hud-tour-btn';
    tourBtn.setAttribute('aria-pressed', 'false');
    tourBtn.title = 'Start Cinematic Auto-Tour across 7 Romanian highlights';
    tourBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">▶</span><span class="hud-btn-text">Tour</span>`;
    tourBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      this.cityPanel?.close();
      this.options.onToggleTour();
    });
    this.tourBtn = tourBtn;

    slotTopLeft.append(brandPill, liveFilterBtn, routeBtn, tourBtn);

    // -------------------------------------------------------------------------
    // SLOT 2: TOP-RIGHT (What's New, Multi-Cam, Weather FX, Seismic, Share, Postcard, Mute, Settings, About, Back)
    // -------------------------------------------------------------------------
    const slotTopRight = document.createElement('div');
    slotTopRight.className = 'hud-slot hud-slot-top-right';

    const whatsNewBtn = document.createElement('button');
    whatsNewBtn.type = 'button';
    whatsNewBtn.className = 'hud-pill hud-control-btn hud-whatsnew-btn';
    whatsNewBtn.setAttribute('aria-haspopup', 'dialog');
    whatsNewBtn.setAttribute('aria-pressed', 'false');
    whatsNewBtn.title = "What's New in RO3D // România Live";

    const wnIcon = document.createElement('span');
    wnIcon.className = 'hud-control-btn__icon';
    wnIcon.setAttribute('aria-hidden', 'true');
    wnIcon.textContent = '✦';

    const wnLabel = document.createElement('span');
    wnLabel.className = 'hud-btn-text';
    wnLabel.textContent = "What's New";

    const wnDot = document.createElement('span');
    wnDot.className = 'hud-whatsnew-dot';
    wnDot.setAttribute('aria-hidden', 'true');
    if (hasUnseenWhatsNew()) wnDot.classList.add('is-unseen');
    this.whatsNewDotEl = wnDot;

    whatsNewBtn.append(wnIcon, wnLabel, wnDot);
    whatsNewBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      this.multiCamWall?.close();
      this.settingsPopover?.close();
      this.aboutModal?.close();
      this.whatsNewModal?.toggle();
      this.whatsNewDotEl?.classList.remove('is-unseen');
      this.syncWhatsNewButton();
    });
    this.whatsNewBtn = whatsNewBtn;

    const multiCamBtn = document.createElement('button');
    multiCamBtn.type = 'button';
    multiCamBtn.className = 'hud-pill hud-control-btn';
    multiCamBtn.title = 'Open 2×2 Click-to-Play Multi-Cam Wall';
    multiCamBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">⊞</span><span class="hud-btn-text">Multi-Cam</span>`;
    multiCamBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      if (!(this.multiCamWall?.isOpen() ?? false)) {
        this.cityPanel?.close();
        this.settingsPopover?.close();
        this.aboutModal?.close();
        this.whatsNewModal?.close();
      }
      this.multiCamWall?.toggle();
      this.syncMultiCamButton();
    });
    this.multiCamBtn = multiCamBtn;

    const weatherFxBtn = document.createElement('button');
    weatherFxBtn.type = 'button';
    weatherFxBtn.className = 'hud-pill hud-control-btn hud-hide-mobile is-active';
    weatherFxBtn.setAttribute('aria-pressed', 'true');
    weatherFxBtn.title = 'Toggle LIVE 3D Weather FX above cities';
    weatherFxBtn.innerHTML = `<span class="hud-control-btn__dot" aria-hidden="true"></span><span class="hud-btn-text">Weather FX</span>`;
    weatherFxBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      this.weatherFxEnabled = !this.weatherFxEnabled;
      this.currentSettings = { ...this.currentSettings, weatherFxEnabled: this.weatherFxEnabled };
      this.settingsPopover?.syncExternalSettings(this.currentSettings);
      this.syncWeatherFxButton();
      this.options.onToggleWeatherFx(this.weatherFxEnabled);
    });
    this.weatherFxBtn = weatherFxBtn;

    const seismicBtn = document.createElement('button');
    seismicBtn.type = 'button';
    seismicBtn.className = 'hud-pill hud-control-btn';
    seismicBtn.setAttribute('aria-pressed', 'false');
    seismicBtn.title = 'Toggle EMSC Romania & Vrancea Seismic Activity (last 14 days, M ≥ 2.0)';
    seismicBtn.innerHTML = `<span class="hud-control-btn__dot" aria-hidden="true"></span><span class="hud-btn-text">Seismic</span>`;
    seismicBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      this.seismicEnabled = !this.seismicEnabled;
      this.currentSettings = { ...this.currentSettings, seismicEnabled: this.seismicEnabled };
      this.settingsPopover?.syncExternalSettings(this.currentSettings);
      this.syncSeismicButton();
      this.options.onToggleSeismic(this.seismicEnabled);
    });
    this.seismicBtn = seismicBtn;

    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'hud-pill hud-control-btn hud-hide-mobile';
    shareBtn.title = 'Copy shareable link to current view';
    shareBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">↗</span><span class="hud-share-label">Share</span>`;
    shareBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      void this.copyShareLink();
    });
    this.shareBtn = shareBtn;

    const postcardBtn = document.createElement('button');
    postcardBtn.type = 'button';
    postcardBtn.className = 'hud-pill hud-control-btn hud-icon-pill hud-postcard-btn';
    postcardBtn.setAttribute('aria-label', 'Save Postcard PNG');
    postcardBtn.title = 'Save clean Postcard PNG (no HUD)';
    postcardBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">📷</span>`;
    postcardBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      this.triggerPostcardExport();
    });
    this.postcardBtn = postcardBtn;

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'hud-pill hud-control-btn hud-icon-pill';
    muteBtn.setAttribute('aria-label', 'Toggle audio mute');
    muteBtn.addEventListener('click', () => {
      this.options.onToggleMute();
    });
    this.muteBtn = muteBtn;

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'hud-pill hud-control-btn hud-icon-pill';
    settingsBtn.setAttribute('aria-label', 'Open Settings');
    settingsBtn.setAttribute('aria-haspopup', 'dialog');
    settingsBtn.setAttribute('aria-expanded', 'false');
    settingsBtn.title = 'Settings (Audio, Visual Mood, Quality, Overlays)';
    settingsBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">⚙</span>`;
    settingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.options.onSelectTap();
      this.aboutModal?.close();
      this.whatsNewModal?.close();
      this.multiCamWall?.close();
      this.settingsPopover?.toggle();
      this.syncSettingsButton();
    });
    this.settingsBtn = settingsBtn;

    const aboutBtn = document.createElement('button');
    aboutBtn.type = 'button';
    aboutBtn.className = 'hud-pill hud-control-btn';
    aboutBtn.title = 'About RO3D // România Live & Data Sources';
    aboutBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">ℹ</span><span class="hud-btn-text">About</span>`;
    aboutBtn.addEventListener('click', () => {
      this.options.onSelectTap();
      this.settingsPopover?.close();
      this.whatsNewModal?.close();
      this.multiCamWall?.close();
      this.aboutModal?.toggle();
      this.syncAboutButton();
    });
    this.aboutBtn = aboutBtn;

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'hud-pill hud-action';
    actionBtn.setAttribute('aria-label', 'Reset Overview');

    const actionIcon = document.createElement('span');
    actionIcon.className = 'hud-action__icon';
    actionIcon.setAttribute('aria-hidden', 'true');
    actionIcon.textContent = '↺';

    const actionLabel = document.createElement('span');
    actionLabel.className = 'hud-action__label';
    actionLabel.textContent = 'Reset Overview';

    const actionKbd = document.createElement('kbd');
    actionKbd.className = 'hud-action__kbd';
    actionKbd.textContent = 'ESC';

    actionBtn.append(actionIcon, actionLabel, actionKbd);
    actionBtn.addEventListener('click', () => {
      if (this.mode === 'city') {
        this.options.onCityBackStep(this.cityPanel?.isOpen() ?? false);
      } else {
        this.cityPanel?.close();
        this.options.onResetOverview();
      }
    });
    this.actionBtn = actionBtn;
    this.actionIconEl = actionIcon;
    this.actionLabelEl = actionLabel;

    slotTopRight.append(
      whatsNewBtn,
      multiCamBtn,
      weatherFxBtn,
      seismicBtn,
      shareBtn,
      postcardBtn,
      muteBtn,
      settingsBtn,
      aboutBtn,
      actionBtn,
    );

    // -------------------------------------------------------------------------
    // SLOT 3: BOTTOM-CENTER (Country Dock OR City Sectors + Scrollable Zones)
    // -------------------------------------------------------------------------
    const slotBottomCenter = document.createElement('div');
    slotBottomCenter.className = 'hud-slot hud-slot-bottom-center';

    const countryDock = document.createElement('div');
    countryDock.className = 'hud-country-dock';
    this.countryDockEl = countryDock;

    const dropdown = document.createElement('div');
    dropdown.className = 'hud-search-dropdown';
    dropdown.setAttribute('role', 'listbox');
    dropdown.setAttribute('aria-label', 'Romanian cities search results');
    this.searchDropdownEl = dropdown;

    const solarPill = document.createElement('div');
    solarPill.className = 'hud-pill hud-solar-pill';
    solarPill.setAttribute('aria-label', 'Solar terminator time slider');

    const solarPhase = document.createElement('span');
    solarPhase.className = 'hud-solar__phase';
    solarPhase.textContent = 'NIGHT';
    this.solarPhaseEl = solarPhase;

    const solarSlider = document.createElement('input');
    solarSlider.type = 'range';
    solarSlider.className = 'hud-solar__slider';
    solarSlider.min = '0';
    solarSlider.max = '24';
    solarSlider.step = '0.05';
    solarSlider.value = getBucharestNowParts().fractionalHour.toFixed(2);
    solarSlider.setAttribute('aria-label', 'Simulate solar hour in Romania (00:00 to 24:00)');
    solarSlider.addEventListener('input', () => {
      const hour = Number.parseFloat(solarSlider.value);
      if (Number.isFinite(hour)) {
        this.options.onSolarHourInput(hour);
      }
    });
    this.solarSliderEl = solarSlider;

    const solarTime = document.createElement('span');
    solarTime.className = 'hud-solar__time';
    solarTime.textContent = `${getBucharestNowParts().clockText} ${getBucharestNowParts().tzLabel}`;
    this.solarTimeEl = solarTime;

    const solarLiveBtn = document.createElement('button');
    solarLiveBtn.type = 'button';
    solarLiveBtn.className = 'hud-solar__live is-live';
    solarLiveBtn.setAttribute('aria-label', 'Reset solar time to LIVE Bucharest time');
    solarLiveBtn.innerHTML = `<span class="hud-solar__live-dot" aria-hidden="true"></span><span>LIVE</span>`;
    solarLiveBtn.addEventListener('click', () => {
      this.options.onResetLiveSolar();
    });
    this.solarLiveBtn = solarLiveBtn;

    solarPill.append(solarPhase, solarSlider, solarTime, solarLiveBtn);

    const searchPill = document.createElement('div');
    searchPill.className = 'hud-pill hud-search-pill';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'hud-search-wrap';

    const searchIcon = document.createElement('span');
    searchIcon.className = 'hud-search-icon';
    searchIcon.setAttribute('aria-hidden', 'true');
    searchIcon.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`;

    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'hud-search-input';
    searchInput.placeholder = `Search ${this.options.cities.length} cities...`;
    searchInput.setAttribute('aria-label', `Search ${this.options.cities.length} Romanian cities`);
    searchInput.autocomplete = 'off';
    searchInput.spellcheck = false;

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'hud-search-clear';
    clearBtn.setAttribute('aria-label', 'Clear search');
    clearBtn.textContent = '×';
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      this.updateSearchResults('');
      searchInput.focus();
    });

    searchInput.addEventListener('focus', () => {
      this.openSearchDropdown();
      this.updateSearchResults(searchInput.value);
    });
    searchInput.addEventListener('input', () => {
      this.openSearchDropdown();
      this.updateSearchResults(searchInput.value);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && this.filteredCities.length > 0) {
        e.preventDefault();
        this.pickSearchedCity(this.filteredCities[0].id);
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        if (searchInput.value) {
          searchInput.value = '';
          this.updateSearchResults('');
        } else {
          this.closeSearchDropdown();
          searchInput.blur();
        }
      }
    });

    this.searchInputEl = searchInput;
    this.searchClearBtn = clearBtn;
    searchWrap.append(searchIcon, searchInput, clearBtn);

    const divider = document.createElement('span');
    divider.className = 'hud-pill-divider';
    divider.setAttribute('aria-hidden', 'true');

    const quickRow = document.createElement('nav');
    quickRow.className = 'hud-quick-row';
    quickRow.setAttribute('aria-label', 'Featured Romanian cities');
    this.quickRowEl = quickRow;
    this.renderQuickCityChips();

    searchPill.append(searchWrap, divider, quickRow);
    countryDock.append(dropdown, searchPill);

    // City Mode Bottom Dock: Sector 1–6 Pills + Horizontally Scrollable Camera Zones Bar
    const cityBottomDock = document.createElement('div');
    cityBottomDock.className = 'hud-city-dock';
    this.cityBottomDockEl = cityBottomDock;

    const citySectorsBar = document.createElement('nav');
    citySectorsBar.className = 'hud-pill hud-city-sectors-bar';
    citySectorsBar.setAttribute('aria-label', '3D city districts');
    this.citySectorsBarEl = citySectorsBar;

    const cityZonesBar = document.createElement('nav');
    cityZonesBar.className = 'hud-pill hud-city-zones-bar';
    cityZonesBar.setAttribute('aria-label', '3D city camera zones');
    this.cityZonesBarEl = cityZonesBar;

    cityBottomDock.append(citySectorsBar, cityZonesBar);

    // Floating Cinematic Auto-Tour Bar (shown only while Tur România is active)
    const tourBar = document.createElement('div');
    tourBar.className = 'hud-pill hud-tour-bar';
    tourBar.setAttribute('role', 'region');
    tourBar.setAttribute('aria-label', 'Cinematic Auto-Tour controls');

    const tourDot = document.createElement('span');
    tourDot.className = 'hud-tour-bar__dot';
    tourDot.setAttribute('aria-hidden', 'true');

    const tourStep = document.createElement('span');
    tourStep.className = 'hud-tour-bar__step';
    tourStep.textContent = 'TOUR · 1/7';
    this.tourStepEl = tourStep;

    const tourCity = document.createElement('span');
    tourCity.className = 'hud-tour-bar__city';
    tourCity.textContent = 'București';
    this.tourCityEl = tourCity;

    const tourPause = document.createElement('button');
    tourPause.type = 'button';
    tourPause.className = 'hud-tour-bar__btn';
    tourPause.textContent = 'Pause';
    tourPause.addEventListener('click', () => {
      this.options.onSelectTap();
      this.options.onTourTogglePause();
    });
    this.tourPauseBtn = tourPause;

    const tourNext = document.createElement('button');
    tourNext.type = 'button';
    tourNext.className = 'hud-tour-bar__btn';
    tourNext.textContent = 'Next →';
    tourNext.addEventListener('click', () => {
      this.options.onSelectTap();
      this.options.onTourNext();
    });

    const tourStop = document.createElement('button');
    tourStop.type = 'button';
    tourStop.className = 'hud-tour-bar__btn is-stop';
    tourStop.textContent = 'Stop';
    tourStop.addEventListener('click', () => {
      this.options.onSelectTap();
      this.options.onTourStop();
    });

    tourBar.append(tourDot, tourStep, tourCity, tourPause, tourNext, tourStop);
    this.tourBarEl = tourBar;

    slotBottomCenter.append(tourBar, solarPill, countryDock, cityBottomDock);

    // -------------------------------------------------------------------------
    // SLOT 4: RIGHT (Glassmorphic City Live Panel Drawer)
    // -------------------------------------------------------------------------
    const slotRight = document.createElement('aside');
    slotRight.id = 'hud-drawer-slot';
    slotRight.className = 'hud-slot hud-slot-right';
    slotRight.setAttribute('aria-label', 'City live details drawer');

    this.cityPanel = new CityPanel(slotRight, {
      onClose: () => {
        this.cityPanel?.close();
        if (this.mode === 'city') {
          this.options.onCityBackStep(false);
        } else {
          this.options.onResetOverview();
        }
      },
      onShare: () => this.copyShareLink(),
      onSelectTap: () => this.options.onSelectTap(),
    });

    // -------------------------------------------------------------------------
    // SLOT 5: BOTTOM-LEFT (Clickable Frosted-Glass Attributions Pill)
    // -------------------------------------------------------------------------
    const slotBottomLeft = document.createElement('footer');
    slotBottomLeft.className = 'hud-slot hud-slot-bottom-left';

    const attrPill = document.createElement('div');
    attrPill.className = 'hud-pill hud-attribution';
    attrPill.setAttribute('aria-label', 'Public data sources and attributions');
    attrPill.innerHTML = `
      <a class="hud-attr-link" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>
      <span class="hud-attr-sep" aria-hidden="true">·</span>
      <a class="hud-attr-link" href="https://www.geoboundaries.org" target="_blank" rel="noopener noreferrer">geoBoundaries</a>
      <span class="hud-attr-sep" aria-hidden="true">·</span>
      <span class="hud-attr-plain">NASA SRTM</span>
      <span class="hud-attr-sep" aria-hidden="true">·</span>
      <a class="hud-attr-link" href="https://open-meteo.com" target="_blank" rel="noopener noreferrer">Open-Meteo</a>
      <span class="hud-attr-sep" aria-hidden="true">·</span>
      <a class="hud-attr-link" href="https://www.windy.com" target="_blank" rel="noopener noreferrer">Windy.com</a>
      <span class="hud-attr-sep" aria-hidden="true">·</span>
      <a class="hud-attr-link" href="https://www.seismicportal.eu" target="_blank" rel="noopener noreferrer">EMSC SeismicPortal</a>
    `;
    slotBottomLeft.append(attrPill);

    // Discreet Bottom-Right Editorial Signature Pill
    const slotBottomRight = document.createElement('div');
    slotBottomRight.className = 'hud-slot hud-slot-bottom-right';
    slotBottomRight.innerHTML = `
      <span class="hud-pill hud-signature" aria-label="Crafted by gogomarco">
        <span class="hud-signature__prefix">Crafted by</span>
        <span class="hud-signature__name">gogomarco</span>
      </span>
    `;

    // Floating Hover Tooltip
    const tooltip = document.createElement('div');
    tooltip.className = 'hud-tooltip';
    tooltip.setAttribute('role', 'status');
    tooltip.setAttribute('aria-live', 'polite');

    const tipTop = document.createElement('div');
    tipTop.className = 'hud-tooltip__head';

    const tipDot = document.createElement('span');
    tipDot.className = 'hud-tooltip__dot';

    const tipName = document.createElement('span');
    tipName.className = 'hud-tooltip__name';

    const tipRegion = document.createElement('span');
    tipRegion.className = 'hud-tooltip__region';

    const tipBadge = document.createElement('span');
    tipBadge.className = 'hud-tooltip__badge';

    tipTop.append(tipDot, tipName, tipRegion, tipBadge);

    const tipMeta = document.createElement('div');
    tipMeta.className = 'hud-tooltip__meta';

    const tipElev = document.createElement('span');
    tipElev.className = 'hud-tooltip__elev';

    const tipSep = document.createElement('span');
    tipSep.className = 'hud-tooltip__sep';
    tipSep.textContent = '·';

    const tipCoords = document.createElement('span');
    tipCoords.className = 'hud-tooltip__coords';

    tipMeta.append(tipElev, tipSep, tipCoords);

    const tipWeather = document.createElement('div');
    tipWeather.className = 'hud-tooltip__weather';

    tooltip.append(tipTop, tipMeta, tipWeather);

    this.tooltipEl = tooltip;
    this.tooltipNameEl = tipName;
    this.tooltipRegionEl = tipRegion;
    this.tooltipBadgeEl = tipBadge;
    this.tooltipElevEl = tipElev;
    this.tooltipCoordsEl = tipCoords;
    this.tooltipWeatherEl = tipWeather;

    this.root.append(
      veil,
      loadingPill,
      sectorLayer,
      slotTopLeft,
      slotTopRight,
      slotBottomCenter,
      slotRight,
      slotBottomLeft,
      slotBottomRight,
      tooltip,
    );

    // Click-to-Play 2×2 Multi-Cam Wall modal
    this.multiCamWall = new MultiCamWall(this.root, () => {
      this.syncMultiCamButton();
    });

    // Settings Popover & About Modal
    this.settingsPopover = new SettingsPopover(this.root, this.currentSettings, {
      onChange: (next) => {
        this.currentSettings = { ...next };
        this.weatherFxEnabled = next.weatherFxEnabled;
        this.seismicEnabled = next.seismicEnabled;
        this.syncMuteButton();
        this.syncWeatherFxButton();
        this.syncSeismicButton();
        this.options.onSettingsChange(next);
      },
      onClose: () => {
        this.syncSettingsButton();
      },
      onSelectTap: () => this.options.onSelectTap(),
    });

    this.aboutModal = new AboutModal(this.root, () => {
      this.syncAboutButton();
    });

    this.whatsNewModal = new WhatsNewModal(this.root, () => {
      this.syncWhatsNewButton();
    });

    this.routeCard = new RouteCard(this.root, this.options.cities, {
      onRouteSelect: (fromId, toId) => {
        this.options.onSelectRoute(fromId, toId);
      },
      onHoverRatio: (t) => {
        this.options.onHoverRouteRatio(t);
      },
      onClose: () => {
        this.options.onToggleRoute(false);
      },
      onSelectTap: () => this.options.onSelectTap(),
    });

    this.syncMuteButton();
    this.syncWeatherFxButton();
    this.syncSeismicButton();
    this.updateSearchResults('');
  }

  private refreshClock(): void {
    if (!this.clockEl) return;
    const parts = getBucharestNowParts();
    this.clockEl.textContent = `${parts.clockText} ${parts.tzLabel}`;
  }

  private async copyShareLink(): Promise<void> {
    const labelEl = this.shareBtn?.querySelector('.hud-share-label');
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      // Clipboard API fallback
    }
    if (labelEl) {
      labelEl.textContent = 'Copied ✓';
      if (this.shareResetTimeoutId !== null) window.clearTimeout(this.shareResetTimeoutId);
      this.shareResetTimeoutId = window.setTimeout(() => {
        labelEl.textContent = 'Share';
      }, 1800);
    }
  }

  private syncLiveFilterButton(): void {
    if (!this.liveFilterBtn) return;
    const liveCount = getLive247CityIds().size;
    this.liveFilterBtn.classList.toggle('is-active', this.live247Only);
    this.liveFilterBtn.setAttribute('aria-pressed', this.live247Only ? 'true' : 'false');
    this.liveFilterBtn.title = `Highlight only cities with real-time 24/7 live video streams (${liveCount} cities)`;
    const countEl = this.liveFilterBtn.querySelector('.hud-live-filter__count');
    if (countEl) countEl.textContent = String(liveCount);
    if (this.searchInputEl) {
      this.searchInputEl.placeholder = this.live247Only
        ? `Search ${liveCount} live 24/7 cities...`
        : `Search ${this.options.cities.length} cities...`;
    }
  }

  public refreshLiveStreams(): void {
    this.syncLiveFilterButton();
    this.renderQuickCityChips();
    this.updateSearchResults(this.searchInputEl?.value ?? '');

    const openId = this.cityPanel?.getCurrentId();
    if (!openId) return;
    if (this.mode === 'country') {
      this.cityPanel?.refreshLiveStreams(getVerifiedLiveStreamsForCity(openId));
    } else if (this.activeCityConfig) {
      const cityId = this.activeCityConfig.id;
      const isDistrict = this.activeCityConfig.sectors.some((s) => s.id === openId);
      if (isDistrict) {
        this.cityPanel?.refreshLiveStreams(getVerifiedLiveStreamsForCityDistrict(cityId, openId));
      } else if (!openId.startsWith('windy-')) {
        this.cityPanel?.refreshLiveStreams(getVerifiedLiveStreamsForCityZone(cityId, openId));
      }
    }
  }

  private renderQuickCityChips(): void {
    const quickRow = this.quickRowEl;
    if (!quickRow) return;
    quickRow.innerHTML = '';
    this.quickCityButtons.clear();

    const pool = this.live247Only
      ? this.options.cities.filter((c) => hasVerifiedLive247Stream(c.id))
      : this.options.cities.filter((c) => c.featured);

    const chips = pool.slice(0, 6);
    for (const city of chips) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hud-city-chip';
      if (city.has3DCity && !this.live247Only) btn.classList.add('has-3d');
      btn.dataset.cityId = city.id;
      const isLive247 = hasVerifiedLive247Stream(city.id);
      btn.title =
        city.has3DCity && !this.live247Only
          ? `${city.name} · Enter 3D City`
          : `${city.name} · ${city.region}${isLive247 ? ' · ● Live 24/7 Video' : ''}`;

      if (this.live247Only && isLive247) {
        const liveDot = document.createElement('span');
        liveDot.className = 'hud-chip-live-dot';
        liveDot.setAttribute('aria-hidden', 'true');
        btn.append(liveDot);
      }

      const nameSpan = document.createElement('span');
      nameSpan.textContent = city.shortName === 'Cluj-Napoca' ? 'Cluj' : city.shortName;
      btn.append(nameSpan);

      if (city.has3DCity && !this.live247Only) {
        const badge3d = document.createElement('span');
        badge3d.className = 'hud-badge-3d';
        badge3d.textContent = '3D';
        btn.append(badge3d);
      }

      btn.addEventListener('click', () => {
        this.closeSearchDropdown();
        this.options.onSelectCity(city.id);
      });
      btn.addEventListener('pointerenter', () => {
        this.options.onHoverCity(city.id);
      });
      btn.addEventListener('pointerleave', () => {
        this.options.onHoverCity(null);
      });

      this.quickCityButtons.set(city.id, btn);
      quickRow.append(btn);
    }
  }

  private syncMultiCamButton(): void {
    const active = this.multiCamWall?.isOpen() ?? false;
    this.multiCamBtn?.classList.toggle('is-active', active);
    this.multiCamBtn?.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  private syncSettingsButton(): void {
    const active = this.settingsPopover?.isOpen() ?? false;
    this.settingsBtn?.classList.toggle('is-active', active);
    this.settingsBtn?.setAttribute('aria-expanded', active ? 'true' : 'false');
  }

  private syncAboutButton(): void {
    const active = this.aboutModal?.isOpen() ?? false;
    this.aboutBtn?.classList.toggle('is-active', active);
    this.aboutBtn?.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  private syncWhatsNewButton(): void {
    const active = this.whatsNewModal?.isOpen() ?? false;
    this.whatsNewBtn?.classList.toggle('is-active', active);
    this.whatsNewBtn?.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  private triggerPostcardExport(): void {
    const title =
      this.mode === 'city' && this.activeCityConfig
        ? `${this.activeCityConfig.name} 3D`
        : 'România Topographic Relief';
    const ok = this.options.onCapturePostcard({
      title,
      subtitle: this.currentSolarMoodLabel,
      slug: this.mode === 'city' && this.activeCityConfig ? this.activeCityConfig.id : 'romania',
    });
    if (!ok || !this.postcardBtn) return;

    this.postcardBtn.classList.add('is-saved');
    this.postcardBtn.title = 'Saved ✓';
    this.postcardBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">✓</span>`;
    if (this.postcardResetTimeoutId !== null) window.clearTimeout(this.postcardResetTimeoutId);
    this.postcardResetTimeoutId = window.setTimeout(() => {
      if (!this.postcardBtn) return;
      this.postcardBtn.classList.remove('is-saved');
      this.postcardBtn.title = 'Save clean Postcard PNG (no HUD)';
      this.postcardBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">📷</span>`;
      this.postcardResetTimeoutId = null;
    }, 1600);
  }

  public setRouteProfile(profile: RouteProfileData | null): void {
    this.routeActive = profile !== null && this.mode === 'country';
    document.documentElement.classList.toggle('is-route-open', this.routeActive);
    this.routeBtn?.classList.toggle('is-active', this.routeActive);
    this.routeBtn?.setAttribute('aria-pressed', this.routeActive ? 'true' : 'false');
    if (profile && this.mode === 'country') {
      this.cityPanel?.close();
      this.routeCard?.show(profile);
    } else {
      this.routeCard?.close();
    }
    this.syncActionButton();
  }

  public setTourState(state: TourState): void {
    this.tourActive = state.active && this.mode === 'country';
    this.tourBtn?.classList.toggle('is-active', this.tourActive);
    this.tourBtn?.setAttribute('aria-pressed', this.tourActive ? 'true' : 'false');
    if (this.tourBarEl) {
      this.tourBarEl.classList.toggle('is-visible', this.tourActive);
    }
    if (this.tourStepEl) {
      this.tourStepEl.textContent = `TOUR · ${state.index + 1}/${state.total}`;
    }
    if (this.tourCityEl) {
      this.tourCityEl.textContent = state.cityName;
    }
    if (this.tourPauseBtn) {
      this.tourPauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
    }
  }

  private syncMuteButton(): void {
    if (!this.muteBtn) return;
    const muted = this.currentSettings.muted || this.currentSettings.volume === 0;
    this.muteBtn.classList.toggle('is-muted', muted);
    this.muteBtn.classList.toggle('is-active', !muted);
    this.muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    this.muteBtn.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
    this.muteBtn.title = muted ? 'Audio muted — click to unmute' : 'Audio on — click to mute';
    this.muteBtn.innerHTML = `<span class="hud-control-btn__icon" aria-hidden="true">${muted ? '🔇' : '🔊'}</span>`;
  }

  private syncSeismicButton(): void {
    if (!this.seismicBtn) return;
    this.seismicBtn.classList.toggle('is-active', this.seismicEnabled);
    this.seismicBtn.setAttribute('aria-pressed', this.seismicEnabled ? 'true' : 'false');
  }

  public syncSettings(next: AppSettings): void {
    this.currentSettings = { ...next };
    this.weatherFxEnabled = next.weatherFxEnabled;
    this.seismicEnabled = next.seismicEnabled;
    this.settingsPopover?.syncExternalSettings(next);
    this.syncMuteButton();
    this.syncWeatherFxButton();
    this.syncSeismicButton();
  }

  private syncWeatherFxButton(): void {
    if (!this.weatherFxBtn) return;
    const effective = this.weatherFxEnabled && this.isLiveSolar;
    this.weatherFxBtn.classList.toggle('is-active', effective);
    this.weatherFxBtn.classList.toggle('is-muted', !this.isLiveSolar);
    this.weatherFxBtn.setAttribute('aria-pressed', this.weatherFxEnabled ? 'true' : 'false');
    this.weatherFxBtn.title = this.isLiveSolar
      ? 'Toggle LIVE 3D Weather FX above cities'
      : '3D Weather FX appear only in LIVE solar mode — click LIVE on the slider';
  }

  private syncActionButton(): void {
    if (!this.actionBtn || !this.actionIconEl || !this.actionLabelEl) return;

    if (this.mode === 'city') {
      const cityName = this.activeCityConfig?.name ?? 'City';
      const zoomedInCity = this.citySubView !== 'overview' || (this.cityPanel?.isOpen() ?? false);
      this.actionIconEl.textContent = '←';
      this.actionLabelEl.textContent = zoomedInCity ? cityName : 'Back to România';
      this.actionBtn.setAttribute(
        'aria-label',
        zoomedInCity ? `Back to ${cityName} Overview (ESC)` : 'Back to România (ESC)',
      );
      this.actionBtn.classList.add('is-visible', 'is-city-back');
    } else {
      const hasCity = this.cityPanel?.isOpen() ?? false;
      this.actionIconEl.textContent = '↺';
      this.actionLabelEl.textContent = 'Reset Overview';
      this.actionBtn.setAttribute('aria-label', 'Reset Overview (ESC)');
      this.actionBtn.classList.remove('is-city-back');
      this.actionBtn.classList.toggle('is-visible', hasCity);
    }
  }

  public setSolarState(solar: SolarState): void {
    this.isLiveSolar = solar.isLive;
    if (this.solarSliderEl) {
      this.solarSliderEl.value = solar.localHour.toFixed(2);
    }
    if (this.solarTimeEl) {
      this.solarTimeEl.textContent = `${formatFractionalHour(solar.localHour)} ${solar.tzLabel}`;
    }
    if (this.solarPhaseEl) {
      const label =
        solar.hudTheme === 'day'
          ? '☀ DAY'
          : solar.hudTheme === 'twilight'
            ? '◐ TWILIGHT'
            : '☾ NIGHT';
      this.solarPhaseEl.textContent = label;
      this.solarPhaseEl.dataset.phase = solar.hudTheme;
    }
    this.currentSolarMoodLabel =
      solar.hudTheme === 'day'
        ? 'Daylight Ceramic'
        : solar.hudTheme === 'twilight'
          ? 'Warm Dusk'
          : 'Warm Midnight';
    if (this.solarLiveBtn) {
      this.solarLiveBtn.classList.toggle('is-live', solar.isLive);
    }
    this.syncWeatherFxButton();
  }

  public setWeatherMap(map: ReadonlyMap<string, CityWeather>): void {
    this.weatherMap = map;
    if (this.searchOpen && this.searchInputEl) {
      this.updateSearchResults(this.searchInputEl.value);
    }
    const openId = this.cityPanel?.getCurrentId();
    if (openId) {
      const w =
        map.get(openId) ??
        (this.mode === 'city' && this.activeCityConfig
          ? map.get(this.activeCityConfig.id)
          : undefined);
      if (w) this.cityPanel?.updateWeather(w);
    }
  }

  private populateCityControls(config: City3DConfig): void {
    // 1. District / Sector Quick-Jump Pills
    if (this.citySectorsBarEl) {
      this.citySectorsBarEl.setAttribute('aria-label', `${config.name} districts`);
      this.citySectorsBarEl.innerHTML = '';
      this.sectorPillButtons.clear();

      for (const sec of config.sectors) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hud-city-chip hud-sector-pill';
        if (sec.detailChunkId) btn.classList.add('is-hero');
        btn.dataset.sectorId = sec.id;
        btn.title = `${sec.name} · ${sec.tagline}`;

        const label = document.createElement('span');
        label.textContent = sec.name;
        btn.append(label);

        if (sec.detailChunkId) {
          const hero = document.createElement('span');
          hero.className = 'hud-badge-3d';
          hero.textContent = 'HERO';
          btn.append(hero);
        }

        btn.addEventListener('click', () => {
          this.options.onFocusSector(sec.id);
        });
        this.sectorPillButtons.set(sec.id, btn);
        this.citySectorsBarEl.append(btn);
      }
    }

    // 2. Horizontally Scrollable Camera Zones Bar
    if (this.cityZonesBarEl) {
      this.cityZonesBarEl.innerHTML = '';
      this.zoneButtons.clear();

      let addedDivider = false;
      for (const zone of config.zones) {
        if (!addedDivider && zone.chunk !== 'central') {
          const div = document.createElement('span');
          div.className = 'hud-pill-divider';
          div.setAttribute('aria-hidden', 'true');
          this.cityZonesBarEl.append(div);
          addedDivider = true;
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hud-city-chip hud-zone-chip';
        if (zone.chunk !== 'central') btn.classList.add('is-s6');
        btn.dataset.zoneId = zone.id;
        btn.textContent = zone.shortName;
        btn.title = `${zone.name} · ${zone.sector} · ${zone.tagline}`;

        btn.addEventListener('click', () => {
          this.options.onSelectZone(zone.id);
        });
        btn.addEventListener('pointerenter', () => {
          this.options.onHoverZone(zone.id);
        });
        btn.addEventListener('pointerleave', () => {
          this.options.onHoverZone(null);
        });

        this.zoneButtons.set(zone.id, btn);
        this.cityZonesBarEl.append(btn);
      }
    }
  }

  private openSearchDropdown(): void {
    if (this.mode !== 'country') return;
    this.searchOpen = true;
    this.searchDropdownEl?.classList.add('is-open');
  }

  private closeSearchDropdown(): void {
    this.searchOpen = false;
    this.searchDropdownEl?.classList.remove('is-open');
  }

  private updateSearchResults(rawQuery: string): void {
    if (!this.searchDropdownEl) return;

    const q = normalizeSearchText(rawQuery);
    if (this.searchClearBtn) {
      this.searchClearBtn.classList.toggle('is-visible', rawQuery.length > 0);
    }

    const baseList = this.live247Only
      ? this.options.cities.filter((c) => hasVerifiedLive247Stream(c.id))
      : [...this.options.cities];

    const matches = q
      ? baseList.filter((c) => {
          const hay = normalizeSearchText(`${c.name} ${c.region}`);
          return hay.includes(q);
        })
      : baseList;

    this.filteredCities = matches;
    this.searchDropdownEl.innerHTML = '';

    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'hud-search-empty';
      empty.textContent = 'No matching city found';
      this.searchDropdownEl.append(empty);
      return;
    }

    const visibleItems = matches.slice(0, 8);
    for (const city of visibleItems) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'hud-search-item';
      row.setAttribute('role', 'option');
      row.dataset.cityId = city.id;

      const left = document.createElement('span');
      left.className = 'hud-search-item__left';

      const nameEl = document.createElement('span');
      nameEl.className = 'hud-search-item__name';
      nameEl.textContent = city.name;
      left.append(nameEl);

      if (city.has3DCity) {
        const b3d = document.createElement('span');
        b3d.className = 'hud-badge-3d';
        b3d.textContent = '3D';
        left.append(b3d);
      }
      if (hasVerifiedLive247Stream(city.id)) {
        const bLive = document.createElement('span');
        bLive.className = 'hud-badge-live';
        bLive.textContent = '● 24/7';
        left.append(bLive);
      }

      const w = this.weatherMap.get(city.id);
      const right = document.createElement('span');
      right.className = 'hud-search-item__meta';
      right.textContent = w
        ? `${Math.round(w.temperatureC)}°C · ${city.region}`
        : `${city.region} · ${city.elevationM} m`;

      row.append(left, right);

      row.addEventListener('pointerdown', (e) => {
        e.preventDefault();
      });
      row.addEventListener('click', () => {
        this.pickSearchedCity(city.id);
      });
      row.addEventListener('pointerenter', () => {
        this.options.onHoverCity(city.id);
      });
      row.addEventListener('pointerleave', () => {
        this.options.onHoverCity(null);
      });

      this.searchDropdownEl.append(row);
    }

    if (matches.length > visibleItems.length) {
      const foot = document.createElement('div');
      foot.className = 'hud-search-foot';
      foot.textContent = `Showing ${visibleItems.length} of ${matches.length} cities · Type to filter`;
      this.searchDropdownEl.append(foot);
    }
  }

  private pickSearchedCity(cityId: string): void {
    if (this.searchInputEl) {
      this.searchInputEl.value = '';
      this.searchInputEl.blur();
    }
    this.updateSearchResults('');
    this.closeSearchDropdown();
    this.options.onHoverCity(null);
    this.options.onSelectCity(cityId);
  }

  public setMode(mode: SceneMode, cityConfig: City3DConfig | null): void {
    this.mode = mode;
    this.citySubView = 'overview';
    this.activeCityConfig = cityConfig;
    this.closeSearchDropdown();
    this.updateTooltip(null);
    this.cityPanel?.close();

    const isCity = mode === 'city' && cityConfig !== null;
    if (isCity && cityConfig) {
      this.populateCityControls(cityConfig);
    }

    if (this.brandTitleEl) {
      this.brandTitleEl.textContent =
        isCity && cityConfig ? `${cityConfig.name} 3D` : 'România Live';
    }
    if (this.lodBadgeEl) {
      this.lodBadgeEl.classList.toggle('is-visible', isCity);
    }
    if (this.weatherFxBtn) {
      this.weatherFxBtn.classList.toggle('is-hidden', isCity);
    }
    if (this.seismicBtn) {
      this.seismicBtn.classList.toggle('is-hidden', isCity);
    }
    if (this.liveFilterBtn) {
      this.liveFilterBtn.classList.toggle('is-hidden', isCity);
    }
    if (this.routeBtn) {
      this.routeBtn.classList.toggle('is-hidden', isCity);
    }
    if (this.tourBtn) {
      this.tourBtn.classList.toggle('is-hidden', isCity);
    }
    if (isCity) {
      this.routeActive = false;
      document.documentElement.classList.remove('is-route-open');
      this.routeBtn?.classList.remove('is-active');
      this.routeBtn?.setAttribute('aria-pressed', 'false');
      this.routeCard?.close();
      this.tourActive = false;
      this.tourBtn?.classList.remove('is-active');
      this.tourBtn?.setAttribute('aria-pressed', 'false');
      this.tourBarEl?.classList.remove('is-visible');
    }
    if (this.countryDockEl) {
      this.countryDockEl.classList.toggle('is-hidden', isCity);
    }
    if (this.cityBottomDockEl) {
      this.cityBottomDockEl.classList.toggle('is-visible', isCity);
    }
    if (this.sectorLayerEl) {
      this.sectorLayerEl.classList.toggle('is-visible', isCity);
      if (!isCity) {
        this.sectorLayerEl.innerHTML = '';
        this.sectorEls.clear();
      }
    }

    this.syncActionButton();
  }

  public setCitySubView(subView: CitySubView): void {
    this.citySubView = subView;
    this.syncActionButton();
  }

  public setTransitionVeil(opacity: number): void {
    if (!this.transitionVeilEl) return;
    this.transitionVeilEl.style.opacity = opacity.toFixed(3);
  }

  public setLoadingProgress(state: LoadingProgressState): void {
    if (!this.loadingPillEl || !this.loadingLabelEl || !this.loadingPctEl || !this.loadingFillEl) {
      return;
    }
    const clamped = Math.max(0, Math.min(100, Math.round(state.percent)));
    this.loadingLabelEl.textContent = state.label;
    this.loadingPctEl.textContent = `${clamped}%`;
    this.loadingFillEl.style.width = `${clamped}%`;
    this.loadingPillEl.setAttribute('aria-valuenow', String(clamped));
    this.loadingPillEl.setAttribute('aria-label', `${state.label} ${clamped}%`);

    if (this.loadingHideTimerId !== null) {
      window.clearTimeout(this.loadingHideTimerId);
      this.loadingHideTimerId = null;
    }

    if (state.visible) {
      this.loadingPillEl.classList.add('is-visible');
    } else {
      const holdMs = this.currentSettings.reduceMotion ? 40 : 190;
      this.loadingHideTimerId = window.setTimeout(() => {
        this.loadingPillEl?.classList.remove('is-visible');
        this.loadingHideTimerId = null;
      }, holdMs);
    }
  }

  public setSelectedCity(city: RomanianCity | null, weather: CityWeather | undefined): void {
    for (const [id, btn] of this.quickCityButtons) {
      const active = city !== null && id === city.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    if (!city || this.mode !== 'country') {
      this.cityPanel?.close();
      this.syncActionButton();
      return;
    }

    this.cityPanel?.show({
      id: city.id,
      kind: 'city',
      title: city.name,
      subtitle: city.region,
      elevationM: city.elevationM,
      lat: city.coords.lat,
      lon: city.coords.lon,
      searchRadiusKm: 25,
      weather,
      liveStreams: getVerifiedLiveStreamsForCity(city.id),
      enter3DCityAction: city.has3DCity ? () => this.options.onEnter3DCity(city.id) : undefined,
      enter3DCityLabel:
        city.id === 'bucuresti'
          ? 'Explore 3D București & Sector 6 →'
          : `Explore 3D ${city.name} →`,
    });
    this.syncActionButton();
  }

  public setSelectedSector(sector: CitySectorLabel | null, weather: CityWeather | undefined): void {
    for (const [id, btn] of this.sectorPillButtons) {
      const active = sector !== null && id === sector.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    if (!sector || this.mode !== 'city') {
      if (this.citySubView === 'overview') {
        this.cityPanel?.close();
      }
      this.syncActionButton();
      return;
    }

    const cfg = this.activeCityConfig;
    const cityId = cfg?.id ?? 'bucuresti';
    const cityName = cfg?.name ?? 'București';
    const fallbackZone = cfg?.liveFallbackZoneId;

    this.cityPanel?.show({
      id: sector.id,
      kind: 'sector',
      title: `${cityName} · ${sector.name}`,
      subtitle: cityId === 'bucuresti' ? 'Municipiul București' : `${cityName} · 3D Atlas`,
      elevationM: cfg?.elevationM ?? 85,
      lat: sector.coords.lat,
      lon: sector.coords.lon,
      searchRadiusKm: 1.2,
      tagline: sector.tagline,
      weather,
      liveStreams: getVerifiedLiveStreamsForCityDistrict(cityId, sector.id),
      jumpToBucurestiLiveAction: fallbackZone ? () => this.options.onSelectZone(fallbackZone) : undefined,
      jumpToLiveLabel: cfg?.liveFallbackLabel,
    });
    this.syncActionButton();
  }

  public setSelectedZone(zone: CityCameraZone | null, weather: CityWeather | undefined): void {
    for (const [id, btn] of this.zoneButtons) {
      const active = zone !== null && id === zone.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    if (!zone || this.mode !== 'city') {
      if (this.citySubView === 'overview') {
        this.cityPanel?.close();
      }
      this.syncActionButton();
      return;
    }

    const sectorSlug = zone.sector.toLowerCase().replace(/\s+/g, '-');
    for (const [id, btn] of this.sectorPillButtons) {
      btn.classList.toggle('is-active', id === sectorSlug);
    }

    const cfg = this.activeCityConfig;
    const cityId = cfg?.id ?? 'bucuresti';
    const cityName = cfg?.name ?? 'București';
    const fallbackZone = cfg?.liveFallbackZoneId;

    this.cityPanel?.show({
      id: zone.id,
      kind: 'landmark',
      title: zone.name,
      subtitle: `${cityName} · ${zone.sector}`,
      elevationM: cfg?.elevationM ?? 85,
      lat: zone.coords.lat,
      lon: zone.coords.lon,
      searchRadiusKm: 1.2,
      tagline: zone.tagline,
      weather,
      liveStreams: getVerifiedLiveStreamsForCityZone(cityId, zone.id),
      jumpToBucurestiLiveAction:
        fallbackZone && zone.id !== fallbackZone
          ? () => this.options.onSelectZone(fallbackZone)
          : undefined,
      jumpToLiveLabel: cfg?.liveFallbackLabel,
    });
    this.syncActionButton();
  }

  public setSelectedWindyGpsCam(cam: WindyWebcam | null, weather: CityWeather | undefined): void {
    if (!cam || this.mode !== 'city') {
      if (this.citySubView === 'overview') {
        this.cityPanel?.close();
      }
      this.syncActionButton();
      return;
    }

    const cfg = this.activeCityConfig;
    const cityName = cfg?.name ?? 'București';

    this.cityPanel?.show({
      id: `windy-${cam.id}`,
      kind: 'windy-gps',
      title: cam.title,
      subtitle: cam.city ? `${cam.city} · Exact GPS Webcam` : `${cityName} · Exact GPS Webcam`,
      elevationM: cfg?.elevationM ?? 85,
      lat: cam.lat ?? 44.4355,
      lon: cam.lon ?? 26.1025,
      searchRadiusKm: 1.2,
      weather,
      liveStreams: [],
      pinnedWindyCam: cam,
    });
    this.syncActionButton();
  }

  public updateCityLod(lod: CityLodHudState): void {
    if (this.mode !== 'city') return;

    const isClose = lod.cameraDist <= 8.0;
    const zoneCount = this.activeCityConfig?.zones.length ?? 9;
    const macroLabel = this.activeCityConfig?.lodMacroLabel ?? 'MACRO · DISTRICTS';
    if (this.lodBadgeEl) {
      this.lodBadgeEl.textContent = isClose
        ? `STREET LOD · ${zoneCount} ZONES`
        : macroLabel;
      this.lodBadgeEl.classList.toggle('is-close', isClose);
    }

    if (!this.sectorLayerEl) return;
    const activeIds = new Set<string>();

    for (const s of lod.sectors) {
      activeIds.add(s.id);
      let el = this.sectorEls.get(s.id);
      if (!el) {
        el = document.createElement('button');
        el.type = 'button';
        el.className = 'hud-sector-tag';
        if (s.id === 'sector-6' || s.id === 'muntele-tampa') el.classList.add('is-hero');
        el.dataset.sectorId = s.id;
        el.textContent = s.name;
        el.title = `Fly into ${s.name}`;
        el.addEventListener('click', () => {
          this.options.onFocusSector(s.id);
        });
        this.sectorLayerEl.append(el);
        this.sectorEls.set(s.id, el);
      }
      el.style.transform = `translate3d(${s.screenX.toFixed(1)}px, ${s.screenY.toFixed(1)}px, 0) translate(-50%, -50%)`;
      el.style.opacity = s.opacity.toFixed(2);
      el.style.pointerEvents = s.opacity > 0.12 ? 'auto' : 'none';
    }

    for (const [id, el] of this.sectorEls) {
      if (!activeIds.has(id)) {
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
      }
    }
  }

  public updateTooltip(state: HoverTooltipState | null): void {
    if (
      !this.tooltipEl ||
      !this.tooltipNameEl ||
      !this.tooltipRegionEl ||
      !this.tooltipBadgeEl ||
      !this.tooltipElevEl ||
      !this.tooltipCoordsEl ||
      !this.tooltipWeatherEl
    ) {
      return;
    }

    if (!state) {
      this.tooltipEl.classList.remove('is-visible');
      return;
    }

    this.tooltipEl.classList.toggle('is-zone', state.kind === 'city-zone');
    this.tooltipNameEl.textContent = state.title;
    this.tooltipRegionEl.textContent = state.subtitle;
    this.tooltipElevEl.textContent = state.metaLeft;
    this.tooltipCoordsEl.textContent = state.metaRight;

    if (state.weatherLine) {
      this.tooltipWeatherEl.textContent = state.weatherLine;
      this.tooltipWeatherEl.classList.add('is-visible');
    } else {
      this.tooltipWeatherEl.classList.remove('is-visible');
    }

    if (state.badge) {
      this.tooltipBadgeEl.textContent = state.badge;
      this.tooltipBadgeEl.classList.add('is-visible');
    } else {
      this.tooltipBadgeEl.classList.remove('is-visible');
    }

    const marginX = 165;
    const clampedX = Math.max(marginX, Math.min(window.innerWidth - marginX, state.screenX));
    const clampedY = Math.max(82, Math.min(window.innerHeight - 148, state.screenY - 22));

    this.tooltipEl.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, -100%)`;
    this.tooltipEl.classList.add('is-visible');
  }

  private handleDocumentPointerDown(event: PointerEvent): void {
    const target = event.target as Node | null;
    if (this.searchOpen && this.countryDockEl && target && !this.countryDockEl.contains(target)) {
      this.closeSearchDropdown();
    }
    if (
      this.settingsPopover?.isOpen() &&
      !this.settingsPopover.containsNode(target) &&
      (!this.settingsBtn || !target || !this.settingsBtn.contains(target))
    ) {
      this.settingsPopover.close();
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;

    // 1. Modals & popovers take top ESC priority
    if (this.whatsNewModal?.isOpen()) {
      this.whatsNewModal.close();
      return;
    }
    if (this.aboutModal?.isOpen()) {
      this.aboutModal.close();
      return;
    }
    if (this.multiCamWall?.isOpen()) {
      this.multiCamWall.close();
      return;
    }
    if (this.settingsPopover?.isOpen()) {
      this.settingsPopover.close();
      return;
    }
    // 2. Search dropdown closes next
    if (this.searchOpen) {
      this.closeSearchDropdown();
      this.searchInputEl?.blur();
      return;
    }
    // 3. Active Route mode or Auto-Tour exits cleanly in Country view
    if (this.mode === 'country' && this.routeActive) {
      this.options.onToggleRoute(false);
      return;
    }
    if (this.mode === 'country' && this.tourActive) {
      this.options.onTourStop();
      return;
    }
    // 4. Inside 3D City: 2-Step ESC (Sector/Zone/Panel -> City Overview -> România)
    if (this.mode === 'city') {
      const panelOpen = this.cityPanel?.isOpen() ?? false;
      this.cityPanel?.close();
      this.options.onCityBackStep(panelOpen);
      return;
    }
    // 5. Country view: close panel & reset overview
    this.cityPanel?.close();
    this.options.onResetOverview();
  }

  public dispose(): void {
    if (this.clockIntervalId !== null) {
      window.clearInterval(this.clockIntervalId);
      this.clockIntervalId = null;
    }
    if (this.shareResetTimeoutId !== null) {
      window.clearTimeout(this.shareResetTimeoutId);
      this.shareResetTimeoutId = null;
    }
    if (this.postcardResetTimeoutId !== null) {
      window.clearTimeout(this.postcardResetTimeoutId);
      this.postcardResetTimeoutId = null;
    }
    if (this.loadingHideTimerId !== null) {
      window.clearTimeout(this.loadingHideTimerId);
      this.loadingHideTimerId = null;
    }
    this.cityPanel?.dispose();
    this.multiCamWall?.dispose();
    this.settingsPopover?.dispose();
    this.aboutModal?.dispose();
    this.whatsNewModal?.dispose();
    this.routeCard?.dispose();
    document.documentElement.classList.remove('is-route-open');
    window.removeEventListener('keydown', this.onKeyDownBound);
    document.removeEventListener('pointerdown', this.onDocPointerDownBound);
    this.quickCityButtons.clear();
    this.sectorPillButtons.clear();
    this.zoneButtons.clear();
    this.sectorEls.clear();
    this.root.innerHTML = '';
  }
}
