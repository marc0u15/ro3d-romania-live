import { normalizeSearchText } from '../data/cities';
import type { City3DConfig, CityCameraZone, RomanianCity } from '../data/types';
import type { CityLodHudState, HoverTooltipState, SceneMode } from '../scene/Stage';

export interface HudOptions {
  cities: readonly RomanianCity[];
  onSelectCity: (cityId: string) => void;
  onHoverCity: (cityId: string | null) => void;
  onSelectZone: (zoneId: string) => void;
  onHoverZone: (zoneId: string | null) => void;
  onFocusDetailChunk: (chunkId: string) => void;
  onResetOverview: () => void;
  onExitCity: () => void;
}

/**
 * Clean 5-Slot Floating Glassmorphic HUD:
 *   1. top-left      — Brand / Breadcrumbs / live LOD telemetry
 *   2. top-right     — Context controls (Sector 6 quick-focus + Back / Reset)
 *   3. bottom-center — Country Search & Quick-Jump OR City Camera Zones bar
 *   4. right         — Reserved slide-in detail drawer slot (Milestone 3B webcams/weather)
 *   5. bottom-left   — Discreet public-data attribution pill
 */
export class Hud {
  private readonly root: HTMLElement;
  private readonly options: HudOptions;

  private mode: SceneMode = 'country';
  private activeCityConfig: City3DConfig | null = null;
  private searchOpen = false;
  private filteredCities: RomanianCity[] = [];

  private brandTitleEl: HTMLSpanElement | null = null;
  private lodBadgeEl: HTMLSpanElement | null = null;
  private chunkFocusContainerEl: HTMLDivElement | null = null;
  private actionBtn: HTMLButtonElement | null = null;
  private actionIconEl: HTMLSpanElement | null = null;
  private actionLabelEl: HTMLSpanElement | null = null;

  private countryDockEl: HTMLDivElement | null = null;
  private cityDockEl: HTMLElement | null = null;
  private searchInputEl: HTMLInputElement | null = null;
  private searchClearBtn: HTMLButtonElement | null = null;
  private searchDropdownEl: HTMLDivElement | null = null;

  private tooltipEl: HTMLDivElement | null = null;
  private tooltipNameEl: HTMLSpanElement | null = null;
  private tooltipRegionEl: HTMLSpanElement | null = null;
  private tooltipBadgeEl: HTMLSpanElement | null = null;
  private tooltipElevEl: HTMLSpanElement | null = null;
  private tooltipCoordsEl: HTMLSpanElement | null = null;

  private sectorLayerEl: HTMLDivElement | null = null;
  private readonly sectorEls = new Map<string, HTMLDivElement>();
  private transitionVeilEl: HTMLDivElement | null = null;

  private readonly quickCityButtons = new Map<string, HTMLButtonElement>();
  private readonly zoneButtons = new Map<string, HTMLButtonElement>();

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onDocPointerDownBound: (e: PointerEvent) => void;

  constructor(root: HTMLElement, options: HudOptions) {
    this.root = root;
    this.options = options;
    this.filteredCities = [...options.cities];

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onDocPointerDownBound = this.handleDocumentPointerDown.bind(this);

    this.render();
    window.addEventListener('keydown', this.onKeyDownBound);
    document.addEventListener('pointerdown', this.onDocPointerDownBound);
  }

