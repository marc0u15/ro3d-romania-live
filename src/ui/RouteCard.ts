import type { RomanianCity } from '../data/types';
import type { RouteProfileData } from '../scene/RouteArcLayer';

export interface RouteCardCallbacks {
  onRouteSelect: (fromId: string, toId: string) => void;
  onHoverRatio: (t: number | null) => void;
  onClose: () => void;
  onSelectTap?: () => void;
}

const ROUTE_PRESETS: ReadonlyArray<{ label: string; fromId: string; toId: string }> = [
  { label: 'București ↔ Cluj', fromId: 'bucuresti', toId: 'cluj-napoca' },
  { label: 'Timișoara ↔ Constanța', fromId: 'timisoara', toId: 'constanta' },
  { label: 'Iași ↔ Brașov', fromId: 'iasi', toId: 'brasov' },
];

/**
 * Frosted-glass Route & Carpathian Elevation Profile Card.
 * Renders city selectors, swap, 3 presets, tabular-nums metrics, and an interactive
 * SVG elevation cross-section synchronized with the 3D terrain hover indicator.
 */
export class RouteCard {
  private readonly cardEl: HTMLElement;
  private readonly cities: readonly RomanianCity[];
  private readonly callbacks: RouteCardCallbacks;

  private fromSelectEl: HTMLSelectElement | null = null;
  private toSelectEl: HTMLSelectElement | null = null;
  private distValueEl: HTMLSpanElement | null = null;
  private peakValueEl: HTMLSpanElement | null = null;
  private climbValueEl: HTMLSpanElement | null = null;
  private svgWrapEl: HTMLDivElement | null = null;
  private scrubReadoutEl: HTMLSpanElement | null = null;

  private open = false;
  private profile: RouteProfileData | null = null;
  private svgPlotW = 316;
  private svgPlotH = 88;
  private svgPadX = 8;
  private svgPadTop = 14;
  private svgPadBot = 16;

  constructor(parent: HTMLElement, cities: readonly RomanianCity[], callbacks: RouteCardCallbacks) {
    this.cities = cities;
    this.callbacks = callbacks;

    this.cardEl = document.createElement('section');
    this.cardEl.className = 'route-card';
    this.cardEl.setAttribute('aria-label', '3D Route and Carpathian Elevation Profile');
    this.renderShell();
    parent.append(this.cardEl);
  }

  public isOpen(): boolean {
    return this.open;
  }

  public show(profile: RouteProfileData): void {
    this.open = true;
    this.profile = profile;
    this.syncProfile();
    this.cardEl.classList.add('is-open');
  }

  public close(): void {
    if (!this.open) return;
    this.open = false;
    this.cardEl.classList.remove('is-open');
    this.callbacks.onHoverRatio(null);
  }

