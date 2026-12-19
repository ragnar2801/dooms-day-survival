import * as THREE from 'three';
import {
  FLOOR_HEIGHTS,
  FloorIndex,
  GameMaterialLibrary,
  HotbarSlot,
  ISoundEngine,
  IWorldManager,
  WeaponId,
} from '../types';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  fireInterval: number;
  reloadTime: number;
  baseDamage: number;
  tierDamageMult: [number, number, number];
  baseMag: number;
  tierMagBonus: [number, number, number];
  pellets: number;
  spreadRad: number;
  range: number;
  knockback: number;
  recoilPitch: number;
  recoilYaw: number;
  auto: boolean;
}

export const WEAPON_SPECS: Record<WeaponId, WeaponSpec> = {
  bullpup: {
    id: 'bullpup',
    name: 'Bullpup Carbine',
    fireInterval: 0.11,
    reloadTime: 1.35,
    baseDamage: 28,
    tierDamageMult: [1, 1.38, 1.85],
    baseMag: 30,
    tierMagBonus: [0, 8, 16],
    pellets: 1,
    spreadRad: 0.015,
    range: 75,
    knockback: 2.3,
    recoilPitch: 0.017,
    recoilYaw: 0.007,
    auto: true,
  },
  sawlauncher: {
    id: 'sawlauncher',
    name: 'Sawblade Launcher',
    fireInterval: 0.5,
    reloadTime: 1.8,
    baseDamage: 96,
    tierDamageMult: [1, 1.35, 1.8],
    baseMag: 6,
    tierMagBonus: [0, 2, 4],
    pellets: 1,
    spreadRad: 0.006,
    range: 68,
    knockback: 8.0,
    recoilPitch: 0.052,
    recoilYaw: 0.015,
    auto: true,
  },
  shotgun: {
    id: 'shotgun',
    name: '12G Drum Shotgun',
    fireInterval: 0.62,
    reloadTime: 1.95,
    baseDamage: 19,
    tierDamageMult: [1, 1.35, 1.75],
    baseMag: 8,
    tierMagBonus: [0, 2, 4],
    pellets: 7,
    spreadRad: 0.072,
    range: 34,
    knockback: 9.5,
    recoilPitch: 0.082,
    recoilYaw: 0.022,
    auto: false,
  },
};

export interface ZombieHitResult {
  id: string;
  position: THREE.Vector3;
  distance: number;
  killed: boolean;
  isHeadshot: boolean;
}

export interface CombatTargetInterface {
  raycastZombies(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number
  ): { id: string; point: THREE.Vector3; distance: number; isHeadshot: boolean } | null;
  damageZombie(
    id: string,
    damage: number,
    knockbackDir: THREE.Vector3,
    knockbackForce: number
  ): { killed: boolean; position: THREE.Vector3 } | null;
  damageZombiesAlongSegment(
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number,
    damage: number,
    knockbackForce: number,
    ignoreIds: Set<string>
  ): ZombieHitResult[];
}

export interface HUDWeaponInfo {
  activeSlot: HotbarSlot;
  activeWeapon: WeaponId;
  ammoInMag: number;
  magSize: number;
  isReloading: boolean;
  laserDesignating: boolean;
}

export interface LaserTargetInfo {
  active: boolean;
  targetPos: THREE.Vector3 | null;
  zombieId: string | null;
}

