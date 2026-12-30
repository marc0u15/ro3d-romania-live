import type { AppSettings, GraphicsQuality, MoodOverride } from '../services/settings';

export interface SettingsPopoverCallbacks {
  onChange: (next: AppSettings) => void;
  onClose: () => void;
  onSelectTap?: () => void;
}

/**
 * Slim floating editorial Settings Popover anchored below the `top-right` HUD slot.
 * Controls Audio, Visual Mood Override, Graphics Quality, and Map Overlays — persisted in localStorage.
 */
export class SettingsPopover {
  private readonly panelEl: HTMLDivElement;
  private readonly callbacks: SettingsPopoverCallbacks;
  private settings: AppSettings;
  private open = false;

  private volumeInputEl: HTMLInputElement | null = null;
  private volumeValueEl: HTMLSpanElement | null = null;
  private sfxToggleBtn: HTMLButtonElement | null = null;
  private ambientToggleBtn: HTMLButtonElement | null = null;
  private weatherToggleBtn: HTMLButtonElement | null = null;
  private seismicToggleBtn: HTMLButtonElement | null = null;
  private reduceMotionToggleBtn: HTMLButtonElement | null = null;
  private reduceTransparencyToggleBtn: HTMLButtonElement | null = null;
  private contourInputEl: HTMLInputElement | null = null;
  private contourValueEl: HTMLSpanElement | null = null;
  private readonly moodButtons = new Map<MoodOverride, HTMLButtonElement>();
  private readonly qualityButtons = new Map<GraphicsQuality, HTMLButtonElement>();

  constructor(parent: HTMLElement, initialSettings: AppSettings, callbacks: SettingsPopoverCallbacks) {
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;

    this.panelEl = document.createElement('div');
    this.panelEl.className = 'settings-popover';
    this.panelEl.setAttribute('role', 'dialog');
    this.panelEl.setAttribute('aria-label', 'RO3D Settings');
    this.render();
    parent.append(this.panelEl);
  }

  public isOpen(): boolean {
    return this.open;
  }

  public containsNode(target: Node | null): boolean {
    return target !== null && this.panelEl.contains(target);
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
    this.syncControls();
    this.panelEl.classList.add('is-open');
  }

  public close(): void {
    if (!this.open) return;
    this.open = false;
    this.panelEl.classList.remove('is-open');
    this.callbacks.onClose();
  }

  public syncExternalSettings(next: AppSettings): void {
    this.settings = { ...next };
    this.syncControls();
  }

  private emitUpdate(patch: Partial<AppSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.syncControls();
    this.callbacks.onChange({ ...this.settings });
  }

