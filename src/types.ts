import * as THREE from 'three';

export type FloorIndex = 0 | 1 | 2; // 0: 1st Floor Lobby (y=0), 1: 2nd Floor Workshop (y=4.2), 2: 3rd Floor Roof (y=8.4)
export type WeaponId = 'bullpup' | 'sawlauncher' | 'shotgun';
export type KitId = 'barricade' | 'sawtrap' | 'turret';
export type HotbarSlot = 1 | 2 | 3 | 4 | 5 | 6;
export type SocketType = 'barricade' | 'trap' | 'turret';
export type ZombieType = 'shambler' | 'climber' | 'leaper' | 'juggernaut';

export const FLOOR_HEIGHTS: Record<FloorIndex, number> = { 0: 0, 1: 4.2, 2: 8.4 };

export interface DefenseSocket {
  id: string;
  type: SocketType;
  floor: FloorIndex;
  label: string;
  position: THREE.Vector3;
  rotationY: number;
  aimDirection?: THREE.Vector3;
  powerHubPos?: THREE.Vector3;
  occupiedById: string | null;
}

export interface ScavengeCrate {
  id: string;
  position: THREE.Vector3;
  scrap: number;
  motors: number;
  cells: number;
  collected: boolean;
  mesh?: THREE.Object3D;
}

export interface ResourceInventory {
  scrap: number;
  motors: number;
  cells: number;
  kits: Record<KitId, number>;
  weaponTiers: Record<WeaponId, number>;
}

export interface XRayMarker {
  id: string;
  kind: 'ally' | 'breach' | 'printer' | 'winch' | 'crate';
  label: string;
  worldPos: THREE.Vector3;
  floor: FloorIndex;
  severity?: 'normal' | 'warning' | 'critical';
}

export interface HUDState {
  hp: number;
  maxHp: number;
  batteryPower: number;
  structuralIntegrity: number;
  playerFloor: FloorIndex;
  playerYaw: number;
  phase: 'prep' | 'siege' | 'gameover' | 'victory';
  wave: number;
  phaseTimerSec: number;
  zombiesRemaining: number;
  kills: number;
  bestWave: number;
  activeSlot: HotbarSlot;
  activeWeapon: WeaponId;
  ammoInMag: number;
  magSize: number;
  isReloading: boolean;
  laserDesignating: boolean;
  inventory: ResourceInventory;
  npcFloorAssignment: FloorIndex | 'split';
  npcCount: number;
  interactPrompt: string | null;
  activeTurretStatus: { name: string; ammoPct: number; targets: number } | null;
  radarBlips: Array<{ dx: number; dz: number; floor: FloorIndex; kind: 'zombie' | 'ally' | 'crate' }>;
  xrayMarkers: XRayMarker[];
  lockedSocketLabel?: string | null;
  hitMarkerKind?: 'none' | 'hit' | 'crit' | 'kill';
  damageFlash?: number;
  graphicsQuality?: 'ultra' | 'perf';
}

export interface GameMaterialLibrary {
  brick: THREE.MeshStandardMaterial;
  asphalt: THREE.MeshStandardMaterial;
  woodFloor: THREE.MeshStandardMaterial;
  scrapMetal: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  hazardOrange: THREE.MeshStandardMaterial;
  darkPolymer: THREE.MeshStandardMaterial;
  hologramGreen: THREE.MeshBasicMaterial;
  hologramCyan: THREE.MeshBasicMaterial;
  update(dt: number): void;
}

export interface ISoundEngine {
  muted: boolean;
  unlock(): void;
  setMuted(muted: boolean): void;
  playGunshot(weapon: WeaponId): void;
  playSawTrapHit(): void;
  playPrintComplete(): void;
  playDeployKit(kit: KitId): void;
  playWinchZip(): void;
  playTurretFire(): void;
  playBreachAlarm(): void;
  playZombieHit(): void;
  playPlayerHurt(): void;
  playWaveHorn(isSiege: boolean): void;
  updateAmbience(isSiege: boolean, intensity: number): void;
}

export interface IWorldManager {
  readonly group: THREE.Group;
  readonly sockets: DefenseSocket[];
  readonly crates: ScavengeCrate[];
  readonly printerPos: THREE.Vector3;
  readonly winchXZ: { x: number; z: number };
  readonly pillarPositions: THREE.Vector3[];
  structuralIntegrity: number;
  update(dt: number, isSiege: boolean, timeOfDay01: number, playerPos: THREE.Vector3): void;
  resolvePlayerMovement(prevPos: THREE.Vector3, nextPos: THREE.Vector3, radius: number): { position: THREE.Vector3; floor: FloorIndex };
  isInsideMurderHole(x: number, z: number): boolean;
  damagePillar(amount: number): void;
  repairPillars(amount: number): void;
  collectNearbyCrate(playerPos: THREE.Vector3): ScavengeCrate | null;
  spawnWaveCrates(wave: number): void;
  getRaycastTargets(): THREE.Object3D[];
  setSocketHighlight?(kitType: SocketType | null, playerFloor: FloorIndex, lockedSocketId: string | null): void;
}

export interface UIActions {
  onStartGame(): void;
  onPrintKit(kit: KitId): boolean;
  onUpgradeWeapon(weapon: WeaponId): boolean;
  onRecruitNpc(): boolean;
  onRechargeBattery(): boolean;
  onSelectSlot(slot: HotbarSlot): void;
  onWinchSelectFloor(floor: FloorIndex): void;
  onCycleNpcAssignment(): void;
  onStartSiegeEarly(): void;
  onToggleMute(): boolean;
  onRestart(): void;
  onToggleGraphics?(): 'ultra' | 'perf';
}

export interface IUIManager {
  init(actions: UIActions): void;
  updateHUD(state: HUDState, camera: THREE.Camera): void;
  openPrinterModal(inventory: ResourceInventory, batteryPower: number, npcCount: number): void;
  closePrinterModal(): void;
  isModalOpen(): boolean;
  showToast(message: string, tone?: 'info' | 'warn' | 'good'): void;
  showGameOver(victory: boolean, wave: number, kills: number): void;
}
