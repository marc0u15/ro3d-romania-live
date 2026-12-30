import {
  getMultiCamWallStreams,
  getYouTubeEmbedUrl,
  getYouTubeThumbnailUrl,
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
  /** Verified currently LIVE 24/7 YouTube video streams that genuinely film this exact location */
  liveStreams: readonly VerifiedYouTubeCam[];
  /** Optional pre-loaded single Windy GPS cam (when user clicks a real-GPS camera pin inside 3D București) */
  pinnedWindyCam?: WindyWebcam;
  /** Optional action to enter a 3D City when opened in Live-24/7-only Country view */
  enter3DCityAction?: () => void;
  enter3DCityLabel?: string;
  /** Optional shortcut inside 3D landmark cards to jump to a verified nearby in-city live cam */
  jumpToBucurestiLiveAction?: () => void;
  jumpToLiveLabel?: string;
}

export interface CityPanelCallbacks {
  onClose: () => void;
  onShare: () => Promise<void>;
  onSelectTap?: () => void;
}

type WindyTabMode = 'live' | 'snapshot' | 'day' | 'month';
type ActiveSourceMode = 'youtube-live' | 'windy';

function parseHHMMToHours(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  return Number.parseInt(m[1], 10) + Number.parseInt(m[2], 10) / 60;
}

/**
 * Right-slot editorial glassmorphic slide-in City / Landmark Live Panel.
 *
 * Design Principles:
 *  - Modern Apple-Weather / Claude-editorial Weather + Air Quality (AQI) + Visual Daylight bar.
 *  - `● LIVE 24/7` badge ONLY for verified active continuous video streams (zero 12h VODs!).
 *  - Zero ugly `"Open Official Cam ↗"` external-portal clutter: when no 24/7 live stream exists,
 *    renders a serene minimal status pill (`No 24/7 camera live right now`) + an optional
 *    `⏱ 24h Time-Lapse (Windy)` pill ONLY when a Windy cam exists within strict radius (1.2 km / 25 km).
 *  - ZERO HUD overlays on top of active iframes.
 */
