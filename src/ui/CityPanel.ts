import {
  MULTI_CAM_WALL_STREAMS,
  getYouTubeEmbedUrl,
  getYouTubeThumbnailUrl,
  type CityCamSource,
  type VerifiedYouTubeCam,
} from '../data/cameras';
import { getBucharestNowParts, type CityWeather } from '../services/weather';
import {
  fetchNearbyWindyWebcams,
  formatSnapshotTimestamp,
  type WindyWebcam,
} from '../services/webcams';

export type CityPanelKind = 'city' | 'landmark' | 'sector' | 'windy-gps';

export interface CityPanelData {
  id: string;
  kind: CityPanelKind;
  title: string;
  subtitle: string;
  elevationM?: number;
  lat: number;
  lon: number;
  /** Strict search radius in km (25 km for cities, 1.2 km MAX for in-city landmarks) */
  searchRadiusKm: number;
  tagline?: string;
  weather?: CityWeather;
  /** Verified 24/7 YouTube live video streams that genuinely film this exact location */
  liveStreams: readonly VerifiedYouTubeCam[];
  /** Optional pre-loaded single Windy GPS cam (when user clicks a real-GPS camera pin inside 3D București) */
  pinnedWindyCam?: WindyWebcam;
  /** Optional action to enter 3D București when opened in Live-24/7-only Country view */
  enter3DCityAction?: () => void;
  /** Optional shortcut inside București landmark cards to jump to a verified nearby București live cam */
  jumpToBucurestiLiveAction?: () => void;
  camera: CityCamSource;
}

export interface CityPanelCallbacks {
  onClose: () => void;
  onShare: () => Promise<void>;
  onSelectTap?: () => void;
}

type WindyTabMode = 'live' | 'snapshot' | 'day' | 'month';
type ActiveSourceMode = 'youtube-live' | 'windy';

/**
 * Right-slot glassmorphic slide-in City / Landmark Live Panel.
 *
 * Strict Honesty Rules:
 *  - `● LIVE 24/7` badge ONLY for real continuous video streams (verified YouTube Live or Windy `player.live`).
 *  - Windy snapshot / timelapse cameras are ALWAYS labeled `PHOTO · WINDY` or `⏱ 24h TIME-LAPSE` / `⏱ 30d TIME-LAPSE`.
 *  - Inside 3D București landmarks, Windy search is strictly capped at `1.2 km`; if no real cam exists
 *    within 1.2 km, renders a sleek editorial Landmark & Live Weather Card — NEVER showing a distant cam.
 *  - Header title & badge strictly match the currently active source (zero cross-source leakage).
 *  - ZERO HUD overlays on top of any active iframe.
 */
export class CityPanel {
  private readonly mount: HTMLElement;
  private readonly callbacks: CityPanelCallbacks;
  private cardEl: HTMLElement | null = null;
  private mediaSectionEl: HTMLDivElement | null = null;
  private currentData: CityPanelData | null = null;
  private open = false;

  private fetchController: AbortController | null = null;
  private snapshotRefreshTimerId: number | null = null;
  private requestSeq = 0;

  private activeSourceMode: ActiveSourceMode = 'youtube-live';
  private selectedLiveIdx = 0;

  private windyCams: WindyWebcam[] = [];
  private windyFetchedAtMs = 0;
  private selectedWindyIdx = 0;
  private activeWindyTab: WindyTabMode = 'snapshot';

  constructor(mount: HTMLElement, callbacks: CityPanelCallbacks) {
    this.mount = mount;
    this.callbacks = callbacks;
  }

  public isOpen(): boolean {
    return this.open;
  }

  public getCurrentId(): string | null {
    return this.currentData?.id ?? null;
  }

  public show(data: CityPanelData): void {
    this.cancelPendingMedia();
    this.currentData = data;
    this.open = true;
    this.selectedLiveIdx = 0;
    this.selectedWindyIdx = 0;

    if (data.pinnedWindyCam) {
      this.windyCams = [data.pinnedWindyCam];
      this.windyFetchedAtMs = Date.now();
      this.activeSourceMode = 'windy';
      this.activeWindyTab = data.pinnedWindyCam.livePlayerUrl ? 'live' : 'snapshot';
      this.renderShell(data);
      this.renderMediaView();
      return;
    }

    this.windyCams = [];
    this.activeSourceMode = data.liveStreams.length > 0 ? 'youtube-live' : 'windy';
    this.activeWindyTab = 'snapshot';

    this.renderShell(data);

    if (data.liveStreams.length > 0) {
      // Render verified 24/7 live video immediately (zero wait!), then enrich quietly with nearby Windy cams
      this.renderMediaView();
      void this.fetchWindyBackground(data);
    } else {
      void this.loadWindyOrLandmarkFallback(data);
    }
  }

