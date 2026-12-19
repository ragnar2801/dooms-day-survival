import * as THREE from 'three';
import type {
  FloorIndex,
  HotbarSlot,
  HUDState,
  IUIManager,
  KitId,
  ResourceInventory,
  UIActions,
  WeaponId,
} from '../types';

const FLOOR_LABELS: Record<FloorIndex, string> = {
  0: 'FLOOR 1 · LOBBY',
  1: 'FLOOR 2 · WORKSHOP',
  2: 'FLOOR 3 · ROOF',
};

const FLOOR_SHORT: Record<FloorIndex, string> = {
  0: 'F1',
  1: 'F2',
  2: 'F3',
};

const WEAPON_NAMES: Record<WeaponId, string> = {
  bullpup: 'Bullpup Carbine',
  sawlauncher: 'Sawblade Launcher',
  shotgun: '12G Drum Shotgun',
};

const KIT_COSTS: Record<KitId, { scrap: number; motors: number; cells: number }> = {
  barricade: { scrap: 40, motors: 0, cells: 0 },
  sawtrap: { scrap: 65, motors: 1, cells: 0 },
  turret: { scrap: 90, motors: 1, cells: 1 },
};

const RECHARGE_COST = { scrap: 30, motors: 0, cells: 1 };
const RECRUIT_COST = { scrap: 110, motors: 1, cells: 1 };
const MAX_NPCS = 3;
const PREP_MAX_SECONDS = 40;
const BEST_WAVE_KEY = 'doomsday_survival_best_wave';

function getUpgradeCost(currentTier: number): { scrap: number; motors: number; cells: number } | null {
  if (currentTier <= 1) return { scrap: 90, motors: 1, cells: 0 };
  if (currentTier === 2) return { scrap: 150, motors: 2, cells: 1 };
  return null;
}

function canAfford(
  inv: ResourceInventory,
  cost: { scrap: number; motors: number; cells: number },
): boolean {
  return inv.scrap >= cost.scrap && inv.motors >= cost.motors && inv.cells >= cost.cells;
}

function formatCost(cost: { scrap: number; motors: number; cells: number }): string {
  const parts = [`${cost.scrap} Scrap`];
  if (cost.motors > 0) parts.push(`${cost.motors} Motor${cost.motors > 1 ? 's' : ''}`);
  if (cost.cells > 0) parts.push(`${cost.cells} Cell${cost.cells > 1 ? 's' : ''}`);
  return parts.join(' · ');
}

