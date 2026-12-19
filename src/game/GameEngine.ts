import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { createDuskEnvironment } from '../art/environment';
import { createGameMaterials } from '../art/materials';
import { SoundEngine } from '../audio/soundEngine';
import { DefenseManager, PlayerController, ZombieAndNPCManager } from '../entities';
import {
  DefenseSocket,
  FLOOR_HEIGHTS,
  FloorIndex,
  GameMaterialLibrary,
  HotbarSlot,
  HUDState,
  KitId,
  ResourceInventory,
  SocketType,
  UIActions,
  WeaponId,
  XRayMarker,
} from '../types';
import { UIManager } from '../ui/UIManager';
import { WorldManager } from '../world/WorldManager';

const BEST_WAVE_STORAGE_KEY = 'doomsday_survival_best_wave';
const PREP_DURATION_SEC = 40;
const MAX_WAVES = 10;
const MAX_NPCS = 3;

const SPAWN_POS = new THREE.Vector3(-0.6, FLOOR_HEIGHTS[1], 4.3);
const SPAWN_YAW = -0.14; // Faces North (-Z): murder-hole ahead, yellow winch rig on right, dual-laser 3D printer straight downrange

const KIT_COSTS: Record<KitId, { scrap: number; motors: number; cells: number }> = {
  barricade: { scrap: 40, motors: 0, cells: 0 },
  sawtrap: { scrap: 65, motors: 1, cells: 0 },
  turret: { scrap: 90, motors: 1, cells: 1 },
};

const RECHARGE_COST = { scrap: 30, motors: 0, cells: 1 };
const RECRUIT_COST = { scrap: 110, motors: 1, cells: 1 };

const SLOT_TO_KIT: Partial<Record<HotbarSlot, KitId>> = {
  4: 'barricade',
  5: 'sawtrap',
  6: 'turret',
};

const KIT_TO_SOCKET: Record<KitId, SocketType> = {
  barricade: 'barricade',
  sawtrap: 'trap',
  turret: 'turret',
};

const KIT_LABELS: Record<KitId, string> = {
  barricade: 'Barricade Kit',
  sawtrap: 'Sawblade Trap Kit',
  turret: 'Auto-Turret Kit',
};

const WEAPON_LABELS: Record<WeaponId, string> = {
  bullpup: 'Bullpup Carbine',
  sawlauncher: 'Sawblade Launcher',
  shotgun: '12G Drum Shotgun',
};

const HIT_PRIORITY: Record<'none' | 'hit' | 'crit' | 'kill', number> = {
  none: 0,
  hit: 1,
  crit: 2,
  kill: 3,
};