  public updateWeather(weather: CityWeather | undefined): void {
    if (!this.open || !this.currentData) return;
    this.currentData = { ...this.currentData, weather };
    const grid = this.cardEl?.querySelector('.city-panel__telemetry-grid');
    if (grid) {
      grid.innerHTML = this.renderTelemetryHtml(weather);
    }
  }

  public close(): void {
    this.cancelPendingMedia();
    this.open = false;
    this.currentData = null;
    this.windyCams = [];
    this.mount.classList.remove('is-open');
    this.mount.innerHTML = '';
    this.cardEl = null;
    this.mediaSectionEl = null;
  }

  private cancelPendingMedia(): void {
    this.requestSeq++;
    if (this.fetchController) {
      this.fetchController.abort();
      this.fetchController = null;
    }
    this.clearSnapshotRefresh();
  }

  private clearSnapshotRefresh(): void {
    if (this.snapshotRefreshTimerId !== null) {
      window.clearInterval(this.snapshotRefreshTimerId);
      this.snapshotRefreshTimerId = null;
    }
  }

  private renderShell(data: CityPanelData): void {
    this.mount.innerHTML = '';

    const card = document.createElement('section');
    card.className = 'city-panel';
    card.setAttribute('aria-label', `${data.title} live telemetry and camera`);

    // 1. Header (strictly outside media frame)
    const header = document.createElement('div');
    header.className = 'city-panel__header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'city-panel__title-group';

    const heading = document.createElement('h2');
    heading.className = 'city-panel__title';
    heading.textContent = data.title;

    const sub = document.createElement('div');
    sub.className = 'city-panel__subtitle';
    const elevPart = data.elevationM !== undefined ? ` · ${data.elevationM} m` : '';
    sub.textContent = `${data.subtitle}${elevPart}`;

    const coords = document.createElement('div');
    coords.className = 'city-panel__coords';
    coords.textContent = `${data.lat.toFixed(4)}°N · ${data.lon.toFixed(4)}°E`;

    titleGroup.append(heading, sub, coords);

    const actions = document.createElement('div');
    actions.className = 'city-panel__actions';

    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'city-panel__icon-btn';
    shareBtn.title = 'Copy shareable link';
    shareBtn.textContent = 'Share ↗';
    shareBtn.addEventListener('click', () => {
      this.callbacks.onSelectTap?.();
      void this.callbacks.onShare().then(() => {
        shareBtn.textContent = 'Copied ✓';
        window.setTimeout(() => {
          shareBtn.textContent = 'Share ↗';
        }, 1600);
      });
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'city-panel__icon-btn city-panel__close-btn';
    closeBtn.setAttribute('aria-label', 'Close panel (ESC)');
    closeBtn.innerHTML = '<span>×</span><kbd>ESC</kbd>';
    closeBtn.addEventListener('click', () => {
      this.callbacks.onClose();
    });

    actions.append(shareBtn, closeBtn);
    header.append(titleGroup, actions);

    // Optional CTA to enter 3D București when opened from Country view
    if (data.enter3DCityAction) {
      const enterBtn = document.createElement('button');
      enterBtn.type = 'button';
      enterBtn.className = 'city-panel__enter3d-btn';
      enterBtn.textContent = 'Explore 3D București & Sector 6 →';
      enterBtn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        data.enter3DCityAction?.();
      });
      card.append(header, enterBtn);
    } else {
      card.append(header);
    }

    // 2. Media Section
    const mediaSection = document.createElement('div');
    mediaSection.className = 'city-panel__media';
    if (data.liveStreams.length === 0 && !data.pinnedWindyCam) {
      mediaSection.innerHTML = `
        <div class="city-panel__media-head">
          <span class="city-panel__honest-tag">CHECKING CAMS</span>
          <span class="city-panel__media-title">Searching within ${data.searchRadiusKm} km…</span>
        </div>
        <div class="city-panel__media-skeleton" aria-hidden="true"></div>
      `;
    }
    this.mediaSectionEl = mediaSection;

    // 3. Live Open-Meteo Telemetry Grid
    const telemetrySection = document.createElement('div');
    telemetrySection.className = 'city-panel__telemetry';

    const clock = getBucharestNowParts();
    const teleHead = document.createElement('div');
    teleHead.className = 'city-panel__section-head';
    teleHead.innerHTML = `
      <span>LIVE WEATHER · OPEN-METEO</span>
      <span class="city-panel__clock">${clock.clockText} ${clock.tzLabel}</span>
    `;

    const teleGrid = document.createElement('div');
    teleGrid.className = 'city-panel__telemetry-grid';
    teleGrid.innerHTML = this.renderTelemetryHtml(data.weather);

    telemetrySection.append(teleHead, teleGrid);

    card.append(mediaSection, telemetrySection);
    this.mount.append(card);
    this.mount.classList.add('is-open');
    this.cardEl = card;
  }