  private renderShell(): void {
    const head = document.createElement('div');
    head.className = 'route-card__head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'route-card__title-wrap';
    titleWrap.innerHTML = `
      <span class="route-card__kicker">SRTM CROSS-SECTION</span>
      <h3 class="route-card__title">Route &amp; Elevation</h3>
    `;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'city-panel__icon-btn';
    closeBtn.setAttribute('aria-label', 'Close Route & Elevation card (ESC)');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      this.callbacks.onSelectTap?.();
      this.close();
      this.callbacks.onClose();
    });
    head.append(titleWrap, closeBtn);

    // City pickers + Swap
    const pickers = document.createElement('div');
    pickers.className = 'route-card__pickers';

    const fromSelect = document.createElement('select');
    fromSelect.className = 'route-card__select';
    fromSelect.setAttribute('aria-label', 'Route starting city');

    const toSelect = document.createElement('select');
    toSelect.className = 'route-card__select';
    toSelect.setAttribute('aria-label', 'Route destination city');

    for (const c of this.cities) {
      const o1 = document.createElement('option');
      o1.value = c.id;
      o1.textContent = c.name;
      fromSelect.append(o1);

      const o2 = document.createElement('option');
      o2.value = c.id;
      o2.textContent = c.name;
      toSelect.append(o2);
    }

    const emitSelect = () => {
      const a = fromSelect.value;
      const b = toSelect.value;
      if (!a || !b || a === b) return;
      this.callbacks.onSelectTap?.();
      this.callbacks.onRouteSelect(a, b);
    };
    fromSelect.addEventListener('change', emitSelect);
    toSelect.addEventListener('change', emitSelect);

    const swapBtn = document.createElement('button');
    swapBtn.type = 'button';
    swapBtn.className = 'route-card__swap-btn';
    swapBtn.title = 'Swap From & To cities';
    swapBtn.setAttribute('aria-label', 'Swap start and destination cities');
    swapBtn.textContent = '⇄';
    swapBtn.addEventListener('click', () => {
      const a = fromSelect.value;
      const b = toSelect.value;
      if (!a || !b || a === b) return;
      fromSelect.value = b;
      toSelect.value = a;
      this.callbacks.onSelectTap?.();
      this.callbacks.onRouteSelect(b, a);
    });

    this.fromSelectEl = fromSelect;
    this.toSelectEl = toSelect;
    pickers.append(fromSelect, swapBtn, toSelect);

    // 3 one-click Carpathian presets
    const presetsRow = document.createElement('div');
    presetsRow.className = 'route-card__presets';
    for (const preset of ROUTE_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'route-card__preset-btn';
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectTap?.();
        this.callbacks.onRouteSelect(preset.fromId, preset.toId);
      });
      presetsRow.append(btn);
    }

    // Metrics strip (tabular-nums)
    const metrics = document.createElement('div');
    metrics.className = 'route-card__metrics';

    const makeMetric = (label: string): { el: HTMLDivElement; val: HTMLSpanElement } => {
      const box = document.createElement('div');
      box.className = 'route-card__metric';
      const lbl = document.createElement('span');
      lbl.className = 'route-card__metric-label';
      lbl.textContent = label;
      const val = document.createElement('span');
      val.className = 'route-card__metric-val';
      val.textContent = '—';
      box.append(lbl, val);
      return { el: box, val };
    };

    const mDist = makeMetric('DISTANCE');
    const mPeak = makeMetric('PEAK ELEV');
    const mClimb = makeMetric('CLIMB');
    this.distValueEl = mDist.val;
    this.peakValueEl = mPeak.val;
    this.climbValueEl = mClimb.val;
    metrics.append(mDist.el, mPeak.el, mClimb.el);

    // Interactive SVG Elevation Profile chart
    const chartHead = document.createElement('div');
    chartHead.className = 'route-card__chart-head';
    const chartHint = document.createElement('span');
    chartHint.className = 'route-card__chart-label';
    chartHint.textContent = 'Carpathian Ridge Profile';
    const scrubReadout = document.createElement('span');
    scrubReadout.className = 'route-card__scrub-val';
    scrubReadout.textContent = 'Hover profile to inspect';
    this.scrubReadoutEl = scrubReadout;
    chartHead.append(chartHint, scrubReadout);

    const svgWrap = document.createElement('div');
    svgWrap.className = 'route-card__chart-wrap';
    this.svgWrapEl = svgWrap;

    this.cardEl.append(head, pickers, presetsRow, metrics, chartHead, svgWrap);
  }

  private syncProfile(): void {
    const p = this.profile;
    if (!p) return;

    if (this.fromSelectEl) this.fromSelectEl.value = p.from.id;
    if (this.toSelectEl) this.toSelectEl.value = p.to.id;
    if (this.distValueEl) this.distValueEl.textContent = `${p.totalDistanceKm} km`;
    if (this.peakValueEl) this.peakValueEl.textContent = `${p.peakElevationM} m`;
    if (this.climbValueEl) this.climbValueEl.textContent = `+${p.totalClimbM} m`;
    if (this.scrubReadoutEl) this.scrubReadoutEl.textContent = 'Hover profile to inspect';

    this.renderSvgChart(p);
  }

  private renderSvgChart(p: RouteProfileData): void {
    if (!this.svgWrapEl) return;
    this.svgWrapEl.innerHTML = '';

    const W = this.svgPlotW;
    const H = this.svgPlotH;
    const padX = this.svgPadX;
    const padTop = this.svgPadTop;
    const padBot = this.svgPadBot;
    const innerW = W - padX * 2;
    const innerH = H - padTop - padBot;

    const maxElev = Math.max(400, Math.ceil(p.peakElevationM / 200) * 200);
    const toX = (t: number) => padX + t * innerW;
    const toY = (m: number) => padTop + innerH * (1 - Math.min(Math.max(m / maxElev, 0), 1));

    const pts = p.samples.map((s) => `${toX(s.t).toFixed(1)},${toY(s.elevationM).toFixed(1)}`);
    const linePath = `M ${pts.join(' L ')}`;
    const areaPath = `${linePath} L ${toX(1).toFixed(1)},${(padTop + innerH).toFixed(1)} L ${toX(0).toFixed(1)},${(padTop + innerH).toFixed(1)} Z`;

    const peakX = toX(p.peakT);
    const peakY = toY(p.peakElevationM);
    const peakAlign = peakX > W * 0.72 ? 'end' : peakX < W * 0.28 ? 'start' : 'middle';
    const baseY = padTop + innerH;

    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'route-card__svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Elevation profile from ${p.from.name} to ${p.to.name}`);

    svg.innerHTML = `
      <defs>
        <linearGradient id="ro3d-elev-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent-terracotta)" stop-opacity="0.46" />
          <stop offset="100%" stop-color="var(--accent-primary)" stop-opacity="0.04" />
        </linearGradient>
        <linearGradient id="ro3d-elev-stroke" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="var(--accent-terracotta)" />
          <stop offset="100%" stop-color="var(--accent-primary)" />
        </linearGradient>
      </defs>
      <line x1="${padX}" y1="${baseY}" x2="${W - padX}" y2="${baseY}" class="route-svg__axis" />
      <line x1="${padX}" y1="${(padTop + innerH * 0.5).toFixed(1)}" x2="${W - padX}" y2="${(padTop + innerH * 0.5).toFixed(1)}" class="route-svg__grid" />
      <path d="${areaPath}" fill="url(#ro3d-elev-fill)" />
      <path d="${linePath}" fill="none" stroke="url(#ro3d-elev-stroke)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
      <circle cx="${peakX.toFixed(1)}" cy="${peakY.toFixed(1)}" r="3.2" class="route-svg__peak-dot" />
      <text x="${peakX.toFixed(1)}" y="${Math.max(10, peakY - 5).toFixed(1)}" text-anchor="${peakAlign}" class="route-svg__peak-lbl">${p.peakElevationM} m</text>
      <text x="${padX}" y="${H - 3}" text-anchor="start" class="route-svg__end-lbl">${p.from.shortName}</text>
      <text x="${W - padX}" y="${H - 3}" text-anchor="end" class="route-svg__end-lbl">${p.to.shortName}</text>
    `;

    const hoverLine = document.createElementNS(svgNs, 'line');
    hoverLine.setAttribute('y1', String(padTop));
    hoverLine.setAttribute('y2', String(baseY));
    hoverLine.setAttribute('class', 'route-svg__hover-line');
    hoverLine.style.opacity = '0';

    const hoverDot = document.createElementNS(svgNs, 'circle');
    hoverDot.setAttribute('r', '4');
    hoverDot.setAttribute('class', 'route-svg__hover-dot');
    hoverDot.style.opacity = '0';

    svg.append(hoverLine, hoverDot);

    const handlePointer = (clientX: number) => {
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0) return;
      const svgX = ((clientX - rect.left) / rect.width) * W;
      const t = Math.min(Math.max((svgX - padX) / innerW, 0), 1);

      const idx = Math.round(t * (p.samples.length - 1));
      const sample = p.samples[idx];
      if (!sample) return;

      const xPos = toX(sample.t).toFixed(1);
      const yPos = toY(sample.elevationM).toFixed(1);
      hoverLine.setAttribute('x1', xPos);
      hoverLine.setAttribute('x2', xPos);
      hoverLine.style.opacity = '1';
      hoverDot.setAttribute('cx', xPos);
      hoverDot.setAttribute('cy', yPos);
      hoverDot.style.opacity = '1';

      if (this.scrubReadoutEl) {
        this.scrubReadoutEl.textContent = `${Math.round(sample.distanceKm)} km · ${sample.elevationM} m`;
      }
      this.callbacks.onHoverRatio(sample.t);
    };

    svg.addEventListener('pointermove', (e) => {
      handlePointer(e.clientX);
    });
    svg.addEventListener('pointerdown', (e) => {
      handlePointer(e.clientX);
    });
    svg.addEventListener('pointerleave', () => {
      hoverLine.style.opacity = '0';
      hoverDot.style.opacity = '0';
      if (this.scrubReadoutEl) {
        this.scrubReadoutEl.textContent = 'Hover profile to inspect';
      }
      this.callbacks.onHoverRatio(null);
    });

    this.svgWrapEl.append(svg);
  }

  public dispose(): void {
    this.cardEl.remove();
  }
}
