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

export interface CityPanelData {
  id: string;
  title: string;
  subtitle: string;
  elevationM?: number;
  lat: number;
  lon: number;
  searchRadiusKm?: number;
  tagline?: string;
  weather?: CityWeather;
  camera: CityCamSource;
}

export interface CityPanelCallbacks {
  onClose: () => void;
  onShare: () => Promise<void>;
  onSelectTap?: () => void;
}

type WindyTabMode = 'snapshot' | 'day' | 'month';

/**
 * Right-slot glassmorphic slide-in City / Zone Live Panel.
 * - Queries `/api/webcams` (Windy Webcams API v3 proxy) for active nearby webcams.
 * - When Windy returns active cams: renders camera selector + 3 clean tabs ABOVE the 16:9 frame
 *   (`Live Snapshot`, `24h Time-Lapse` click-to-load, `30d Time-Lapse` click-to-load) with
 *   `Webcams by Windy.com` attribution below the frame.
 * - When Windy is unconfigured or has 0 nearby active cams: seamlessly falls back to verified
 *   YouTube Live embed (muted autoplay) or official public cam link card.
 * - Strictly follows YouTube & Windy embed rules: ZERO HUD overlays on top of active iframes.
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

  private windyCams: WindyWebcam[] = [];
  private windyFetchedAtMs = 0;
  private selectedCamIdx = 0;
  private activeTab: WindyTabMode = 'snapshot';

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
    this.windyCams = [];
    this.selectedCamIdx = 0;
    this.activeTab = 'snapshot';

    this.renderShell(data);
    void this.loadWindyOrFallback(data);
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
    // Unmount iframe cleanly so background media playback stops immediately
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

    // 2. Live Media Section (populated asynchronously with Windy API v3 or fallback)
    const mediaSection = document.createElement('div');
    mediaSection.className = 'city-panel__media';
    mediaSection.innerHTML = `
      <div class="city-panel__media-head">
        <span class="city-panel__live-tag"><span class="city-panel__live-dot"></span>SYNCING CAM</span>
        <span class="city-panel__media-title">Checking nearby live webcams…</span>
      </div>
      <div class="city-panel__media-skeleton" aria-hidden="true"></div>
    `;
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

    card.append(header, mediaSection, telemetrySection);
    this.mount.append(card);
    this.mount.classList.add('is-open');
    this.cardEl = card;
  }

  private async loadWindyOrFallback(data: CityPanelData): Promise<void> {
    const seq = ++this.requestSeq;
    const controller = new AbortController();
    this.fetchController = controller;

    const radius = data.searchRadiusKm ?? 25;
    const result = await fetchNearbyWindyWebcams(data.lat, data.lon, radius, controller.signal);

    if (!this.open || seq !== this.requestSeq || !this.mediaSectionEl) return;

    if (result.cams.length > 0) {
      this.windyCams = result.cams;
      this.windyFetchedAtMs = result.fetchedAtMs;
      this.selectedCamIdx = 0;
      this.activeTab = 'snapshot';
      this.renderWindyMedia();
      return;
    }

    // Seamless fallback to verified YouTube Live embed or official public cam card
    this.renderFallbackMedia(data);
  }

  private renderWindyMedia(): void {
    const container = this.mediaSectionEl;
    if (!container || this.windyCams.length === 0) return;
    this.clearSnapshotRefresh();
    container.innerHTML = '';

    const cam = this.windyCams[this.selectedCamIdx] ?? this.windyCams[0];

    // Optional camera selector strip when multiple nearby Windy cams exist
    if (this.windyCams.length > 1) {
      const camStrip = document.createElement('div');
      camStrip.className = 'city-panel__cam-strip';
      camStrip.setAttribute('role', 'tablist');
      camStrip.setAttribute('aria-label', 'Nearby live webcams');

      this.windyCams.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'city-panel__cam-chip';
        if (idx === this.selectedCamIdx) btn.classList.add('is-active');
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', idx === this.selectedCamIdx ? 'true' : 'false');
        const dist = `${item.distanceKm.toFixed(1)} km`;
        btn.title = `${item.title}${item.city ? ` · ${item.city}` : ''} (${dist})`;
        btn.innerHTML = `<span>Cam ${idx + 1}</span><span class="city-panel__cam-dist">${dist}</span>`;
        btn.addEventListener('click', () => {
          if (idx === this.selectedCamIdx) return;
          this.callbacks.onSelectTap?.();
          this.selectedCamIdx = idx;
          this.activeTab = 'snapshot';
          this.renderWindyMedia();
        });
        camStrip.append(btn);
      });

      container.append(camStrip);
    }

    // Camera title header strictly ABOVE tabs & 16:9 frame
    const mediaHead = document.createElement('div');
    mediaHead.className = 'city-panel__media-head';
    const liveTag = document.createElement('span');
    liveTag.className = 'city-panel__live-tag';
    liveTag.innerHTML = '<span class="city-panel__live-dot"></span>WINDY LIVE';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'city-panel__media-title';
    titleSpan.textContent = cam.title;
    titleSpan.title = cam.title;

    mediaHead.append(liveTag, titleSpan);
    container.append(mediaHead);

    // 3 Clean Tabs strictly ABOVE the 16:9 frame
    const tabsRow = document.createElement('div');
    tabsRow.className = 'city-panel__media-tabs';
    tabsRow.setAttribute('role', 'tablist');
    tabsRow.setAttribute('aria-label', 'Webcam view mode');

    const tabs: Array<{ id: WindyTabMode; label: string; enabled: boolean }> = [
      { id: 'snapshot', label: 'Live Snapshot', enabled: Boolean(cam.previewUrl) },
      { id: 'day', label: '24h Time-Lapse', enabled: Boolean(cam.dayPlayerUrl) },
      { id: 'month', label: '30d Time-Lapse', enabled: Boolean(cam.monthPlayerUrl) },
    ];

    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'city-panel__media-tab';
      if (this.activeTab === tab.id) btn.classList.add('is-active');
      btn.disabled = !tab.enabled;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', this.activeTab === tab.id ? 'true' : 'false');
      btn.textContent = tab.label;
      btn.addEventListener('click', () => {
        if (!tab.enabled || this.activeTab === tab.id) return;
        this.callbacks.onSelectTap?.();
        this.activeTab = tab.id;
        this.renderWindyMedia();
      });
      tabsRow.append(btn);
    }
    container.append(tabsRow);

    // Unobstructed 16:9 frame container
    const frameWrap = document.createElement('div');
    frameWrap.className = 'city-panel__iframe-wrap';

    const timestampEl = document.createElement('span');
    timestampEl.className = 'city-panel__snapshot-ts';

    if (this.activeTab === 'snapshot' && cam.previewUrl) {
      const img = document.createElement('img');
      img.className = 'city-panel__snapshot-img';
      img.src = cam.previewUrl;
      img.alt = `${cam.title} live snapshot`;
      img.loading = 'eager';
      img.referrerPolicy = 'no-referrer';
      frameWrap.append(img);

      timestampEl.textContent = `Snapshot · ${formatSnapshotTimestamp(this.windyFetchedAtMs)} EET`;

      // Gentle auto-refresh of Windy snapshot every 60 seconds while open
      this.snapshotRefreshTimerId = window.setInterval(() => {
        if (!this.open || this.activeTab !== 'snapshot' || !this.currentData) {
          this.clearSnapshotRefresh();
          return;
        }
        const refreshedMs = Date.now();
        const sep = cam.previewUrl.includes('?') ? '&' : '?';
        img.src = `${cam.previewUrl}${sep}_r=${refreshedMs}`;
        timestampEl.textContent = `Snapshot · ${formatSnapshotTimestamp(refreshedMs)} EET`;
      }, 60_000);
    } else {
      // 24h or 30d Time-Lapse: click-to-load Windy official player iframe (zero overlay once loaded)
      const playerUrl = this.activeTab === 'day' ? cam.dayPlayerUrl : cam.monthPlayerUrl;
      const modeLabel = this.activeTab === 'day' ? '24h Time-Lapse' : '30d Time-Lapse';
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
        timestampEl.textContent = `${modeLabel} · Active`;
      });

      frameWrap.append(posterBtn);
    }

    container.append(frameWrap);

    // Attribution & Windy credit strictly BELOW the 16:9 frame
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

  private renderFallbackMedia(data: CityPanelData): void {
    const mediaSection = this.mediaSectionEl;
    if (!mediaSection) return;
    mediaSection.innerHTML = '';

    if (data.camera.kind === 'youtube') {
      const yt = data.camera;

      // Label strictly ABOVE the 16:9 frame (NEVER overlaid on top of iframe!)
      const mediaHead = document.createElement('div');
      mediaHead.className = 'city-panel__media-head';
      mediaHead.innerHTML = `
        <span class="city-panel__live-tag"><span class="city-panel__live-dot"></span>LIVE STREAM</span>
        <span class="city-panel__media-title">${yt.title}</span>
      `;

      // Unobstructed 16:9 iframe container (zero overlays!)
      const frameWrap = document.createElement('div');
      frameWrap.className = 'city-panel__iframe-wrap';

      const iframe = document.createElement('iframe');
      iframe.className = 'city-panel__iframe';
      // Single-city drawer plays live immediately (muted) while keeping iframe 100% unobstructed
      iframe.src = getYouTubeEmbedUrl(yt.videoId, true, true);
      iframe.title = yt.title;
      iframe.allow =
        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      frameWrap.append(iframe);

      // Attribution & YouTube link strictly BELOW the 16:9 frame
      const mediaFoot = document.createElement('div');
      mediaFoot.className = 'city-panel__media-foot';
      mediaFoot.innerHTML = `
        <span class="city-panel__provider">${yt.provider}</span>
        <a class="city-panel__ext-link" href="https://www.youtube.com/watch?v=${yt.videoId}" target="_blank" rel="noopener noreferrer">Watch on YouTube ↗</a>
      `;

      mediaSection.append(mediaHead, frameWrap, mediaFoot);
    } else {
      const ext = data.camera;
      const fallbackCard = document.createElement('div');
      fallbackCard.className = 'city-panel__fallback-card';

      const fbTag = document.createElement('div');
      fbTag.className = 'city-panel__fallback-tag';
      fbTag.textContent = 'LIVE TELEMETRY · PUBLIC CAM DIRECTORY';

      const fbTitle = document.createElement('div');
      fbTitle.className = 'city-panel__fallback-title';
      fbTitle.textContent = ext.label;

      const fbNote = document.createElement('p');
      fbNote.className = 'city-panel__fallback-note';
      fbNote.textContent = data.tagline ? `${data.tagline}. ${ext.note}` : ext.note;

      const fbBtn = document.createElement('a');
      fbBtn.className = 'city-panel__official-btn';
      fbBtn.href = ext.url;
      fbBtn.target = '_blank';
      fbBtn.rel = 'noopener noreferrer';
      fbBtn.textContent = `Open Official Cam (${ext.provider}) ↗`;

      fallbackCard.append(fbTag, fbTitle, fbNote, fbBtn);
      mediaSection.append(fallbackCard);
    }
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
 * Click-to-Play 2×2 Multi-Cam Wall of 4 verified live Romanian YouTube streams.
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
    // Unmount all iframes cleanly on close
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
        <span class="multicam-header__hint">Click any tile to play · 4 verified 24/7 streams</span>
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
    posterBtn.setAttribute('aria-label', `Play live stream: ${cam.title}`);

    const img = document.createElement('img');
    img.className = 'multicam-tile__thumb';
    img.src = getYouTubeThumbnailUrl(cam.videoId);
    img.alt = cam.title;
    img.loading = 'lazy';

    const playPill = document.createElement('span');
    playPill.className = 'multicam-tile__play';
    playPill.textContent = '▶ Play Live Stream';

    posterBtn.append(img, playPill);
    posterBtn.addEventListener('click', () => {
      // Replace poster cleanly with unobstructed YouTube iframe on user click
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

    // Footer strictly BELOW the media area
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