  private async fetchWindyBackground(data: CityPanelData): Promise<void> {
    const seq = ++this.requestSeq;
    const controller = new AbortController();
    this.fetchController = controller;

    const result = await fetchNearbyWindyWebcams(
      data.lat,
      data.lon,
      data.searchRadiusKm,
      controller.signal,
    );
    if (!this.open || seq !== this.requestSeq) return;
    if (result.cams.length > 0) {
      this.windyCams = result.cams;
      this.windyFetchedAtMs = result.fetchedAtMs;
      // Add optional Windy timelapse switcher without interrupting the playing 24/7 YouTube iframe!
      this.appendSourceSwitcherIfMissing();
    }
  }

  private async loadWindyOrLandmarkFallback(data: CityPanelData): Promise<void> {
    const seq = ++this.requestSeq;
    const controller = new AbortController();
    this.fetchController = controller;

    const result = await fetchNearbyWindyWebcams(
      data.lat,
      data.lon,
      data.searchRadiusKm,
      controller.signal,
    );
    if (!this.open || seq !== this.requestSeq || !this.mediaSectionEl) return;

    if (result.cams.length > 0) {
      this.windyCams = result.cams;
      this.windyFetchedAtMs = result.fetchedAtMs;
      this.selectedWindyIdx = 0;
      this.activeSourceMode = 'windy';
      this.activeWindyTab = result.cams[0].livePlayerUrl ? 'live' : 'snapshot';
      this.renderMediaView();
      return;
    }

    this.renderHonestNoCamCard(data);
  }

  /** Appends a discreet source toggle (● 24/7 Live Video | ⏱ Windy Time-Lapse) without resetting active iframe */
  private appendSourceSwitcherIfMissing(): void {
    const container = this.mediaSectionEl;
    if (!container || !this.currentData) return;
    if (this.currentData.liveStreams.length === 0 || this.windyCams.length === 0) return;
    if (container.querySelector('.city-panel__source-switch')) return;

    const switcher = this.buildSourceSwitcher();
    container.prepend(switcher);
  }

  private buildSourceSwitcher(): HTMLDivElement {
    const switcher = document.createElement('div');
    switcher.className = 'city-panel__source-switch';
    switcher.setAttribute('role', 'tablist');
    switcher.setAttribute('aria-label', 'Camera feed type');

    const liveBtn = document.createElement('button');
    liveBtn.type = 'button';
    liveBtn.className = 'city-panel__media-tab';
    if (this.activeSourceMode === 'youtube-live') liveBtn.classList.add('is-active');
    liveBtn.textContent = '● Live 24/7 Video';
    liveBtn.addEventListener('click', () => {
      if (this.activeSourceMode === 'youtube-live') return;
      this.callbacks.onSelectTap?.();
      this.activeSourceMode = 'youtube-live';
      this.renderMediaView();
    });

    const windyBtn = document.createElement('button');
    windyBtn.type = 'button';
    windyBtn.className = 'city-panel__media-tab';
    if (this.activeSourceMode === 'windy') windyBtn.classList.add('is-active');
    windyBtn.textContent = `⏱ Windy Time-Lapse (${this.windyCams.length})`;
    windyBtn.addEventListener('click', () => {
      if (this.activeSourceMode === 'windy') return;
      this.callbacks.onSelectTap?.();
      this.activeSourceMode = 'windy';
      const cam = this.windyCams[this.selectedWindyIdx] ?? this.windyCams[0];
      this.activeWindyTab = cam?.livePlayerUrl ? 'live' : 'snapshot';
      this.renderMediaView();
    });

    switcher.append(liveBtn, windyBtn);
    return switcher;
  }