  private render(): void {
    this.root.innerHTML = '';
    this.quickCityButtons.clear();
    this.zoneButtons.clear();
    this.sectorEls.clear();

    // Cross-fade obsidian veil
    const veil = document.createElement('div');
    veil.className = 'hud-transition-veil';
    veil.setAttribute('aria-hidden', 'true');
    this.transitionVeilEl = veil;

    // Projected real OSM Sector 1–6 label layer (3D City macro view)
    const sectorLayer = document.createElement('div');
    sectorLayer.className = 'hud-sector-layer';
    sectorLayer.setAttribute('aria-hidden', 'true');
    this.sectorLayerEl = sectorLayer;

    // -------------------------------------------------------------------------
    // SLOT 1: TOP-LEFT (Brand / Breadcrumbs / LOD Status)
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
    title.textContent = 'ROMÂNIA LIVE';
    this.brandTitleEl = title;

    const lodBadge = document.createElement('span');
    lodBadge.className = 'hud-lod-badge';
    lodBadge.textContent = 'MACRO · SECTORS 1–6';
    this.lodBadgeEl = lodBadge;

    brandPill.append(dot, code, sep, title, lodBadge);
    slotTopLeft.append(brandPill);

    // -------------------------------------------------------------------------
    // SLOT 2: TOP-RIGHT (Controls: Sector 6 Hero Focus + Back/Reset)
    // -------------------------------------------------------------------------
    const slotTopRight = document.createElement('div');
    slotTopRight.className = 'hud-slot hud-slot-top-right';

    const chunkContainer = document.createElement('div');
    chunkContainer.className = 'hud-chunk-controls';
    this.chunkFocusContainerEl = chunkContainer;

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
        this.options.onExitCity();
      } else {
        this.options.onResetOverview();
      }
    });
    this.actionBtn = actionBtn;
    this.actionIconEl = actionIcon;
    this.actionLabelEl = actionLabel;

    slotTopRight.append(chunkContainer, actionBtn);

    // -------------------------------------------------------------------------
    // SLOT 3: BOTTOM-CENTER (Country Search & Quick-Jump OR City Zones Bar)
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

    const featured = this.options.cities.filter((c) => c.featured).slice(0, 6);
    for (const city of featured) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hud-city-chip';
      if (city.has3DCity) btn.classList.add('has-3d');
      btn.dataset.cityId = city.id;
      btn.title = city.has3DCity
        ? `${city.name} · Enter 3D City`
        : `${city.name} · ${city.region} (${city.elevationM} m)`;

      const nameSpan = document.createElement('span');
      nameSpan.textContent = city.shortName === 'Cluj-Napoca' ? 'Cluj' : city.shortName;
      btn.append(nameSpan);

      if (city.has3DCity) {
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

    searchPill.append(searchWrap, divider, quickRow);
    countryDock.append(dropdown, searchPill);

    const cityDock = document.createElement('nav');
    cityDock.className = 'hud-pill hud-city-zones-bar';
    cityDock.setAttribute('aria-label', '3D city camera zones');
    this.cityDockEl = cityDock;

    slotBottomCenter.append(countryDock, cityDock);

    // -------------------------------------------------------------------------
    // SLOT 4: RIGHT (Reserved Slide-in Detail Drawer Mount for Milestone 3B)
    // -------------------------------------------------------------------------
    const slotRight = document.createElement('aside');
    slotRight.id = 'hud-drawer-slot';
    slotRight.className = 'hud-slot hud-slot-right';
    slotRight.setAttribute('aria-label', 'City live details drawer');

    // -------------------------------------------------------------------------
    // SLOT 5: BOTTOM-LEFT (Public Data Attributions Pill)
    // -------------------------------------------------------------------------
    const slotBottomLeft = document.createElement('div');
    slotBottomLeft.className = 'hud-slot hud-slot-bottom-left';

    const attrPill = document.createElement('div');
    attrPill.className = 'hud-pill hud-attribution';
    attrPill.setAttribute('aria-label', 'Public data attribution');
    attrPill.innerHTML =
      '<span class="hud-attribution__text">OSM (ODbL) · SRTM · geoBoundaries</span>';
    slotBottomLeft.append(attrPill);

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
    tooltip.append(tipTop, tipMeta);

    this.tooltipEl = tooltip;
    this.tooltipNameEl = tipName;
    this.tooltipRegionEl = tipRegion;
    this.tooltipBadgeEl = tipBadge;
    this.tooltipElevEl = tipElev;
    this.tooltipCoordsEl = tipCoords;

    this.root.append(
      veil,
      sectorLayer,
      slotTopLeft,
      slotTopRight,
      slotBottomCenter,
      slotRight,
      slotBottomLeft,
      tooltip,
    );
    this.updateSearchResults('');
  }

  private populateCityControls(config: City3DConfig): void {
    // 1. Detail Chunk Quick-Focus Pills in top-right slot (e.g. "Sector 6")
    if (this.chunkFocusContainerEl) {
      this.chunkFocusContainerEl.innerHTML = '';
      for (const chunk of config.detailChunks) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hud-pill hud-chunk-btn';
        btn.dataset.chunkId = chunk.id;
        btn.innerHTML = `<span class="hud-chunk-btn__dot" aria-hidden="true"></span><span>${chunk.label}</span><span class="hud-badge-3d">HERO</span>`;
        btn.title = `Fly to ${chunk.label} high-detail zone`;
        btn.addEventListener('click', () => {
          this.options.onFocusDetailChunk(chunk.id);
        });
        this.chunkFocusContainerEl.append(btn);
      }
    }

    // 2. Bottom-center camera zone pills (Central + Sector 6 separated by subtle hairline)
    if (this.cityDockEl) {
      this.cityDockEl.innerHTML = '';
      this.zoneButtons.clear();

      let addedDivider = false;
      for (const zone of config.zones) {
        if (!addedDivider && zone.chunk !== 'central') {
          const div = document.createElement('span');
          div.className = 'hud-pill-divider';
          div.setAttribute('aria-hidden', 'true');
          this.cityDockEl.append(div);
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
        this.cityDockEl.append(btn);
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

    const matches = q
      ? this.options.cities.filter((c) => {
          const hay = normalizeSearchText(`${c.name} ${c.region}`);
          return hay.includes(q);
        })
      : [...this.options.cities];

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

      const right = document.createElement('span');
      right.className = 'hud-search-item__meta';
      right.textContent = `${city.region} · ${city.elevationM} m`;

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
    this.activeCityConfig = cityConfig;
    this.closeSearchDropdown();
    this.updateTooltip(null);

    const isCity = mode === 'city' && cityConfig !== null;
    if (isCity && cityConfig) {
      this.populateCityControls(cityConfig);
    }

    if (this.brandTitleEl) {
      this.brandTitleEl.textContent =
        isCity && cityConfig ? `${cityConfig.name.toUpperCase()} 3D` : 'ROMÂNIA LIVE';
    }
    if (this.lodBadgeEl) {
      this.lodBadgeEl.classList.toggle('is-visible', isCity);
    }
    if (this.chunkFocusContainerEl) {
      this.chunkFocusContainerEl.classList.toggle('is-visible', isCity);
    }
    if (this.countryDockEl) {
      this.countryDockEl.classList.toggle('is-hidden', isCity);
    }
    if (this.cityDockEl) {
      this.cityDockEl.classList.toggle('is-visible', isCity);
    }
    if (this.sectorLayerEl) {
      this.sectorLayerEl.classList.toggle('is-visible', isCity);
      if (!isCity) {
        this.sectorLayerEl.innerHTML = '';
        this.sectorEls.clear();
      }
    }

    if (this.actionBtn && this.actionIconEl && this.actionLabelEl) {
      if (isCity) {
        this.actionIconEl.textContent = '←';
        this.actionLabelEl.textContent = 'Back to România';
        this.actionBtn.setAttribute('aria-label', 'Back to România');
        this.actionBtn.classList.add('is-visible', 'is-city-back');
      } else {
        this.actionIconEl.textContent = '↺';
        this.actionLabelEl.textContent = 'Reset Overview';
        this.actionBtn.setAttribute('aria-label', 'Reset Overview');
        this.actionBtn.classList.remove('is-city-back', 'is-visible');
      }
    }
  }

  public setTransitionVeil(opacity: number): void {
    if (!this.transitionVeilEl) return;
    this.transitionVeilEl.style.opacity = opacity.toFixed(3);
  }

  public setSelectedCity(city: RomanianCity | null): void {
    for (const [id, btn] of this.quickCityButtons) {
      const active = city !== null && id === city.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    if (this.mode === 'country' && this.actionBtn) {
      this.actionBtn.classList.toggle('is-visible', city !== null);
    }
  }

  public setSelectedZone(zone: CityCameraZone | null): void {
    for (const [id, btn] of this.zoneButtons) {
      const active = zone !== null && id === zone.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  public updateCityLod(lod: CityLodHudState): void {
    if (this.mode !== 'city') return;

    const isClose = lod.cameraDist <= 8.0;
    const zoneCount = this.activeCityConfig?.zones.length ?? 9;
    if (this.lodBadgeEl) {
      this.lodBadgeEl.textContent = isClose
        ? `STREET LOD · ${zoneCount} ZONES`
        : 'MACRO · SECTORS 1–6';
      this.lodBadgeEl.classList.toggle('is-close', isClose);
    }

    if (!this.sectorLayerEl) return;
    const activeIds = new Set<string>();

    for (const s of lod.sectors) {
      activeIds.add(s.id);
      let el = this.sectorEls.get(s.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'hud-sector-tag';
        if (s.id === 'sector-6') el.classList.add('is-hero');
        el.textContent = s.name;
        this.sectorLayerEl.append(el);
        this.sectorEls.set(s.id, el);
      }
      el.style.transform = `translate3d(${s.screenX.toFixed(1)}px, ${s.screenY.toFixed(1)}px, 0) translate(-50%, -50%)`;
      el.style.opacity = s.opacity.toFixed(2);
    }

    for (const [id, el] of this.sectorEls) {
      if (!activeIds.has(id)) {
        el.style.opacity = '0';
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
      !this.tooltipCoordsEl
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

    if (state.badge) {
      this.tooltipBadgeEl.textContent = state.badge;
      this.tooltipBadgeEl.classList.add('is-visible');
    } else {
      this.tooltipBadgeEl.classList.remove('is-visible');
    }

    const marginX = 165;
    const clampedX = Math.max(marginX, Math.min(window.innerWidth - marginX, state.screenX));
    const clampedY = Math.max(82, Math.min(window.innerHeight - 120, state.screenY - 22));

    this.tooltipEl.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, -100%)`;
    this.tooltipEl.classList.add('is-visible');
  }

  private handleDocumentPointerDown(event: PointerEvent): void {
    if (!this.searchOpen || !this.countryDockEl) return;
    if (!this.countryDockEl.contains(event.target as Node)) {
      this.closeSearchDropdown();
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (this.searchOpen) {
        this.closeSearchDropdown();
        this.searchInputEl?.blur();
        return;
      }
      if (this.mode === 'city') {
        this.options.onExitCity();
      } else {
        this.options.onResetOverview();
      }
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    document.removeEventListener('pointerdown', this.onDocPointerDownBound);
    this.quickCityButtons.clear();
    this.zoneButtons.clear();
    this.sectorEls.clear();
    this.root.innerHTML = '';
  }
}