  private render(): void {
    this.panelEl.innerHTML = '';
    this.moodButtons.clear();
    this.qualityButtons.clear();

    // Header
    const header = document.createElement('div');
    header.className = 'settings-popover__head';

    const title = document.createElement('h3');
    title.className = 'settings-popover__title';
    title.textContent = 'Preferences';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'city-panel__icon-btn';
    closeBtn.setAttribute('aria-label', 'Close settings');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      this.callbacks.onSelectTap?.();
      this.close();
    });
    header.append(title, closeBtn);

    // 1. AUDIO SECTION
    const audioSec = document.createElement('div');
    audioSec.className = 'settings-section';
    const audioLabel = document.createElement('div');
    audioLabel.className = 'settings-section__label';
    audioLabel.textContent = 'SPATIAL AUDIO';

    const volRow = document.createElement('div');
    volRow.className = 'settings-slider-row';
    const volTop = document.createElement('div');
    volTop.className = 'settings-row__meta';
    const volTitle = document.createElement('span');
    volTitle.textContent = 'Master Volume';
    const volVal = document.createElement('span');
    volVal.className = 'settings-mono-val';
    this.volumeValueEl = volVal;
    volTop.append(volTitle, volVal);

    const volInput = document.createElement('input');
    volInput.type = 'range';
    volInput.className = 'hud-solar__slider settings-range';
    volInput.min = '0';
    volInput.max = '100';
    volInput.step = '1';
    volInput.setAttribute('aria-label', 'Master Volume');
    volInput.addEventListener('input', () => {
      const v = Number.parseInt(volInput.value, 10);
      if (Number.isFinite(v)) {
        this.emitUpdate({ volume: v, muted: v === 0 ? true : this.settings.muted });
      }
    });
    this.volumeInputEl = volInput;
    volRow.append(volTop, volInput);

    const sfxRow = this.createToggleRow('Camera & UI SFX', 'Subtle action sounds only', (btn) => {
      this.sfxToggleBtn = btn;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        this.emitUpdate({ sfxEnabled: !this.settings.sfxEnabled });
      });
    });

    const ambRow = this.createToggleRow('Ambient Wind Bed', 'Soft Carpathian night hum', (btn) => {
      this.ambientToggleBtn = btn;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        this.emitUpdate({ ambientEnabled: !this.settings.ambientEnabled });
      });
    });

    audioSec.append(audioLabel, volRow, sfxRow, ambRow);

    // 2. VISUAL MOOD OVERRIDE
    const moodSec = document.createElement('div');
    moodSec.className = 'settings-section';
    const moodLabel = document.createElement('div');
    moodLabel.className = 'settings-section__label';
    moodLabel.textContent = 'VISUAL MOOD';

    const moodSeg = document.createElement('div');
    moodSeg.className = 'settings-segmented settings-segmented--4';
    const moodOptions: Array<{ id: MoodOverride; label: string }> = [
      { id: 'auto', label: 'Auto' },
      { id: 'day', label: 'Daylight' },
      { id: 'twilight', label: 'Dusk' },
      { id: 'night', label: 'Midnight' },
    ];
    for (const opt of moodOptions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-seg-btn';
      btn.dataset.mood = opt.id;
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        this.emitUpdate({ moodOverride: opt.id });
      });
      this.moodButtons.set(opt.id, btn);
      moodSeg.append(btn);
    }
    moodSec.append(moodLabel, moodSeg);

    // 3. GRAPHICS QUALITY
    const gfxSec = document.createElement('div');
    gfxSec.className = 'settings-section';
    const gfxLabel = document.createElement('div');
    gfxLabel.className = 'settings-section__label';
    gfxLabel.textContent = 'GRAPHICS QUALITY';

    const gfxSeg = document.createElement('div');
    gfxSeg.className = 'settings-segmented settings-segmented--3';
    const gfxOptions: Array<{ id: GraphicsQuality; label: string }> = [
      { id: 'auto', label: 'Auto' },
      { id: 'high', label: 'High' },
      { id: 'performance', label: 'Performance' },
    ];
    for (const opt of gfxOptions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-seg-btn';
      btn.dataset.quality = opt.id;
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        this.emitUpdate({ graphicsQuality: opt.id });
      });
      this.qualityButtons.set(opt.id, btn);
      gfxSeg.append(btn);
    }
    const gfxHint = document.createElement('div');
    gfxHint.className = 'settings-hint';
    gfxHint.textContent = 'Performance disables post-processing bloom & caps DPR to 1×.';
    gfxSec.append(gfxLabel, gfxSeg, gfxHint);

    // 4. MAP OVERLAYS
    const overlaySec = document.createElement('div');
    overlaySec.className = 'settings-section';
    const overlayLabel = document.createElement('div');
    overlayLabel.className = 'settings-section__label';
    overlayLabel.textContent = 'MAP OVERLAYS';

    const weatherRow = this.createToggleRow('3D Weather FX', 'LIVE mode only above cities', (btn) => {
      this.weatherToggleBtn = btn;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        this.emitUpdate({ weatherFxEnabled: !this.settings.weatherFxEnabled });
      });
    });

    const seismicRow = this.createToggleRow('Seismic Layer (EMSC)', 'Recent Romania M ≥ 2.0 quakes', (btn) => {
      this.seismicToggleBtn = btn;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        this.emitUpdate({ seismicEnabled: !this.settings.seismicEnabled });
      });
    });

    const contourRow = document.createElement('div');
    contourRow.className = 'settings-slider-row';
    const contourTop = document.createElement('div');
    contourTop.className = 'settings-row__meta';
    const contourTitle = document.createElement('span');
    contourTitle.textContent = 'Contour Lines';
    const contourVal = document.createElement('span');
    contourVal.className = 'settings-mono-val';
    this.contourValueEl = contourVal;
    contourTop.append(contourTitle, contourVal);

    const contourInput = document.createElement('input');
    contourInput.type = 'range';
    contourInput.className = 'hud-solar__slider settings-range';
    contourInput.min = '0';
    contourInput.max = '100';
    contourInput.step = '5';
    contourInput.setAttribute('aria-label', 'Topographic contour lines intensity');
    contourInput.addEventListener('input', () => {
      const v = Number.parseInt(contourInput.value, 10);
      if (Number.isFinite(v)) {
        this.emitUpdate({ contourIntensity: v });
      }
    });
    this.contourInputEl = contourInput;
    contourRow.append(contourTop, contourInput);

    overlaySec.append(overlayLabel, weatherRow, seismicRow, contourRow);

    // 5. ACCESSIBILITY
    const a11ySec = document.createElement('div');
    a11ySec.className = 'settings-section';
    const a11yLabel = document.createElement('div');
    a11yLabel.className = 'settings-section__label';
    a11yLabel.textContent = 'ACCESSIBILITY';

    const reduceMotionRow = this.createToggleRow(
      'Reduce Motion',
      'Short camera steps, static pins & rings',
      (btn) => {
        this.reduceMotionToggleBtn = btn;
        btn.addEventListener('click', () => {
          this.callbacks.onSelectTap?.();
          this.emitUpdate({ reduceMotion: !this.settings.reduceMotion });
        });
      },
    );

    const reduceTransRow = this.createToggleRow(
      'Reduce Transparency',
      'Solid high-contrast editorial surfaces',
      (btn) => {
        this.reduceTransparencyToggleBtn = btn;
        btn.addEventListener('click', () => {
          this.callbacks.onSelectTap?.();
          this.emitUpdate({ reduceTransparency: !this.settings.reduceTransparency });
        });
      },
    );

    a11ySec.append(a11yLabel, reduceMotionRow, reduceTransRow);

    this.panelEl.append(header, audioSec, moodSec, gfxSec, overlaySec, a11ySec);
    this.syncControls();
  }

  private createToggleRow(
    label: string,
    subtext: string,
    bindButton: (btn: HTMLButtonElement) => void,
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'settings-toggle-row';

    const info = document.createElement('div');
    info.className = 'settings-toggle-info';
    const titleEl = document.createElement('span');
    titleEl.className = 'settings-toggle-title';
    titleEl.textContent = label;
    const subEl = document.createElement('span');
    subEl.className = 'settings-toggle-sub';
    subEl.textContent = subtext;
    info.append(titleEl, subEl);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'settings-switch';
    btn.setAttribute('role', 'switch');
    btn.setAttribute('aria-label', label);
    btn.innerHTML = '<span class="settings-switch__thumb"></span>';
    bindButton(btn);

    row.append(info, btn);
    return row;
  }

  private syncControls(): void {
    if (this.volumeInputEl) this.volumeInputEl.value = String(this.settings.volume);
    if (this.volumeValueEl) {
      this.volumeValueEl.textContent = this.settings.muted
        ? 'Muted'
        : `${this.settings.volume}%`;
    }
    this.syncSwitch(this.sfxToggleBtn, this.settings.sfxEnabled);
    this.syncSwitch(this.ambientToggleBtn, this.settings.ambientEnabled);
    this.syncSwitch(this.weatherToggleBtn, this.settings.weatherFxEnabled);
    this.syncSwitch(this.seismicToggleBtn, this.settings.seismicEnabled);
    this.syncSwitch(this.reduceMotionToggleBtn, this.settings.reduceMotion);
    this.syncSwitch(this.reduceTransparencyToggleBtn, this.settings.reduceTransparency);

    if (this.contourInputEl) this.contourInputEl.value = String(this.settings.contourIntensity);
    if (this.contourValueEl) this.contourValueEl.textContent = `${this.settings.contourIntensity}%`;

    for (const [mood, btn] of this.moodButtons) {
      const active = mood === this.settings.moodOverride;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    for (const [q, btn] of this.qualityButtons) {
      const active = q === this.settings.graphicsQuality;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  private syncSwitch(btn: HTMLButtonElement | null, on: boolean): void {
    if (!btn) return;
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  }

  public dispose(): void {
    this.panelEl.remove();
  }
}

/**
 * Tasteful editorial glass About modal with Newsreader serif typography & full data attributions.
 */
export class AboutModal {
  private readonly overlayEl: HTMLDivElement;
  private open = false;
  private readonly onCloseCb: () => void;

  constructor(parent: HTMLElement, onClose: () => void) {
    this.onCloseCb = onClose;
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'about-backdrop';
    this.overlayEl.setAttribute('role', 'dialog');
    this.overlayEl.setAttribute('aria-modal', 'true');
    this.overlayEl.setAttribute('aria-label', 'About RO3D România Live');
    this.overlayEl.addEventListener('click', (e) => {
      if (e.target === this.overlayEl) {
        this.close();
      }
    });
    this.render();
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
    this.overlayEl.classList.add('is-open');
  }

  public close(): void {
    if (!this.open) return;
    this.open = false;
    this.overlayEl.classList.remove('is-open');
    this.onCloseCb();
  }

  private render(): void {
    const modal = document.createElement('article');
    modal.className = 'about-modal';

    const header = document.createElement('div');
    header.className = 'about-modal__head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'about-modal__title-wrap';
    titleWrap.innerHTML = `
      <span class="about-modal__kicker">RO3D · INTERACTIVE 3D ATLAS</span>
      <h2 class="about-modal__title">România Live</h2>
    `;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'city-panel__icon-btn city-panel__close-btn';
    closeBtn.setAttribute('aria-label', 'Close About dialog (ESC)');
    closeBtn.innerHTML = '<span>Close</span><kbd>ESC</kbd>';
    closeBtn.addEventListener('click', () => this.close());

    header.append(titleWrap, closeBtn);

    const body = document.createElement('div');
    body.className = 'about-modal__body';
    body.innerHTML = `
      <p class="about-modal__lead">
        A real-time 3D topographic maquette of Romania sculpted from NASA SRTM elevation data
        and OpenStreetMap urban geometry — pairing true east-to-west solar twilight across the
        Carpathians with live meteorological telemetry and public panoramic webcams.
      </p>
      <div class="about-modal__craft">
        <span class="about-modal__craft-dot" aria-hidden="true"></span>
        <span>Crafted by gogomarco · Personal Student Project (Bucharest · ETTI UPB)</span>
      </div>
      <div class="about-modal__credits">
        <div class="about-modal__credits-label">OPEN DATA &amp; LIVE SOURCES</div>
        <ul class="about-modal__list">
          <li>
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors ↗</a>
            <span>Urban footprints, roads &amp; București Sectors 1–6 boundaries (ODbL)</span>
          </li>
          <li>
            <a href="https://www.geoboundaries.org" target="_blank" rel="noopener noreferrer">geoBoundaries ↗</a>
            <span>Romania national ADM0 border geometry</span>
          </li>
          <li>
            <span class="about-modal__plain-source">Mapzen / NASA SRTM</span>
            <span>30m–90m digital elevation model for Carpathian relief sculpting</span>
          </li>
          <li>
            <a href="https://open-meteo.com" target="_blank" rel="noopener noreferrer">Weather data by Open-Meteo.com ↗</a>
            <span>Live batched meteorological telemetry across 26 Romanian cities</span>
          </li>
          <li>
            <a href="https://www.windy.com" target="_blank" rel="noopener noreferrer">Webcams by Windy.com ↗</a>
            <span>Panoramic snapshots &amp; 24h / 30d time-lapse streams</span>
          </li>
          <li>
            <a href="https://www.seismicportal.eu" target="_blank" rel="noopener noreferrer">EMSC SeismicPortal ↗</a>
            <span>Recent Romanian &amp; Vrancea seismic events (FDSN API)</span>
          </li>
        </ul>
      </div>
    `;

    modal.append(header, body);
    this.overlayEl.append(modal);
  }

  public dispose(): void {
    this.overlayEl.remove();
  }
}

export const WHATS_NEW_VERSION = '1.3.0';
const WHATS_NEW_STORAGE_KEY = 'ro3d_whats_new_seen';

export function hasUnseenWhatsNew(): boolean {
  try {
    return window.localStorage.getItem(WHATS_NEW_STORAGE_KEY) !== WHATS_NEW_VERSION;
  } catch {
    return false;
  }
}

export function markWhatsNewSeen(): void {
  try {
    window.localStorage.setItem(WHATS_NEW_STORAGE_KEY, WHATS_NEW_VERSION);
  } catch {
    // Ignore storage restriction
  }
}

interface ReleaseNoteEntry {
  version: string;
  title: string;
  badge?: string;
  highlights: readonly string[];
}

const RELEASE_NOTES: readonly ReleaseNoteEntry[] = [
  {
    version: 'v1.3.0',
    title: 'Cluj-Napoca 3D, Route Elevation & Auto-Tour',
    badge: 'LATEST',
    highlights: [
      'Cluj-Napoca 3D maquette sculpted from NASA SRTM + OSM: Dealul Cetățuia & zigzag stairs, Someșul Mic & bridges, Cluj Arena, BTarena, Parcul Central & Lacul Chios, Biserica Sf. Mihail & Piața Avram Iancu.',
      'Modular 3D Route Arc & real Carpathian Elevation Profile chart with live terrain raycasting and interactive 3D ridge scrubber.',
      'Cinematic Auto-Tour (Tur România) gliding through 7 iconic highlights with pause/next controls.',
      'Clean Postcard PNG export (zero HUD buttons, editorial corner stamp) and this Release Notes changelog.',
    ],
  },
  {
    version: 'v1.2.0',
    title: 'Brașov 3D & Mount Tâmpa',
    highlights: [
      'Second full lazy-loaded 3D city sculpted from zoom-12 NASA SRTM + OSM with Mount Tâmpa, glowing BRAȘOV cliff sign, Telecabina Tâmpa, Piața Sfatului, Biserica Neagră, Poarta Ecaterinei & Warthe towers.',
      'Linked directly to verified 24/7 Piața Sfatului, Ceasu Rău 360°, and Poiana Brașov mountain live streams.',
    ],
  },
  {
    version: 'v1.1.0',
    title: 'Museum-Grade 3D București & Sector 6 Resculpt',
    highlights: [
      'High-craft architectural rebuild featuring a pierced Arcul de Triumf, stepped Palatul Parlamentului colonnades, Ateneul Român portico & dome, and Dâmbovița bridges.',
      'Dedicated Sector 6 detail chunk with Parcul Drumul Taberei geodesic domes & walkway bridge, AFI Cotroceni glass atrium, and Politehnica UPB / ETTI.',
    ],
  },
  {
    version: 'v1.0.0',
    title: 'RO3D // România Live Launch',
    highlights: [
      'Full-viewport 3D NASA SRTM Romania topographic relief with 3-Phase Warm Editorial lighting (Daylight Ceramic, Warm Dusk, Warm Midnight) and per-fragment east-to-west solar terminator.',
      'Real-time batched Open-Meteo Weather + European AQI, LIVE-only 3D Weather FX, toggleable EMSC Vrancea Seismic layer, and self-healing 24/7 public webcams.',
    ],
  },
];

/**
 * Editorial Release Notes / What's New modal matching AboutModal's concentric surface system.
 */
export class WhatsNewModal {
  private readonly overlayEl: HTMLDivElement;
  private open = false;
  private readonly onCloseCb: () => void;

  constructor(parent: HTMLElement, onClose: () => void) {
    this.onCloseCb = onClose;
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'about-backdrop';
    this.overlayEl.setAttribute('role', 'dialog');
    this.overlayEl.setAttribute('aria-modal', 'true');
    this.overlayEl.setAttribute('aria-label', "What's New in RO3D România Live");
    this.overlayEl.addEventListener('click', (e) => {
      if (e.target === this.overlayEl) {
        this.close();
      }
    });
    this.render();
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
    markWhatsNewSeen();
    this.open = true;
    this.overlayEl.classList.add('is-open');
  }

  public close(): void {
    if (!this.open) return;
    this.open = false;
    this.overlayEl.classList.remove('is-open');
    this.onCloseCb();
  }

  private render(): void {
    const modal = document.createElement('article');
    modal.className = 'about-modal whatsnew-modal';

    const header = document.createElement('div');
    header.className = 'about-modal__head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'about-modal__title-wrap';
    titleWrap.innerHTML = `
      <span class="about-modal__kicker">RO3D · RELEASE NOTES</span>
      <h2 class="about-modal__title">What’s New</h2>
    `;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'city-panel__icon-btn city-panel__close-btn';
    closeBtn.setAttribute('aria-label', "Close What's New dialog (ESC)");
    closeBtn.innerHTML = '<span>Close</span><kbd>ESC</kbd>';
    closeBtn.addEventListener('click', () => this.close());

    header.append(titleWrap, closeBtn);

    const body = document.createElement('div');
    body.className = 'about-modal__body whatsnew-modal__body';

    for (const rel of RELEASE_NOTES) {
      const card = document.createElement('section');
      card.className = 'whatsnew-entry';

      const headRow = document.createElement('div');
      headRow.className = 'whatsnew-entry__head';

      const verPill = document.createElement('span');
      verPill.className = 'whatsnew-entry__version';
      verPill.textContent = rel.version;

      const titleEl = document.createElement('h3');
      titleEl.className = 'whatsnew-entry__title';
      titleEl.textContent = rel.title;

      headRow.append(verPill, titleEl);

      if (rel.badge) {
        const badge = document.createElement('span');
        badge.className = 'whatsnew-entry__badge';
        badge.textContent = rel.badge;
        headRow.append(badge);
      }

      const list = document.createElement('ul');
      list.className = 'whatsnew-entry__list';
      for (const item of rel.highlights) {
        const li = document.createElement('li');
        li.textContent = item;
        list.append(li);
      }

      card.append(headRow, list);
      body.append(card);
    }

    modal.append(header, body);
    this.overlayEl.append(modal);
  }

  public dispose(): void {
    this.overlayEl.remove();
  }
}