  private renderMediaView(): void {
    const container = this.mediaSectionEl;
    const data = this.currentData;
    if (!container || !data) return;
    this.clearSnapshotRefresh();
    container.innerHTML = '';

    if (data.liveStreams.length > 0 && this.windyCams.length > 0) {
      container.append(this.buildSourceSwitcher());
    }

    if (this.activeSourceMode === 'youtube-live' && data.liveStreams.length > 0) {
      this.renderYouTubeLiveContent(container, data.liveStreams);
    } else if (this.windyCams.length > 0) {
      this.renderWindyContent(container);
    } else {
      this.renderHonestNoCamCard(data);
    }
  }

  private renderYouTubeLiveContent(
    container: HTMLDivElement,
    streams: readonly VerifiedYouTubeCam[],
  ): void {
    const yt = streams[this.selectedLiveIdx] ?? streams[0];

    // Multi-angle selector strip when a city has 2+ verified 24/7 live streams
    if (streams.length > 1) {
      const camStrip = document.createElement('div');
      camStrip.className = 'city-panel__cam-strip';
      camStrip.setAttribute('role', 'tablist');
      camStrip.setAttribute('aria-label', 'Live 24/7 camera angles');

      streams.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'city-panel__cam-chip';
        if (idx === this.selectedLiveIdx) btn.classList.add('is-active');
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', idx === this.selectedLiveIdx ? 'true' : 'false');
        btn.title = `${item.title} (${item.locationLabel})`;
        btn.textContent = item.shortLabel;
        btn.addEventListener('click', () => {
          if (idx === this.selectedLiveIdx) return;
          this.callbacks.onSelectTap?.();
          this.selectedLiveIdx = idx;
          this.renderMediaView();
        });
        camStrip.append(btn);
      });
      container.append(camStrip);
    }

    // Honest header strictly ABOVE the 16:9 frame — matches this exact YouTube stream!
    const mediaHead = document.createElement('div');
    mediaHead.className = 'city-panel__media-head';

    const liveTag = document.createElement('span');
    liveTag.className = 'city-panel__live-tag';
    liveTag.innerHTML = '<span class="city-panel__live-dot"></span>LIVE 24/7';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'city-panel__media-title';
    titleSpan.textContent = yt.title;
    titleSpan.title = `${yt.title} · ${yt.locationLabel}`;

    mediaHead.append(liveTag, titleSpan);

    // Unobstructed 16:9 iframe container (zero overlays!)
    const frameWrap = document.createElement('div');
    frameWrap.className = 'city-panel__iframe-wrap';

    const iframe = document.createElement('iframe');
    iframe.className = 'city-panel__iframe';
    iframe.src = getYouTubeEmbedUrl(yt.videoId, true, true);
    iframe.title = yt.title;
    iframe.allow =
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    frameWrap.append(iframe);

    // Attribution strictly BELOW the 16:9 frame
    const mediaFoot = document.createElement('div');
    mediaFoot.className = 'city-panel__media-foot';

    const provSpan = document.createElement('span');
    provSpan.className = 'city-panel__provider';
    provSpan.textContent = `${yt.provider} · ${yt.locationLabel}`;

    const ytLink = document.createElement('a');
    ytLink.className = 'city-panel__ext-link';
    ytLink.href = `https://www.youtube.com/watch?v=${yt.videoId}`;
    ytLink.target = '_blank';
    ytLink.rel = 'noopener noreferrer';
    ytLink.textContent = 'YouTube ↗';

    mediaFoot.append(provSpan, ytLink);
    container.append(mediaHead, frameWrap, mediaFoot);
  }

  private renderWindyContent(container: HTMLDivElement): void {
    const cam = this.windyCams[this.selectedWindyIdx] ?? this.windyCams[0];
    if (!cam) return;

    // Horizontally scrollable camera selector strip when multiple Windy cams exist within radius
    if (this.windyCams.length > 1) {
      const camStrip = document.createElement('div');
      camStrip.className = 'city-panel__cam-strip';
      camStrip.setAttribute('role', 'tablist');
      camStrip.setAttribute('aria-label', 'Nearby Windy webcams');

      this.windyCams.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'city-panel__cam-chip';
        if (idx === this.selectedWindyIdx) btn.classList.add('is-active');
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', idx === this.selectedWindyIdx ? 'true' : 'false');
        const dist = `${item.distanceKm.toFixed(1)} km`;
        btn.title = `${item.title}${item.city ? ` · ${item.city}` : ''} (${dist})`;
        btn.innerHTML = `<span>Cam ${idx + 1}</span><span class="city-panel__cam-dist">${dist}</span>`;
        btn.addEventListener('click', () => {
          if (idx === this.selectedWindyIdx) return;
          this.callbacks.onSelectTap?.();
          this.selectedWindyIdx = idx;
          this.activeWindyTab = item.livePlayerUrl ? 'live' : 'snapshot';
          this.renderMediaView();
        });
        camStrip.append(btn);
      });

      container.append(camStrip);
    }

    // Honest header badge strictly matching the active Windy mode (NEVER fake "WINDY LIVE" for snapshots/timelapses!)
    const mediaHead = document.createElement('div');
    mediaHead.className = 'city-panel__media-head';

    const badge = document.createElement('span');
    if (this.activeWindyTab === 'live' && cam.livePlayerUrl) {
      badge.className = 'city-panel__live-tag';
      badge.innerHTML = '<span class="city-panel__live-dot"></span>LIVE 24/7';
    } else if (this.activeWindyTab === 'day') {
      badge.className = 'city-panel__honest-tag';
      badge.textContent = '⏱ 24h TIME-LAPSE';
    } else if (this.activeWindyTab === 'month') {
      badge.className = 'city-panel__honest-tag';
      badge.textContent = '⏱ 30d TIME-LAPSE';
    } else {
      badge.className = 'city-panel__honest-tag';
      badge.textContent = 'PHOTO · WINDY';
    }

    const distSuffix = cam.distanceKm > 0.05 ? ` (${cam.distanceKm.toFixed(1)} km)` : '';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'city-panel__media-title';
    titleSpan.textContent = `${cam.title}${distSuffix}`;
    titleSpan.title = `${cam.title}${cam.city ? ` · ${cam.city}` : ''}${distSuffix}`;

    mediaHead.append(badge, titleSpan);
    container.append(mediaHead);

    // Clean single-row tabs strictly ABOVE the 16:9 frame
    const tabsRow = document.createElement('div');
    tabsRow.className = 'city-panel__media-tabs';
    tabsRow.setAttribute('role', 'tablist');
    tabsRow.setAttribute('aria-label', 'Windy webcam view mode');

    const tabs: Array<{ id: WindyTabMode; label: string; enabled: boolean }> = [];
    if (cam.livePlayerUrl) {
      tabs.push({ id: 'live', label: '● Live', enabled: true });
    }
    tabs.push(
      { id: 'snapshot', label: 'Photo', enabled: Boolean(cam.previewUrl) },
      { id: 'day', label: '24h Lapse', enabled: Boolean(cam.dayPlayerUrl) },
      { id: 'month', label: '30d Lapse', enabled: Boolean(cam.monthPlayerUrl) },
    );

    tabsRow.style.gridTemplateColumns = `repeat(${tabs.length}, minmax(0, 1fr))`;

    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'city-panel__media-tab';
      if (this.activeWindyTab === tab.id) btn.classList.add('is-active');
      btn.disabled = !tab.enabled;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', this.activeWindyTab === tab.id ? 'true' : 'false');
      btn.textContent = tab.label;
      btn.addEventListener('click', () => {
        if (!tab.enabled || this.activeWindyTab === tab.id) return;
        this.callbacks.onSelectTap?.();
        this.activeWindyTab = tab.id;
        this.renderMediaView();
      });
      tabsRow.append(btn);
    }
    container.append(tabsRow);

    // Unobstructed 16:9 frame
    const frameWrap = document.createElement('div');
    frameWrap.className = 'city-panel__iframe-wrap';

    const timestampEl = document.createElement('span');
    timestampEl.className = 'city-panel__snapshot-ts';

    if (this.activeWindyTab === 'live' && cam.livePlayerUrl) {
      const iframe = document.createElement('iframe');
      iframe.className = 'city-panel__iframe';
      iframe.src = cam.livePlayerUrl;
      iframe.title = `${cam.title} — Live Stream`;
      iframe.allow = 'autoplay; fullscreen';
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      frameWrap.append(iframe);
      timestampEl.textContent = 'Continuous stream';
    } else if (this.activeWindyTab === 'snapshot' && cam.previewUrl) {
      const img = document.createElement('img');
      img.className = 'city-panel__snapshot-img';
      img.src = cam.previewUrl;
      img.alt = `${cam.title} photo snapshot`;
      img.loading = 'eager';
      img.referrerPolicy = 'no-referrer';
      frameWrap.append(img);

      timestampEl.textContent = `Photo · ${formatSnapshotTimestamp(this.windyFetchedAtMs)} EET`;

      this.snapshotRefreshTimerId = window.setInterval(() => {
        if (!this.open || this.activeSourceMode !== 'windy' || this.activeWindyTab !== 'snapshot') {
          this.clearSnapshotRefresh();
          return;
        }
        const refreshedMs = Date.now();
        const sep = cam.previewUrl.includes('?') ? '&' : '?';
        img.src = `${cam.previewUrl}${sep}_r=${refreshedMs}`;
        timestampEl.textContent = `Photo · ${formatSnapshotTimestamp(refreshedMs)} EET`;
      }, 60_000);
    } else {
      const playerUrl = this.activeWindyTab === 'day' ? cam.dayPlayerUrl : cam.monthPlayerUrl;
      const modeLabel = this.activeWindyTab === 'day' ? '24h Time-Lapse' : '30d Time-Lapse';
      timestampEl.textContent = `${modeLabel} · Click to load`;

      const posterBtn = document.createElement('button');
      posterBtn.type = 'button';
      posterBtn.className = 'city-panel__timelapse-poster';
      posterBtn.setAttribute('aria-label', `Load Windy ${modeLabel} for ${cam.title}`);

      if (cam.previewUrl) {
        const posterImg = document.createElement('img');
        posterImg.className = 'city-panel__snapshot-img';
        posterImg.src = cam.previewUrl;
        posterImg.alt = `${cam.title} preview`;
        posterImg.referrerPolicy = 'no-referrer';
        posterBtn.append(posterImg);
      }

      const playPill = document.createElement('span');
      playPill.className = 'multicam-tile__play';
      playPill.textContent = `▶ Play ${modeLabel}`;
      posterBtn.append(playPill);

      posterBtn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        frameWrap.innerHTML = '';
        const iframe = document.createElement('iframe');
        iframe.className = 'city-panel__iframe';
        iframe.src = playerUrl;
        iframe.title = `${cam.title} — ${modeLabel}`;
        iframe.allow = 'autoplay; fullscreen';
        iframe.allowFullscreen = true;
        iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        frameWrap.append(iframe);
        timestampEl.textContent = `${modeLabel} · Playing`;
      });

      frameWrap.append(posterBtn);
    }

    container.append(frameWrap);

    // Attribution strictly BELOW the 16:9 frame
    const mediaFoot = document.createElement('div');
    mediaFoot.className = 'city-panel__media-foot';

    const creditLeft = document.createElement('div');
    creditLeft.className = 'city-panel__windy-credit';

    const windyLink = document.createElement('a');
    windyLink.className = 'city-panel__provider-link';
    windyLink.href = 'https://www.windy.com';
    windyLink.target = '_blank';
    windyLink.rel = 'noopener noreferrer';
    windyLink.textContent = 'Webcams by Windy.com';

    creditLeft.append(windyLink);
    if (timestampEl.textContent) {
      const sep = document.createElement('span');
      sep.className = 'city-panel__foot-sep';
      sep.textContent = '·';
      creditLeft.append(sep, timestampEl);
    }

    const detailLink = document.createElement('a');
    detailLink.className = 'city-panel__ext-link';
    detailLink.href = cam.webcamUrl;
    detailLink.target = '_blank';
    detailLink.rel = 'noopener noreferrer';
    detailLink.textContent = 'Windy ↗';

    mediaFoot.append(creditLeft, detailLink);
    container.append(mediaFoot);
  }

  /**
   * Honest Editorial Card when NO real camera exists within the strict radius:
   *  - For 3D București landmarks/sectors (radius 1.2 km): sleek Landmark & Live Weather Card.
   *  - For country cities: clean official public camera directory card.
   */
  private renderHonestNoCamCard(data: CityPanelData): void {
    const mediaSection = this.mediaSectionEl;
    if (!mediaSection) return;
    mediaSection.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'city-panel__fallback-card';

    const isLandmark = data.kind === 'landmark' || data.kind === 'sector';

    const tag = document.createElement('div');
    tag.className = 'city-panel__fallback-tag';
    tag.textContent = isLandmark
      ? '3D LANDMARK · LIVE TELEMETRY'
      : 'LIVE TELEMETRY · PUBLIC CAM DIRECTORY';

    const title = document.createElement('div');
    title.className = 'city-panel__fallback-title';
    title.textContent = isLandmark ? data.title : data.camera.kind === 'external' ? data.camera.label : data.title;

    const note = document.createElement('p');
    note.className = 'city-panel__fallback-note';
    if (isLandmark) {
      const lead = data.tagline ? `${data.tagline}. ` : '';
      note.textContent = `${lead}No public webcam is located within ${data.searchRadiusKm.toFixed(1)} km of this landmark — live weather telemetry below reflects current București conditions.`;
    } else if (data.camera.kind === 'external') {
      note.textContent = data.camera.note;
    } else {
      note.textContent = `No active webcam found within ${data.searchRadiusKm} km.`;
    }

    card.append(tag, title, note);

    const btnRow = document.createElement('div');
    btnRow.className = 'city-panel__fallback-actions';

    if (isLandmark && data.jumpToBucurestiLiveAction) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'city-panel__official-btn city-panel__official-btn--primary';
      jumpBtn.textContent = '● View Calea Victoriei 24/7 Live Cam →';
      jumpBtn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        data.jumpToBucurestiLiveAction?.();
      });
      btnRow.append(jumpBtn);
    }

    if (data.camera.kind === 'external') {
      const extBtn = document.createElement('a');
      extBtn.className = 'city-panel__official-btn';
      extBtn.href = data.camera.url;
      extBtn.target = '_blank';
      extBtn.rel = 'noopener noreferrer';
      extBtn.textContent = isLandmark
        ? `Nearby București Public Cams (${data.camera.provider}) ↗`
        : `Open Official Cam Directory (${data.camera.provider}) ↗`;
      btnRow.append(extBtn);
    }

    card.append(btnRow);
    mediaSection.append(card);
  }

  private renderTelemetryHtml(weather: CityWeather | undefined): string {
    if (!weather) {
      return `
        <div class="city-panel__stat city-panel__stat--wide">
          <span class="city-panel__stat-label">STATUS</span>
          <span class="city-panel__stat-val">Live telemetry syncing…</span>
        </div>
      `;
    }

    return `
      <div class="city-panel__stat">
        <span class="city-panel__stat-label">TEMPERATURE</span>
        <span class="city-panel__stat-val city-panel__stat-val--gold">${weather.temperatureC.toFixed(1)}°C</span>
      </div>
      <div class="city-panel__stat">
        <span class="city-panel__stat-label">CONDITION</span>
        <span class="city-panel__stat-val city-panel__stat-val--cyan">${weather.conditionLabel}</span>
      </div>
      <div class="city-panel__stat">
        <span class="city-panel__stat-label">FEELS LIKE</span>
        <span class="city-panel__stat-val">${weather.apparentTemperatureC.toFixed(1)}°C</span>
      </div>
      <div class="city-panel__stat">
        <span class="city-panel__stat-label">WIND / RH</span>
        <span class="city-panel__stat-val">${Math.round(weather.windSpeedKmh)} km/h · ${weather.humidityPct}%</span>
      </div>
      <div class="city-panel__stat city-panel__stat--wide">
        <span class="city-panel__stat-label">SUNRISE / SUNSET (RO)</span>
        <span class="city-panel__stat-val">☀ ${weather.sunrise} · ☽ ${weather.sunset}</span>
      </div>
    `;
  }

  public dispose(): void {
    this.close();
  }
}