interface TracerBoltFX {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

interface ShockwaveFX {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxScale: number;
}

interface SawProjectile {
  mesh: THREE.Group;
  position: THREE.Vector3;
  prevPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  damage: number;
  knockback: number;
  life: number;
  piercedIds: Set<string>;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

const PLAYER_RADIUS = 0.44;
const GRAVITY = 21.5;
const WALK_SPEED = 6.2;
const SPRINT_SPEED = 9.4;
const JUMP_VELOCITY = 7.4;
const WINCH_ZIP_DURATION = 0.55;

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.58)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export class PlayerController {
  readonly mesh: THREE.Group;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly materials: GameMaterialLibrary;
  private readonly sound: ISoundEngine;
  private readonly domElement: HTMLElement;

  // Articulated sculpted rig references
  private readonly bodyPivot: THREE.Group;
  private readonly headGroup: THREE.Group;
  private readonly leftArm: THREE.Group;
  private readonly rightArm: THREE.Group;
  private readonly leftLeg: THREE.Group;
  private readonly rightLeg: THREE.Group;
  private readonly weaponMount: THREE.Group;
  private readonly heldMeshes: Record<WeaponId | 'kitcase', THREE.Group>;
  private readonly batteryLedMat: THREE.MeshBasicMaterial;
  private readonly sawLauncherDisc: THREE.Mesh;
  private readonly muzzleLight: THREE.PointLight;
  private readonly muzzleAnchor: THREE.Object3D;
  private readonly contactShadowTex: THREE.CanvasTexture;

  // Laser designator
  private readonly laserBeam: THREE.Mesh;
  private readonly laserDot: THREE.Mesh;
  private readonly laserInfo: LaserTargetInfo = {
    active: false,
    targetPos: null,
    zombieId: null,
  };

  // FX pools
  private readonly tracers: TracerBoltFX[] = [];
  private readonly shockwaves: ShockwaveFX[] = [];
  private readonly sawProjectiles: SawProjectile[] = [];
  private readonly sparks: SparkParticle[] = [];
  private readonly tracerGeo: THREE.CylinderGeometry;
  private readonly shockGeo: THREE.RingGeometry;
  private readonly sparkGeo: THREE.BoxGeometry;
  private readonly sparkOrangeMat: THREE.MeshBasicMaterial;
  private readonly sparkYellowMat: THREE.MeshBasicMaterial;
  private readonly sparkRedMat: THREE.MeshBasicMaterial;
  private readonly winchRing: THREE.Mesh;
  private readonly winchRingMat: THREE.MeshBasicMaterial;

  // Movement & spatial state
  private readonly position = new THREE.Vector3(0.4, FLOOR_HEIGHTS[1], 3.4);
  private readonly velocity = new THREE.Vector3();
  private floor: FloorIndex = 1;
  private yaw = Math.PI;
  private pitch = -0.18;
  private grounded = true;
  private walkPhase = 0;
  private hurtFlashTimer = 0;
  private damageFlash = 0;
  private pendingHitMarker: 'none' | 'hit' | 'crit' | 'kill' = 'none';
  private hitMarkerTimer = 0;

  // Camera smoothing
  private readonly camCurrentPos = new THREE.Vector3(0.4, 6.8, 7.6);
  private readonly camCurrentLook = new THREE.Vector3(0.4, 5.4, 0);
  private camFov = 62;
  private recoilPitchOffset = 0;
  private recoilYawOffset = 0;
  private armRecoilOffset = 0;
  private muzzleFlashTimer = 0;
  private cameraShake = 0;

  // Winch vertical zip animation
  private winchZipActive = false;
  private winchZipTimer = 0;
  private readonly winchStart = new THREE.Vector3();
  private readonly winchEnd = new THREE.Vector3();
  private winchTargetFloor: FloorIndex = 1;

  // Health & weapon state
  hp = 100;
  maxHp = 100;
  private activeSlot: HotbarSlot = 1;
  private activeWeapon: WeaponId = 'bullpup';
  private ammo: Record<WeaponId, number> = {
    bullpup: WEAPON_SPECS.bullpup.baseMag,
    sawlauncher: WEAPON_SPECS.sawlauncher.baseMag,
    shotgun: WEAPON_SPECS.shotgun.baseMag,
  };
  private weaponTiers: Record<WeaponId, number> = {
    bullpup: 1,
    sawlauncher: 1,
    shotgun: 1,
  };
  private fireCooldown = 0;
  private reloadTimer = 0;
  private triggerJustPressed = false;
  private hitCallback: ((killed: boolean, isHeadshot: boolean) => void) | null = null;

  // Input state
  private readonly keys = new Set<string>();
  private mouseLeftDown = false;
  private mouseRightDown = false;
  private pointerLocked = false;
  private dragAimActive = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private inputBlocked = false;

  // Reusable math temporaries
  private readonly raycaster = new THREE.Raycaster();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpVecD = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: (e: MouseEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onPointerLockChangeBound: () => void;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    materials: GameMaterialLibrary,
    sound: ISoundEngine,
    domElement: HTMLElement
  ) {
    this.scene = scene;
    this.camera = camera;
    this.materials = materials;
    this.sound = sound;
    this.domElement = domElement;

    this.contactShadowTex = createContactShadowTexture();
    this.tracerGeo = new THREE.CylinderGeometry(0.022, 0.036, 1, 6, 1, false);
    this.tracerGeo.rotateX(Math.PI / 2);
    this.shockGeo = new THREE.RingGeometry(0.18, 0.34, 24);
    this.sparkGeo = new THREE.BoxGeometry(0.075, 0.075, 0.075);
    this.sparkOrangeMat = new THREE.MeshBasicMaterial({ color: 0xff8a2b, toneMapped: false });
    this.sparkYellowMat = new THREE.MeshBasicMaterial({ color: 0xffe875, toneMapped: false });
    this.sparkRedMat = new THREE.MeshBasicMaterial({ color: 0xff4040, toneMapped: false });

    this.mesh = new THREE.Group();
    this.mesh.name = 'player-engineer';
    this.bodyPivot = new THREE.Group();
    this.mesh.add(this.bodyPivot);

    // Grounded soft contact shadow under boots
    const shadowDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(1.35, 1.35).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: this.contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.72,
      })
    );
    shadowDisc.position.y = 0.025;
    this.mesh.add(shadowDisc);

    const rig = this.buildEngineerRig();
    this.headGroup = rig.headGroup;
    this.leftArm = rig.leftArm;
    this.rightArm = rig.rightArm;
    this.leftLeg = rig.leftLeg;
    this.rightLeg = rig.rightLeg;
    this.weaponMount = rig.weaponMount;
    this.batteryLedMat = rig.batteryLedMat;

    const bullpup = this.buildBullpupMesh();
    const saw = this.buildSawLauncherMesh();
    const shotgun = this.buildShotgunMesh();
    const kitcase = this.buildKitCaseMesh();
    this.sawLauncherDisc = saw.disc;

    this.heldMeshes = {
      bullpup,
      sawlauncher: saw.group,
      shotgun,
      kitcase,
    };

    Object.values(this.heldMeshes).forEach((g) => {
      g.visible = false;
      this.weaponMount.add(g);
    });
    this.heldMeshes.bullpup.visible = true;

    this.muzzleAnchor = new THREE.Object3D();
    this.muzzleAnchor.position.set(0, 0.05, -0.72);
    this.weaponMount.add(this.muzzleAnchor);

    this.muzzleLight = new THREE.PointLight(0xffb84d, 0, 11, 2);
    this.muzzleAnchor.add(this.muzzleLight);

    // Cyan Laser Target Designator beam (HDR bloomed)
    const laserGeo = new THREE.CylinderGeometry(0.015, 0.015, 1, 6, 1, true);
    laserGeo.translate(0, 0.5, 0);
    laserGeo.rotateX(Math.PI / 2);
    const laserMat = new THREE.MeshBasicMaterial({
      color: 0x3ce8ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.laserBeam = new THREE.Mesh(laserGeo, laserMat);
    this.laserBeam.visible = false;
    this.laserBeam.frustumCulled = false;
    this.scene.add(this.laserBeam);

    const dotGeo = new THREE.SphereGeometry(0.095, 12, 12);
    const dotMat = new THREE.MeshBasicMaterial({
      color: 0x8efaff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.laserDot = new THREE.Mesh(dotGeo, dotMat);
    this.laserDot.visible = false;
    this.scene.add(this.laserDot);

    // Winch energy halo during vertical zip
    const ringGeo = new THREE.TorusGeometry(0.76, 0.05, 8, 28);
    ringGeo.rotateX(Math.PI / 2);
    this.winchRingMat = new THREE.MeshBasicMaterial({
      color: 0xffd045,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.winchRing = new THREE.Mesh(ringGeo, this.winchRingMat);
    this.winchRing.position.y = 1.0;
    this.mesh.add(this.winchRing);

    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;
    this.scene.add(this.mesh);

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onMouseDownBound = this.handleMouseDown.bind(this);
    this.onMouseUpBound = this.handleMouseUp.bind(this);
    this.onContextMenuBound = (e: MouseEvent) => e.preventDefault();
    this.onPointerLockChangeBound = () => {
      this.pointerLocked = document.pointerLockElement === this.domElement;
      if (!this.pointerLocked) {
        this.mouseLeftDown = false;
      }
    };

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    this.domElement.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    this.domElement.addEventListener('contextmenu', this.onContextMenuBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
  }

  private buildEngineerRig() {
    const jacketMat = new THREE.MeshStandardMaterial({
      color: 0x26313d,
      roughness: 0.72,
      metalness: 0.2,
    });
    const pantsMat = new THREE.MeshStandardMaterial({
      color: 0x1b2128,
      roughness: 0.84,
      metalness: 0.1,
    });
    const bootMat = new THREE.MeshStandardMaterial({
      color: 0x101418,
      roughness: 0.65,
      metalness: 0.35,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xc99c7a,
      roughness: 0.7,
    });
    const visorMat = new THREE.MeshBasicMaterial({
      color: 0x45ebff,
      toneMapped: false,
    });
    const spoolMat = new THREE.MeshStandardMaterial({
      color: 0xff7315,
      emissive: 0xff5a00,
      emissiveIntensity: 0.55,
      roughness: 0.32,
      metalness: 0.18,
    });
    const batteryLedMat = new THREE.MeshBasicMaterial({
      color: 0x4cf4ff,
      toneMapped: false,
    });

    // Sculpted Capsule legs with knee pads & armored boots
    const buildLeg = (side: -1 | 1) => {
      const leg = new THREE.Group();
      leg.position.set(side * 0.16, 0.88, 0);
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.28, 6, 10), pantsMat);
      thigh.position.y = -0.2;
      thigh.castShadow = true;
      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.28, 6, 10), pantsMat);
      shin.position.y = -0.56;
      shin.castShadow = true;
      const kneepad = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.13, 0.08),
        this.materials.darkPolymer
      );
      kneepad.position.set(0, -0.39, -0.09);
      const kneeTrim = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.03, 0.09),
        this.materials.hazardOrange
      );
      kneeTrim.position.set(0, -0.39, -0.095);
      const boot = new THREE.Mesh(new THREE.CapsuleGeometry(0.092, 0.14, 6, 10), bootMat);
      boot.rotation.x = Math.PI / 2;
      boot.position.set(0, -0.78, -0.04);
      boot.castShadow = true;
      leg.add(thigh, shin, kneepad, kneeTrim, boot);
      this.bodyPivot.add(leg);
      return leg;
    };
    const leftLeg = buildLeg(-1);
    const rightLeg = buildLeg(1);

    // Sculpted torso: core capsule + beveled chest armor plates + collar
    const torsoCore = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.34, 8, 12), jacketMat);
    torsoCore.scale.set(1.12, 1.0, 0.72);
    torsoCore.position.set(0, 1.2, 0);
    torsoCore.castShadow = true;
    torsoCore.receiveShadow = true;
    this.bodyPivot.add(torsoCore);

    const chestPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.34, 0.22),
      this.materials.darkPolymer
    );
    chestPlate.position.set(0, 1.27, -0.07);
    chestPlate.castShadow = true;
    const chestAccent = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.06, 0.235),
      this.materials.hazardOrange
    );
    chestAccent.position.set(0, 1.38, -0.07);
    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.17, 0.045, 8, 16).rotateX(Math.PI / 2),
      this.materials.darkPolymer
    );
    collar.position.set(0, 1.54, 0);
    this.bodyPivot.add(chestPlate, chestAccent, collar);

    // Sculpted curved shoulder pauldrons with orange ribs
    for (const sx of [-1, 1]) {
      const pauldron = new THREE.Mesh(
        new THREE.SphereGeometry(0.145, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
        this.materials.hazardOrange
      );
      pauldron.position.set(sx * 0.32, 1.44, 0);
      pauldron.rotation.z = sx * -0.42;
      pauldron.castShadow = true;
      const trim = new THREE.Mesh(
        new THREE.TorusGeometry(0.135, 0.02, 6, 14),
        this.materials.darkPolymer
      );
      trim.position.set(sx * 0.34, 1.41, 0);
      trim.rotation.set(Math.PI / 2, sx * -0.42, 0);
      this.bodyPivot.add(pauldron, trim);
    }

    // Utility belt with tactical pouches
    const belt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.275, 0.28, 0.1, 16),
      this.materials.darkPolymer
    );
    belt.scale.set(1.06, 1, 0.72);
    belt.position.set(0, 0.91, 0);
    this.bodyPivot.add(belt);
    for (const sx of [-0.26, 0.26]) {
      const pouch = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.13, 0.14),
        this.materials.hazardOrange
      );
      pouch.position.set(sx, 0.91, -0.1);
      this.bodyPivot.add(pouch);
    }

    // SIGNATURE BACKPACK: Twin Hazard-Orange 3D-Printer Filament Spools + curved TubeGeometry feed tubes
    const backpack = new THREE.Group();
    backpack.position.set(0, 1.24, 0.24);
    const packChassis = new THREE.Mesh(
      new THREE.BoxGeometry(0.48, 0.56, 0.2),
      this.materials.darkPolymer
    );
    packChassis.castShadow = true;
    backpack.add(packChassis);

    const spoolFlangeGeo = new THREE.CylinderGeometry(0.165, 0.165, 0.028, 20);
    spoolFlangeGeo.rotateX(Math.PI / 2);
    const spoolCoreGeo = new THREE.CylinderGeometry(0.142, 0.142, 0.115, 20);
    spoolCoreGeo.rotateX(Math.PI / 2);

    for (const sx of [-0.17, 0.17]) {
      const spoolGroup = new THREE.Group();
      spoolGroup.position.set(sx, 0.08, 0.11);
      const backFlange = new THREE.Mesh(spoolFlangeGeo, this.materials.darkPolymer);
      backFlange.position.z = -0.06;
      const frontFlange = new THREE.Mesh(spoolFlangeGeo, this.materials.darkPolymer);
      frontFlange.position.z = 0.06;
      const filamentRing = new THREE.Mesh(spoolCoreGeo, spoolMat);
      filamentRing.castShadow = true;
      const hub = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.055, 0.16, 12).rotateX(Math.PI / 2),
        this.materials.scrapMetal
      );
      // Glowing filament rim band
      const glowBand = new THREE.Mesh(
        new THREE.TorusGeometry(0.144, 0.01, 6, 20),
        new THREE.MeshBasicMaterial({ color: 0xff8c2b, toneMapped: false })
      );
      spoolGroup.add(backFlange, frontFlange, filamentRing, hub, glowBand);
      backpack.add(spoolGroup);
    }

    // Glowing HDR Cyan Battery LED strip down the center of the pack
    const ledHousing = new THREE.Mesh(
      new THREE.BoxGeometry(0.085, 0.44, 0.04),
      this.materials.concrete
    );
    ledHousing.position.set(0, -0.04, 0.125);
    const ledStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.048, 0.37, 0.03),
      batteryLedMat
    );
    ledStrip.position.set(0, -0.04, 0.145);
    backpack.add(ledHousing, ledStrip);

    // Curved PTFE orange filament feed tubes arcing gracefully over shoulders
    for (const sx of [-1, 1]) {
      const tubeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.19, 0.22, 0.12),
        new THREE.Vector3(sx * 0.28, 0.36, -0.02),
        new THREE.Vector3(sx * 0.26, 0.2, -0.22),
      ]);
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(tubeCurve, 12, 0.019, 6, false),
        spoolMat
      );
      backpack.add(tube);
    }
    this.bodyPivot.add(backpack);

    // Sculpted Head & Rounded Tactical Helmet with Curved HDR Cyan Visor
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.56, 0);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 12), skinMat);
    face.position.y = 0.16;
    face.scale.set(0.95, 1.06, 1.02);
    face.castShadow = true;

    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.185, 16, 14, 0, Math.PI * 2, 0, Math.PI * 0.62),
      this.materials.darkPolymer
    );
    helmet.position.set(0, 0.19, 0.01);
    helmet.scale.set(1.02, 1.05, 1.1);
    helmet.castShadow = true;

    const helmetCrest = new THREE.Mesh(
      new THREE.BoxGeometry(0.065, 0.036, 0.31),
      this.materials.hazardOrange
    );
    helmetCrest.position.set(0, 0.36, 0.01);

    // Curved wrap-around HDR cyan visor
    const visor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.165, 0.16, 0.062, 16, 1, true, Math.PI * 0.72, Math.PI * 0.56),
      visorMat
    );
    visor.position.set(0, 0.19, -0.008);

    const headlamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.04, 0.045, 10).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xefffff, toneMapped: false })
    );
    headlamp.position.set(0, 0.3, -0.185);

    headGroup.add(face, helmet, helmetCrest, visor, headlamp);
    this.bodyPivot.add(headGroup);

    // Sculpted Capsule Arms
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.36, 1.42, 0);
    const lSleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.38, 6, 10), jacketMat);
    lSleeve.position.set(0, -0.2, -0.12);
    lSleeve.rotation.x = Math.PI * 0.34;
    lSleeve.castShadow = true;
    const lGlove = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), this.materials.hazardOrange);
    lGlove.position.set(0, -0.31, -0.35);
    leftArm.add(lSleeve, lGlove);
    this.bodyPivot.add(leftArm);

    const rightArm = new THREE.Group();
    rightArm.position.set(0.36, 1.42, 0);
    const rSleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.38, 6, 10), jacketMat);
    rSleeve.position.set(0, -0.18, -0.18);
    rSleeve.rotation.x = Math.PI * 0.42;
    rSleeve.castShadow = true;
    const rGlove = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), this.materials.hazardOrange);
    rGlove.position.set(0, -0.23, -0.43);
    rightArm.add(rSleeve, rGlove);

    const weaponMount = new THREE.Group();
    weaponMount.position.set(0.02, -0.2, -0.52);
    rightArm.add(weaponMount);
    this.bodyPivot.add(rightArm);

    return { headGroup, leftArm, rightArm, leftLeg, rightLeg, weaponMount, batteryLedMat };
  }

  private buildBullpupMesh(): THREE.Group {
    const g = new THREE.Group();
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.145, 0.64), this.materials.darkPolymer);
    receiver.castShadow = true;
    const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.055, 0.36), this.materials.hazardOrange);
    shroud.position.set(0, 0.04, 0.02);
    // Fluted barrel + ribbed suppressor
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.026, 0.38, 12).rotateX(Math.PI / 2),
      this.materials.scrapMetal
    );
    barrel.position.set(0, 0.03, -0.43);
    const suppressor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.18, 12).rotateX(Math.PI / 2),
      this.materials.darkPolymer
    );
    suppressor.position.set(0, 0.03, -0.56);
    for (let i = 0; i < 3; i++) {
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(0.039, 0.006, 6, 12),
        this.materials.hazardOrange
      );
      rib.position.set(0, 0.03, -0.5 - i * 0.05);
      g.add(rib);
    }
    const optic = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.062, 0.13), this.materials.darkPolymer);
    optic.position.set(0, 0.11, -0.05);
    const lens = new THREE.Mesh(
      new THREE.BoxGeometry(0.048, 0.042, 0.015),
      new THREE.MeshBasicMaterial({ color: 0x45ebff, toneMapped: false })
    );
    lens.position.set(0, 0.11, -0.116);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.21, 0.1), this.materials.hazardOrange);
    mag.position.set(0, -0.12, 0.19);
    g.add(receiver, shroud, barrel, suppressor, optic, lens, mag);
    return g;
  }

  private buildSawLauncherMesh(): { group: THREE.Group; disc: THREE.Mesh } {
    const g = new THREE.Group();
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.72), this.materials.darkPolymer);
    chassis.castShadow = true;
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xd97a38,
      metalness: 0.85,
      roughness: 0.28,
    });
    for (const sx of [-0.095, 0.095]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.05, 0.58), this.materials.scrapMetal);
      rail.position.set(sx, 0.02, -0.29);
      const coil = new THREE.Mesh(
        new THREE.CylinderGeometry(0.044, 0.044, 0.18, 12).rotateX(Math.PI / 2),
        copperMat
      );
      coil.position.set(sx, 0.055, -0.12);
      const coilGlow = new THREE.Mesh(
        new THREE.TorusGeometry(0.048, 0.008, 6, 12),
        new THREE.MeshBasicMaterial({ color: 0xffa638, toneMapped: false })
      );
      coilGlow.position.set(sx, 0.055, -0.18);
      g.add(rail, coil, coilGlow);
    }
    // Pressure dial
    const dial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 0.025, 12).rotateZ(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x3ce8ff, toneMapped: false })
    );
    dial.position.set(-0.09, 0.08, 0.12);

    // Toothed spinning saw disc
    const discGroup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.185, 0.185, 0.02, 18),
      this.materials.scrapMetal
    );
    discGroup.position.set(0, 0.02, -0.45);
    const toothGeo = new THREE.BoxGeometry(0.055, 0.022, 0.03);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const tooth = new THREE.Mesh(toothGeo, this.materials.hazardOrange);
      tooth.position.set(Math.cos(a) * 0.195, 0, Math.sin(a) * 0.195);
      tooth.rotation.y = -a + 0.3;
      discGroup.add(tooth);
    }
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.03, 10),
      this.materials.hazardOrange
    );
    discGroup.add(hub);
    g.add(chassis, dial, discGroup);
    return { group: g, disc: discGroup };
  }

  private buildShotgunMesh(): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.17, 0.62), this.materials.darkPolymer);
    body.castShadow = true;
    const shroud = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 0.44, 12).rotateX(Math.PI / 2),
      this.materials.scrapMetal
    );
    shroud.position.set(0, 0.04, -0.39);
    const muzzleRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.054, 0.01, 6, 12),
      this.materials.hazardOrange
    );
    muzzleRing.position.set(0, 0.04, -0.58);
    const drum = new THREE.Mesh(
      new THREE.CylinderGeometry(0.115, 0.115, 0.135, 16).rotateX(Math.PI / 2),
      this.materials.hazardOrange
    );
    drum.position.set(0, -0.11, -0.05);
    const drumCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.15, 12).rotateX(Math.PI / 2),
      this.materials.darkPolymer
    );
    drumCap.position.set(0, -0.11, -0.05);
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.09, 0.2), this.materials.hazardOrange);
    pump.position.set(0, -0.04, -0.33);
    g.add(body, shroud, muzzleRing, drum, drumCap, pump);
    return g;
  }

  private buildKitCaseMesh(): THREE.Group {
    const g = new THREE.Group();
    g.position.set(-0.08, -0.08, 0.05);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.3), this.materials.hazardOrange);
    box.castShadow = true;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.06, 0.32), this.materials.darkPolymer);
    frame.position.y = 0.09;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.04), this.materials.scrapMetal);
    handle.position.y = 0.16;
    const latch = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.042, 0.03),
      new THREE.MeshBasicMaterial({ color: 0x45ebff, toneMapped: false })
    );
    latch.position.set(0, 0.02, -0.16);
    g.add(box, frame, handle, latch);
    return g;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    this.keys.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handleMouseMove(e: MouseEvent): void {
    if (this.inputBlocked) return;
    if (this.pointerLocked) {
      const sensitivity = this.mouseRightDown ? 0.0017 : 0.0024;
      this.yaw -= e.movementX * sensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * sensitivity, -1.18, 0.72);
    } else if (this.dragAimActive || this.mouseRightDown) {
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      const sensitivity = 0.0042;
      this.yaw -= dx * sensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sensitivity, -1.18, 0.72);
    }
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
  }

  private handleMouseDown(e: MouseEvent): void {
    if (this.inputBlocked) return;
    this.sound.unlock();
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;

    if (e.button === 0) {
      this.mouseLeftDown = true;
      // ALWAYS queue triggerJustPressed immediately on first click — never swallow!
      this.triggerJustPressed = true;

      if (!this.pointerLocked && !this.isEngineerMode()) {
        this.dragAimActive = true;
        if (document.pointerLockElement !== this.domElement && this.domElement.requestPointerLock) {
          try {
            const p = this.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {
            // Silently fall back to drag-aim
          }
        }
      } else if (!this.pointerLocked && this.isEngineerMode()) {
        // Still allow smooth drag-aim in Engineer mode without hijacking the click
        this.dragAimActive = true;
      }
    } else if (e.button === 2) {
      this.mouseRightDown = true;
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 0) {
      this.mouseLeftDown = false;
      this.dragAimActive = false;
    } else if (e.button === 2) {
      this.mouseRightDown = false;
    }
  }

  setInputBlocked(blocked: boolean): void {
    this.inputBlocked = blocked;
    if (blocked) {
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.dragAimActive = false;
      this.triggerJustPressed = false;
      this.keys.clear();
      if (document.pointerLockElement === this.domElement && document.exitPointerLock) {
        try {
          document.exitPointerLock();
        } catch {
          // ignore
        }
      }
    }
  }

  setHitCallback(cb: (killed: boolean, isHeadshot: boolean) => void): void {
    this.hitCallback = cb;
  }

  setWeaponTiers(tiers: Record<WeaponId, number>): void {
    this.weaponTiers = { ...tiers };
  }

  setBatteryRatio(ratio01: number): void {
    const r = THREE.MathUtils.clamp(ratio01, 0, 1);
    if (r < 0.25) {
      this.batteryLedMat.color.setHex(0xff4d4d);
    } else if (r < 0.55) {
      this.batteryLedMat.color.setHex(0xffb838);
    } else {
      this.batteryLedMat.color.setHex(0x4cf4ff);
    }
  }

  setActiveSlot(slot: HotbarSlot): void {
    if (this.activeSlot === slot) return;
    this.activeSlot = slot;
    this.reloadTimer = 0;

    Object.values(this.heldMeshes).forEach((g) => {
      g.visible = false;
    });

    if (slot === 1) {
      this.activeWeapon = 'bullpup';
      this.heldMeshes.bullpup.visible = true;
    } else if (slot === 2) {
      this.activeWeapon = 'sawlauncher';
      this.heldMeshes.sawlauncher.visible = true;
    } else if (slot === 3) {
      this.activeWeapon = 'shotgun';
      this.heldMeshes.shotgun.visible = true;
    } else {
      this.heldMeshes.kitcase.visible = true;
    }
  }

  getActiveSlot(): HotbarSlot {
    return this.activeSlot;
  }

  getActiveWeapon(): WeaponId {
    return this.activeWeapon;
  }

  isEngineerMode(): boolean {
    return this.activeSlot >= 4;
  }

  isADS(): boolean {
    return this.mouseRightDown && !this.isEngineerMode() && !this.inputBlocked;
  }

  isLeftMouseDown(): boolean {
    return this.mouseLeftDown && !this.inputBlocked;
  }

  consumeTriggerJustPressed(): boolean {
    const val = this.triggerJustPressed;
    this.triggerJustPressed = false;
    return val;
  }

  consumeHitMarker(): 'none' | 'hit' | 'crit' | 'kill' {
    if (this.pendingHitMarker !== 'none') {
      const val = this.pendingHitMarker;
      this.pendingHitMarker = 'none';
      return val;
    }
    return this.hitMarkerTimer > 0 ? 'hit' : 'none';
  }

  getDamageFlash(): number {
    return this.damageFlash;
  }

  isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  isWinchZipping(): boolean {
    return this.winchZipActive;
  }

  isSprinting(): boolean {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  getPosition(): THREE.Vector3 {
    return this.position;
  }

  getFloor(): FloorIndex {
    return this.floor;
  }

  getYaw(): number {
    return this.yaw;
  }

  getPitch(): number {
    return this.pitch;
  }

  getAimRay(): { origin: THREE.Vector3; direction: THREE.Vector3 } {
    const origin = this.camera.position.clone();
    const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    return { origin, direction };
  }

  getHUDWeaponInfo(): HUDWeaponInfo {
    const spec = WEAPON_SPECS[this.activeWeapon];
    const tier = Math.min(3, Math.max(1, this.weaponTiers[this.activeWeapon] ?? 1)) - 1;
    const magSize = spec.baseMag + spec.tierMagBonus[tier];
    return {
      activeSlot: this.activeSlot,
      activeWeapon: this.activeWeapon,
      ammoInMag: Math.min(magSize, this.ammo[this.activeWeapon]),
      magSize,
      isReloading: this.reloadTimer > 0,
      laserDesignating: this.laserInfo.active,
    };
  }

  getLaserTarget(): LaserTargetInfo {
    return {
      active: this.laserInfo.active,
      targetPos: this.laserInfo.targetPos ? this.laserInfo.targetPos.clone() : null,
      zombieId: this.laserInfo.zombieId,
    };
  }

  reload(): boolean {
    if (this.isEngineerMode() || this.reloadTimer > 0) return false;
    const spec = WEAPON_SPECS[this.activeWeapon];
    const tier = Math.min(3, Math.max(1, this.weaponTiers[this.activeWeapon] ?? 1)) - 1;
    const magSize = spec.baseMag + spec.tierMagBonus[tier];
    if (this.ammo[this.activeWeapon] >= magSize) return false;
    this.reloadTimer = spec.reloadTime;
    return true;
  }

  zipToFloor(floor: FloorIndex, world: IWorldManager): boolean {
    if (this.winchZipActive) return false;
    this.winchZipActive = true;
    this.winchZipTimer = 0;
    this.winchTargetFloor = floor;
    this.winchStart.copy(this.position);
    this.winchEnd.set(world.winchXZ.x + 1.05, FLOOR_HEIGHTS[floor], world.winchXZ.z + 0.55);
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.sound.playWinchZip();
    return true;
  }

  takeDamage(amount: number): void {
    if (amount <= 0 || this.hp <= 0) return;
    this.hp = Math.max(0, this.hp - amount);
    this.hurtFlashTimer = 0.25;
    this.damageFlash = Math.min(1, this.damageFlash + Math.max(0.45, amount / 26));
    this.cameraShake = Math.max(this.cameraShake, 0.24);
    this.sound.playPlayerHurt();
  }

  heal(amount: number): void {
    if (amount <= 0) return;
    this.hp = Math.min(this.maxHp, this.hp + amount);
  }

  reset(spawnPos?: THREE.Vector3, spawnYaw = Math.PI): void {
    if (spawnPos) {
      this.position.copy(spawnPos);
    } else {
      this.position.set(0.4, FLOOR_HEIGHTS[1], 3.4);
    }
    this.floor =
      this.position.y >= FLOOR_HEIGHTS[2] - 0.8
        ? 2
        : this.position.y >= FLOOR_HEIGHTS[1] - 0.8
          ? 1
          : 0;
    this.velocity.set(0, 0, 0);
    this.yaw = spawnYaw;
    this.pitch = -0.18;
    this.hp = this.maxHp;
    this.grounded = true;
    this.winchZipActive = false;
    this.winchRingMat.opacity = 0;
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.recoilPitchOffset = 0;
    this.recoilYawOffset = 0;
    this.cameraShake = 0;
    this.damageFlash = 0;
    this.pendingHitMarker = 'none';
    this.hitMarkerTimer = 0;
    this.weaponTiers = { bullpup: 1, sawlauncher: 1, shotgun: 1 };
    this.ammo = {
      bullpup: WEAPON_SPECS.bullpup.baseMag,
      sawlauncher: WEAPON_SPECS.sawlauncher.baseMag,
      shotgun: WEAPON_SPECS.shotgun.baseMag,
    };
    this.setActiveSlot(1);
    this.clearFX();

    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;
    this.camCurrentPos.set(
      this.position.x + Math.sin(this.yaw) * 4.2,
      this.position.y + 2.2,
      this.position.z + Math.cos(this.yaw) * 4.2
    );
    this.camCurrentLook.set(this.position.x, this.position.y + 1.45, this.position.z);
    this.camera.position.copy(this.camCurrentPos);
    this.camera.lookAt(this.camCurrentLook);
  }

  private clearFX(): void {
    for (const t of this.tracers) {
      this.scene.remove(t.mesh);
      t.mat.dispose();
    }
    this.tracers.length = 0;

    for (const sw of this.shockwaves) {
      this.scene.remove(sw.mesh);
      sw.mat.dispose();
    }
    this.shockwaves.length = 0;

    for (const s of this.sawProjectiles) {
      this.scene.remove(s.mesh);
    }
    this.sawProjectiles.length = 0;

    for (const sp of this.sparks) {
      this.scene.remove(sp.mesh);
    }
    this.sparks.length = 0;

    this.laserBeam.visible = false;
    this.laserDot.visible = false;
  }

  private recordHitMarker(killed: boolean, isHeadshot: boolean): void {
    const rank = { none: 0, hit: 1, crit: 2, kill: 3 };
    const next: 'hit' | 'crit' | 'kill' = killed ? 'kill' : isHeadshot ? 'crit' : 'hit';
    if (rank[next] >= rank[this.pendingHitMarker]) {
      this.pendingHitMarker = next;
    }
    this.hitMarkerTimer = 0.08;
  }

  tryFire(
    world: IWorldManager,
    combat: CombatTargetInterface,
    triggerHeld?: boolean
  ): boolean {
    if (this.inputBlocked || this.isEngineerMode() || this.reloadTimer > 0 || this.fireCooldown > 0) {
      return false;
    }
    const spec = WEAPON_SPECS[this.activeWeapon];
    if (triggerHeld && !spec.auto) return false;

    const currentAmmo = this.ammo[this.activeWeapon];
    if (currentAmmo <= 0) {
      this.reload();
      return false;
    }

    const tier = Math.min(3, Math.max(1, this.weaponTiers[this.activeWeapon] ?? 1)) - 1;
    const damage = spec.baseDamage * spec.tierDamageMult[tier];

    this.ammo[this.activeWeapon] = currentAmmo - 1;
    this.fireCooldown = spec.fireInterval;
    this.sound.playGunshot(this.activeWeapon);

    this.muzzleFlashTimer = 0.065;
    this.muzzleLight.intensity = this.activeWeapon === 'shotgun' ? 11 : 6;
    this.recoilPitchOffset += spec.recoilPitch;
    this.recoilYawOffset += (Math.random() - 0.5) * spec.recoilYaw;
    this.armRecoilOffset = this.activeWeapon === 'shotgun' ? 0.16 : 0.09;
    this.cameraShake = Math.max(
      this.cameraShake,
      this.activeWeapon === 'shotgun' ? 0.14 : this.activeWeapon === 'sawlauncher' ? 0.1 : 0.04
    );

    const muzzleWorld = new THREE.Vector3();
    this.muzzleAnchor.getWorldPosition(muzzleWorld);

    const camOrigin = this.camera.position.clone();
    const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const worldTargets = world.getRaycastTargets();

    let aimPoint = camOrigin.clone().addScaledVector(camDir, spec.range);
    let maxDist = spec.range;

    this.raycaster.set(camOrigin, camDir);
    this.raycaster.far = spec.range;
    const envHits = this.raycaster.intersectObjects(worldTargets, true);
    if (envHits.length > 0) {
      maxDist = envHits[0].distance;
      aimPoint.copy(envHits[0].point);
    }

    const zTarget = combat.raycastZombies(camOrigin, camDir, maxDist);
    if (zTarget && zTarget.distance <= maxDist) {
      aimPoint.copy(zTarget.point);
    }

    const baseDir = aimPoint.clone().sub(muzzleWorld).normalize();

    if (this.activeWeapon === 'sawlauncher') {
      this.spawnSawProjectile(muzzleWorld, baseDir, damage, spec.knockback);
      this.spawnShockwave(muzzleWorld, 0xff9a38, 1.4, 0.2);
    } else {
      for (let p = 0; p < spec.pellets; p++) {
        const dir = baseDir.clone();
        if (spec.spreadRad > 0) {
          dir.x += (Math.random() - 0.5) * spec.spreadRad * 2;
          dir.y += (Math.random() - 0.5) * spec.spreadRad * 1.6;
          dir.z += (Math.random() - 0.5) * spec.spreadRad * 2;
          dir.normalize();
        }

        let endPoint = muzzleWorld.clone().addScaledVector(dir, spec.range);
        let hitDist = spec.range;

        this.raycaster.set(muzzleWorld, dir);
        this.raycaster.far = spec.range;
        const wallHit = this.raycaster.intersectObjects(worldTargets, true);
        if (wallHit.length > 0) {
          hitDist = wallHit[0].distance;
          endPoint.copy(wallHit[0].point);
        }

        const zombieHit = combat.raycastZombies(muzzleWorld, dir, hitDist);
        if (zombieHit) {
          endPoint.copy(zombieHit.point);
          const dmgFinal = zombieHit.isHeadshot ? damage * 1.65 : damage;
          const res = combat.damageZombie(zombieHit.id, dmgFinal, dir, spec.knockback);
          this.spawnSparks(zombieHit.point, zombieHit.isHeadshot ? 'yellow' : 'red', 6);
          if (res) {
            this.recordHitMarker(res.killed, zombieHit.isHeadshot);
            if (res.killed) {
              this.spawnShockwave(zombieHit.point, 0xffaa38, 2.8, 0.3);
            }
            if (this.hitCallback) {
              this.hitCallback(res.killed, zombieHit.isHeadshot);
            }
          }
        } else if (wallHit.length > 0) {
          this.spawnSparks(endPoint, 'yellow', 3);
        }

        const tracerColor = this.activeWeapon === 'shotgun' ? 0xff9d2e : 0xffe484;
        this.spawnTracerBolt(muzzleWorld, endPoint, tracerColor, this.activeWeapon === 'shotgun' ? 0.95 : 1.15, 0.09);
      }
    }

    if (this.ammo[this.activeWeapon] === 0) {
      this.reloadTimer = spec.reloadTime;
    }
    return true;
  }

  private spawnSawProjectile(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    damage: number,
    knockback: number
  ): void {
    const group = new THREE.Group();
    const blade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.29, 0.29, 0.032, 20),
      this.materials.hazardOrange
    );
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.275, 0.03, 6, 20).rotateX(Math.PI / 2),
      this.materials.scrapMetal
    );
    const glow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.055, 12),
      new THREE.MeshBasicMaterial({ color: 0xffd15c, toneMapped: false })
    );
    group.add(blade, rim, glow);
    group.position.copy(origin);
    this.scene.add(group);

    this.sawProjectiles.push({
      mesh: group,
      position: origin.clone(),
      prevPosition: origin.clone(),
      velocity: dir.clone().multiplyScalar(33),
      damage,
      knockback,
      life: 2.2,
      piercedIds: new Set<string>(),
    });
  }

  private spawnTracerBolt(
    from: THREE.Vector3,
    to: THREE.Vector3,
    color: number,
    thicknessScale: number,
    duration: number
  ): void {
    const length = Math.max(0.25, from.distanceTo(to));
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(this.tracerGeo, mat);
    mesh.position.copy(from).lerp(to, 0.5);
    mesh.lookAt(to);
    mesh.scale.set(thicknessScale, thicknessScale, length);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.tracers.push({ mesh, mat, life: duration, maxLife: duration });
  }

  private spawnShockwave(pos: THREE.Vector3, color: number, maxScale: number, duration: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(this.shockGeo, mat);
    mesh.position.copy(pos);
    mesh.lookAt(this.camera.position);
    this.scene.add(mesh);
    this.shockwaves.push({ mesh, mat, life: duration, maxLife: duration, maxScale });
  }

  private spawnSparks(pos: THREE.Vector3, kind: 'orange' | 'yellow' | 'red', count: number): void {
    const mat =
      kind === 'orange'
        ? this.sparkOrangeMat
        : kind === 'yellow'
          ? this.sparkYellowMat
          : this.sparkRedMat;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.copy(pos);
      this.scene.add(mesh);
      this.sparks.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 7.5,
          1.6 + Math.random() * 4.8,
          (Math.random() - 0.5) * 7.5
        ),
        life: 0.2 + Math.random() * 0.18,
        maxLife: 0.38,
      });
    }
  }

  update(dt: number, world: IWorldManager, combat: CombatTargetInterface): void {
    const clampedDt = Math.min(dt, 0.05);

    if (!this.inputBlocked) {
      if (this.keys.has('ArrowLeft')) this.yaw += clampedDt * 2.1;
      if (this.keys.has('ArrowRight')) this.yaw -= clampedDt * 2.1;
      if (this.keys.has('ArrowUp')) this.pitch = Math.min(0.72, this.pitch + clampedDt * 1.4);
      if (this.keys.has('ArrowDown')) this.pitch = Math.max(-1.18, this.pitch - clampedDt * 1.4);
    }

    this.fireCooldown = Math.max(0, this.fireCooldown - clampedDt);
    this.damageFlash = Math.max(0, this.damageFlash - clampedDt * 2.2);
    this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - clampedDt);

    if (this.reloadTimer > 0) {
      this.reloadTimer -= clampedDt;
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        const spec = WEAPON_SPECS[this.activeWeapon];
        const tier = Math.min(3, Math.max(1, this.weaponTiers[this.activeWeapon] ?? 1)) - 1;
        this.ammo[this.activeWeapon] = spec.baseMag + spec.tierMagBonus[tier];
      }
    }

    this.sawLauncherDisc.rotation.y += clampedDt * 14;
    this.updateFX(clampedDt, world, combat);

    if (this.winchZipActive) {
      this.winchZipTimer += clampedDt;
      const t = Math.min(1, this.winchZipTimer / WINCH_ZIP_DURATION);
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.position.lerpVectors(this.winchStart, this.winchEnd, ease);
      this.winchRingMat.opacity = Math.sin(t * Math.PI) * 0.9;
      this.winchRing.scale.setScalar(0.85 + Math.sin(t * Math.PI * 3) * 0.16);
      this.winchRing.position.y = 0.9 + Math.sin(t * Math.PI) * 0.35;

      if (t >= 1) {
        this.winchZipActive = false;
        this.floor = this.winchTargetFloor;
        this.winchRingMat.opacity = 0;
      }
    } else {
      this.updateLocomotion(clampedDt, world);
    }

    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;
    this.updateCharacterAnimation(clampedDt);
    this.updateCamera(clampedDt, world);
    this.updateLaserDesignator(world, combat);

    // NOTE: GameEngine.loop is the SOLE consumer of consumeTriggerJustPressed() and isLeftMouseDown()
    // so Left-Clicking in Engineer Mode (slots 4, 5, 6) reliably places kits every single time!
  }

  private updateLocomotion(dt: number, world: IWorldManager): void {
    const moveFwd = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const moveSide = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);

    this.tmpForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    const moveDir = this.tmpVecA.set(0, 0, 0);
    if (!this.inputBlocked) {
      moveDir.addScaledVector(this.tmpForward, moveFwd);
      moveDir.addScaledVector(this.tmpRight, moveSide);
    }
    if (moveDir.lengthSq() > 0.0001) moveDir.normalize();

    const sprinting = this.isSprinting() && moveFwd >= 0 && !this.isADS();
    const targetSpeed = sprinting ? SPRINT_SPEED : this.isADS() ? WALK_SPEED * 0.65 : WALK_SPEED;

    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, moveDir.x * targetSpeed, 1 - Math.exp(-14 * dt));
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, moveDir.z * targetSpeed, 1 - Math.exp(-14 * dt));

    if (!this.inputBlocked && this.keys.has('Space') && this.grounded) {
      this.velocity.y = JUMP_VELOCITY;
      this.grounded = false;
    }

    this.velocity.y -= GRAVITY * dt;

    const prevPos = this.tmpVecB.copy(this.position);
    const nextPos = this.tmpVecC.copy(this.position).addScaledVector(this.velocity, dt);

    const resolved = world.resolvePlayerMovement(prevPos, nextPos, PLAYER_RADIUS);
    this.position.copy(resolved.position);
    this.floor = resolved.floor;

    if (this.position.y >= resolved.position.y - 0.02 && this.velocity.y <= 0) {
      if (Math.abs(resolved.position.y - nextPos.y) > 0.002 && nextPos.y < resolved.position.y) {
        this.grounded = true;
        this.velocity.y = 0;
      } else if (this.grounded && Math.abs(resolved.position.y - prevPos.y) < 0.75) {
        this.velocity.y = 0;
      } else {
        this.grounded = false;
      }
    }
  }

  private updateCharacterAnimation(dt: number): void {
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (horizSpeed > 0.25 && this.grounded && !this.winchZipActive) {
      this.walkPhase += dt * (horizSpeed * 1.45);
    } else {
      this.walkPhase += dt * 1.2;
    }

    const strideAmp = this.grounded && horizSpeed > 0.3 ? Math.min(0.68, horizSpeed * 0.08) : 0.04;
    this.leftLeg.rotation.x = Math.sin(this.walkPhase) * strideAmp;
    this.rightLeg.rotation.x = -Math.sin(this.walkPhase) * strideAmp;

    const bob =
      this.grounded && horizSpeed > 0.3
        ? Math.abs(Math.sin(this.walkPhase)) * 0.05
        : Math.sin(this.walkPhase) * 0.014;
    this.bodyPivot.position.y = bob;
    this.bodyPivot.rotation.x = this.isSprinting() && horizSpeed > 2 ? -0.1 : 0;

    this.armRecoilOffset = THREE.MathUtils.lerp(this.armRecoilOffset, 0, 1 - Math.exp(-16 * dt));
    const aimPitch = this.isEngineerMode() ? -0.25 : this.pitch * 0.65;
    this.rightArm.rotation.x = aimPitch + this.armRecoilOffset * 1.6;
    this.leftArm.rotation.x = aimPitch * 0.8 + Math.sin(this.walkPhase) * strideAmp * 0.15;
    this.headGroup.rotation.x = THREE.MathUtils.clamp(this.pitch * 0.45, -0.5, 0.4);

    if (this.hurtFlashTimer > 0) {
      this.hurtFlashTimer -= dt;
      this.bodyPivot.rotation.z = Math.sin(this.hurtFlashTimer * 40) * 0.08;
    } else {
      this.bodyPivot.rotation.z = 0;
    }
  }

  private updateCamera(dt: number, world: IWorldManager): void {
    this.recoilPitchOffset = THREE.MathUtils.lerp(this.recoilPitchOffset, 0, 1 - Math.exp(-11 * dt));
    this.recoilYawOffset = THREE.MathUtils.lerp(this.recoilYawOffset, 0, 1 - Math.exp(-11 * dt));
    this.cameraShake = Math.max(0, this.cameraShake - dt * 1.25);

    const effectiveYaw = this.yaw + this.recoilYawOffset;
    const effectivePitch = THREE.MathUtils.clamp(this.pitch + this.recoilPitchOffset, -1.2, 0.75);

    const engMode = this.isEngineerMode();
    const adsMode = this.isADS();

    const targetDist = engMode ? 4.85 : adsMode ? 2.45 : 4.25;
    const targetHeight = engMode ? 2.35 : adsMode ? 1.82 : 2.02;
    const targetShoulder = engMode ? 0.92 : adsMode ? 0.62 : 0.74;
    const targetFov = engMode ? 66 : adsMode ? 46 : 62;

    this.camFov = THREE.MathUtils.lerp(this.camFov, targetFov, 1 - Math.exp(-10 * dt));
    if (Math.abs(this.camera.fov - this.camFov) > 0.05) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }

    const pivot = this.tmpVecD.set(
      this.position.x + Math.cos(effectiveYaw) * targetShoulder,
      this.position.y + targetHeight,
      this.position.z - Math.sin(effectiveYaw) * targetShoulder
    );

    const lookDir = new THREE.Vector3(
      -Math.sin(effectiveYaw) * Math.cos(effectivePitch),
      Math.sin(effectivePitch),
      -Math.cos(effectiveYaw) * Math.cos(effectivePitch)
    ).normalize();

    const backDir = lookDir.clone().negate();
    let finalDist = targetDist;

    this.raycaster.set(pivot, backDir);
    this.raycaster.far = targetDist;
    const hits = this.raycaster.intersectObjects(world.getRaycastTargets(), true);
    if (hits.length > 0) {
      finalDist = Math.max(0.75, hits[0].distance - 0.35);
    }

    const desiredCamPos = pivot.clone().addScaledVector(backDir, finalDist);
    const floorClearance = this.position.y + 0.55;
    if (desiredCamPos.y < floorClearance && effectivePitch >= 0) {
      desiredCamPos.y = floorClearance;
    }

    // Clamp indoor camera strictly below overhead floor slabs (exterior & roof stay uncapped)
    const isIndoors = Math.abs(this.position.x) <= 10.2 && Math.abs(this.position.z) <= 10.2;
    const camInBuilding = Math.abs(desiredCamPos.x) <= 10.2 && Math.abs(desiredCamPos.z) <= 10.2;
    const ceilingCap =
      (isIndoors || camInBuilding) && this.floor === 0
        ? 3.62
        : (isIndoors || camInBuilding) && this.floor === 1
          ? 7.82
          : Infinity;
    if (desiredCamPos.y > ceilingCap) {
      desiredCamPos.y = ceilingCap;
    }

    const desiredLook = pivot.clone().addScaledVector(lookDir, 18);

    const smooth = 1 - Math.exp(-16 * dt);
    this.camCurrentPos.lerp(desiredCamPos, smooth);
    this.camCurrentLook.lerp(desiredLook, smooth);

    if (
      this.camCurrentPos.y > ceilingCap &&
      Math.abs(this.camCurrentPos.x) <= 10.2 &&
      Math.abs(this.camCurrentPos.z) <= 10.2
    ) {
      this.camCurrentPos.y = ceilingCap;
    }

    const shakeAmt = this.cameraShake * 0.18;
    const sx = (Math.random() - 0.5) * shakeAmt;
    const sy = Math.random() * 0.5 * shakeAmt - 0.25 * shakeAmt;

    const finalY = Math.min(ceilingCap, this.camCurrentPos.y + sy);
    this.camera.position.set(this.camCurrentPos.x + sx, finalY, this.camCurrentPos.z);
    this.camera.lookAt(this.camCurrentLook);
  }

  private updateLaserDesignator(world: IWorldManager, combat: CombatTargetInterface): void {
    const active = this.isADS();
    this.laserInfo.active = active;
    if (!active) {
      this.laserBeam.visible = false;
      this.laserDot.visible = false;
      this.laserInfo.targetPos = null;
      this.laserInfo.zombieId = null;
      return;
    }

    const muzzleWorld = new THREE.Vector3();
    this.muzzleAnchor.getWorldPosition(muzzleWorld);

    const camOrigin = this.camera.position.clone();
    const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();

    let hitPoint = camOrigin.clone().addScaledVector(camDir, 60);
    let maxDist = 60;

    this.raycaster.set(camOrigin, camDir);
    this.raycaster.far = maxDist;
    const wallHits = this.raycaster.intersectObjects(world.getRaycastTargets(), true);
    if (wallHits.length > 0) {
      maxDist = wallHits[0].distance;
      hitPoint.copy(wallHits[0].point);
    }

    const zHit = combat.raycastZombies(camOrigin, camDir, maxDist);
    if (zHit) {
      hitPoint.copy(zHit.point);
      this.laserInfo.zombieId = zHit.id;
    } else {
      this.laserInfo.zombieId = null;
    }
    this.laserInfo.targetPos = hitPoint.clone();

    const beamLen = Math.max(0.2, muzzleWorld.distanceTo(hitPoint));
    this.laserBeam.visible = true;
    this.laserBeam.position.copy(muzzleWorld);
    this.laserBeam.lookAt(hitPoint);
    this.laserBeam.scale.set(1, 1, beamLen);

    this.laserDot.visible = true;
    this.laserDot.position.copy(hitPoint);
    this.laserDot.scale.setScalar(zHit ? 1.6 : 0.95);
  }

  private updateFX(dt: number, world: IWorldManager, combat: CombatTargetInterface): void {
    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer -= dt;
      if (this.muzzleFlashTimer <= 0) {
        this.muzzleLight.intensity = 0;
      }
    }

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.scene.remove(t.mesh);
        t.mat.dispose();
        this.tracers.splice(i, 1);
      } else {
        const k = t.life / t.maxLife;
        t.mat.opacity = k * 0.95;
        t.mesh.scale.x = Math.max(0.2, k * 1.1);
        t.mesh.scale.y = Math.max(0.2, k * 1.1);
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        this.scene.remove(sw.mesh);
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
      } else {
        const p = 1 - sw.life / sw.maxLife;
        sw.mesh.scale.setScalar(0.5 + p * sw.maxScale);
        sw.mat.opacity = (1 - p) * 0.85;
        sw.mesh.lookAt(this.camera.position);
      }
    }

    const envTargets = world.getRaycastTargets();
    for (let i = this.sawProjectiles.length - 1; i >= 0; i--) {
      const s = this.sawProjectiles[i];
      s.life -= dt;
      s.prevPosition.copy(s.position);
      s.position.addScaledVector(s.velocity, dt);
      s.mesh.position.copy(s.position);
      s.mesh.rotation.y += dt * 36;

      const hits = combat.damageZombiesAlongSegment(
        s.prevPosition,
        s.position,
        0.54,
        s.damage,
        s.knockback,
        s.piercedIds
      );
      for (const h of hits) {
        s.piercedIds.add(h.id);
        this.spawnSparks(h.position, 'orange', 7);
        this.spawnShockwave(h.position, 0xff9a38, h.killed ? 3.2 : 1.9, 0.24);
        this.sound.playSawTrapHit();
        this.recordHitMarker(h.killed, h.isHeadshot);
        if (this.hitCallback) {
          this.hitCallback(h.killed, h.isHeadshot);
        }
      }

      const stepDist = s.prevPosition.distanceTo(s.position);
      let hitWall = false;
      if (stepDist > 0.01) {
        const dir = s.position.clone().sub(s.prevPosition).normalize();
        this.raycaster.set(s.prevPosition, dir);
        this.raycaster.far = stepDist;
        const envHits = this.raycaster.intersectObjects(envTargets, true);
        if (envHits.length > 0) {
          this.spawnSparks(envHits[0].point, 'orange', 8);
          this.spawnShockwave(envHits[0].point, 0xffbe55, 1.5, 0.2);
          hitWall = true;
        }
      }

      if (s.life <= 0 || hitWall || s.piercedIds.size >= 4) {
        this.scene.remove(s.mesh);
        this.sawProjectiles.splice(i, 1);
      }
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.scene.remove(sp.mesh);
        this.sparks.splice(i, 1);
      } else {
        sp.vel.y -= 14 * dt;
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.mesh.scale.setScalar(Math.max(0.1, sp.life / sp.maxLife));
      }
    }
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    this.domElement.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    this.domElement.removeEventListener('contextmenu', this.onContextMenuBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    this.clearFX();
    this.scene.remove(this.mesh, this.laserBeam, this.laserDot);
    this.contactShadowTex.dispose();
    this.tracerGeo.dispose();
    this.shockGeo.dispose();
    this.sparkGeo.dispose();
    this.sparkOrangeMat.dispose();
    this.sparkYellowMat.dispose();
    this.sparkRedMat.dispose();
  }
}