function formatTime(totalSec: number): string {
  const clamped = Math.max(0, Math.ceil(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function toRoman(tier: number): string {
  if (tier >= 3) return 'Mk.III';
  if (tier === 2) return 'Mk.II';
  return 'Mk.I';
}

/* Top-layer exit transition support probe (handles Firefox bug 1882408 & Safari) */
let supportsDisplayTransition: boolean | undefined;
function canTransitionDisplay(): boolean {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

async function closeTopLayerDialog(dialog: HTMLDialogElement): Promise<void> {
  if (!dialog.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise<void>((r) => setTimeout(r, 320)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  if (dialog.open) {
    dialog.close();
  }
}

function buildRadialSlicePath(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startDeg: number,
  endDeg: number,
): string {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const x1 = cx + outerR * Math.cos(rad(startDeg));
  const y1 = cy + outerR * Math.sin(rad(startDeg));
  const x2 = cx + outerR * Math.cos(rad(endDeg));
  const y2 = cy + outerR * Math.sin(rad(endDeg));
  const x3 = cx + innerR * Math.cos(rad(endDeg));
  const y3 = cy + innerR * Math.sin(rad(endDeg));
  const x4 = cx + innerR * Math.cos(rad(startDeg));
  const y4 = cy + innerR * Math.sin(rad(startDeg));
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${outerR} ${outerR} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} L ${x3.toFixed(1)} ${y3.toFixed(1)} A ${innerR} ${innerR} 0 ${large} 0 ${x4.toFixed(1)} ${y4.toFixed(1)} Z`;
}

function hotbarIconSvg(slot: HotbarSlot): string {
  switch (slot) {
    case 1: // Bullpup
      return `<svg class="hotbar-slot__icon" viewBox="0 0 36 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 11h24l4-2v4l-4 1H14l-2 6H8l1-6H4z"/>
        <path d="M18 11V7h6v4" stroke="hsl(24,95%,53%)"/>
        <line x1="28" y1="11" x2="34" y2="11"/>
      </svg>`;
    case 2: // Saw Launcher
      return `<svg class="hotbar-slot__icon" viewBox="0 0 36 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <path d="M5 12h16v5H11l-2 4H6l1-4H5z"/>
        <circle cx="26" cy="11" r="6.5" stroke="hsl(24,95%,53%)" stroke-dasharray="2.5 1.8"/>
        <circle cx="26" cy="11" r="2" fill="hsl(196,90%,56%)" stroke="none"/>
      </svg>`;
    case 3: // 12G Drum Shotgun
      return `<svg class="hotbar-slot__icon" viewBox="0 0 36 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 10h29v3H16v3l-3 5h-3l1-5H3z"/>
        <circle cx="19" cy="16" r="4" stroke="hsl(42,94%,55%)"/>
      </svg>`;
    case 4: // Steel Barricade
      return `<svg class="hotbar-slot__icon" viewBox="0 0 36 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <rect x="6" y="4" width="24" height="16" rx="1"/>
        <line x1="6" y1="4" x2="30" y2="20" stroke="hsl(24,95%,53%)"/>
        <line x1="30" y1="4" x2="6" y2="20" stroke="hsl(24,95%,53%)"/>
        <line x1="6" y1="12" x2="30" y2="12"/>
      </svg>`;
    case 5: // Sawblade Trap
      return `<svg class="hotbar-slot__icon" viewBox="0 0 36 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <rect x="6" y="16" width="24" height="4" rx="1"/>
        <path d="M10 16a8 8 0 0 1 16 0" stroke="hsl(24,95%,53%)" stroke-dasharray="2.6 1.6"/>
        <circle cx="18" cy="16" r="2.2" fill="hsl(42,94%,55%)" stroke="none"/>
      </svg>`;
    case 6: // Spider Auto-Turret
      return `<svg class="hotbar-slot__icon" viewBox="0 0 36 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
        <rect x="12" y="6" width="12" height="7" rx="1" stroke="hsl(196,90%,56%)"/>
        <line x1="24" y1="9.5" x2="32" y2="9.5"/>
        <path d="M13 13L7 20M16 13l-3 8M20 13l3 8M23 13l6 7" stroke="hsl(24,95%,53%)"/>
      </svg>`;
  }
}

export class UIManager implements IUIManager {
  private root: HTMLElement | null = null;
  private actions: UIActions | null = null;
  private started = false;
  private muted = false;
  private lastBestWave = 1;
  private lastInventory: ResourceInventory | null = null;
  private lastBattery = 100;
  private lastNpcCount = 1;
  private hitMarkerUntil = 0;
  private activeHitMarkerKind: 'none' | 'hit' | 'crit' | 'kill' = 'none';

  // Cached DOM refs
  private titleOverlay!: HTMLElement;
  private hudShell!: HTMLElement;
  private xrayLayer!: HTMLElement;
  private damageVignette!: HTMLElement;
  private reticle!: HTMLElement;
  private hitmarker!: HTMLElement;
  private reticleSnapLabel!: HTMLElement;
  private radarCanvas!: HTMLCanvasElement;
  private radarCtx!: CanvasRenderingContext2D;
  private floorBadgeText!: HTMLElement;
  private phaseBanner!: HTMLElement;
  private phaseLabel!: HTMLElement;
  private phaseSub!: HTMLElement;
  private phaseFill!: HTMLElement;
  private btnStartSiege!: HTMLButtonElement;
  private btnSquadOrders!: HTMLButtonElement;
  private btnMute!: HTMLButtonElement;
  private btnToggleGfx!: HTMLButtonElement;
  private hpFill!: HTMLElement;
  private hpVal!: HTMLElement;
  private batteryFill!: HTMLElement;
  private batteryVal!: HTMLElement;
  private structureFill!: HTMLElement;
  private structureVal!: HTMLElement;
  private resScrap!: HTMLElement;
  private resMotors!: HTMLElement;
  private resCells!: HTMLElement;
  private interactPrompt!: HTMLElement;
  private turretPanel!: HTMLElement;
  private turretName!: HTMLElement;
  private turretStats!: HTMLElement;
  private turretFill!: HTMLElement;
  private ammoWeapon!: HTMLElement;
  private ammoMag!: HTMLElement;
  private ammoMax!: HTMLElement;
  private toastStack!: HTMLElement;

  // Dialogs
  private printerDialog!: HTMLDialogElement;
  private controlsDialog!: HTMLDialogElement;
  private gameoverDialog!: HTMLDialogElement;
  private gameoverTitle!: HTMLElement;
  private gameoverSub!: HTMLElement;
  private goWave!: HTMLElement;
  private goKills!: HTMLElement;
  private goBest!: HTMLElement;

  // Cached interactive groups
  private hotbarButtons: Map<HotbarSlot, HTMLButtonElement> = new Map();
  private winchButtons: Map<FloorIndex, HTMLButtonElement> = new Map();
  private xrayPool: Map<string, HTMLElement> = new Map();
  private radialSlicePaths: Record<KitId, SVGPathElement | null> = {
    barricade: null,
    sawtrap: null,
    turret: null,
  };

  // Scratch vectors for zero-GC projection
  private readonly projVec = new THREE.Vector3();

  // Bound listener reference for cleanup if needed
  private readonly handleGlobalKey = (ev: KeyboardEvent) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
    if (ev.key === 'h' || ev.key === 'H') {
      if (this.gameoverDialog.open) return;
      ev.preventDefault();
      if (this.controlsDialog.open) {
        void closeTopLayerDialog(this.controlsDialog);
      } else {
        this.openControlsModal();
      }
    }
  };

  constructor(private readonly rootId = 'hud-root') {}

  init(actions: UIActions): void {
    this.actions = actions;
    try {
      const saved = Number(localStorage.getItem(BEST_WAVE_KEY) ?? '1');
      if (Number.isFinite(saved) && saved >= 1) this.lastBestWave = Math.floor(saved);
    } catch {
      // ignore storage errors
    }

    const container = document.getElementById(this.rootId);
    if (!container) {
      throw new Error(`UIManager: missing #${this.rootId} container`);
    }
    this.root = container;
    this.renderMarkup(container);
    this.cacheRefs(container);
    this.setupDialogs();
    this.bindEvents();
    window.addEventListener('keydown', this.handleGlobalKey);
  }

  private renderMarkup(container: HTMLElement): void {
    const sliceBarricade = buildRadialSlicePath(200, 200, 74, 178, 152, 268);
    const sliceSawtrap = buildRadialSlicePath(200, 200, 74, 178, 272, 388);
    const sliceTurret = buildRadialSlicePath(200, 200, 74, 178, 32, 148);

    container.innerHTML = `
      <!-- 1. TITLE SCREEN OVERLAY -->
      <section id="title-overlay" class="title-overlay" aria-label="Doomsday Survival Title Screen">
        <div class="title-backdrop" aria-hidden="true"></div>
        <div class="title-vignette" aria-hidden="true"></div>
        <div class="title-scanlines" aria-hidden="true"></div>

        <header class="title-header">
          <div class="title-brand-mark">
            <span class="title-brand-dot" aria-hidden="true"></span>
            <span>SECTOR 04 // CORNER STRONGHOLD</span>
          </div>
          <div class="title-top-actions">
            <button type="button" id="btn-title-controls" class="btn-ghost">[H] Controls</button>
          </div>
        </header>

        <div class="title-center">
          <h1 class="title-heading">DOOMSDAY <span>SURVIVAL</span></h1>
          <p class="title-subtitle">
            Fortify a three-story corner brick stronghold against 360° escalating undead sieges.
            Fabricate spider-clamp turrets, rigged sawblade traps, and steel barricades across every floor.
          </p>
          <ol class="title-steps">
            <li class="title-step"><span class="title-step-num">1.</span> Print Kits on F2</li>
            <li class="title-step"><span class="title-step-num">2.</span> Snap Defenses on F1</li>
            <li class="title-step"><span class="title-step-num">3.</span> Shoot Down Murder-Hole</li>
            <li class="title-step"><span class="title-step-num">4.</span> Zip Floors via Winch</li>
          </ol>
          <div class="title-cta-row">
            <button type="button" id="btn-start-game" class="btn-deploy">
              <span>Deploy Into Stronghold</span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6"/>
              </svg>
            </button>
          </div>
        </div>

        <footer class="title-footer">
          <span>BEST RECORD · WAVE <span id="title-best-wave">${this.lastBestWave}</span></span>
          <span>F2 FABRICATOR · WINCH PULLEY · 10 SIEGE WAVES</span>
        </footer>
      </section>

      <!-- 2. IN-GAME HUD SHELL -->
      <div id="hud-shell" class="hud-shell" hidden>
        <div id="xray-layer" class="xray-layer" aria-hidden="true"></div>
        <div id="damage-vignette" class="damage-vignette" aria-hidden="true"></div>

        <div id="reticle" class="reticle" data-mode="weapon" data-snapped="false" aria-hidden="true">
          <div class="reticle__ring"></div>
          <div class="reticle__tick reticle__tick--n"></div>
          <div class="reticle__tick reticle__tick--s"></div>
          <div class="reticle__tick reticle__tick--w"></div>
          <div class="reticle__tick reticle__tick--e"></div>
          <div class="reticle__dot"></div>
        </div>

        <div id="hitmarker" class="hitmarker" data-kind="none" aria-hidden="true">
          <span class="hitmarker__tick hitmarker__tick--nw"></span>
          <span class="hitmarker__tick hitmarker__tick--ne"></span>
          <span class="hitmarker__tick hitmarker__tick--sw"></span>
          <span class="hitmarker__tick hitmarker__tick--se"></span>
        </div>

        <div id="reticle-snap-label" class="reticle-snap-label" hidden></div>

        <!-- Top-Left: Radar & Floor Badge -->
        <div class="hud-top-left">
          <div class="radar-frame" aria-label="360 degree compass and threat radar">
            <canvas id="radar-canvas" width="116" height="116"></canvas>
          </div>
          <div id="floor-badge" class="floor-badge hud-panel">
            <span class="floor-badge__dot" aria-hidden="true"></span>
            <span id="floor-badge-text">FLOOR 2 · WORKSHOP</span>
          </div>
        </div>

        <!-- Top-Center: Phase Banner -->
        <div class="hud-top-center">
          <div id="phase-banner" class="phase-banner hud-panel" data-phase="prep">
            <div class="phase-banner__text">
              <span id="phase-label" class="phase-banner__label">PREP PHASE · 0:40</span>
              <span id="phase-sub" class="phase-banner__sub">WAVE 1 OF 10 · FORTIFY &amp; SCAVENGE</span>
            </div>
            <button type="button" id="btn-start-siege" class="btn-siege-now">[G] Start Siege Now</button>
          </div>
          <div class="phase-progress" aria-hidden="true">
            <div id="phase-fill" class="phase-progress__fill" data-phase="prep"></div>
          </div>
        </div>

        <!-- Top-Right: Utility Actions -->
        <div class="hud-top-right">
          <button type="button" id="btn-open-printer" class="btn-ghost btn-ghost--orange">[F] Printer</button>
          <button type="button" id="btn-squad-orders" class="btn-ghost">[T] Squad: F2</button>
          <button type="button" id="btn-toggle-gfx" class="btn-ghost btn-ghost--gfx" data-quality="ultra">GFX: ULTRA</button>
          <button type="button" id="btn-toggle-mute" class="btn-ghost" aria-pressed="false">[M] Audio</button>
          <button type="button" id="btn-open-controls" class="btn-ghost">[H] Controls</button>
        </div>

        <!-- Bottom-Left: Vitals & Resource Strip -->
        <aside class="hud-bottom-left hud-panel" aria-label="Vitals and Resources">
          <div class="vital-row">
            <div class="vital-meta">
              <span>HP</span>
              <span id="vital-hp-val" class="vital-val">100 / 100</span>
            </div>
            <div class="vital-track"><div id="vital-hp-fill" class="vital-fill vital-fill--hp"></div></div>
          </div>
          <div class="vital-row">
            <div class="vital-meta">
              <span>BATTERY GRID</span>
              <span id="vital-bat-val" class="vital-val">100%</span>
            </div>
            <div class="vital-track"><div id="vital-bat-fill" class="vital-fill vital-fill--battery"></div></div>
          </div>
          <div class="vital-row">
            <div class="vital-meta">
              <span>STRUCTURE</span>
              <span id="vital-str-val" class="vital-val">100%</span>
            </div>
            <div class="vital-track"><div id="vital-str-fill" class="vital-fill vital-fill--structure"></div></div>
          </div>
          <div class="resource-strip">
            <div class="resource-chip resource-chip--scrap">
              <span class="resource-chip__label">SCRAP</span>
              <span id="res-scrap" class="resource-chip__val">220</span>
            </div>
            <div class="resource-chip resource-chip--motors">
              <span class="resource-chip__label">MOTORS</span>
              <span id="res-motors" class="resource-chip__val">4</span>
            </div>
            <div class="resource-chip resource-chip--cells">
              <span class="resource-chip__label">CELLS</span>
              <span id="res-cells" class="resource-chip__val">3</span>
            </div>
          </div>
        </aside>

        <!-- Bottom-Center: Contextual Prompt, Winch Strip, 6-Slot Hotbar -->
        <div class="hud-bottom-center">
          <div id="interact-prompt" class="interact-prompt" hidden></div>

          <div id="winch-strip" class="winch-strip" role="group" aria-label="Quick Winch Floor Zip">
            <span class="winch-strip__label">[Z] WINCH</span>
            <button type="button" class="winch-btn" data-floor="0" aria-pressed="false">F1</button>
            <button type="button" class="winch-btn" data-floor="1" aria-pressed="true">F2</button>
            <button type="button" class="winch-btn" data-floor="2" aria-pressed="false">ROOF</button>
          </div>

          <div id="hotbar" class="hotbar hud-panel" role="group" aria-label="Weapons and Engineering Kits">
            ${([1, 2, 3, 4, 5, 6] as HotbarSlot[])
              .map((slot) => {
                const isKit = slot >= 4;
                const names: Record<HotbarSlot, string> = {
                  1: 'Bullpup',
                  2: 'Sawgun',
                  3: 'Shotgun',
                  4: 'Barricade',
                  5: 'Saw Trap',
                  6: 'Turret',
                };
                return `
                  <button type="button" class="hotbar-slot ${isKit ? 'hotbar-slot--kit' : ''}" data-slot="${slot}" aria-pressed="${slot === 1 ? 'true' : 'false'}" title="${names[slot]}">
                    <span class="hotbar-slot__key">${slot}</span>
                    <span class="hotbar-slot__badge ${isKit ? 'hotbar-slot__badge--count' : 'hotbar-slot__badge--tier'}" data-badge-slot="${slot}">${isKit ? '0' : 'I'}</span>
                    ${hotbarIconSvg(slot)}
                    <span class="hotbar-slot__name">${names[slot]}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        <!-- Bottom-Right: Turret Telemetry & Ammo -->
        <div class="hud-bottom-right">
          <div id="turret-panel" class="turret-panel hud-panel hud-panel--cyan" hidden>
            <div class="turret-panel__head">
              <span>TURRET LINK</span>
              <span id="turret-name">TURRET-01</span>
            </div>
            <div class="turret-panel__stats">
              <span id="turret-stats">AMMO 100% · 0 TGT</span>
            </div>
            <div class="turret-panel__bar">
              <div id="turret-fill" class="turret-panel__fill"></div>
            </div>
          </div>

          <div class="ammo-panel hud-panel">
            <span id="ammo-weapon" class="ammo-panel__weapon">BULLPUP CARBINE</span>
            <div class="ammo-panel__numbers">
              <span id="ammo-mag" class="ammo-panel__mag">30</span>
              <span id="ammo-max" class="ammo-panel__max">/ 30</span>
            </div>
            <span class="ammo-panel__hint">[R] RELOAD · [RMB] LASER</span>
          </div>
        </div>
      </div>

      <!-- 3. TOAST NOTIFICATION STACK -->
      <div id="toast-stack" class="toast-stack" role="status" aria-live="polite"></div>

      <!-- 4. NATIVE <dialog> MODALS -->
      <dialog id="printer-dialog" closedby="any" aria-labelledby="printer-title">
        <div class="modal-header">
          <h2 id="printer-title" class="modal-title">3D Fabricator // Blueprint Terminal</h2>
          <button type="button" id="btn-close-printer" class="modal-close">[Esc] Close</button>
        </div>
        <div class="printer-body">
          <div class="radial-stage" role="group" aria-label="3D Printer Fabrication Wheel">
            <svg class="radial-svg" viewBox="0 0 400 400" aria-hidden="true">
              <circle cx="200" cy="200" r="190" fill="none" stroke="hsla(196,90%,56%,0.2)" stroke-width="1" stroke-dasharray="6 5"/>
              <circle cx="200" cy="200" r="181" fill="none" stroke="hsla(196,90%,56%,0.36)" stroke-width="1.2"/>
              <path id="slice-barricade" class="radial-slice-bg" d="${sliceBarricade}"/>
              <path id="slice-sawtrap" class="radial-slice-bg" d="${sliceSawtrap}"/>
              <path id="slice-turret" class="radial-slice-bg" d="${sliceTurret}"/>
              <circle cx="200" cy="200" r="66" fill="rgba(11,15,20,0.9)" stroke="hsla(24,95%,53%,0.65)" stroke-width="1.5" stroke-dasharray="5 3"/>
            </svg>

            <button type="button" id="btn-print-barricade" class="radial-btn radial-btn--left" data-print-kit="barricade">
              <span class="radial-btn__name">Door Barricade</span>
              <span class="radial-btn__cost">40 Scrap</span>
              <span id="stock-barricade" class="radial-btn__stock">STOCK: 2</span>
            </button>

            <button type="button" id="btn-print-sawtrap" class="radial-btn radial-btn--right" data-print-kit="sawtrap">
              <span class="radial-btn__name">Sawblade Trap</span>
              <span class="radial-btn__cost">65 Scrap · 1 Motor</span>
              <span id="stock-sawtrap" class="radial-btn__stock">STOCK: 1</span>
            </button>

            <button type="button" id="btn-print-turret" class="radial-btn radial-btn--bottom" data-print-kit="turret">
              <span class="radial-btn__name">Spider Auto-Turret</span>
              <span class="radial-btn__cost">90S · 1M · 1C</span>
              <span id="stock-turret" class="radial-btn__stock">STOCK: 1</span>
            </button>

            <button type="button" id="btn-recharge-battery" class="radial-btn radial-btn--center">
              <span class="radial-btn__name">Recharge &amp; Patch</span>
              <span class="radial-btn__cost">30S · 1 Cell</span>
              <span id="stock-battery" class="radial-btn__stock">BAT 100%</span>
            </button>
          </div>

          <div class="printer-side">
            <div class="printer-res-bar">
              <div class="resource-chip resource-chip--scrap">
                <span class="resource-chip__label">SCRAP</span>
                <span id="pr-scrap" class="resource-chip__val">220</span>
              </div>
              <div class="resource-chip resource-chip--motors">
                <span class="resource-chip__label">MOTORS</span>
                <span id="pr-motors" class="resource-chip__val">4</span>
              </div>
              <div class="resource-chip resource-chip--cells">
                <span class="resource-chip__label">CELLS</span>
                <span id="pr-cells" class="resource-chip__val">3</span>
              </div>
            </div>

            <div>
              <h3 class="printer-section-title">Weapon Upgrades (Mk.II / Mk.III)</h3>
              <div class="upgrade-list" id="upgrade-list">
                ${(['bullpup', 'sawlauncher', 'shotgun'] as WeaponId[])
                  .map(
                    (w) => `
                    <div class="upgrade-card">
                      <div class="upgrade-card__info">
                        <span class="upgrade-card__name">${WEAPON_NAMES[w]} <span id="upg-tier-${w}" class="mono" style="color:var(--cyan);font-size:11px;">Mk.I</span></span>
                        <span id="upg-cost-${w}" class="upgrade-card__meta">90 Scrap · 1 Motor</span>
                      </div>
                      <button type="button" class="btn-action" data-upgrade-weapon="${w}">Upgrade</button>
                    </div>
                  `,
                  )
                  .join('')}
              </div>
            </div>

            <div>
              <h3 class="printer-section-title">Survivor Squad</h3>
              <div class="upgrade-card">
                <div class="upgrade-card__info">
                  <span class="upgrade-card__name">Recruit Specialist <span id="pr-npc-count" class="mono" style="color:var(--cyan);font-size:11px;">1 / 3</span></span>
                  <span id="pr-npc-cost" class="upgrade-card__meta">110 Scrap · 1 Motor · 1 Cell</span>
                </div>
                <button type="button" id="btn-recruit-npc" class="btn-action btn-action--orange">Recruit</button>
              </div>
            </div>
          </div>
        </div>
      </dialog>

      <dialog id="controls-dialog" closedby="any" aria-labelledby="controls-title">
        <div class="modal-header">
          <h2 id="controls-title" class="modal-title modal-title--orange">Field Controls &amp; Keybinds</h2>
          <button type="button" id="btn-close-controls" class="modal-close">[Esc] Close</button>
        </div>
        <div class="controls-grid">
          <div class="controls-row"><span>Move</span><span class="controls-keys"><kbd class="kbd-cap">W</kbd><kbd class="kbd-cap">A</kbd><kbd class="kbd-cap">S</kbd><kbd class="kbd-cap">D</kbd></span></div>
          <div class="controls-row"><span>Sprint / Jump</span><span class="controls-keys"><kbd class="kbd-cap">Shift</kbd><kbd class="kbd-cap">Space</kbd></span></div>
          <div class="controls-row"><span>Fire / Deploy Kit</span><span class="controls-keys"><kbd class="kbd-cap">LMB</kbd><kbd class="kbd-cap">E</kbd></span></div>
          <div class="controls-row"><span>ADS &amp; Cyan Laser</span><span class="controls-keys"><kbd class="kbd-cap">RMB</kbd></span></div>
          <div class="controls-row"><span>Reload Weapon</span><span class="controls-keys"><kbd class="kbd-cap">R</kbd></span></div>
          <div class="controls-row"><span>Weapons &amp; Kits</span><span class="controls-keys"><kbd class="kbd-cap">1</kbd>–<kbd class="kbd-cap">6</kbd></span></div>
          <div class="controls-row"><span>3D Fabricator Wheel</span><span class="controls-keys"><kbd class="kbd-cap">F</kbd></span></div>
          <div class="controls-row"><span>Interact / Scavenge</span><span class="controls-keys"><kbd class="kbd-cap">E</kbd></span></div>
          <div class="controls-row"><span>Cycle Winch Floor</span><span class="controls-keys"><kbd class="kbd-cap">Z</kbd></span></div>
          <div class="controls-row"><span>Squad Floor Orders</span><span class="controls-keys"><kbd class="kbd-cap">T</kbd></span></div>
          <div class="controls-row"><span>Start Siege Early</span><span class="controls-keys"><kbd class="kbd-cap">G</kbd></span></div>
          <div class="controls-row"><span>Mute Audio / Guide</span><span class="controls-keys"><kbd class="kbd-cap">M</kbd><kbd class="kbd-cap">H</kbd></span></div>
        </div>
      </dialog>

      <dialog id="gameover-dialog" closedby="none" aria-labelledby="gameover-title">
        <div class="gameover-body">
          <h2 id="gameover-title" class="gameover-title">Stronghold Fallen</h2>
          <p id="gameover-sub" class="gameover-subtitle">The siege overwhelmed the corner building.</p>
          <div class="gameover-stats">
            <div class="gameover-stat">
              <span class="gameover-stat__label">Wave</span>
              <span id="go-wave" class="gameover-stat__val">1</span>
            </div>
            <div class="gameover-stat">
              <span class="gameover-stat__label">Kills</span>
              <span id="go-kills" class="gameover-stat__val">0</span>
            </div>
            <div class="gameover-stat">
              <span class="gameover-stat__label">Best Wave</span>
              <span id="go-best" class="gameover-stat__val">${this.lastBestWave}</span>
            </div>
          </div>
          <button type="button" id="btn-play-again" class="btn-deploy" autofocus>Play Again</button>
        </div>
      </dialog>
    `;
  }

  private cacheRefs(root: HTMLElement): void {
    const q = <T extends Element>(sel: string): T => {
      const el = root.querySelector<T>(sel);
      if (!el) throw new Error(`UIManager: missing element ${sel}`);
      return el;
    };

    this.titleOverlay = q('#title-overlay');
    this.hudShell = q('#hud-shell');
    this.xrayLayer = q('#xray-layer');
    this.damageVignette = q('#damage-vignette');
    this.reticle = q('#reticle');
    this.hitmarker = q('#hitmarker');
    this.reticleSnapLabel = q('#reticle-snap-label');
    this.radarCanvas = q<HTMLCanvasElement>('#radar-canvas');
    const ctx = this.radarCanvas.getContext('2d');
    if (!ctx) throw new Error('UIManager: unable to create 2D radar context');
    this.radarCtx = ctx;

    this.floorBadgeText = q('#floor-badge-text');
    this.phaseBanner = q('#phase-banner');
    this.phaseLabel = q('#phase-label');
    this.phaseSub = q('#phase-sub');
    this.phaseFill = q('#phase-fill');
    this.btnStartSiege = q('#btn-start-siege');
    this.btnSquadOrders = q('#btn-squad-orders');
    this.btnMute = q('#btn-toggle-mute');
    this.btnToggleGfx = q<HTMLButtonElement>('#btn-toggle-gfx');

    this.hpFill = q('#vital-hp-fill');
    this.hpVal = q('#vital-hp-val');
    this.batteryFill = q('#vital-bat-fill');
    this.batteryVal = q('#vital-bat-val');
    this.structureFill = q('#vital-str-fill');
    this.structureVal = q('#vital-str-val');
    this.resScrap = q('#res-scrap');
    this.resMotors = q('#res-motors');
    this.resCells = q('#res-cells');

    this.interactPrompt = q('#interact-prompt');
    this.turretPanel = q('#turret-panel');
    this.turretName = q('#turret-name');
    this.turretStats = q('#turret-stats');
    this.turretFill = q('#turret-fill');
    this.ammoWeapon = q('#ammo-weapon');
    this.ammoMag = q('#ammo-mag');
    this.ammoMax = q('#ammo-max');
    this.toastStack = q('#toast-stack');

    this.printerDialog = q<HTMLDialogElement>('#printer-dialog');
    this.controlsDialog = q<HTMLDialogElement>('#controls-dialog');
    this.gameoverDialog = q<HTMLDialogElement>('#gameover-dialog');
    this.gameoverTitle = q('#gameover-title');
    this.gameoverSub = q('#gameover-sub');
    this.goWave = q('#go-wave');
    this.goKills = q('#go-kills');
    this.goBest = q('#go-best');

    root.querySelectorAll<HTMLButtonElement>('.hotbar-slot').forEach((btn) => {
      const slot = Number(btn.dataset.slot) as HotbarSlot;
      this.hotbarButtons.set(slot, btn);
    });
    root.querySelectorAll<HTMLButtonElement>('.winch-btn').forEach((btn) => {
      const floor = Number(btn.dataset.floor) as FloorIndex;
      this.winchButtons.set(floor, btn);
    });

    this.radialSlicePaths.barricade = root.querySelector<SVGPathElement>('#slice-barricade');
    this.radialSlicePaths.sawtrap = root.querySelector<SVGPathElement>('#slice-sawtrap');
    this.radialSlicePaths.turret = root.querySelector<SVGPathElement>('#slice-turret');
  }

  private setupDialogs(): void {
    const lightDismissDialogs = [this.printerDialog, this.controlsDialog];

    for (const dlg of lightDismissDialogs) {
      // Intercept native Esc/light-dismiss cancel to animate exit cleanly when needed
      dlg.addEventListener('cancel', (ev) => {
        if (!supportsTopLayerExit()) {
          ev.preventDefault();
          void closeTopLayerDialog(dlg);
        }
      });

      // Fallback for browsers without <dialog closedby="any"> (e.g., Safari)
      if (!('closedBy' in HTMLDialogElement.prototype)) {
        dlg.addEventListener('click', (event) => {
          if (event.target !== dlg) return;
          const rect = dlg.getBoundingClientRect();
          const inside =
            rect.top <= event.clientY &&
            event.clientY <= rect.top + rect.height &&
            rect.left <= event.clientX &&
            event.clientX <= rect.left + rect.width;
          if (inside) return;
          void closeTopLayerDialog(dlg);
        });
      }
    }

    // Enforce closedby="none" consistently on game over dialog
    this.gameoverDialog.addEventListener('cancel', (ev) => {
      ev.preventDefault();
    });
  }

  private bindEvents(): void {
    if (!this.root || !this.actions) return;
    const actions = this.actions;

    this.root.querySelector('#btn-start-game')?.addEventListener('click', () => {
      this.enterGameView();
      actions.onStartGame();
    });

    this.root.querySelector('#btn-title-controls')?.addEventListener('click', () => {
      this.openControlsModal();
    });

    this.root.querySelector('#btn-open-controls')?.addEventListener('click', () => {
      this.openControlsModal();
    });

    this.root.querySelector('#btn-close-controls')?.addEventListener('click', () => {
      void closeTopLayerDialog(this.controlsDialog);
    });

    this.root.querySelector('#btn-open-printer')?.addEventListener('click', () => {
      if (this.printerDialog.open) {
        this.closePrinterModal();
      } else if (this.lastInventory) {
        this.openPrinterModal(this.lastInventory, this.lastBattery, this.lastNpcCount);
      }
    });

    this.root.querySelector('#btn-close-printer')?.addEventListener('click', () => {
      this.closePrinterModal();
    });

    this.btnStartSiege.addEventListener('click', () => actions.onStartSiegeEarly());
    this.btnSquadOrders.addEventListener('click', () => actions.onCycleNpcAssignment());
    this.btnToggleGfx.addEventListener('click', () => {
      const next = actions.onToggleGraphics?.();
      if (next) {
        this.btnToggleGfx.dataset.quality = next;
        this.btnToggleGfx.textContent = next === 'perf' ? 'GFX: PERF' : 'GFX: ULTRA';
      }
    });
    this.btnMute.addEventListener('click', () => {
      this.muted = actions.onToggleMute();
      this.btnMute.setAttribute('aria-pressed', String(this.muted));
      this.btnMute.textContent = this.muted ? '[M] Muted' : '[M] Audio';
    });

    this.hotbarButtons.forEach((btn, slot) => {
      btn.addEventListener('click', () => actions.onSelectSlot(slot));
    });

    this.winchButtons.forEach((btn, floor) => {
      btn.addEventListener('click', () => actions.onWinchSelectFloor(floor));
    });

    // Printer radial wheel buttons + SVG slice hover/focus sync
    this.root.querySelectorAll<HTMLButtonElement>('[data-print-kit]').forEach((btn) => {
      const kit = btn.dataset.printKit as KitId;
      const slice = this.radialSlicePaths[kit];
      const setHover = (on: boolean) => {
        slice?.classList.toggle('is-active', on && !btn.disabled);
      };
      btn.addEventListener('mouseenter', () => setHover(true));
      btn.addEventListener('mouseleave', () => setHover(false));
      btn.addEventListener('focus', () => setHover(true));
      btn.addEventListener('blur', () => setHover(false));
      btn.addEventListener('click', () => {
        const ok = actions.onPrintKit(kit);
        if (ok && this.lastInventory) {
          this.syncPrinterModal(this.lastInventory, this.lastBattery, this.lastNpcCount);
        }
      });
    });

    this.root.querySelector('#btn-recharge-battery')?.addEventListener('click', () => {
      const ok = actions.onRechargeBattery();
      if (ok && this.lastInventory) {
        this.syncPrinterModal(this.lastInventory, this.lastBattery, this.lastNpcCount);
      }
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-upgrade-weapon]').forEach((btn) => {
      const weapon = btn.dataset.upgradeWeapon as WeaponId;
      btn.addEventListener('click', () => {
        const ok = actions.onUpgradeWeapon(weapon);
        if (ok && this.lastInventory) {
          this.syncPrinterModal(this.lastInventory, this.lastBattery, this.lastNpcCount);
        }
      });
    });

    this.root.querySelector('#btn-recruit-npc')?.addEventListener('click', () => {
      const ok = actions.onRecruitNpc();
      if (ok && this.lastInventory) {
        this.syncPrinterModal(this.lastInventory, this.lastBattery, this.lastNpcCount);
      }
    });

    this.root.querySelector('#btn-play-again')?.addEventListener('click', () => {
      this.gameoverDialog.close();
      this.enterGameView();
      actions.onRestart();
    });
  }

  private enterGameView(): void {
    this.started = true;
    this.titleOverlay.hidden = true;
    this.hudShell.hidden = false;
  }

  private openControlsModal(): void {
    this.controlsDialog.removeAttribute('data-closing');
    if (!this.controlsDialog.open) {
      this.controlsDialog.showModal();
    }
  }

  openPrinterModal(inventory: ResourceInventory, batteryPower: number, npcCount: number): void {
    this.lastInventory = inventory;
    this.lastBattery = batteryPower;
    this.lastNpcCount = npcCount;
    this.syncPrinterModal(inventory, batteryPower, npcCount);
    this.printerDialog.removeAttribute('data-closing');
    if (this.controlsDialog.open) {
      this.controlsDialog.close();
    }
    if (!this.printerDialog.open) {
      this.printerDialog.showModal();
    }
  }

  closePrinterModal(): void {
    if (this.printerDialog.open) {
      void closeTopLayerDialog(this.printerDialog);
    }
  }

  isModalOpen(): boolean {
    return this.printerDialog.open || this.controlsDialog.open || this.gameoverDialog.open;
  }

  showToast(message: string, tone: 'info' | 'warn' | 'good' = 'info'): void {
    const el = document.createElement('div');
    el.className = `toast ${tone === 'good' ? 'toast--good' : tone === 'warn' ? 'toast--warn' : ''}`;
    el.textContent = message;
    this.toastStack.appendChild(el);

    while (this.toastStack.children.length > 5) {
      this.toastStack.firstElementChild?.remove();
    }

    window.setTimeout(() => {
      el.classList.add('toast--leaving');
      window.setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  showGameOver(victory: boolean, wave: number, kills: number): void {
    if (wave > this.lastBestWave) {
      this.lastBestWave = wave;
      try {
        localStorage.setItem(BEST_WAVE_KEY, String(wave));
      } catch {
        // ignore
      }
    }

    if (this.printerDialog.open) this.printerDialog.close();
    if (this.controlsDialog.open) this.controlsDialog.close();

    this.gameoverTitle.textContent = victory ? 'Stronghold Secured' : 'Stronghold Fallen';
    this.gameoverTitle.classList.toggle('gameover-title--victory', victory);
    this.gameoverSub.textContent = victory
      ? 'You survived all 10 urban siege waves and held the corner building.'
      : 'The horde breached the stronghold defenses. Rebuild and try again.';
    this.goWave.textContent = String(wave);
    this.goKills.textContent = String(kills);
    this.goBest.textContent = String(this.lastBestWave);

    this.gameoverDialog.removeAttribute('data-closing');
    if (!this.gameoverDialog.open) {
      this.gameoverDialog.showModal();
    }
  }

  private syncPrinterModal(inv: ResourceInventory, batteryPower: number, npcCount: number): void {
    if (!this.root) return;
    const setTxt = (id: string, text: string) => {
      const el = this.root?.querySelector(`#${id}`);
      if (el) el.textContent = text;
    };

    setTxt('pr-scrap', String(Math.floor(inv.scrap)));
    setTxt('pr-motors', String(Math.floor(inv.motors)));
    setTxt('pr-cells', String(Math.floor(inv.cells)));
    setTxt('stock-battery', `BAT ${Math.round(batteryPower)}%`);

    (['barricade', 'sawtrap', 'turret'] as KitId[]).forEach((kit) => {
      const affordable = canAfford(inv, KIT_COSTS[kit]);
      const btn = this.root?.querySelector<HTMLButtonElement>(`[data-print-kit="${kit}"]`);
      if (btn) btn.disabled = !affordable;
      const slice = this.radialSlicePaths[kit];
      slice?.classList.toggle('is-blocked', !affordable);
      setTxt(`stock-${kit}`, `STOCK: ${inv.kits[kit] ?? 0}`);
    });

    const rechargeBtn = this.root.querySelector<HTMLButtonElement>('#btn-recharge-battery');
    if (rechargeBtn) rechargeBtn.disabled = !canAfford(inv, RECHARGE_COST);

    (['bullpup', 'sawlauncher', 'shotgun'] as WeaponId[]).forEach((w) => {
      const tier = inv.weaponTiers[w] ?? 1;
      const cost = getUpgradeCost(tier);
      setTxt(`upg-tier-${w}`, toRoman(tier));
      setTxt(`upg-cost-${w}`, cost ? formatCost(cost) : 'MAX TIER');
      const btn = this.root?.querySelector<HTMLButtonElement>(`[data-upgrade-weapon="${w}"]`);
      if (btn) {
        if (!cost) {
          btn.disabled = true;
          btn.textContent = 'Maxed';
        } else {
          btn.disabled = !canAfford(inv, cost);
          btn.textContent = `Mk.${tier === 1 ? 'II' : 'III'}`;
        }
      }
    });

    const recruitBtn = this.root.querySelector<HTMLButtonElement>('#btn-recruit-npc');
    setTxt('pr-npc-count', `${npcCount} / ${MAX_NPCS}`);
    if (npcCount >= MAX_NPCS) {
      setTxt('pr-npc-cost', 'SQUAD FULL');
      if (recruitBtn) {
        recruitBtn.disabled = true;
        recruitBtn.textContent = 'Full';
      }
    } else {
      setTxt('pr-npc-cost', formatCost(RECRUIT_COST));
      if (recruitBtn) {
        recruitBtn.disabled = !canAfford(inv, RECRUIT_COST);
        recruitBtn.textContent = 'Recruit';
      }
    }
  }

  updateHUD(state: HUDState, camera: THREE.Camera): void {
    this.lastInventory = state.inventory;
    this.lastBattery = state.batteryPower;
    this.lastNpcCount = state.npcCount;

    if (state.bestWave > this.lastBestWave) {
      this.lastBestWave = state.bestWave;
      const titleBest = this.root?.querySelector('#title-best-wave');
      if (titleBest) titleBest.textContent = String(state.bestWave);
    }

    // Automatically reveal HUD if game started programmatically
    if (!this.started && (state.phase === 'prep' || state.phase === 'siege')) {
      this.enterGameView();
    }
    if (this.gameoverDialog.open && (state.phase === 'prep' || state.phase === 'siege')) {
      this.gameoverDialog.close();
    }

    // Reticle mode
    const mode = state.laserDesignating
      ? 'laser'
      : state.activeSlot >= 4
        ? 'kit'
        : 'weapon';
    if (this.reticle.dataset.mode !== mode) {
      this.reticle.dataset.mode = mode;
    }

    // Kit snap lock-on readout & reticle inward snap
    const isKitMode = state.activeSlot >= 4;
    const slotToKit: Partial<Record<HotbarSlot, KitId>> = {
      4: 'barricade',
      5: 'sawtrap',
      6: 'turret',
    };
    const activeKit = slotToKit[state.activeSlot];
    const activeKitCount = activeKit ? (state.inventory.kits[activeKit] ?? 0) : 0;
    const snapped = isKitMode && Boolean(state.lockedSocketLabel) && activeKitCount > 0;
    if (this.reticle.dataset.snapped !== String(snapped)) {
      this.reticle.dataset.snapped = String(snapped);
    }

    if (isKitMode) {
      if (state.lockedSocketLabel && activeKitCount > 0) {
        this.reticleSnapLabel.hidden = false;
        this.reticleSnapLabel.dataset.tone = 'locked';
        this.reticleSnapLabel.textContent = `LOCKED: ${state.lockedSocketLabel} · [LMB / E] DEPLOY`;
      } else if (activeKitCount <= 0) {
        this.reticleSnapLabel.hidden = false;
        this.reticleSnapLabel.dataset.tone = 'empty';
        this.reticleSnapLabel.textContent = 'OUT OF KITS — PRINT ON F2 [F]';
      } else {
        this.reticleSnapLabel.hidden = false;
        this.reticleSnapLabel.dataset.tone = 'warn';
        this.reticleSnapLabel.textContent = 'NO EMPTY MATCHING SOCKET ON THIS FLOOR — USE WINCH [Z]';
      }
    } else {
      this.reticleSnapLabel.hidden = true;
    }

    // Dynamic 4-tick hitmarker (hold visible briefly even for single-frame pulses)
    const nowMs = performance.now();
    const incomingHit = state.hitMarkerKind ?? 'none';
    if (incomingHit !== 'none') {
      this.activeHitMarkerKind = incomingHit;
      this.hitMarkerUntil = nowMs + (incomingHit === 'kill' ? 250 : 170);
    } else if (nowMs >= this.hitMarkerUntil && this.activeHitMarkerKind !== 'none') {
      this.activeHitMarkerKind = 'none';
    }
    if (this.hitmarker.dataset.kind !== this.activeHitMarkerKind) {
      this.hitmarker.dataset.kind = this.activeHitMarkerKind;
    }

    // Damage vignette edge glow
    const dmgOpacity = Math.max(0, Math.min(1, state.damageFlash ?? 0));
    this.damageVignette.style.opacity = dmgOpacity > 0.005 ? dmgOpacity.toFixed(3) : '0';

    // Graphics quality toggle sync
    const gfx = state.graphicsQuality ?? 'ultra';
    if (this.btnToggleGfx.dataset.quality !== gfx) {
      this.btnToggleGfx.dataset.quality = gfx;
      this.btnToggleGfx.textContent = gfx === 'perf' ? 'GFX: PERF' : 'GFX: ULTRA';
    }

    // Floor badge & winch strip
    this.floorBadgeText.textContent = FLOOR_LABELS[state.playerFloor];
    this.winchButtons.forEach((btn, floor) => {
      btn.setAttribute('aria-pressed', String(floor === state.playerFloor));
    });

    // Phase banner
    const isSiege = state.phase === 'siege';
    this.phaseBanner.dataset.phase = isSiege ? 'siege' : 'prep';
    this.phaseFill.dataset.phase = isSiege ? 'siege' : 'prep';
    if (isSiege) {
      this.phaseLabel.textContent = `WAVE ${state.wave} SIEGE · ${state.zombiesRemaining} HOSTILES`;
      this.phaseSub.textContent = `KILLS: ${state.kills} · HOLD ALL FLOORS`;
      this.btnStartSiege.hidden = true;
      const pct = Math.min(1, Math.max(0.04, state.zombiesRemaining / Math.max(1, 6 + state.wave * 4)));
      this.phaseFill.style.transform = `scaleX(${pct.toFixed(3)})`;
    } else {
      this.phaseLabel.textContent = `PREP PHASE · ${formatTime(state.phaseTimerSec)}`;
      this.phaseSub.textContent = `WAVE ${state.wave} OF 10 · FORTIFY & SCAVENGE`;
      this.btnStartSiege.hidden = false;
      const pct = Math.min(1, Math.max(0, state.phaseTimerSec / PREP_MAX_SECONDS));
      this.phaseFill.style.transform = `scaleX(${pct.toFixed(3)})`;
    }

    // Squad orders button
    const squadTag =
      state.npcFloorAssignment === 'split' ? 'SPLIT' : FLOOR_SHORT[state.npcFloorAssignment];
    this.btnSquadOrders.textContent = `[T] Squad: ${squadTag} (${state.npcCount})`;

    // Vitals
    const hpPct = Math.max(0, Math.min(1, state.hp / Math.max(1, state.maxHp)));
    this.hpFill.style.transform = `scaleX(${hpPct.toFixed(3)})`;
    this.hpFill.dataset.low = String(hpPct <= 0.35);
    this.hpVal.textContent = `${Math.ceil(Math.max(0, state.hp))} / ${state.maxHp}`;

    const batPct = Math.max(0, Math.min(1, state.batteryPower / 100));
    this.batteryFill.style.transform = `scaleX(${batPct.toFixed(3)})`;
    this.batteryFill.dataset.low = String(batPct <= 0.25);
    this.batteryVal.textContent = `${Math.round(state.batteryPower)}%`;

    const strPct = Math.max(0, Math.min(1, state.structuralIntegrity / 100));
    this.structureFill.style.transform = `scaleX(${strPct.toFixed(3)})`;
    this.structureFill.dataset.low = String(strPct <= 0.35);
    this.structureVal.textContent = `${Math.round(state.structuralIntegrity)}%`;

    // Resources
    this.resScrap.textContent = String(Math.floor(state.inventory.scrap));
    this.resMotors.textContent = String(Math.floor(state.inventory.motors));
    this.resCells.textContent = String(Math.floor(state.inventory.cells));

    // Interact prompt
    if (state.interactPrompt) {
      this.interactPrompt.textContent = state.interactPrompt;
      this.interactPrompt.hidden = false;
    } else {
      this.interactPrompt.hidden = true;
    }

    // Hotbar active slot + badges
    const slotWeapons: Partial<Record<HotbarSlot, WeaponId>> = {
      1: 'bullpup',
      2: 'sawlauncher',
      3: 'shotgun',
    };
    const slotKits: Partial<Record<HotbarSlot, KitId>> = {
      4: 'barricade',
      5: 'sawtrap',
      6: 'turret',
    };

    this.hotbarButtons.forEach((btn, slot) => {
      btn.setAttribute('aria-pressed', String(slot === state.activeSlot));
      const badge = btn.querySelector<HTMLElement>('[data-badge-slot]');
      if (!badge) return;
      const w = slotWeapons[slot];
      const k = slotKits[slot];
      if (w) {
        const t = state.inventory.weaponTiers[w] ?? 1;
        badge.textContent = t === 3 ? 'III' : t === 2 ? 'II' : 'I';
      } else if (k) {
        const count = state.inventory.kits[k] ?? 0;
        badge.textContent = String(count);
        badge.className = `hotbar-slot__badge ${count > 0 ? 'hotbar-slot__badge--count' : 'hotbar-slot__badge--empty'}`;
      }
    });

    // Ammo readout
    this.ammoWeapon.textContent = WEAPON_NAMES[state.activeWeapon].toUpperCase();
    if (state.isReloading) {
      this.ammoMag.textContent = 'RELOADING';
      this.ammoMag.classList.add('ammo-panel__mag--reload');
      this.ammoMax.textContent = '';
    } else {
      this.ammoMag.textContent = String(state.ammoInMag);
      this.ammoMag.classList.remove('ammo-panel__mag--reload');
      this.ammoMax.textContent = `/ ${state.magSize}`;
    }

    // Turret telemetry
    if (state.activeTurretStatus) {
      const t = state.activeTurretStatus;
      this.turretPanel.hidden = false;
      this.turretName.textContent = t.name;
      this.turretStats.textContent = `AMMO ${Math.round(t.ammoPct)}% · ${t.targets} TGT`;
      this.turretFill.style.transform = `scaleX(${Math.max(0, Math.min(1, t.ammoPct / 100)).toFixed(3)})`;
    } else {
      this.turretPanel.hidden = true;
    }

    // Refresh open printer modal live counts
    if (this.printerDialog.open) {
      this.syncPrinterModal(state.inventory, state.batteryPower, state.npcCount);
    }

    // Radar & X-Ray markers
    this.drawRadar(state);
    this.updateXRayMarkers(state, camera);
  }

  private drawRadar(state: HUDState): void {
    const ctx = this.radarCtx;
    const size = this.radarCanvas.width;
    const half = size / 2;
    const maxR = half - 6;
    const range = 34;

    ctx.clearRect(0, 0, size, size);

    // Subtle dark slate disc + range rings
    ctx.fillStyle = 'rgba(11, 15, 20, 0.72)';
    ctx.beginPath();
    ctx.arc(half, half, half, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(56, 212, 255, 0.16)';
    ctx.lineWidth = 1;
    for (const frac of [0.35, 0.68, 1]) {
      ctx.beginPath();
      ctx.arc(half, half, maxR * frac, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Crosshairs
    ctx.beginPath();
    ctx.moveTo(half - maxR, half);
    ctx.lineTo(half + maxR, half);
    ctx.moveTo(half, half - maxR);
    ctx.lineTo(half, half + maxR);
    ctx.stroke();

    // Forward FOV wedge
    ctx.fillStyle = 'rgba(56, 212, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.arc(half, half, maxR, -Math.PI / 2 - 0.52, -Math.PI / 2 + 0.52);
    ctx.closePath();
    ctx.fill();

    const cosY = Math.cos(state.playerYaw);
    const sinY = Math.sin(state.playerYaw);

    // Cardinal compass labels
    const cardinals: Array<{ label: string; dx: number; dz: number }> = [
      { label: 'N', dx: 0, dz: -1 },
      { label: 'E', dx: 1, dz: 0 },
      { label: 'S', dx: 0, dz: 1 },
      { label: 'W', dx: -1, dz: 0 },
    ];
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const c of cardinals) {
      const rx = c.dx * cosY - c.dz * sinY;
      const ry = c.dx * sinY + c.dz * cosY;
      ctx.fillStyle = c.label === 'N' ? 'hsl(24, 95%, 58%)' : 'rgba(168, 183, 201, 0.72)';
      ctx.fillText(c.label, half + rx * (maxR - 5), half + ry * (maxR - 5));
    }

    // Threat, ally & supply blips
    for (const blip of state.radarBlips) {
      const rx = blip.dx * cosY - blip.dz * sinY;
      const ry = blip.dx * sinY + blip.dz * cosY;
      const dist = Math.hypot(rx, ry);
      const scale = dist > range ? (maxR - 7) / dist : (maxR - 7) / range;
      const px = half + rx * scale;
      const py = half + ry * scale;
      const sameFloor = blip.floor === state.playerFloor;

      if (blip.kind === 'zombie') {
        ctx.fillStyle = 'hsl(0, 84%, 60%)';
        ctx.strokeStyle = 'hsl(0, 84%, 68%)';
        ctx.beginPath();
        ctx.arc(px, py, sameFloor ? 3.2 : 2.6, 0, Math.PI * 2);
        if (sameFloor) ctx.fill();
        else {
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      } else if (blip.kind === 'ally') {
        ctx.fillStyle = 'hsl(196, 90%, 56%)';
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = 'hsl(42, 94%, 55%)';
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-2.4, -2.4, 4.8, 4.8);
        ctx.restore();
      }
    }

    // Player chevron at center
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(half, half - 5);
    ctx.lineTo(half + 4, half + 4);
    ctx.lineTo(half, half + 2);
    ctx.lineTo(half - 4, half + 4);
    ctx.closePath();
    ctx.fill();
  }

  private updateXRayMarkers(state: HUDState, camera: THREE.Camera): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const activeIds = new Set<string>();

    const padX = 72;
    const padTop = 76;
    const padBottom = 122;

    for (const marker of state.xrayMarkers) {
      activeIds.add(marker.id);
      let el = this.xrayPool.get(marker.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'xray-marker';
        const labelSpan = document.createElement('span');
        labelSpan.className = 'xray-marker__label';
        const distSpan = document.createElement('span');
        distSpan.className = 'xray-marker__dist';
        el.appendChild(labelSpan);
        el.appendChild(distSpan);
        this.xrayLayer.appendChild(el);
        this.xrayPool.set(marker.id, el);
      }

      // Compute kind/severity class
      let kindClass = 'xray-marker--diamond';
      if (marker.kind === 'ally') {
        kindClass = 'xray-marker--ally';
      } else if (marker.kind === 'breach') {
        kindClass = marker.severity === 'warning' ? 'xray-marker--warning' : 'xray-marker--breach';
      }

      this.projVec.copy(marker.worldPos).project(camera);
      let nx = this.projVec.x;
      let ny = this.projVec.y;
      const behind = this.projVec.z > 1 || this.projVec.z < -1;
      if (behind) {
        nx = -nx;
        ny = -ny;
      }

      let sx = (nx * 0.5 + 0.5) * w;
      let sy = (-ny * 0.5 + 0.5) * h;

      const offscreen =
        behind || sx < padX || sx > w - padX || sy < padTop || sy > h - padBottom;

      if (behind) {
        // Push edge-clamped behind-camera markers toward nearest screen border
        const dx = sx - w / 2;
        const dy = sy - h / 2;
        const len = Math.hypot(dx, dy);
        const ux = len < 0.001 ? 0 : dx / len;
        const uy = len < 0.001 ? 1 : dy / len;
        const edgeScale = Math.max(w, h);
        sx = w / 2 + ux * edgeScale;
        sy = h / 2 + uy * edgeScale;
      }

      sx = Math.max(padX, Math.min(w - padX, sx));
      sy = Math.max(padTop, Math.min(h - padBottom, sy));

      const nextClass = `xray-marker ${kindClass}${offscreen ? ' xray-marker--offscreen' : ''}`;
      if (el.className !== nextClass) el.className = nextClass;

      const prefix = marker.kind === 'breach' ? '⚠ ' : '';
      const fullLabel = `${prefix}${marker.label}`;
      if (el.dataset.label !== fullLabel) {
        el.dataset.label = fullLabel;
        const labelNode = el.firstElementChild;
        if (labelNode) labelNode.textContent = fullLabel;
      }

      const distM = `${Math.round(camera.position.distanceTo(marker.worldPos))}m`;
      const distNode = el.lastElementChild;
      if (distNode && distNode.textContent !== distM) {
        distNode.textContent = distM;
      }

      el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }

    // Prune stale markers
    for (const [id, el] of this.xrayPool) {
      if (!activeIds.has(id)) {
        el.remove();
        this.xrayPool.delete(id);
      }
    }
  }
}