/**
 * Click-to-Play 2×2 Multi-Cam Wall of 4 verified live 24/7 Romanian YouTube streams.
 * Strict Multi-Cam Rules:
 *   - NO simultaneous autoplay (each tile starts as click-to-play poster card)
 *   - Every tile >= 200×200 px
 *   - ZERO HUD overlays on top of any active YouTube iframe
 */
export class MultiCamWall {
  private readonly overlayEl: HTMLDivElement;
  private open = false;
  private readonly onCloseCb: () => void;

  constructor(parent: HTMLElement, onClose: () => void) {
    this.onCloseCb = onClose;
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'multicam-backdrop';
    this.overlayEl.setAttribute('role', 'dialog');
    this.overlayEl.setAttribute('aria-modal', 'true');
    this.overlayEl.setAttribute('aria-label', 'Romania Live Multi-Cam Wall');
    this.overlayEl.addEventListener('click', (e) => {
      if (e.target === this.overlayEl) {
        this.close();
      }
    });
    parent.append(this.overlayEl);
  }

  public isOpen(): boolean {
    return this.open;
  }

  public toggle(): void {
    if (this.open) {
      this.close();
    } else {
      this.show();
    }
  }

  public show(): void {
    this.open = true;
    this.render();
    this.overlayEl.classList.add('is-open');
  }