/** Subtle atmospheric vignette + cool-shadow / warm-highlight cinematic grading + micro-sharpen */
const CinematicGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uVignetteStrength: { value: 0.34 },
    uContrast: { value: 1.06 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uVignetteStrength;
    uniform float uContrast;
    varying vec2 vUv;

    void main() {
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;

      // Subtle unsharp mask for crisp edges after bloom
      vec3 blur = (
        texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb +
        texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb +
        texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb +
        texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb
      ) * 0.25;
      col = max(col + (col - blur) * 0.16, vec3(0.0));

      // Gentle S-curve contrast in linear HDR space
      col = max((col - 0.18) * uContrast + 0.18, vec3(0.0));

      // Subtle split-tone: cool slate shadows, warm ember highlights
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.0, 0.42, luma);
      float highlightMask = smoothstep(0.38, 1.2, luma);
      col += vec3(-0.008, 0.002, 0.016) * shadowMask;
      col += vec3(0.022, 0.008, -0.010) * highlightMask;

      // Soft cinematic edge vignette
      vec2 centered = vUv - 0.5;
      float dist = length(centered * vec2(1.08, 1.0));
      float vig = 1.0 - smoothstep(0.42, 0.92, dist) * uVignetteStrength;
      col = max(col * vig, vec3(0.0));

      gl_FragColor = vec4(col, base.a);
    }
  `,
};

function getUpgradeCost(currentTier: number): { scrap: number; motors: number; cells: number } | null {
  if (currentTier <= 1) return { scrap: 90, motors: 1, cells: 0 };
  if (currentTier === 2) return { scrap: 150, motors: 2, cells: 1 };
  return null;
}

function createInitialInventory(): ResourceInventory {
  return {
    scrap: 220,
    motors: 4,
    cells: 3,
    kits: { barricade: 2, sawtrap: 1, turret: 1 },
    weaponTiers: { bullpup: 1, sawlauncher: 1, shotgun: 1 },
  };
}

function loadBestWave(): number {
  try {
    const raw = window.localStorage.getItem(BEST_WAVE_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveBestWave(wave: number): void {
  try {
    window.localStorage.setItem(BEST_WAVE_STORAGE_KEY, String(wave));
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

export interface DoomsdayDebugAPI {
  getState(): {
    started: boolean;
    phase: HUDState['phase'];
    wave: number;
    phaseTimerSec: number;
    fps: number;
    hp: number;
    maxHp: number;
    batteryPower: number;
    structuralIntegrity: number;
    playerFloor: FloorIndex;
    playerPos: { x: number; y: number; z: number };
    activeSlot: HotbarSlot;
    activeWeapon: WeaponId;
    ammoInMag: number;
    magSize: number;
    isReloading: boolean;
    laserDesignating: boolean;
    inventory: ResourceInventory;
    zombiesRemaining: number;
    aliveZombies: number;
    kills: number;
    bestWave: number;
    npcCount: number;
    npcFloorAssignment: FloorIndex | 'split';
    turretStatus: HUDState['activeTurretStatus'];
    placedDefensesCount: number;
    lockedSocket: string | null;
    graphicsQuality: 'ultra' | 'perf';
    modalOpen: boolean;
    muted: boolean;
  };
  startGame(): void;
  openPrinter(): void;
  closePrinter(): void;
  printKit(kit: KitId): boolean;
  upgradeWeapon(weapon: WeaponId): boolean;
  recruitNpc(): boolean;
  rechargeBattery(): boolean;
  selectSlot(slot: HotbarSlot): void;
  zipToFloor(floor: FloorIndex): boolean;
  startSiege(): void;
  cycleNpcAssignment(): void;
  fire(): boolean;
  placeDefense(): string | null;
  getLockedSocket(): string | null;
  toggleGraphics(): 'ultra' | 'perf';
  toggleMute(): boolean;
  restart(): void;
}

declare global {
  interface Window {
    __DOOMSDAY_DEBUG__?: DoomsdayDebugAPI;
  }
}

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly envTexture: THREE.Texture | null = null;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private gradePass: ShaderPass | null = null;
  private composerTarget: THREE.WebGLRenderTarget | null = null;
  private graphicsQuality: 'ultra' | 'perf' = 'ultra';

  private readonly materials: GameMaterialLibrary;
  private readonly sound: SoundEngine;
  private readonly world: WorldManager;
  private readonly player: PlayerController;
  private readonly defenses: DefenseManager;
  private readonly zombies: ZombieAndNPCManager;
  private readonly ui: UIManager;

  private started = false;
  private paused = false;
  private disposed = false;
  private phase: HUDState['phase'] = 'prep';
  private wave = 1;
  private phaseTimerSec = PREP_DURATION_SEC;
  private batteryPower = 100;
  private bestWave = loadBestWave();
  private inventory: ResourceInventory = createInitialInventory();
  private npcFloorAssignment: FloorIndex | 'split' = 'split';
  private placedDefensesCount = 0;
  private lockedSocket: DefenseSocket | null = null;
  private pendingHitMarker: 'none' | 'hit' | 'crit' | 'kill' = 'none';

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private elapsedTitleTime = 0;
  private fps = 60;
  private fpsFrames = 0;
  private fpsAccum = 0;
  private hudSyncAccum = 0;

  private readonly tmpTitlePos = new THREE.Vector3();
  private readonly tmpTitleLook = new THREE.Vector3();
  private readonly tmpWinchPos = new THREE.Vector3();
  private readonly tmpCratePos = new THREE.Vector3();

  private readonly handleResizeBound: () => void;
  private readonly handleKeyDownBound: (e: KeyboardEvent) => void;
  private readonly handleVisibilityBound: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c131d');
    this.scene.fog = new THREE.FogExp2('#0f1622', 0.0112);

    // Dusk-urban PMREM environment IBL for metallic guns, turrets, spools, and wet puddles
    try {
      this.envTexture = createDuskEnvironment(this.renderer);
      this.scene.environment = this.envTexture;
      this.scene.environmentIntensity = 0.88;
    } catch {
      this.envTexture = null;
    }

    this.camera = new THREE.PerspectiveCamera(
      62,
      Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
      0.1,
      180
    );

    this.initPostProcessing(dpr);

    this.materials = createGameMaterials();
    this.sound = new SoundEngine();
    this.world = new WorldManager(this.materials);
    this.scene.add(this.world.group);

    this.player = new PlayerController(
      this.scene,
      this.camera,
      this.materials,
      this.sound,
      this.canvas
    );
    this.defenses = new DefenseManager(this.scene, this.materials, this.sound);
    this.zombies = new ZombieAndNPCManager(this.scene, this.materials, this.sound);

    this.player.reset(SPAWN_POS, SPAWN_YAW);
    this.player.setWeaponTiers(this.inventory.weaponTiers);
    this.player.setBatteryRatio(1);
    this.player.setInputBlocked(true);

    // Wire combat callbacks
    this.zombies.setOnKillCallback((reward) => {
      this.inventory.scrap += reward.scrap;
      this.inventory.motors += reward.motors;
      this.inventory.cells += reward.cells;
      if (reward.motors > 0 || reward.cells > 0) {
        const bonus = [`+${reward.scrap} Scrap`];
        if (reward.motors > 0) bonus.push(`+${reward.motors} Motor`);
        if (reward.cells > 0) bonus.push(`+${reward.cells} Cell`);
        this.ui.showToast(`${reward.type.toUpperCase()} downed · ${bonus.join(', ')}`, 'good');
      }
      this.refreshPrinterIfOpen();
    });

    this.zombies.setOnPlayerDamageCallback((amount) => {
      if (this.phase !== 'prep' && this.phase !== 'siege') return;
      this.player.takeDamage(amount);
      if (this.player.hp <= 0) {
        this.triggerGameOver(false);
      }
    });

    this.player.setHitCallback((killed, isHeadshot) => {
      if (killed && isHeadshot) {
        this.inventory.scrap += 6;
      }
    });

    // Spawn initial prep-phase scavenge crates
    this.world.spawnWaveCrates(1);

    // Initialize UI
    this.ui = new UIManager('hud-root');
    const actions: UIActions = {
      onStartGame: () => this.startGame(),
      onPrintKit: (kit) => this.printKit(kit),
      onUpgradeWeapon: (weapon) => this.upgradeWeapon(weapon),
      onRecruitNpc: () => this.recruitNpc(),
      onRechargeBattery: () => this.rechargeBattery(),
      onSelectSlot: (slot) => this.selectSlot(slot),
      onWinchSelectFloor: (floor) => this.zipToFloor(floor),
      onCycleNpcAssignment: () => this.cycleNpcAssignment(),
      onStartSiegeEarly: () => this.startSiegeEarly(),
      onToggleMute: () => this.toggleMute(),
      onRestart: () => this.restartGame(),
      onToggleGraphics: () => this.toggleGraphics(),
    };
    this.ui.init(actions);

    this.handleResizeBound = () => this.onResize();
    this.handleKeyDownBound = (e) => this.onKeyDown(e);
    this.handleVisibilityBound = () => this.onVisibilityChange();

    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    document.addEventListener('visibilitychange', this.handleVisibilityBound);

    this.exposeDebugAPI();
    this.lastTimestamp = performance.now();
    this.loop(this.lastTimestamp);
  }

  private initPostProcessing(dpr: number): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const targetW = Math.max(1, Math.floor(w * dpr));
    const targetH = Math.max(1, Math.floor(h * dpr));

    const gl = this.renderer.getContext();
    const isWebGL2 = this.renderer.capabilities.isWebGL2;

    let renderTarget: THREE.WebGLRenderTarget | null = null;
    if (isWebGL2) {
      try {
        renderTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          type: THREE.HalfFloatType,
          samples: 4,
        });
      } catch {
        renderTarget = null;
      }
    }

    if (!renderTarget) {
      try {
        renderTarget = new THREE.WebGLRenderTarget(targetW, targetH, {
          type: THREE.HalfFloatType,
        });
      } catch {
        renderTarget = null;
      }
    }

    if (!renderTarget || !gl) {
      this.composer = null;
      this.graphicsQuality = 'perf';
      return;
    }

    try {
      this.composerTarget = renderTarget;
      const composer = new EffectComposer(this.renderer, renderTarget);
      composer.setPixelRatio(dpr);
      composer.setSize(w, h);

      const renderPass = new RenderPass(this.scene, this.camera);
      composer.addPass(renderPass);

      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        0.48,
        0.42,
        0.88
      );
      composer.addPass(bloomPass);

      const gradePass = new ShaderPass(CinematicGradeShader);
      gradePass.uniforms.uResolution.value.set(targetW, targetH);
      composer.addPass(gradePass);

      const outputPass = new OutputPass();
      composer.addPass(outputPass);

      this.composer = composer;
      this.bloomPass = bloomPass;
      this.gradePass = gradePass;
    } catch {
      renderTarget.dispose();
      this.composerTarget = null;
      this.composer = null;
      this.bloomPass = null;
      this.gradePass = null;
      this.graphicsQuality = 'perf';
    }
  }

  private toggleGraphics(): 'ultra' | 'perf' {
    if (this.graphicsQuality === 'ultra') {
      this.graphicsQuality = 'perf';
      this.ui.showToast('Graphics: PERF (Direct Render)', 'info');
    } else if (this.composer) {
      this.graphicsQuality = 'ultra';
      this.ui.showToast('Graphics: ULTRA (HDR Bloom + Grade)', 'good');
    } else {
      this.ui.showToast('HDR Post-Processing unavailable on this GPU', 'warn');
    }
    this.pushHUDUpdate();
    return this.graphicsQuality;
  }

  private exposeDebugAPI(): void {
    window.__DOOMSDAY_DEBUG__ = {
      getState: () => {
        const wInfo = this.player.getHUDWeaponInfo();
        const pos = this.player.getPosition();
        return {
          started: this.started,
          phase: this.phase,
          wave: this.wave,
          phaseTimerSec: Number(this.phaseTimerSec.toFixed(2)),
          fps: Math.round(this.fps),
          hp: Math.round(this.player.hp),
          maxHp: this.player.maxHp,
          batteryPower: Math.round(this.batteryPower),
          structuralIntegrity: Math.round(this.world.structuralIntegrity),
          playerFloor: this.player.getFloor(),
          playerPos: {
            x: Number(pos.x.toFixed(2)),
            y: Number(pos.y.toFixed(2)),
            z: Number(pos.z.toFixed(2)),
          },
          activeSlot: wInfo.activeSlot,
          activeWeapon: wInfo.activeWeapon,
          ammoInMag: wInfo.ammoInMag,
          magSize: wInfo.magSize,
          isReloading: wInfo.isReloading,
          laserDesignating: wInfo.laserDesignating,
          inventory: {
            scrap: this.inventory.scrap,
            motors: this.inventory.motors,
            cells: this.inventory.cells,
            kits: { ...this.inventory.kits },
            weaponTiers: { ...this.inventory.weaponTiers },
          },
          zombiesRemaining: this.zombies.getZombiesRemaining(),
          aliveZombies: this.zombies.getAliveZombies().length,
          kills: this.zombies.getKillCount(),
          bestWave: this.bestWave,
          npcCount: this.zombies.getNpcCount(),
          npcFloorAssignment: this.npcFloorAssignment,
          turretStatus: this.defenses.getActiveTurretStatus(),
          placedDefensesCount: this.placedDefensesCount,
          lockedSocket: this.lockedSocket?.label ?? null,
          graphicsQuality: this.graphicsQuality,
          modalOpen: this.ui.isModalOpen(),
          muted: this.sound.muted,
        };
      },
      startGame: () => this.startGame(),
      openPrinter: () => this.openPrinter(),
      closePrinter: () => this.ui.closePrinterModal(),
      printKit: (kit: KitId) => this.printKit(kit),
      upgradeWeapon: (weapon: WeaponId) => this.upgradeWeapon(weapon),
      recruitNpc: () => this.recruitNpc(),
      rechargeBattery: () => this.rechargeBattery(),
      selectSlot: (slot: HotbarSlot) => this.selectSlot(slot),
      zipToFloor: (floor: FloorIndex) => this.zipToFloor(floor),
      startSiege: () => this.startSiegeEarly(),
      cycleNpcAssignment: () => this.cycleNpcAssignment(),
      fire: () => this.triggerPrimaryAction(false),
      placeDefense: () => this.debugPlaceDefense(),
      getLockedSocket: () => this.lockedSocket?.label ?? null,
      toggleGraphics: () => this.toggleGraphics(),
      toggleMute: () => this.toggleMute(),
      restart: () => this.restartGame(),
    };
  }

  private debugPlaceDefense(): string | null {
    const slot = this.player.getHUDWeaponInfo().activeSlot;
    const kit = SLOT_TO_KIT[slot];
    if (!kit) return null;
    this.lockedSocket = this.defenses.updatePreview(
      kit,
      this.player.getPosition(),
      this.player.getAimRay(),
      this.world,
      this.player.getFloor()
    );
    this.world.setSocketHighlight?.(
      KIT_TO_SOCKET[kit],
      this.player.getFloor(),
      this.lockedSocket?.id ?? null
    );
    const placed = this.deployCurrentKit();
    return placed?.id ?? null;
  }

  private onResize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);

    if (this.composer) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(w, h);
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(w, h);
    }
    if (this.gradePass) {
      this.gradePass.uniforms.uResolution.value.set(
        Math.max(1, Math.floor(w * dpr)),
        Math.max(1, Math.floor(h * dpr))
      );
    }
  }

  private onVisibilityChange(): void {
    this.paused = document.visibilityState === 'hidden';
    if (!this.paused) {
      this.lastTimestamp = performance.now();
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.code === 'KeyM') {
      this.toggleMute();
      return;
    }

    if (!this.started) {
      if (e.code === 'Enter' || e.code === 'Space') {
        if (tag !== 'BUTTON') {
          this.startGame();
        }
      }
      return;
    }

    if (this.phase === 'gameover' || this.phase === 'victory') return;

    // Hotbar 1-6
    if (e.code.startsWith('Digit')) {
      const n = Number.parseInt(e.code.slice(5), 10);
      if (n >= 1 && n <= 6) {
        this.selectSlot(n as HotbarSlot);
        return;
      }
    }

    switch (e.code) {
      case 'KeyR':
        if (!this.ui.isModalOpen()) {
          this.player.reload();
        }
        break;
      case 'KeyF':
      case 'KeyB':
        e.preventDefault();
        this.togglePrinterModal();
        break;
      case 'KeyE':
        if (!this.ui.isModalOpen()) {
          this.handleInteract();
        }
        break;
      case 'KeyZ':
        if (!this.ui.isModalOpen()) {
          const next = (((this.player.getFloor() + 1) % 3) as FloorIndex);
          this.zipToFloor(next);
        }
        break;
      case 'KeyG':
        if (!this.ui.isModalOpen() && this.phase === 'prep') {
          this.startSiegeEarly();
        }
        break;
      case 'KeyT':
        if (!this.ui.isModalOpen()) {
          this.cycleNpcAssignment();
        }
        break;
      default:
        break;
    }
  }

  private startGame(): void {
    this.sound.unlock();
    if (this.started && (this.phase === 'prep' || this.phase === 'siege')) return;
    this.started = true;
    this.phase = 'prep';
    this.wave = 1;
    this.phaseTimerSec = PREP_DURATION_SEC;
    this.batteryPower = 100;
    this.player.setInputBlocked(false);
    this.sound.playWaveHorn(false);
    this.ui.showToast('Prep Phase · Print kits on F2 or press [G] for Siege!', 'info');
    this.pushHUDUpdate();
  }

  private restartGame(): void {
    this.sound.unlock();
    this.started = true;
    this.phase = 'prep';
    this.wave = 1;
    this.phaseTimerSec = PREP_DURATION_SEC;
    this.batteryPower = 100;
    this.inventory = createInitialInventory();
    this.npcFloorAssignment = 'split';
    this.placedDefensesCount = 0;
    this.lockedSocket = null;
    this.pendingHitMarker = 'none';

    this.world.structuralIntegrity = 100;
    this.world.repairPillars(100);
    this.world.spawnWaveCrates(1);
    this.world.setSocketHighlight?.(null, 1, null);

    this.defenses.reset(this.world);
    this.zombies.reset();
    this.player.reset(SPAWN_POS, SPAWN_YAW);
    this.player.setWeaponTiers(this.inventory.weaponTiers);
    this.player.setBatteryRatio(1);
    this.player.setInputBlocked(false);

    this.sound.playWaveHorn(false);
    this.ui.showToast('Stronghold reset · Wave 1 Prep Phase', 'info');
    this.pushHUDUpdate();
  }

  private togglePrinterModal(): void {
    if (this.ui.isModalOpen()) {
      this.ui.closePrinterModal();
    } else {
      this.openPrinter();
    }
  }

  private openPrinter(): void {
    if (!this.started || (this.phase !== 'prep' && this.phase !== 'siege')) return;
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.ui.openPrinterModal(this.inventory, this.batteryPower, this.zombies.getNpcCount());
  }

  private refreshPrinterIfOpen(): void {
    if (this.ui.isModalOpen()) {
      this.ui.openPrinterModal(this.inventory, this.batteryPower, this.zombies.getNpcCount());
    }
  }

  private canAfford(cost: { scrap: number; motors: number; cells: number }): boolean {
    return (
      this.inventory.scrap >= cost.scrap &&
      this.inventory.motors >= cost.motors &&
      this.inventory.cells >= cost.cells
    );
  }

  private spend(cost: { scrap: number; motors: number; cells: number }): void {
    this.inventory.scrap -= cost.scrap;
    this.inventory.motors -= cost.motors;
    this.inventory.cells -= cost.cells;
  }

  private printKit(kit: KitId): boolean {
    const cost = KIT_COSTS[kit];
    if (!this.canAfford(cost)) {
      this.ui.showToast(`Insufficient resources for ${KIT_LABELS[kit]}`, 'warn');
      return false;
    }
    this.spend(cost);
    this.inventory.kits[kit] += 1;
    this.sound.playPrintComplete();
    this.ui.showToast(`Printed ${KIT_LABELS[kit]} (${this.inventory.kits[kit]} ready)`, 'good');
    this.refreshPrinterIfOpen();
    return true;
  }

  private upgradeWeapon(weapon: WeaponId): boolean {
    const currentTier = this.inventory.weaponTiers[weapon] ?? 1;
    const cost = getUpgradeCost(currentTier);
    if (!cost) {
      this.ui.showToast(`${WEAPON_LABELS[weapon]} is already Mk.III`, 'info');
      return false;
    }
    if (!this.canAfford(cost)) {
      this.ui.showToast(`Insufficient resources to upgrade ${WEAPON_LABELS[weapon]}`, 'warn');
      return false;
    }
    this.spend(cost);
    this.inventory.weaponTiers[weapon] = currentTier + 1;
    this.player.setWeaponTiers(this.inventory.weaponTiers);
    this.sound.playPrintComplete();
    this.ui.showToast(
      `${WEAPON_LABELS[weapon]} upgraded to Mk.${currentTier + 1 === 2 ? 'II' : 'III'}!`,
      'good'
    );
    this.refreshPrinterIfOpen();
    return true;
  }

  private recruitNpc(): boolean {
    if (this.zombies.getNpcCount() >= MAX_NPCS) {
      this.ui.showToast('Squad already at maximum capacity (3/3)', 'info');
      return false;
    }
    if (!this.canAfford(RECRUIT_COST)) {
      this.ui.showToast('Need 110 Scrap, 1 Motor, 1 Cell to recruit', 'warn');
      return false;
    }
    const ok = this.zombies.recruitNPC(this.npcFloorAssignment);
    if (!ok) return false;
    this.spend(RECRUIT_COST);
    this.sound.playPrintComplete();
    const count = this.zombies.getNpcCount();
    const roleHint = count === 2 ? 'Jax (Engineer · 2× Repairs)' : 'Elena (Medic · Auto-Heal)';
    this.ui.showToast(`Survivor recruited: ${roleHint}`, 'good');
    this.refreshPrinterIfOpen();
    return true;
  }

  private rechargeBattery(): boolean {
    if (!this.canAfford(RECHARGE_COST)) {
      this.ui.showToast('Need 30 Scrap & 1 Cell to recharge grid', 'warn');
      return false;
    }
    this.spend(RECHARGE_COST);
    this.batteryPower = Math.min(100, this.batteryPower + 50);
    this.world.repairPillars(20);
    this.player.setBatteryRatio(this.batteryPower / 100);
    this.sound.playPrintComplete();
    this.ui.showToast('Battery +50% · Structure repaired +20%', 'good');
    this.refreshPrinterIfOpen();
    return true;
  }

  private selectSlot(slot: HotbarSlot): void {
    this.player.setActiveSlot(slot);
    // Immediately refresh preview & socket beacons on slot change
    const kit = SLOT_TO_KIT[slot] ?? null;
    this.lockedSocket = this.defenses.updatePreview(
      kit,
      this.player.getPosition(),
      this.player.getAimRay(),
      this.world,
      this.player.getFloor()
    );
    this.world.setSocketHighlight?.(
      kit ? KIT_TO_SOCKET[kit] : null,
      this.player.getFloor(),
      this.lockedSocket?.id ?? null
    );
    this.pushHUDUpdate();
  }

  private zipToFloor(floor: FloorIndex): boolean {
    if (!this.started || (this.phase !== 'prep' && this.phase !== 'siege')) return false;
    const ok = this.player.zipToFloor(floor, this.world);
    if (ok) {
      const labels: Record<FloorIndex, string> = {
        0: 'Floor 1 · Lobby',
        1: 'Floor 2 · Workshop',
        2: 'Floor 3 · Roof',
      };
      this.ui.showToast(`Winch → ${labels[floor]}`, 'info');
    }
    return ok;
  }

  private cycleNpcAssignment(): void {
    const order: Array<FloorIndex | 'split'> = ['split', 0, 1, 2];
    const idx = order.indexOf(this.npcFloorAssignment);
    this.npcFloorAssignment = order[(idx + 1) % order.length];
    const label =
      this.npcFloorAssignment === 'split'
        ? 'SPLIT ACROSS FLOORS'
        : this.npcFloorAssignment === 0
          ? 'HOLD FLOOR 1 LOBBY'
          : this.npcFloorAssignment === 1
            ? 'HOLD FLOOR 2 WORKSHOP'
            : 'HOLD FLOOR 3 ROOF';
    this.ui.showToast(`Squad Orders: ${label}`, 'info');
  }

  private startSiegeEarly(): void {
    if (!this.started || this.phase !== 'prep') return;
    this.beginSiegeWave();
  }

  private beginSiegeWave(): void {
    this.phase = 'siege';
    this.phaseTimerSec = 0;
    this.zombies.startWave(this.wave);
    this.sound.playWaveHorn(true);
    this.ui.showToast(`WAVE ${this.wave} SIEGE INCOMING · 360° BREACH!`, 'warn');
  }

  private completeWave(): void {
    if (this.wave > this.bestWave) {
      this.bestWave = this.wave;
      saveBestWave(this.bestWave);
    }

    if (this.wave >= MAX_WAVES) {
      this.triggerGameOver(true);
      return;
    }

    const scrapBonus = 55 + this.wave * 15;
    const motorBonus = 1;
    const cellBonus = this.wave % 2 === 0 ? 1 : 0;
    this.inventory.scrap += scrapBonus;
    this.inventory.motors += motorBonus;
    this.inventory.cells += cellBonus;

    const bonusText =
      cellBonus > 0
        ? `+${scrapBonus} Scrap, +${motorBonus} Motor, +${cellBonus} Cell`
        : `+${scrapBonus} Scrap, +${motorBonus} Motor`;

    this.wave += 1;
    this.phase = 'prep';
    this.phaseTimerSec = PREP_DURATION_SEC;
    this.world.spawnWaveCrates(this.wave);
    this.sound.playWaveHorn(false);
    this.ui.showToast(`Wave Cleared! ${bonusText} · Prep Wave ${this.wave}`, 'good');
  }

  private triggerGameOver(victory: boolean): void {
    if (this.phase === 'gameover' || this.phase === 'victory') return;
    this.phase = victory ? 'victory' : 'gameover';
    if (this.wave > this.bestWave) {
      this.bestWave = this.wave;
      saveBestWave(this.bestWave);
    }
    this.player.setInputBlocked(true);
    this.world.setSocketHighlight?.(null, this.player.getFloor(), null);
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.sound.playWaveHorn(!victory);
    this.ui.showGameOver(victory, this.wave, this.zombies.getKillCount());
  }

  private toggleMute(): boolean {
    const next = !this.sound.muted;
    this.sound.setMuted(next);
    this.ui.showToast(next ? 'Audio muted' : 'Audio enabled', 'info');
    return next;
  }

  private deployCurrentKit(): DefenseSocket | null {
    const slot = this.player.getHUDWeaponInfo().activeSlot;
    const kit = SLOT_TO_KIT[slot];
    if (!kit) return null;

    if (this.inventory.kits[kit] <= 0) {
      this.ui.showToast(`No ${KIT_LABELS[kit]}s in stock — press [F] to print!`, 'warn');
      return null;
    }

    const previewSocket = this.defenses.getPreviewSocket();
    if (!previewSocket) {
      this.ui.showToast('Aim at a glowing socket on this floor — or use Winch [Z]', 'info');
      return null;
    }

    const placed = this.defenses.tryPlaceAtPreview(kit);
    if (placed) {
      this.inventory.kits[kit] -= 1;
      this.placedDefensesCount += 1;
      this.ui.showToast(`Deployed ${KIT_LABELS[kit]} → ${placed.label}`, 'good');

      // Immediately refresh preview & beacons onto the next open socket
      this.lockedSocket = this.defenses.updatePreview(
        kit,
        this.player.getPosition(),
        this.player.getAimRay(),
        this.world,
        this.player.getFloor()
      );
      this.world.setSocketHighlight?.(
        KIT_TO_SOCKET[kit],
        this.player.getFloor(),
        this.lockedSocket?.id ?? null
      );
      this.pushHUDUpdate();
      return placed;
    }
    return null;
  }

  private handleInteract(): void {
    const pos = this.player.getPosition();

    // 0. If holding a kit slot with a locked hologram socket and available stock, deploy right on [E]!
    const slot = this.player.getHUDWeaponInfo().activeSlot;
    const kit = SLOT_TO_KIT[slot];
    if (kit && this.inventory.kits[kit] > 0 && this.defenses.getPreviewSocket()) {
      this.deployCurrentKit();
      return;
    }

    // 1. Scavenge crate nearby
    const crate = this.world.collectNearbyCrate(pos);
    if (crate) {
      this.inventory.scrap += crate.scrap;
      this.inventory.motors += crate.motors;
      this.inventory.cells += crate.cells;
      this.sound.playPrintComplete();
      const parts = [`+${crate.scrap} Scrap`];
      if (crate.motors > 0) parts.push(`+${crate.motors} Motor`);
      if (crate.cells > 0) parts.push(`+${crate.cells} Cell`);
      this.ui.showToast(`Salvaged Crate: ${parts.join(', ')}`, 'good');
      return;
    }

    // 2. Repair nearby damaged barricade
    const repaired = this.defenses.repairNearby(pos, 85, 3.8);
    if (repaired) {
      this.sound.playDeployKit('barricade');
      this.ui.showToast(`Reinforced ${repaired}`, 'good');
      return;
    }

    // 3. 3D Printer nearby
    if (pos.distanceTo(this.world.printerPos) < 3.4) {
      this.openPrinter();
      return;
    }

    // 4. Winch nearby
    const dx = pos.x - this.world.winchXZ.x;
    const dz = pos.z - this.world.winchXZ.z;
    if (Math.hypot(dx, dz) < 2.8) {
      const next = (((this.player.getFloor() + 1) % 3) as FloorIndex);
      this.zipToFloor(next);
      return;
    }
  }

  private triggerPrimaryAction(held: boolean): boolean {
    if (!this.started || this.ui.isModalOpen() || (this.phase !== 'prep' && this.phase !== 'siege')) {
      return false;
    }
    const wInfo = this.player.getHUDWeaponInfo();
    const kit = SLOT_TO_KIT[wInfo.activeSlot];

    if (kit) {
      if (held) return false;
      return this.deployCurrentKit() !== null;
    }

    return this.player.tryFire(this.world, this.zombies, held);
  }

  private computeInteractPrompt(): string | null {
    const pos = this.player.getPosition();

    // If holding a kit slot, give crystal-clear deployment guidance first
    const slot = this.player.getHUDWeaponInfo().activeSlot;
    const kit = SLOT_TO_KIT[slot];
    if (kit) {
      if (this.inventory.kits[kit] <= 0) {
        return '[F] Print More Kits';
      }
      if (this.lockedSocket) {
        return `[LMB] / [E] Deploy ${KIT_LABELS[kit]} → ${this.lockedSocket.label}`;
      }
      return 'Aim at a glowing socket on this floor';
    }

    // Check uncollected crate
    for (const c of this.world.crates) {
      if (!c.collected && pos.distanceTo(c.position) < 2.8) {
        return '[E] Grab Supply Crate';
      }
    }

    // Check 3D printer
    if (pos.distanceTo(this.world.printerPos) < 3.4) {
      return '[F] / [E] Open 3D Fabricator';
    }

    // Check winch
    const wDist = Math.hypot(pos.x - this.world.winchXZ.x, pos.z - this.world.winchXZ.z);
    if (wDist < 2.8) {
      return '[Z] / [E] Cycle Winch Floor';
    }

    return null;
  }

  private buildXRayMarkers(): XRayMarker[] {
    const markers: XRayMarker[] = [];

    // Allies and active combat markers
    markers.push(...this.zombies.getXRayMarkers());
    // Active barricade breach alerts
    markers.push(...this.defenses.getBreachMarkers());

    // Printer beacon (subtle helper when not right next to it)
    const pos = this.player.getPosition();
    if (pos.distanceTo(this.world.printerPos) > 5.5) {
      markers.push({
        id: 'station-printer',
        kind: 'printer',
        label: '3D PRINTER · F2',
        worldPos: this.world.printerPos.clone().add(new THREE.Vector3(0, 1.4, 0)),
        floor: 1,
        severity: 'normal',
      });
    }

    // Winch shaft beacon
    this.tmpWinchPos.set(
      this.world.winchXZ.x,
      FLOOR_HEIGHTS[this.player.getFloor()] + 1.5,
      this.world.winchXZ.z
    );
    if (Math.hypot(pos.x - this.world.winchXZ.x, pos.z - this.world.winchXZ.z) > 4.5) {
      markers.push({
        id: 'station-winch',
        kind: 'winch',
        label: 'WINCH',
        worldPos: this.tmpWinchPos.clone(),
        floor: this.player.getFloor(),
        severity: 'normal',
      });
    }

    // Uncollected scavenge crates
    for (const c of this.world.crates) {
      if (c.collected) continue;
      markers.push({
        id: `crate-${c.id}`,
        kind: 'crate',
        label: 'CRATE',
        worldPos: this.tmpCratePos.copy(c.position).add(new THREE.Vector3(0, 0.9, 0)).clone(),
        floor: 0,
        severity: 'normal',
      });
    }

    return markers;
  }

  private pushHUDUpdate(): void {
    const wInfo = this.player.getHUDWeaponInfo();
    const pPos = this.player.getPosition();
    const radarBlips = this.zombies.getRadarBlips(pPos);

    for (const c of this.world.crates) {
      if (c.collected) continue;
      radarBlips.push({
        dx: c.position.x - pPos.x,
        dz: c.position.z - pPos.z,
        floor: 0,
        kind: 'crate',
      });
    }

    const hitMarkerKind = this.pendingHitMarker;
    this.pendingHitMarker = 'none';

    const hudState: HUDState = {
      hp: Math.max(0, Math.round(this.player.hp)),
      maxHp: this.player.maxHp,
      batteryPower: Math.round(this.batteryPower),
      structuralIntegrity: Math.max(0, Math.round(this.world.structuralIntegrity)),
      playerFloor: this.player.getFloor(),
      playerYaw: this.player.getYaw(),
      phase: this.phase,
      wave: this.wave,
      phaseTimerSec: this.phaseTimerSec,
      zombiesRemaining: this.phase === 'siege' ? this.zombies.getZombiesRemaining() : 0,
      kills: this.zombies.getKillCount(),
      bestWave: this.bestWave,
      activeSlot: wInfo.activeSlot,
      activeWeapon: wInfo.activeWeapon,
      ammoInMag: wInfo.ammoInMag,
      magSize: wInfo.magSize,
      isReloading: wInfo.isReloading,
      laserDesignating: wInfo.laserDesignating,
      inventory: this.inventory,
      npcFloorAssignment: this.npcFloorAssignment,
      npcCount: this.zombies.getNpcCount(),
      interactPrompt: this.computeInteractPrompt(),
      activeTurretStatus: this.defenses.getActiveTurretStatus(),
      radarBlips,
      xrayMarkers: this.buildXRayMarkers(),
      lockedSocketLabel: this.lockedSocket?.label ?? null,
      hitMarkerKind,
      damageFlash: this.player.getDamageFlash(),
      graphicsQuality: this.graphicsQuality,
    };

    this.ui.updateHUD(hudState, this.camera);
  }

  private renderFrame(): void {
    if (this.graphicsQuality === 'ultra' && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private readonly loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = window.requestAnimationFrame(this.loop);

    if (this.paused) return;

    const rawDt = (now - this.lastTimestamp) / 1000;
    this.lastTimestamp = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    // FPS smoothing
    this.fpsFrames += 1;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.5) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    this.materials.update(dt);

    const isSiege = this.started && this.phase === 'siege';
    const timeOfDay01 = 0.72 + Math.sin(this.elapsedTitleTime * 0.05) * 0.04;
    this.world.update(dt, isSiege, timeOfDay01, this.player.getPosition());

    if (!this.started) {
      // Atmospheric title camera gliding gently across Floor 2 murder-hole, winch, and 3D printer
      this.elapsedTitleTime += dt;
      const sway = Math.sin(this.elapsedTitleTime * 0.24);
      this.tmpTitlePos.set(
        -0.8 + sway * 1.45,
        FLOOR_HEIGHTS[1] + 2.15 + Math.sin(this.elapsedTitleTime * 0.4) * 0.14,
        7.6 + Math.cos(this.elapsedTitleTime * 0.18) * 0.55
      );
      this.tmpTitleLook.set(0.35, FLOOR_HEIGHTS[1] + 0.9, -2.8);
      this.camera.position.copy(this.tmpTitlePos);
      this.camera.lookAt(this.tmpTitleLook);
      this.renderFrame();
      return;
    }

    const modalOpen = this.ui.isModalOpen();
    const activePlay = this.phase === 'prep' || this.phase === 'siege';
    this.player.setInputBlocked(modalOpen || !activePlay);

    // Advance phase timer / wave checks
    if (activePlay && !modalOpen) {
      if (this.phase === 'prep') {
        this.phaseTimerSec -= dt;
        if (this.phaseTimerSec <= 0) {
          this.beginSiegeWave();
        }
      } else if (this.phase === 'siege') {
        this.phaseTimerSec += dt;
        if (this.zombies.isWaveCleared()) {
          this.completeWave();
        }
      }
    }

    // 1. Update player locomotion, camera, aim ray, and weapon cooldowns
    this.player.update(dt, this.world, this.zombies);

    // 2. BEFORE consuming left click, update hologram placement preview & socket beacon highlights!
    const activeSlot = this.player.getHUDWeaponInfo().activeSlot;
    const previewKit = activePlay && !modalOpen ? (SLOT_TO_KIT[activeSlot] ?? null) : null;
    this.lockedSocket = this.defenses.updatePreview(
      previewKit,
      this.player.getPosition(),
      this.player.getAimRay(),
      this.world,
      this.player.getFloor()
    );
    this.world.setSocketHighlight?.(
      previewKit ? KIT_TO_SOCKET[previewKit] : null,
      this.player.getFloor(),
      this.lockedSocket?.id ?? null
    );

    // 3. Consume left mouse trigger AFTER preview is guaranteed up-to-date
    if (activePlay && !modalOpen) {
      const justPressed = this.player.consumeTriggerJustPressed();
      const held = this.player.isLeftMouseDown();
      if (justPressed) {
        this.triggerPrimaryAction(false);
      } else if (held && !this.player.isEngineerMode()) {
        this.triggerPrimaryAction(true);
      }
    } else {
      this.player.consumeTriggerJustPressed();
    }

    // Accumulate highest-priority hitmarker pulse so it is never lost between HUD syncs
    const newHit = this.player.consumeHitMarker();
    if (HIT_PRIORITY[newHit] > HIT_PRIORITY[this.pendingHitMarker]) {
      this.pendingHitMarker = newHit;
    }

    // Update defenses & drain/recharge battery
    const laserInfo = this.player.getLaserTarget();
    const powerUsed = this.defenses.update(
      dt,
      this.world,
      this.zombies,
      this.batteryPower,
      this.player.isEngineerMode(),
      laserInfo.zombieId
    );
    const rechargeRate = this.phase === 'siege' ? 0.5 : 1.7;
    this.batteryPower = THREE.MathUtils.clamp(
      this.batteryPower - powerUsed + rechargeRate * dt,
      0,
      100
    );
    this.player.setBatteryRatio(this.batteryPower / 100);

    // Update zombies & NPCs
    this.zombies.update(
      dt,
      this.phase === 'siege',
      this.world,
      this.defenses,
      this.player.getPosition(),
      this.player.getFloor(),
      this.npcFloorAssignment,
      laserInfo.zombieId
    );

    // Elena passive medic aura
    const medicHeal = this.zombies.getMedicHealAmount(this.player.getPosition(), dt);
    if (medicHeal > 0) {
      this.player.heal(medicHeal);
    }

    // Check structural collapse gameover
    if (activePlay && this.world.structuralIntegrity <= 0) {
      this.triggerGameOver(false);
    }

    // Update ambient audio tension
    const threatRatio =
      this.phase === 'siege'
        ? Math.min(1, 0.35 + this.zombies.getAliveZombies().length / 18)
        : 0.15;
    this.sound.updateAmbience(this.phase === 'siege', threatRatio);

    // Render frame (HDR composer in ultra mode, direct renderer in perf mode)
    this.renderFrame();

    // Throttled HUD update (~30Hz keeps DOM ultra-crisp with minimal overhead)
    this.hudSyncAccum += dt;
    if (this.hudSyncAccum >= 0.032) {
      this.hudSyncAccum = 0;
      this.pushHUDUpdate();
    }
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityBound);
    this.player.dispose();
    this.defenses.dispose();
    this.zombies.dispose();
    this.composer?.dispose();
    this.composerTarget?.dispose();
    this.envTexture?.dispose();
    this.renderer.dispose();
    delete window.__DOOMSDAY_DEBUG__;
  }
}
