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
    spreadRad: 0.016,
    range: 75,
    knockback: 2.2,
    recoilPitch: 0.018,
    recoilYaw: 0.008,
    auto: true,
  },
  sawlauncher: {
    id: 'sawlauncher',
    name: 'Sawblade Launcher',
    fireInterval: 0.52,
    reloadTime: 1.8,
    baseDamage: 92,
    tierDamageMult: [1, 1.35, 1.8],
    baseMag: 6,
    tierMagBonus: [0, 2, 4],
    pellets: 1,
    spreadRad: 0.006,
    range: 68,
    knockback: 7.5,
    recoilPitch: 0.055,
    recoilYaw: 0.016,
    auto: true,
  },
  shotgun: {
    id: 'shotgun',
    name: '12G Drum Shotgun',
    fireInterval: 0.64,
    reloadTime: 1.95,
    baseDamage: 18,
    tierDamageMult: [1, 1.35, 1.75],
    baseMag: 8,
    tierMagBonus: [0, 2, 4],
    pellets: 7,
    spreadRad: 0.075,
    range: 34,
    knockback: 9.0,
    recoilPitch: 0.085,
    recoilYaw: 0.025,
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

interface TracerFX {
  line: THREE.Line;
  mat: THREE.LineBasicMaterial;
  life: number;
  maxLife: number;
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

export class PlayerController {
  readonly mesh: THREE.Group;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly materials: GameMaterialLibrary;
  private readonly sound: ISoundEngine;
  private readonly domElement: HTMLElement;

  // Articulated rig references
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

  // Laser designator
  private readonly laserBeam: THREE.Mesh;
  private readonly laserDot: THREE.Mesh;
  private readonly laserInfo: LaserTargetInfo = {
    active: false,
    targetPos: null,
    zombieId: null,
  };

  // FX pools
  private readonly tracers: TracerFX[] = [];
  private readonly sawProjectiles: SawProjectile[] = [];
  private readonly sparks: SparkParticle[] = [];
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
  private yaw = Math.PI; // Facing North (-Z) toward murder-hole/printer sightline
  private pitch = -0.18;
  private grounded = true;
  private walkPhase = 0;
  private hurtFlashTimer = 0;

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

    this.mesh = new THREE.Group();
    this.mesh.name = 'player-engineer';
    this.bodyPivot = new THREE.Group();
    this.mesh.add(this.bodyPivot);

    const rig = this.buildEngineerRig();
    this.headGroup = rig.headGroup;
    this.leftArm = rig.leftArm;
    this.rightArm = rig.rightArm;
    this.leftLeg = rig.leftLeg;
    this.rightLeg = rig.rightLeg;
    this.weaponMount = rig.weaponMount;
    this.batteryLedMat = rig.batteryLedMat;

    // Build all 3 weapon meshes + kit case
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
    this.muzzleAnchor.position.set(0, 0.06, -0.68);
    this.weaponMount.add(this.muzzleAnchor);

    this.muzzleLight = new THREE.PointLight(0xffb347, 0, 9, 2);
    this.muzzleAnchor.add(this.muzzleLight);

    // Cyan Laser Target Designator beam
    const laserGeo = new THREE.CylinderGeometry(0.014, 0.014, 1, 6, 1, true);
    laserGeo.translate(0, 0.5, 0);
    laserGeo.rotateX(Math.PI / 2);
    const laserMat = new THREE.MeshBasicMaterial({
      color: 0x38e4ff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.laserBeam = new THREE.Mesh(laserGeo, laserMat);
    this.laserBeam.visible = false;
    this.laserBeam.frustumCulled = false;
    this.scene.add(this.laserBeam);

    const dotGeo = new THREE.SphereGeometry(0.09, 10, 10);
    const dotMat = new THREE.MeshBasicMaterial({
      color: 0x6ff5ff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.laserDot = new THREE.Mesh(dotGeo, dotMat);
    this.laserDot.visible = false;
    this.scene.add(this.laserDot);

    // Winch energy halo during vertical zip
    const ringGeo = new THREE.TorusGeometry(0.75, 0.045, 8, 24);
    ringGeo.rotateX(Math.PI / 2);
    this.winchRingMat = new THREE.MeshBasicMaterial({
      color: 0xffc83d,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.winchRing = new THREE.Mesh(ringGeo, this.winchRingMat);
    this.winchRing.position.y = 1.0;
    this.mesh.add(this.winchRing);

    // Spark FX shared resources
    this.sparkGeo = new THREE.BoxGeometry(0.07, 0.07, 0.07);
    this.sparkOrangeMat = new THREE.MeshBasicMaterial({ color: 0xff7b29 });
    this.sparkYellowMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    this.sparkRedMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b });

    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;
    this.scene.add(this.mesh);

    // Bind events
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
      color: 0x262e38,
      roughness: 0.78,
      metalness: 0.16,
    });
    const pantsMat = new THREE.MeshStandardMaterial({
      color: 0x1e2329,
      roughness: 0.88,
      metalness: 0.08,
    });
    const bootMat = new THREE.MeshStandardMaterial({
      color: 0x121518,
      roughness: 0.75,
      metalness: 0.25,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xc99c7a,
      roughness: 0.72,
    });
    const visorMat = new THREE.MeshBasicMaterial({
      color: 0x38d4ff,
    });
    const spoolMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0x6b2804,
      emissiveIntensity: 0.35,
      roughness: 0.38,
      metalness: 0.1,
    });
    const batteryLedMat = new THREE.MeshBasicMaterial({
      color: 0x3ef0ff,
    });

    // Legs
    const leftLeg = new THREE.Group();
    leftLeg.position.set(-0.15, 0.88, 0);
    const leftThigh = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.72, 0.22), pantsMat);
    leftThigh.position.y = -0.36;
    leftThigh.castShadow = true;
    const leftBoot = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.2, 0.3), bootMat);
    leftBoot.position.set(0, -0.78, -0.04);
    leftBoot.castShadow = true;
    leftLeg.add(leftThigh, leftBoot);
    this.bodyPivot.add(leftLeg);

    const rightLeg = new THREE.Group();
    rightLeg.position.set(0.15, 0.88, 0);
    const rightThigh = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.72, 0.22), pantsMat);
    rightThigh.position.y = -0.36;
    rightThigh.castShadow = true;
    const rightBoot = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.2, 0.3), bootMat);
    rightBoot.position.set(0, -0.78, -0.04);
    rightBoot.castShadow = true;
    rightLeg.add(rightThigh, rightBoot);
    this.bodyPivot.add(rightLeg);

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.64, 0.32), jacketMat);
    torso.position.set(0, 1.2, 0);
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.bodyPivot.add(torso);

    // Hazard-orange tactical shoulder pads & chest harness
    const padGeo = new THREE.BoxGeometry(0.18, 0.14, 0.34);
    const leftPad = new THREE.Mesh(padGeo, this.materials.hazardOrange);
    leftPad.position.set(-0.33, 1.46, 0);
    leftPad.castShadow = true;
    const rightPad = new THREE.Mesh(padGeo, this.materials.hazardOrange);
    rightPad.position.set(0.33, 1.46, 0);
    rightPad.castShadow = true;
    this.bodyPivot.add(leftPad, rightPad);

    const belt = new THREE.Mesh(
      new THREE.BoxGeometry(0.59, 0.11, 0.36),
      this.materials.darkPolymer
    );
    belt.position.set(0, 0.91, 0);
    this.bodyPivot.add(belt);

    const harness = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.36, 0.34),
      this.materials.darkPolymer
    );
    harness.position.set(0, 1.23, 0);
    this.bodyPivot.add(harness);

    // Small orange belt pouches
    for (const sx of [-0.26, 0.26]) {
      const pouch = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.14, 0.16),
        this.materials.hazardOrange
      );
      pouch.position.set(sx, 0.91, -0.14);
      this.bodyPivot.add(pouch);
    }

    // SIGNATURE BACKPACK: Twin Hazard-Orange 3D-Printer Filament Spools + Cyan Battery Strip
    const backpack = new THREE.Group();
    backpack.position.set(0, 1.24, 0.26);
    const packChassis = new THREE.Mesh(
      new THREE.BoxGeometry(0.48, 0.56, 0.22),
      this.materials.darkPolymer
    );
    packChassis.castShadow = true;
    backpack.add(packChassis);

    const spoolFlangeGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.03, 16);
    spoolFlangeGeo.rotateX(Math.PI / 2);
    const spoolCoreGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.11, 16);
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
        new THREE.CylinderGeometry(0.05, 0.05, 0.16, 12).rotateX(Math.PI / 2),
        this.materials.scrapMetal
      );
      spoolGroup.add(backFlange, frontFlange, filamentRing, hub);
      backpack.add(spoolGroup);
    }

    // Glowing Cyan Battery LED strip down the center of the pack
    const ledHousing = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.42, 0.04),
      this.materials.concrete
    );
    ledHousing.position.set(0, -0.04, 0.13);
    const ledStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.045, 0.36, 0.03),
      batteryLedMat
    );
    ledStrip.position.set(0, -0.04, 0.15);
    backpack.add(ledHousing, ledStrip);

    // Mini coiled orange feed tube arcing over right shoulder
    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.32, 8),
      spoolMat
    );
    tube.position.set(0.24, 0.28, -0.06);
    tube.rotation.x = 0.55;
    backpack.add(tube);

    this.bodyPivot.add(backpack);

    // Head & Tactical Helmet with Cyan Visor Light
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.56, 0);
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.28, 0.29), skinMat);
    face.position.y = 0.16;
    face.castShadow = true;

    const helmet = new THREE.Mesh(
      new THREE.BoxGeometry(0.35, 0.22, 0.36),
      this.materials.darkPolymer
    );
    helmet.position.set(0, 0.25, 0.01);
    helmet.castShadow = true;

    const helmetStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.04, 0.37),
      this.materials.hazardOrange
    );
    helmetStripe.position.set(0, 0.36, 0.01);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.065, 0.05), visorMat);
    visor.position.set(0, 0.19, -0.155);

    const headlamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.06, 0.06),
      new THREE.MeshBasicMaterial({ color: 0xeefbff })
    );
    headlamp.position.set(0, 0.3, -0.19);

    headGroup.add(face, helmet, helmetStripe, visor, headlamp);
    this.bodyPivot.add(headGroup);

    // Arms
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.37, 1.44, 0);
    const lSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.54, 0.17), jacketMat);
    lSleeve.position.set(0, -0.22, -0.12);
    lSleeve.rotation.x = Math.PI * 0.34;
    lSleeve.castShadow = true;
    const lGlove = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.15), this.materials.hazardOrange);
    lGlove.position.set(0, -0.32, -0.38);
    leftArm.add(lSleeve, lGlove);
    this.bodyPivot.add(leftArm);

    const rightArm = new THREE.Group();
    rightArm.position.set(0.37, 1.44, 0);
    const rSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.54, 0.17), jacketMat);
    rSleeve.position.set(0, -0.2, -0.18);
    rSleeve.rotation.x = Math.PI * 0.42;
    rSleeve.castShadow = true;
    const rGlove = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.15), this.materials.hazardOrange);
    rGlove.position.set(0, -0.24, -0.44);
    rightArm.add(rSleeve, rGlove);

    // Weapon mount attached to right arm
    const weaponMount = new THREE.Group();
    weaponMount.position.set(0.02, -0.2, -0.52);
    rightArm.add(weaponMount);
    this.bodyPivot.add(rightArm);

    return { headGroup, leftArm, rightArm, leftLeg, rightLeg, weaponMount, batteryLedMat };
  }

  private buildBullpupMesh(): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, 0.66), this.materials.darkPolymer);
    body.castShadow = true;
    const orangeAccent = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.06, 0.34),
      this.materials.hazardOrange
    );
    orangeAccent.position.set(0, 0.04, 0.02);
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.36, 10).rotateX(Math.PI / 2),
      this.materials.scrapMetal
    );
    barrel.position.set(0, 0.03, -0.42);
    const suppressor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.16, 10).rotateX(Math.PI / 2),
      this.materials.darkPolymer
    );
    suppressor.position.set(0, 0.03, -0.54);
    const optic = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.06, 0.12),
      this.materials.darkPolymer
    );
    optic.position.set(0, 0.11, -0.05);
    const lens = new THREE.Mesh(
      new THREE.BoxGeometry(0.045, 0.04, 0.015),
      new THREE.MeshBasicMaterial({ color: 0x38d4ff })
    );
    lens.position.set(0, 0.11, -0.11);
    const mag = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, 0.2, 0.1),
      this.materials.hazardOrange
    );
    mag.position.set(0, -0.12, 0.18);
    g.add(body, orangeAccent, barrel, suppressor, optic, lens, mag);
    return g;
  }

  private buildSawLauncherMesh(): { group: THREE.Group; disc: THREE.Mesh } {
    const g = new THREE.Group();
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.72), this.materials.darkPolymer);
    chassis.castShadow = true;
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xd97736,
      metalness: 0.78,
      roughness: 0.32,
    });
    for (const sx of [-0.09, 0.09]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.05, 0.56), this.materials.scrapMetal);
      rail.position.set(sx, 0.02, -0.28);
      const coil = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.04, 0.16, 10).rotateX(Math.PI / 2),
        copperMat
      );
      coil.position.set(sx, 0.05, -0.12);
      g.add(rail, coil);
    }
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.022, 16),
      this.materials.hazardOrange
    );
    disc.position.set(0, 0.02, -0.44);
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.03, 10),
      this.materials.scrapMetal
    );
    disc.add(hub);
    g.add(chassis, disc);
    return { group: g, disc };
  }

  private buildShotgunMesh(): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.17, 0.62), this.materials.darkPolymer);
    body.castShadow = true;
    const shroud = new THREE.Mesh(
      new THREE.CylinderGeometry(0.048, 0.048, 0.42, 10).rotateX(Math.PI / 2),
      this.materials.scrapMetal
    );
    shroud.position.set(0, 0.04, -0.38);
    const drum = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.13, 14).rotateX(Math.PI / 2),
      this.materials.hazardOrange
    );
    drum.position.set(0, -0.11, -0.05);
    const pump = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.09, 0.2),
      this.materials.hazardOrange
    );
    pump.position.set(0, -0.04, -0.32);
    g.add(body, shroud, drum, pump);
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
      new THREE.BoxGeometry(0.28, 0.04, 0.03),
      new THREE.MeshBasicMaterial({ color: 0x38d4ff })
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
      this.triggerJustPressed = true;
      // Start drag-aim fallback when pointer lock isn't active
      if (!this.pointerLocked) {
        this.dragAimActive = true;
        // Attempt pointer lock gracefully (won't crash headless browsers)
        if (document.pointerLockElement !== this.domElement && this.domElement.requestPointerLock) {
          try {
            const p = this.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
            if (p && typeof p.catch === 'function') {
              p.catch(() => {});
            }
          } catch {
            // Silently fall back to drag-aim
          }
        }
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
      this.batteryLedMat.color.setHex(0x3ef0ff);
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
    // Land safely next to the winch cable (clear of murder-hole edge)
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
    // Snap camera immediately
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
      this.scene.remove(t.line);
      t.line.geometry.dispose();
      t.mat.dispose();
    }
    this.tracers.length = 0;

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

    // Muzzle flash & recoil
    this.muzzleFlashTimer = 0.055;
    this.muzzleLight.intensity = this.activeWeapon === 'shotgun' ? 8.5 : 4.5;
    this.recoilPitchOffset += spec.recoilPitch;
    this.recoilYawOffset += (Math.random() - 0.5) * spec.recoilYaw;
    this.armRecoilOffset = this.activeWeapon === 'shotgun' ? 0.16 : 0.09;
    this.cameraShake = Math.max(
      this.cameraShake,
      this.activeWeapon === 'shotgun' ? 0.14 : this.activeWeapon === 'sawlauncher' ? 0.1 : 0.04
    );

    const muzzleWorld = new THREE.Vector3();
    this.muzzleAnchor.getWorldPosition(muzzleWorld);

    // Center camera ray determines exact crosshair aim point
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
          this.spawnSparks(zombieHit.point, zombieHit.isHeadshot ? 'yellow' : 'red', 5);
          if (res && this.hitCallback) {
            this.hitCallback(res.killed, zombieHit.isHeadshot);
          }
        } else if (wallHit.length > 0) {
          this.spawnSparks(endPoint, 'yellow', 3);
        }

        const tracerColor = this.activeWeapon === 'shotgun' ? 0xffb347 : 0xffe49e;
        this.spawnTracer(muzzleWorld, endPoint, tracerColor, 0.08);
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
      new THREE.CylinderGeometry(0.28, 0.28, 0.03, 18),
      this.materials.hazardOrange
    );
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.26, 0.028, 6, 18).rotateX(Math.PI / 2),
      this.materials.scrapMetal
    );
    const glow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.05, 10),
      new THREE.MeshBasicMaterial({ color: 0xffd166 })
    );
    group.add(blade, rim, glow);
    group.position.copy(origin);
    this.scene.add(group);

    this.sawProjectiles.push({
      mesh: group,
      position: origin.clone(),
      prevPosition: origin.clone(),
      velocity: dir.clone().multiplyScalar(32),
      damage,
      knockback,
      life: 2.2,
      piercedIds: new Set<string>(),
    });
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color: number, duration: number): void {
    const geo = new THREE.BufferGeometry().setFromPoints([from.clone(), to.clone()]);
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    this.scene.add(line);
    this.tracers.push({ line, mat, life: duration, maxLife: duration });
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
          (Math.random() - 0.5) * 7,
          1.5 + Math.random() * 4.5,
          (Math.random() - 0.5) * 7
        ),
        life: 0.18 + Math.random() * 0.18,
        maxLife: 0.36,
      });
    }
  }

  update(dt: number, world: IWorldManager, combat: CombatTargetInterface): void {
    const clampedDt = Math.min(dt, 0.05);

    // Optional keyboard look helpers (gentle fallback for trackpad/no-mouse users)
    if (!this.inputBlocked) {
      if (this.keys.has('ArrowLeft')) this.yaw += clampedDt * 2.1;
      if (this.keys.has('ArrowRight')) this.yaw -= clampedDt * 2.1;
      if (this.keys.has('ArrowUp')) this.pitch = Math.min(0.72, this.pitch + clampedDt * 1.4);
      if (this.keys.has('ArrowDown')) this.pitch = Math.max(-1.18, this.pitch - clampedDt * 1.4);
    }

    // Cooldowns & reload
    this.fireCooldown = Math.max(0, this.fireCooldown - clampedDt);
    if (this.reloadTimer > 0) {
      this.reloadTimer -= clampedDt;
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        const spec = WEAPON_SPECS[this.activeWeapon];
        const tier = Math.min(3, Math.max(1, this.weaponTiers[this.activeWeapon] ?? 1)) - 1;
        this.ammo[this.activeWeapon] = spec.baseMag + spec.tierMagBonus[tier];
      }
    }

    // Update FX
    this.sawLauncherDisc.rotation.y += clampedDt * 12;
    this.updateFX(clampedDt, world, combat);

    // Handle winch vertical zip override
    if (this.winchZipActive) {
      this.winchZipTimer += clampedDt;
      const t = Math.min(1, this.winchZipTimer / WINCH_ZIP_DURATION);
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.position.lerpVectors(this.winchStart, this.winchEnd, ease);
      this.winchRingMat.opacity = Math.sin(t * Math.PI) * 0.85;
      this.winchRing.scale.setScalar(0.85 + Math.sin(t * Math.PI * 3) * 0.15);
      this.winchRing.position.y = 0.9 + Math.sin(t * Math.PI) * 0.35;

      if (t >= 1) {
        this.winchZipActive = false;
        this.floor = this.winchTargetFloor;
        this.winchRingMat.opacity = 0;
      }
    } else {
      this.updateLocomotion(clampedDt, world);
    }

    // Update articulated character visuals
    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;
    this.updateCharacterAnimation(clampedDt);

    // Update over-the-shoulder camera (with Engineer Rig mode & wall pullback)
    this.updateCamera(clampedDt, world);

    // Update cyan laser target designator
    this.updateLaserDesignator(world, combat);

    // Auto-fire if holding trigger
    if (this.mouseLeftDown && !this.isEngineerMode() && !this.inputBlocked) {
      this.tryFire(world, combat, !this.triggerJustPressed);
    }
    this.triggerJustPressed = false;
  }

  private updateLocomotion(dt: number, world: IWorldManager): void {
    const moveFwd =
      (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const moveSide =
      (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);

    // Camera-relative horizontal basis derived from player yaw
    this.tmpForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    const moveDir = this.tmpVecA.set(0, 0, 0);
    if (!this.inputBlocked) {
      moveDir.addScaledVector(this.tmpForward, moveFwd);
      moveDir.addScaledVector(this.tmpRight, moveSide);
    }
    if (moveDir.lengthSq() > 0.0001) {
      moveDir.normalize();
    }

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
      // Check if we hit floor/stair surface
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

    // Gentle torso lean & breathing bob
    const bob = this.grounded && horizSpeed > 0.3 ? Math.abs(Math.sin(this.walkPhase)) * 0.05 : Math.sin(this.walkPhase) * 0.014;
    this.bodyPivot.position.y = bob;
    this.bodyPivot.rotation.x = this.isSprinting() && horizSpeed > 2 ? -0.1 : 0;

    // Aim arms follow pitch softly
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

    // Camera framing preset: Combat vs ADS vs Engineer Rig Mode (~28% wider & higher)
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

    // Wall collision pullback raycast so camera stays crisp indoors
    this.raycaster.set(pivot, backDir);
    this.raycaster.far = targetDist;
    const hits = this.raycaster.intersectObjects(world.getRaycastTargets(), true);
    if (hits.length > 0) {
      finalDist = Math.max(0.75, hits[0].distance - 0.35);
    }

    const desiredCamPos = pivot.clone().addScaledVector(backDir, finalDist);
    // Keep camera above floor slightly unless looking up from stairs
    const floorClearance = this.position.y + 0.55;
    if (desiredCamPos.y < floorClearance && effectivePitch >= 0) {
      desiredCamPos.y = floorClearance;
    }

    // Clamp indoor camera strictly below overhead floor slabs (exterior & roof stay uncapped)
    const isIndoors =
      Math.abs(this.position.x) <= 10.2 && Math.abs(this.position.z) <= 10.2;
    const camInBuilding =
      Math.abs(desiredCamPos.x) <= 10.2 && Math.abs(desiredCamPos.z) <= 10.2;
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

    // Enforce ceiling clearance on final lerped Y as well when indoors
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
    const dotPulse = zHit ? 1.55 : 0.9;
    this.laserDot.scale.setScalar(dotPulse);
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
        this.scene.remove(t.line);
        t.line.geometry.dispose();
        t.mat.dispose();
        this.tracers.splice(i, 1);
      } else {
        t.mat.opacity = (t.life / t.maxLife) * 0.9;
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

      // Pierce zombies along segment
      const hits = combat.damageZombiesAlongSegment(
        s.prevPosition,
        s.position,
        0.52,
        s.damage,
        s.knockback,
        s.piercedIds
      );
      for (const h of hits) {
        s.piercedIds.add(h.id);
        this.spawnSparks(h.position, 'orange', 6);
        this.sound.playSawTrapHit();
        if (this.hitCallback) {
          this.hitCallback(h.killed, h.isHeadshot);
        }
      }

      // Check world impact or pierce limit
      const stepDist = s.prevPosition.distanceTo(s.position);
      let hitWall = false;
      if (stepDist > 0.01) {
        const dir = s.position.clone().sub(s.prevPosition).normalize();
        this.raycaster.set(s.prevPosition, dir);
        this.raycaster.far = stepDist;
        const envHits = this.raycaster.intersectObjects(envTargets, true);
        if (envHits.length > 0) {
          this.spawnSparks(envHits[0].point, 'orange', 7);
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
        const sc = Math.max(0.1, sp.life / sp.maxLife);
        sp.mesh.scale.setScalar(sc);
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
    this.sparkGeo.dispose();
    this.sparkOrangeMat.dispose();
    this.sparkYellowMat.dispose();
    this.sparkRedMat.dispose();
  }
}