export class CityPanel {
  private readonly mount: HTMLElement;
  private readonly callbacks: CityPanelCallbacks;
  private mediaSectionEl: HTMLDivElement | null = null;
  private weatherSectionEl: HTMLDivElement | null = null;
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
  /** When no 24/7 live video exists, Windy Time-Lapse stays tucked behind a clean optional pill until clicked */
  private windyExpanded = false;
  private swipeCloseTimerId: number | null = null;
  private swipeSnapTimerId: number | null = null;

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
      this.windyExpanded = true;
      this.renderShell(data);
      this.renderMediaView();
      return;
    }

    this.windyCams = [];
    this.activeSourceMode = data.liveStreams.length > 0 ? 'youtube-live' : 'windy';
    this.activeWindyTab = 'snapshot';
    this.windyExpanded = false;

    this.renderShell(data);

    if (data.liveStreams.length > 0) {
      this.renderMediaView();
      void this.fetchWindyNearby(data, true);
    } else {
      // Immediately show clean serene status so weather + AQI shines with zero loading flicker
      this.renderMinimalNoLiveBar(data, true);
      void this.fetchWindyNearby(data, false);
    }
  }

  public updateWeather(weather: CityWeather | undefined): void {
    if (!this.open || !this.currentData) return;
    this.currentData = { ...this.currentData, weather };
    if (this.weatherSectionEl) {
      this.weatherSectionEl.innerHTML = this.renderEditorialWeatherHtml(weather);
    }
  }

  public refreshLiveStreams(liveStreams: readonly VerifiedYouTubeCam[]): void {
    if (!this.open || !this.currentData || this.currentData.pinnedWindyCam) return;
    const prevIds = this.currentData.liveStreams.map((s) => s.videoId).join(',');
    const nextIds = liveStreams.map((s) => s.videoId).join(',');
    if (prevIds === nextIds) return;

    this.currentData = { ...this.currentData, liveStreams };
    this.selectedLiveIdx = 0;
    if (liveStreams.length > 0) {
      this.activeSourceMode = 'youtube-live';
      this.renderMediaView();
    } else {
      this.activeSourceMode = 'windy';
      this.windyExpanded = false;
      this.renderMinimalNoLiveBar(this.currentData, false);
    }
  }

  public close(): void {
    this.cancelPendingMedia();
    this.clearSwipeTimers();
    this.resetSheetTransform();
    this.open = false;
    this.currentData = null;
    this.windyCams = [];
    this.mount.classList.remove('is-open');
    document.documentElement.classList.remove('is-panel-open');
    this.mount.innerHTML = '';
    this.mediaSectionEl = null;
    this.weatherSectionEl = null;
  }

  private clearSwipeTimers(): void {
    if (this.swipeCloseTimerId !== null) {
      window.clearTimeout(this.swipeCloseTimerId);
      this.swipeCloseTimerId = null;
    }
    if (this.swipeSnapTimerId !== null) {
      window.clearTimeout(this.swipeSnapTimerId);
      this.swipeSnapTimerId = null;
    }
  }

  private resetSheetTransform(): void {
    this.mount.classList.remove('is-dragging');
    this.mount.style.transform = '';
    this.mount.style.opacity = '';
    this.mount.style.transition = '';
  }

  /**
   * Unified Pointer Events swipe-to-dismiss on the mobile bottom-sheet CityPanel (`< 768px`).
   * Works identically with real touchscreens (iOS Safari, Android Chrome) AND touch/pointer drags.
   * Dragging downward from the top handle or header translates 1:1 with the pointer;
   * releasing past 80px or with fast downward velocity dismisses cleanly, otherwise
   * snaps back with zero-overshoot cubic-bezier(0.22, 1, 0.36, 1).
   */
  private attachMobileSwipeToDismiss(
    card: HTMLElement,
    handleZone: HTMLElement,
    headerZone: HTMLElement,
  ): void {
    let active = false;
    let activePointerId: number | null = null;
    let startY = 0;
    let startX = 0;
    let startTime = 0;
    let currentDy = 0;
    let lockedVertical = false;

    const onPointerDown = (e: PointerEvent) => {
      if (window.innerWidth >= 768 || active) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      // Preserve normal clicks/taps on buttons/links inside header
      if (target && target.closest('button, a, input')) return;
      // Only engage if starting on handle or when card is scrolled to the top
      if (!handleZone.contains(target) && card.scrollTop > 2) return;

      this.clearSwipeTimers();
      active = true;
      activePointerId = e.pointerId;
      lockedVertical = false;
      currentDy = 0;
      startY = e.clientY;
      startX = e.clientX;
      startTime = performance.now();

      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unavailable on synthetic events
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!active || e.pointerId !== activePointerId) return;
      const dy = e.clientY - startY;
      const dx = Math.abs(e.clientX - startX);

      if (!lockedVertical) {
        if (Math.abs(dy) < 6 && dx < 6) return;
        if (dx > Math.abs(dy) || dy < 0) {
          active = false;
          activePointerId = null;
          return;
        }
        lockedVertical = true;
        this.mount.classList.add('is-dragging');
        this.mount.style.transition = 'none';
      }

      currentDy = Math.max(0, dy);
      if (e.cancelable) e.preventDefault();
      this.mount.style.transform = `translateY(${currentDy.toFixed(1)}px)`;
      const fade = Math.max(0.55, 1 - currentDy / 420);
      this.mount.style.opacity = fade.toFixed(3);
    };

    const finishSwipe = (e: PointerEvent, cancelled: boolean) => {
      if (!active || e.pointerId !== activePointerId) return;
      active = false;
      activePointerId = null;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
      if (!lockedVertical) return;
      lockedVertical = false;
      this.mount.classList.remove('is-dragging');

      const elapsedMs = Math.max(1, performance.now() - startTime);
      const velocityPxPerMs = currentDy / elapsedMs;
      const shouldDismiss =
        !cancelled && (currentDy > 80 || (currentDy > 28 && velocityPxPerMs > 0.45));

      const reduceMotion = document.documentElement.dataset.reduceMotion === 'true';

      if (shouldDismiss) {
        if (reduceMotion) {
          this.resetSheetTransform();
          this.callbacks.onClose();
          return;
        }
        this.mount.style.transition =
          'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease';
        this.mount.style.transform = 'translateY(105%)';
        this.mount.style.opacity = '0';
        this.swipeCloseTimerId = window.setTimeout(() => {
          this.swipeCloseTimerId = null;
          this.resetSheetTransform();
          this.callbacks.onClose();
        }, 195);
      } else {
        this.mount.style.transition = reduceMotion
          ? 'none'
          : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease';
        this.mount.style.transform = 'translateY(0)';
        this.mount.style.opacity = '1';
        this.swipeSnapTimerId = window.setTimeout(() => {
          this.swipeSnapTimerId = null;
          this.resetSheetTransform();
        }, reduceMotion ? 16 : 250);
      }
    };

    for (const zone of [handleZone, headerZone]) {
      zone.addEventListener('pointerdown', onPointerDown);
      zone.addEventListener('pointermove', onPointerMove);
      zone.addEventListener('pointerup', (e) => finishSwipe(e, false));
      zone.addEventListener('pointercancel', (e) => finishSwipe(e, true));
    }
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
    this.clearSwipeTimers();
    this.resetSheetTransform();
    this.mount.innerHTML = '';

    const card = document.createElement('section');
    card.className = 'city-panel';
    card.setAttribute('aria-label', `${data.title} live weather and camera`);

    // Interactive mobile bottom-sheet drag handle zone (visible strictly on < 768px)
    const sheetHandleWrap = document.createElement('div');
    sheetHandleWrap.className = 'city-panel__sheet-handle-wrap';
    sheetHandleWrap.setAttribute('aria-hidden', 'true');
    const sheetHandle = document.createElement('div');
    sheetHandle.className = 'city-panel__sheet-handle';
    sheetHandleWrap.append(sheetHandle);
    card.append(sheetHandleWrap);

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
    card.append(header);
    this.attachMobileSwipeToDismiss(card, sheetHandleWrap, header);

    // Optional CTA to enter 3D City when opened from Country view
    if (data.enter3DCityAction) {
      const enterBtn = document.createElement('button');
      enterBtn.type = 'button';
      enterBtn.className = 'city-panel__enter3d-btn';
      enterBtn.textContent = data.enter3DCityLabel ?? `Explore 3D ${data.title} →`;
      enterBtn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        data.enter3DCityAction?.();
      });
      card.append(enterBtn);
    }

    // 2. Modern Editorial Weather + AQI + Daylight Progress Section
    const weatherSection = document.createElement('div');
    weatherSection.className = 'city-panel__weather';
    weatherSection.innerHTML = this.renderEditorialWeatherHtml(data.weather);
    this.weatherSectionEl = weatherSection;

    // 3. Camera Section (Live 24/7 Video OR minimal status badge + optional Windy Time-Lapse pill)
    const mediaSection = document.createElement('div');
    mediaSection.className = 'city-panel__media';
    this.mediaSectionEl = mediaSection;

    // Put Media above Weather when an active video stream or pinned GPS cam is present;
    // put Weather hero FIRST when no 24/7 live camera is active so the editorial weather shines!
    if (data.liveStreams.length > 0 || data.pinnedWindyCam) {
      card.append(mediaSection, weatherSection);
    } else {
      card.append(weatherSection, mediaSection);
    }

    this.mount.append(card);
    this.mount.classList.add('is-open');
    document.documentElement.classList.add('is-panel-open');
  }

  private async fetchWindyNearby(data: CityPanelData, hasLiveStreams: boolean): Promise<void> {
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

    this.windyCams = result.cams;
    this.windyFetchedAtMs = result.fetchedAtMs;

    if (hasLiveStreams) {
      if (this.windyCams.length > 0) {
        this.appendSourceSwitcherIfMissing();
      }
    } else {
      // Keep the serene minimal status bar, now adding the clean optional Windy Time-Lapse pill if found
      this.renderMinimalNoLiveBar(data, false);
    }
  }

  /**
   * Minimal, calm editorial camera bar when NO 24/7 live video stream is active.
   * ZERO dead 12h VODs, ZERO ugly external-portal link boxes.
   */
  private renderMinimalNoLiveBar(data: CityPanelData, isCheckingWindy: boolean): void {
    const container = this.mediaSectionEl;
    if (!container) return;
    this.clearSnapshotRefresh();
    container.innerHTML = '';

    if (this.windyExpanded && this.windyCams.length > 0) {
      const collapseBar = document.createElement('div');
      collapseBar.className = 'city-panel__quiet-row';

      const statusPill = document.createElement('span');
      statusPill.className = 'city-panel__quiet-badge';
      statusPill.textContent = 'No 24/7 live stream · Showing Windy Time-Lapse';

      const hideBtn = document.createElement('button');
      hideBtn.type = 'button';
      hideBtn.className = 'city-panel__lapse-pill is-active';
      hideBtn.textContent = 'Hide';
      hideBtn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        this.windyExpanded = false;
        this.renderMinimalNoLiveBar(data, false);
      });

      collapseBar.append(statusPill, hideBtn);
      container.append(collapseBar);
      this.renderWindyContent(container);
      return;
    }

    const bar = document.createElement('div');
    bar.className = 'city-panel__quiet-card';

    if (data.tagline && (data.kind === 'landmark' || data.kind === 'sector')) {
      const tagNote = document.createElement('div');
      tagNote.className = 'city-panel__landmark-tagline';
      tagNote.textContent = data.tagline;
      bar.append(tagNote);
    }

    const statusRow = document.createElement('div');
    statusRow.className = 'city-panel__quiet-row';

    const statusBadge = document.createElement('span');
    statusBadge.className = 'city-panel__quiet-badge';
    statusBadge.textContent = 'No 24/7 camera live right now';
    statusRow.append(statusBadge);

    if (!isCheckingWindy && this.windyCams.length > 0) {
      const cam0 = this.windyCams[0];
      const lapseBtn = document.createElement('button');
      lapseBtn.type = 'button';
      lapseBtn.className = 'city-panel__lapse-pill';
      lapseBtn.title = `Open Windy 24h Time-Lapse (${cam0.title} · ${cam0.distanceKm.toFixed(1)} km)`;
      lapseBtn.textContent = `⏱ 24h Time-Lapse (${this.windyCams.length})`;
      lapseBtn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        this.windyExpanded = true;
        this.selectedWindyIdx = 0;
        this.activeWindyTab = cam0.livePlayerUrl ? 'live' : 'snapshot';
        this.renderMinimalNoLiveBar(data, false);
      });
      statusRow.append(lapseBtn);
    }

    bar.append(statusRow);

    if ((data.kind === 'landmark' || data.kind === 'sector') && data.jumpToBucurestiLiveAction) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'city-panel__jump-live-btn';
      jumpBtn.textContent = data.jumpToLiveLabel ?? '● Switch to Nearby 24/7 Live Cam →';
      jumpBtn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        data.jumpToBucurestiLiveAction?.();
      });
      bar.append(jumpBtn);
    }

    container.append(bar);
  }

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
      this.renderMinimalNoLiveBar(data, false);
    }
  }

  private renderYouTubeLiveContent(
    container: HTMLDivElement,
    streams: readonly VerifiedYouTubeCam[],
  ): void {
    const yt = streams[this.selectedLiveIdx] ?? streams[0];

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
          if (this.currentData && this.currentData.liveStreams.length === 0 && !this.currentData.pinnedWindyCam) {
            this.renderMinimalNoLiveBar(this.currentData, false);
          } else {
            this.renderMediaView();
          }
        });
        camStrip.append(btn);
      });

      container.append(camStrip);
    }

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
        if (this.currentData && this.currentData.liveStreams.length === 0 && !this.currentData.pinnedWindyCam) {
          this.renderMinimalNoLiveBar(this.currentData, false);
        } else {
          this.renderMediaView();
        }
      });
      tabsRow.append(btn);
    }
    container.append(tabsRow);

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
        if (!this.open || this.activeWindyTab !== 'snapshot') {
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
   * Modern Apple-Weather / Claude-editorial telemetry block:
   *  1. Hero Newsreader serif temperature + condition + feels-like + live RO clock
   *  2. Minimal hairline metric strip (Wind · Humidity · European AQI + PM2.5)
   *  3. Visual Daylight Progress bar (Sunrise ━━●━━ Sunset)
   */
  private renderEditorialWeatherHtml(weather: CityWeather | undefined): string {
    const clock = getBucharestNowParts();
    if (!weather) {
      return `
        <div class="ed-weather ed-weather--loading">
          <div class="ed-weather__hero">
            <span class="ed-weather__temp">--°</span>
            <div class="ed-weather__summary">
              <span class="ed-weather__cond">Syncing telemetry…</span>
              <span class="ed-weather__feels">${clock.clockText} ${clock.tzLabel} · Open-Meteo</span>
            </div>
          </div>
        </div>
      `;
    }

    const tempInt = Math.round(weather.temperatureC);
    const feelsInt = Math.round(weather.apparentTemperatureC);

    const aqiHtml =
      weather.europeanAqi !== undefined
        ? `
          <div class="ed-weather__metric" title="European Air Quality Index${weather.pm25 !== undefined ? ` · PM2.5 ${weather.pm25} µg/m³` : ''}">
            <span class="ed-weather__metric-label">AIR QUALITY</span>
            <span class="ed-weather__metric-val ed-weather__aqi-val">
              <span class="ed-aqi-dot ed-aqi-dot--${weather.aqiTone ?? 'good'}" aria-hidden="true"></span>
              <span>${weather.europeanAqi} · ${weather.aqiLabel ?? 'Good'}</span>
            </span>
            ${weather.pm25 !== undefined ? `<span class="ed-weather__metric-sub">PM2.5 ${weather.pm25} µg/m³</span>` : ''}
          </div>
        `
        : `
          <div class="ed-weather__metric">
            <span class="ed-weather__metric-label">AIR QUALITY</span>
            <span class="ed-weather__metric-val">—</span>
          </div>
        `;

    // Visual daylight progress calculation based on real Romania sunrise / sunset
    const srH = parseHHMMToHours(weather.sunrise) ?? 7.75;
    const ssH = parseHHMMToHours(weather.sunset) ?? 16.75;
    const span = Math.max(1, ssH - srH);
    const rawPct = ((clock.fractionalHour - srH) / span) * 100;
    const clampedPct = Math.max(0, Math.min(100, rawPct));
    const isCurrentlyDaylight = clock.fractionalHour >= srH && clock.fractionalHour <= ssH;

    return `
      <div class="ed-weather">
        <div class="ed-weather__hero">
          <span class="ed-weather__temp">${tempInt}°</span>
          <div class="ed-weather__summary">
            <span class="ed-weather__cond">${weather.conditionLabel}</span>
            <span class="ed-weather__feels">Feels ${feelsInt}°</span>
          </div>
          <span class="ed-weather__clock">${clock.clockText} ${clock.tzLabel}</span>
        </div>

        <div class="ed-weather__strip">
          <div class="ed-weather__metric">
            <span class="ed-weather__metric-label">WIND</span>
            <span class="ed-weather__metric-val">${Math.round(weather.windSpeedKmh)} km/h</span>
          </div>
          <div class="ed-weather__metric">
            <span class="ed-weather__metric-label">HUMIDITY</span>
            <span class="ed-weather__metric-val">${weather.humidityPct}%</span>
          </div>
          ${aqiHtml}
        </div>

        <div class="ed-weather__daylight" aria-label="Daylight progress from sunrise ${weather.sunrise} to sunset ${weather.sunset}">
          <span class="ed-weather__sun-label">☀ ${weather.sunrise}</span>
          <div class="ed-weather__track">
            <div class="ed-weather__track-fill" style="width: ${clampedPct.toFixed(1)}%"></div>
            <span class="ed-weather__sun-dot ${isCurrentlyDaylight ? 'is-day' : 'is-night'}" style="left: ${clampedPct.toFixed(1)}%"></span>
          </div>
          <span class="ed-weather__sun-label">${weather.sunset} ☽</span>
        </div>
      </div>
    `;
  }

  public dispose(): void {
    this.close();
  }
}

/**
 * Click-to-Play 2×2 Multi-Cam Wall of up to 4 verified currently-active 24/7 live Romanian streams.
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

    const streams = getMultiCamWallStreams();

    const modal = document.createElement('div');
    modal.className = 'multicam-modal';

    const header = document.createElement('div');
    header.className = 'multicam-header';
    header.innerHTML = `
      <div class="multicam-header__left">
        <span class="city-panel__live-dot"></span>
        <span class="multicam-header__title">România Live · Multi-Cam Wall</span>
        <span class="multicam-header__hint">Click any tile to play · ${streams.length} verified active 24/7 streams</span>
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

    for (const cam of streams) {
      grid.append(this.createTile(cam));
    }

    modal.append(header, grid);
    this.overlayEl.append(modal);
  }

  private createTile(cam: VerifiedYouTubeCam): HTMLElement {
    const tile = document.createElement('article');
    tile.className = 'multicam-tile';
    tile.dataset.camId = cam.id;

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