  public close(): void {
    if (!this.open) return;
    this.open = false;
    this.overlayEl.classList.remove('is-open');
    this.overlayEl.innerHTML = '';
    this.onCloseCb();
  }

  private render(): void {
    this.overlayEl.innerHTML = '';

    const modal = document.createElement('div');
    modal.className = 'multicam-modal';

    const header = document.createElement('div');
    header.className = 'multicam-header';
    header.innerHTML = `
      <div class="multicam-header__left">
        <span class="city-panel__live-dot"></span>
        <span class="multicam-header__title">România Live · Multi-Cam Wall</span>
        <span class="multicam-header__hint">Click any tile to play · 4 verified 24/7 live streams</span>
      </div>
    `;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'city-panel__icon-btn city-panel__close-btn';
    closeBtn.setAttribute('aria-label', 'Close Multi-Cam Wall (ESC)');
    closeBtn.innerHTML = '<span>Close</span><kbd>ESC</kbd>';
    closeBtn.addEventListener('click', () => this.close());
    header.append(closeBtn);

    const grid = document.createElement('div');
    grid.className = 'multicam-grid';

    for (const cam of MULTI_CAM_WALL_STREAMS) {
      grid.append(this.createTile(cam));
    }

    modal.append(header, grid);
    this.overlayEl.append(modal);
  }

  private createTile(cam: VerifiedYouTubeCam): HTMLElement {
    const tile = document.createElement('article');
    tile.className = 'multicam-tile';
    tile.dataset.camId = cam.id;

    // Header strictly ABOVE the 16:9 media area (zero iframe overlay!)
    const tileHead = document.createElement('div');
    tileHead.className = 'multicam-tile__head';
    tileHead.innerHTML = `
      <span class="multicam-tile__title">${cam.title}</span>
      <span class="multicam-tile__loc">${cam.locationLabel}</span>
    `;

    const mediaBox = document.createElement('div');
    mediaBox.className = 'multicam-tile__media';

    const posterBtn = document.createElement('button');
    posterBtn.type = 'button';
    posterBtn.className = 'multicam-tile__poster';
    posterBtn.setAttribute('aria-label', `Play live 24/7 stream: ${cam.title}`);

    const img = document.createElement('img');
    img.className = 'multicam-tile__thumb';
    img.src = getYouTubeThumbnailUrl(cam.videoId);
    img.alt = cam.title;
    img.loading = 'lazy';

    const playPill = document.createElement('span');
    playPill.className = 'multicam-tile__play';
    playPill.textContent = '▶ Play Live 24/7';

    posterBtn.append(img, playPill);
    posterBtn.addEventListener('click', () => {
      mediaBox.innerHTML = '';
      const iframe = document.createElement('iframe');
      iframe.className = 'multicam-tile__iframe';
      iframe.src = getYouTubeEmbedUrl(cam.videoId, true, true);
      iframe.title = cam.title;
      iframe.allow =
        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      mediaBox.append(iframe);
    });

    mediaBox.append(posterBtn);

    const tileFoot = document.createElement('div');
    tileFoot.className = 'multicam-tile__foot';
    tileFoot.innerHTML = `
      <span class="city-panel__provider">${cam.provider}</span>
      <a class="city-panel__ext-link" href="https://www.youtube.com/watch?v=${cam.videoId}" target="_blank" rel="noopener noreferrer">YouTube ↗</a>
    `;

    tile.append(tileHead, mediaBox, tileFoot);
    return tile;
  }

  public dispose(): void {
    this.close();
    this.overlayEl.remove();
  }
}
