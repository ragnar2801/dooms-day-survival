import * as THREE from 'three';
import {
  DefenseSocket,
  GameMaterialLibrary,
  ISoundEngine,
  IWorldManager,
  KitId,
  SocketType,
  XRayMarker,
} from '../types';

export interface DefenseZombieRef {
  id: string;
  position: THREE.Vector3;
  floor: number;
  hp: number;
  isAlive: boolean;
}

export interface DefenseCombatBridge {
  getAliveZombies(): DefenseZombieRef[];
  damageZombie(
    id: string,
    damage: number,
    knockbackDir: THREE.Vector3,
    knockbackForce: number
  ): { killed: boolean; position: THREE.Vector3 } | null;
  slowZombie(id: string, duration: number): void;
}

interface PlacedDefenseBase {
  id: string;
  socket: DefenseSocket;
  kind: KitId;
  mesh: THREE.Group;
  hp: number;
  maxHp: number;
  lastHitTime: number;
}

interface BarricadeInstance extends PlacedDefenseBase {
  kind: 'barricade';
  hpBarMat: THREE.MeshBasicMaterial;
  hpBarFill: THREE.Mesh;
  intactGroup: THREE.Group;
  brokenGroup: THREE.Group;
  breachAlarmPlayed: boolean;
}

interface SawTrapInstance extends PlacedDefenseBase {
  kind: 'sawtrap';
  bladePivot: THREE.Group;
  gearRing: THREE.Mesh;
  hitCooldowns: Map<string, number>;
  sparkTimer: number;
}

interface TurretInstance extends PlacedDefenseBase {
  kind: 'turret';
  headYawPivot: THREE.Group;
  barrelPitchPivot: THREE.Group;
  muzzleAnchor: THREE.Object3D;
  muzzleLight: THREE.PointLight;
  coneMesh: THREE.Mesh;
  sensorMat: THREE.MeshBasicMaterial;
  cableMesh: THREE.Mesh | null;
  yaw: number;
  pitch: number;
  ammo: number;
  maxAmmo: number;
  reloading: boolean;
  reloadTimer: number;
  fireCooldown: number;
  muzzleFlashTimer: number;
  range: number;
  halfConeAngleRad: number;
  lastTargetsInCone: number;
  damagePerShot: number;
}

type PlacedDefense = BarricadeInstance | SawTrapInstance | TurretInstance;

interface TracerFX {
  line: THREE.Line;
  mat: THREE.LineBasicMaterial;
  life: number;
  maxLife: number;
}

interface SparkFX {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

const KIT_TO_SOCKET: Record<KitId, SocketType> = {
  barricade: 'barricade',
  sawtrap: 'trap',
  turret: 'turret',
};

const BARRICADE_MAX_HP = 260;
const TURRET_MAX_AMMO = 45;
const TURRET_RELOAD_TIME = 3.2;
const TURRET_FIRE_INTERVAL = 0.2;
const TURRET_RANGE = 27;
const TURRET_HALF_CONE_RAD = 0.68; // ~78° total horizontal arc

export class DefenseManager {
  private readonly scene: THREE.Scene;
  private readonly materials: GameMaterialLibrary;
  private readonly sound: ISoundEngine;
  private readonly worldGroup = new THREE.Group();

  private readonly defenses = new Map<string, PlacedDefense>(); // keyed by socket.id
  private readonly previews: Record<KitId, THREE.Group>;
  private activePreviewSocket: DefenseSocket | null = null;
  private activePreviewKit: KitId | null = null;
  private elapsedTime = 0;

  // FX
  private readonly tracers: TracerFX[] = [];
  private readonly sparks: SparkFX[] = [];
  private readonly sparkGeo: THREE.BoxGeometry;
  private readonly sparkOrangeMat: THREE.MeshBasicMaterial;
  private readonly sparkYellowMat: THREE.MeshBasicMaterial;
  private readonly previewOrangeMat: THREE.MeshBasicMaterial;
  private readonly previewAmberMat: THREE.MeshBasicMaterial;
  private readonly turretConeMat: THREE.MeshBasicMaterial;
  private readonly raycaster = new THREE.Raycaster();

  constructor(
    scene: THREE.Scene,
    materials: GameMaterialLibrary,
    sound: ISoundEngine
  ) {
    this.scene = scene;
    this.materials = materials;
    this.sound = sound;
    this.worldGroup.name = 'defenses-root';
    this.scene.add(this.worldGroup);

    this.sparkGeo = new THREE.BoxGeometry(0.065, 0.065, 0.065);
    this.sparkOrangeMat = new THREE.MeshBasicMaterial({ color: 0xff7b29 });
    this.sparkYellowMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    this.previewOrangeMat = new THREE.MeshBasicMaterial({
      color: 0xff8c2b,
      transparent: true,
      opacity: 0.42,
      wireframe: false,
      depthWrite: false,
    });
    this.previewAmberMat = new THREE.MeshBasicMaterial({
      color: 0xffbe3b,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.turretConeMat = new THREE.MeshBasicMaterial({
      color: 0x38d4ff,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.previews = {
      barricade: this.buildBarricadePreview(),
      sawtrap: this.buildSawTrapPreview(),
      turret: this.buildTurretPreview(),
    };
    Object.values(this.previews).forEach((p) => {
      p.visible = false;
      this.worldGroup.add(p);
    });
  }

  // ---------- PREVIEW MESHES ----------

  private buildBarricadePreview(): THREE.Group {
    const g = new THREE.Group();
    const mat = this.materials.hologramGreen;
    // Outer frame
    const panel = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.95, 0.18), mat);
    panel.position.y = 0.98;
    // Iconic glowing green X-frame struts
    const diagGeo = new THREE.BoxGeometry(2.85, 0.14, 0.24);
    const diagA = new THREE.Mesh(diagGeo, mat);
    diagA.position.y = 0.98;
    diagA.rotation.z = 0.66;
    const diagB = new THREE.Mesh(diagGeo, mat);
    diagB.position.y = 0.98;
    diagB.rotation.z = -0.66;
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.12, 0.26), mat);
    topBar.position.y = 1.95;
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.14, 0.26), mat);
    botBar.position.y = 0.08;
    g.add(panel, diagA, diagB, topBar, botBar);
    return g;
  }

  private buildSawTrapPreview(): THREE.Group {
    const g = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.45, 1.45, 0.12, 24),
      this.previewOrangeMat
    );
    disc.position.y = 0.08;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.5, 0.06, 8, 28).rotateX(Math.PI / 2),
      this.materials.hologramGreen
    );
    ring.position.y = 0.12;
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.32, 0.26, 12),
      this.materials.hologramGreen
    );
    hub.position.y = 0.14;
    g.add(disc, ring, hub);
    return g;
  }

  private buildTurretPreview(): THREE.Group {
    const g = new THREE.Group();
    // Turret silhouette
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.36, 0.68), this.materials.hologramCyan);
    body.position.y = 0.52;
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.72, 8).rotateX(Math.PI / 2),
      this.materials.hologramCyan
    );
    barrel.position.set(0, 0.52, -0.52);
    for (const sx of [-0.36, 0.36]) {
      for (const sz of [-0.28, 0.28]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.48, 0.09), this.materials.hologramGreen);
        leg.position.set(sx, 0.24, sz);
        leg.rotation.z = sx > 0 ? 0.35 : -0.35;
        g.add(leg);
      }
    }
    // Translucent cyan-and-amber firing-cone frustum pointing forward (-Z) & slightly down
    const cone = this.buildFiringConeMesh(14, TURRET_HALF_CONE_RAD, 0.28);
    cone.position.set(0, 0.5, -0.2);
    cone.rotation.x = -0.26;
    g.add(body, barrel, cone);
    return g;
  }

  private buildFiringConeMesh(length: number, halfAngleRad: number, opacityScale = 1): THREE.Group {
    const coneGroup = new THREE.Group();
    const radius = Math.tan(halfAngleRad) * length;
    const cyanGeo = new THREE.ConeGeometry(radius, length, 24, 1, true);
    cyanGeo.translate(0, -length * 0.5, 0);
    cyanGeo.rotateX(Math.PI / 2);

    const cyanMat = new THREE.MeshBasicMaterial({
      color: 0x38d4ff,
      transparent: true,
      opacity: 0.14 * opacityScale,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(cyanGeo, cyanMat);

    // Amber inner danger core
    const amberGeo = new THREE.ConeGeometry(radius * 0.55, length * 0.88, 16, 1, true);
    amberGeo.translate(0, -length * 0.44, 0);
    amberGeo.rotateX(Math.PI / 2);
    const amberMat = new THREE.MeshBasicMaterial({
      color: 0xffb338,
      transparent: true,
      opacity: 0.11 * opacityScale,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(amberGeo, amberMat);
    coneGroup.add(inner, core);
    return coneGroup;
  }

  // ---------- DEPLOYED MESHES ----------

  private buildBarricadeInstance(socket: DefenseSocket, id: string): BarricadeInstance {
    const root = new THREE.Group();
    root.position.copy(socket.position);
    root.rotation.y = socket.rotationY;

    const intactGroup = new THREE.Group();
    // Bottom corrugated steel blast plate
    const lowerPlate = new THREE.Mesh(
      new THREE.BoxGeometry(2.36, 1.05, 0.2),
      this.materials.scrapMetal
    );
    lowerPlate.position.set(0, 0.525, 0);
    lowerPlate.castShadow = true;
    lowerPlate.receiveShadow = true;

    // Upper steel plate leaving a crisp horizontal firing slit at y in [1.05, 1.38]
    const upperPlate = new THREE.Mesh(
      new THREE.BoxGeometry(2.36, 0.62, 0.18),
      this.materials.scrapMetal
    );
    upperPlate.position.set(0, 1.68, 0);
    upperPlate.castShadow = true;

    // Heavy hazard-orange X-frame clamp struts
    const diagGeo = new THREE.BoxGeometry(2.8, 0.13, 0.28);
    const d1 = new THREE.Mesh(diagGeo, this.materials.hazardOrange);
    d1.position.set(0, 0.98, 0.02);
    d1.rotation.z = 0.66;
    d1.castShadow = true;
    const d2 = new THREE.Mesh(diagGeo, this.materials.hazardOrange);
    d2.position.set(0, 0.98, -0.02);
    d2.rotation.z = -0.66;
    d2.castShadow = true;

    // Side clamping anchor posts
    for (const sx of [-1.14, 1.14]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 2.04, 0.34),
        this.materials.darkPolymer
      );
      post.position.set(sx, 1.02, 0);
      post.castShadow = true;
      intactGroup.add(post);
    }

    // Glowing HP strip along the top edge
    const hpBg = new THREE.Mesh(
      new THREE.BoxGeometry(1.72, 0.1, 0.32),
      this.materials.darkPolymer
    );
    hpBg.position.set(0, 2.05, 0);
    const hpBarMat = new THREE.MeshBasicMaterial({ color: 0x3dff87 });
    const hpBarFill = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.06, 0.34), hpBarMat);
    hpBarFill.position.set(0, 2.05, 0);

    intactGroup.add(lowerPlate, upperPlate, d1, d2, hpBg, hpBarFill);

    // Broken remnant (shown when breached)
    const brokenGroup = new THREE.Group();
    brokenGroup.visible = false;
    const stumpL = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.48, 0.22), this.materials.scrapMetal);
    stumpL.position.set(-0.92, 0.24, 0.06);
    stumpL.rotation.z = 0.22;
    const stumpR = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, 0.22), this.materials.scrapMetal);
    stumpR.position.set(0.88, 0.2, -0.08);
    stumpR.rotation.z = -0.28;
    const bentOrange = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.12, 0.16),
      this.materials.hazardOrange
    );
    bentOrange.position.set(-0.2, 0.14, 0.42);
    bentOrange.rotation.set(0.2, 0.4, 0.15);
    brokenGroup.add(stumpL, stumpR, bentOrange);

    root.add(intactGroup, brokenGroup);
    this.worldGroup.add(root);

    return {
      id,
      socket,
      kind: 'barricade',
      mesh: root,
      hp: BARRICADE_MAX_HP,
      maxHp: BARRICADE_MAX_HP,
      lastHitTime: -99,
      hpBarMat,
      hpBarFill,
      intactGroup,
      brokenGroup,
      breachAlarmPlayed: false,
    };
  }

  private buildSawTrapInstance(socket: DefenseSocket, id: string): SawTrapInstance {
    const root = new THREE.Group();
    root.position.copy(socket.position);
    root.rotation.y = socket.rotationY;

    // Bolted steel floor plate
    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(1.38, 1.46, 0.09, 20),
      this.materials.scrapMetal
    );
    plate.position.y = 0.045;
    plate.receiveShadow = true;

    // 4 orange corner clamp brackets
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const clamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.14, 0.22),
        this.materials.hazardOrange
      );
      clamp.position.set(Math.cos(ang) * 1.24, 0.08, Math.sin(ang) * 1.24);
      clamp.rotation.y = -ang;
      root.add(clamp);
    }

    // Orange 3D-printed planetary gear housing
    const gearRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.46, 0.08, 8, 18).rotateX(Math.PI / 2),
      this.materials.hazardOrange
    );
    gearRing.position.y = 0.14;

    const motorCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.34, 0.22, 12),
      this.materials.darkPolymer
    );
    motorCap.position.y = 0.16;

    // Spinning toothed circular sawblade assembly
    const bladePivot = new THREE.Group();
    bladePivot.position.y = 0.24;
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.22, 1.22, 0.032, 24),
      this.materials.scrapMetal
    );
    bladePivot.add(disc);
    const toothGeo = new THREE.BoxGeometry(0.22, 0.035, 0.12);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const tooth = new THREE.Mesh(toothGeo, this.materials.hazardOrange);
      tooth.position.set(Math.cos(a) * 1.26, 0, Math.sin(a) * 1.26);
      tooth.rotation.y = -a + 0.35;
      bladePivot.add(tooth);
    }

    // Center warning LED
    const led = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.09, 0.05, 10),
      new THREE.MeshBasicMaterial({ color: 0xffaa22 })
    );
    led.position.y = 0.28;

    root.add(plate, gearRing, motorCap, bladePivot, led);
    this.worldGroup.add(root);

    return {
      id,
      socket,
      kind: 'sawtrap',
      mesh: root,
      hp: 999,
      maxHp: 999,
      lastHitTime: -99,
      bladePivot,
      gearRing,
      hitCooldowns: new Map(),
      sparkTimer: 0,
    };
  }

  private buildTurretInstance(socket: DefenseSocket, id: string): TurretInstance {
    const root = new THREE.Group();
    root.position.copy(socket.position);

    // Determine initial base yaw from socket.aimDirection or rotationY
    let initYaw = socket.rotationY;
    let initPitch = -0.22;
    if (socket.aimDirection) {
      const d = socket.aimDirection.clone().normalize();
      initYaw = Math.atan2(-d.x, -d.z);
      initPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(d.y, -0.95, 0.6)), -1.15, 0.45);
    }

    // 4 articulated orange-and-black 3D-printed spider legs
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const legGroup = new THREE.Group();
      legGroup.rotation.y = ang;
      const hip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.34), this.materials.hazardOrange);
      hip.position.set(0, 0.34, 0.18);
      hip.rotation.x = 0.28;
      hip.castShadow = true;
      const knee = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.42, 0.085), this.materials.darkPolymer);
      knee.position.set(0, 0.18, 0.38);
      knee.rotation.x = -0.35;
      knee.castShadow = true;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.16), this.materials.hazardOrange);
      foot.position.set(0, 0.03, 0.44);
      legGroup.add(hip, knee, foot);
      root.add(legGroup);
    }

    // Center clamp base hub
    const baseHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.28, 0.18, 12),
      this.materials.darkPolymer
    );
    baseHub.position.y = 0.34;
    baseHub.castShadow = true;
    root.add(baseHub);

    // Yaw turret servo ring
    const headYawPivot = new THREE.Group();
    headYawPivot.position.y = 0.48;
    headYawPivot.rotation.y = initYaw;
    root.add(headYawPivot);

    const servoCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.22, 0.12, 12),
      this.materials.hazardOrange
    );
    headYawPivot.add(servoCollar);

    // Pitch barrel housing (cordless drill motor body + smartphone optical sensor + SMG barrel)
    const barrelPitchPivot = new THREE.Group();
    barrelPitchPivot.position.y = 0.14;
    barrelPitchPivot.rotation.x = initPitch;
    headYawPivot.add(barrelPitchPivot);

    // Orange cordless drill motor housing
    const drillBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.24, 0.56),
      this.materials.hazardOrange
    );
    drillBody.castShadow = true;
    // Black rear battery pack under the motor
    const pack = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.18, 0.22),
      this.materials.darkPolymer
    );
    pack.position.set(0, -0.14, 0.2);

    // Smartphone optical sensor mount on top with glowing screen
    const phoneFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.11, 0.045),
      this.materials.darkPolymer
    );
    phoneFrame.position.set(0, 0.19, -0.14);
    const sensorMat = new THREE.MeshBasicMaterial({ color: 0x38e4ff });
    const phoneScreen = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.05), sensorMat);
    phoneScreen.position.set(0, 0.19, -0.145);

    // Side ammo drum
    const ammoDrum = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.12, 12).rotateZ(Math.PI / 2),
      this.materials.scrapMetal
    );
    ammoDrum.position.set(0.21, -0.02, -0.04);

    // Twin SMG barrel assembly
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.042, 0.68, 10).rotateX(Math.PI / 2),
      this.materials.scrapMetal
    );
    barrel.position.set(0, 0.02, -0.52);
    const shroud = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.14, 0.34),
      this.materials.darkPolymer
    );
    shroud.position.set(0, 0.02, -0.36);

    const muzzleAnchor = new THREE.Object3D();
    muzzleAnchor.position.set(0, 0.02, -0.88);
    const muzzleLight = new THREE.PointLight(0xffcb5c, 0, 10, 2);
    muzzleAnchor.add(muzzleLight);

    // Faint translucent firing-cone overlay (shown prominently in Engineer Mode)
    const coneMesh = new THREE.Mesh(
      new THREE.ConeGeometry(Math.tan(TURRET_HALF_CONE_RAD) * 14, 14, 20, 1, true)
        .translate(0, -7, 0)
        .rotateX(Math.PI / 2),
      this.turretConeMat
    );
    coneMesh.visible = false;
    barrelPitchPivot.add(drillBody, pack, phoneFrame, phoneScreen, ammoDrum, barrel, shroud, muzzleAnchor, coneMesh);

    // Physical drooping black/yellow power cable tube running from turret base to socket.powerHubPos
    let cableMesh: THREE.Mesh | null = null;
    if (socket.powerHubPos) {
      const start = socket.position.clone().add(new THREE.Vector3(0, 0.25, 0));
      const end = socket.powerHubPos.clone();
      const mid1 = start.clone().lerp(end, 0.33);
      const mid2 = start.clone().lerp(end, 0.67);
      const span = start.distanceTo(end);
      const sag = Math.min(1.6, Math.max(0.35, span * 0.18));
      mid1.y -= sag;
      mid2.y -= sag * 0.8;
      const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, end]);
      const tubeGeo = new THREE.TubeGeometry(curve, 18, 0.032, 6, false);
      const cableMat = new THREE.MeshStandardMaterial({
        color: 0x222629,
        emissive: 0x3b2c00,
        emissiveIntensity: 0.45,
        roughness: 0.62,
        metalness: 0.25,
      });
      cableMesh = new THREE.Mesh(tubeGeo, cableMat);
      this.worldGroup.add(cableMesh);
    }

    this.worldGroup.add(root);

    return {
      id,
      socket,
      kind: 'turret',
      mesh: root,
      hp: 150,
      maxHp: 150,
      lastHitTime: -99,
      headYawPivot,
      barrelPitchPivot,
      muzzleAnchor,
      muzzleLight,
      coneMesh,
      sensorMat,
      cableMesh,
      yaw: initYaw,
      pitch: initPitch,
      ammo: TURRET_MAX_AMMO,
      maxAmmo: TURRET_MAX_AMMO,
      reloading: false,
      reloadTimer: 0,
      fireCooldown: 0,
      muzzleFlashTimer: 0,
      range: TURRET_RANGE,
      halfConeAngleRad: TURRET_HALF_CONE_RAD,
      lastTargetsInCone: 0,
      damagePerShot: 24,
    };
  }

  // ---------- PREVIEW & PLACEMENT ----------

  updatePreview(
    kit: KitId | null,
    playerPos: THREE.Vector3,
    aimRay: { origin: THREE.Vector3; direction: THREE.Vector3 },
    world: IWorldManager
  ): DefenseSocket | null {
    // Hide all previews first
    Object.values(this.previews).forEach((p) => {
      p.visible = false;
    });
    this.activePreviewSocket = null;
    this.activePreviewKit = kit;

    if (!kit) return null;
    const targetType = KIT_TO_SOCKET[kit];

    // Pick best unoccupied matching socket nearest to aim ray / player
    let bestSocket: DefenseSocket | null = null;
    let bestScore = Infinity;

    for (const s of world.sockets) {
      if (s.type !== targetType || s.occupiedById !== null) continue;
      const distToPlayer = s.position.distanceTo(playerPos);
      if (distToPlayer > 14.5) continue;

      const toSocket = s.position.clone().sub(aimRay.origin);
      const proj = toSocket.dot(aimRay.direction);
      if (proj < 0) continue;
      const closestPt = aimRay.origin.clone().addScaledVector(aimRay.direction, proj);
      const rayDist = closestPt.distanceTo(s.position);

      const score = rayDist * 1.9 + distToPlayer * 0.45;
      if (score < bestScore && rayDist < 7.5) {
        bestScore = score;
        bestSocket = s;
      }
    }

    // Fallback: closest unoccupied matching socket within 8.5m of player
    if (!bestSocket) {
      for (const s of world.sockets) {
        if (s.type !== targetType || s.occupiedById !== null) continue;
        const d = s.position.distanceTo(playerPos);
        if (d < 8.5 && d < bestScore) {
          bestScore = d;
          bestSocket = s;
        }
      }
    }

    if (!bestSocket) return null;

    this.activePreviewSocket = bestSocket;
    const preview = this.previews[kit];
    preview.visible = true;
    preview.position.copy(bestSocket.position);

    if (kit === 'turret' && bestSocket.aimDirection) {
      const d = bestSocket.aimDirection.clone().normalize();
      preview.rotation.y = Math.atan2(-d.x, -d.z);
    } else {
      preview.rotation.y = bestSocket.rotationY;
    }

    return bestSocket;
  }

  tryPlaceAtPreview(kit: KitId): DefenseSocket | null {
    if (!this.activePreviewSocket || this.activePreviewKit !== kit) return null;
    const socket = this.activePreviewSocket;
    if (socket.occupiedById !== null) return null;

    const id = `${kit}-${socket.id}-${Date.now()}`;
    socket.occupiedById = id;

    let instance: PlacedDefense;
    if (kit === 'barricade') {
      instance = this.buildBarricadeInstance(socket, id);
    } else if (kit === 'sawtrap') {
      instance = this.buildSawTrapInstance(socket, id);
    } else {
      instance = this.buildTurretInstance(socket, id);
    }

    this.defenses.set(socket.id, instance);
    this.sound.playDeployKit(kit);
    this.spawnSparks(socket.position.clone().add(new THREE.Vector3(0, 0.7, 0)), 'orange', 10);

    // Hide preview immediately after placement
    this.previews[kit].visible = false;
    this.activePreviewSocket = null;
    return socket;
  }

  // ---------- COMBAT & BARRICADE HELPERS ----------

  getBlockingBarricadeAt(pos: THREE.Vector3, radius = 1.65): { socketId: string; position: THREE.Vector3; hp: number } | null {
    for (const def of this.defenses.values()) {
      if (def.kind !== 'barricade' || def.hp <= 0) continue;
      if (Math.abs(def.socket.position.y - pos.y) > 2.2) continue;
      const distXZ = Math.hypot(def.socket.position.x - pos.x, def.socket.position.z - pos.z);
      if (distXZ <= radius) {
        return { socketId: def.socket.id, position: def.socket.position, hp: def.hp };
      }
    }
    return null;
  }

  damageBarricadeAtSocket(socketId: string, amount: number): boolean {
    const def = this.defenses.get(socketId);
    if (!def || def.kind !== 'barricade' || def.hp <= 0) return false;
    def.hp = Math.max(0, def.hp - amount);
    def.lastHitTime = this.elapsedTime;
    this.updateBarricadeVisual(def);
    this.spawnSparks(def.socket.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 'yellow', 4);

    if (def.hp <= 0 && !def.breachAlarmPlayed) {
      def.breachAlarmPlayed = true;
      def.intactGroup.visible = false;
      def.brokenGroup.visible = true;
      this.sound.playBreachAlarm();
      this.spawnSparks(def.socket.position.clone().add(new THREE.Vector3(0, 0.9, 0)), 'orange', 14);
      return true;
    }
    return false;
  }

  private updateBarricadeVisual(b: BarricadeInstance): void {
    const ratio = THREE.MathUtils.clamp(b.hp / b.maxHp, 0, 1);
    b.hpBarFill.scale.x = Math.max(0.01, ratio);
    if (ratio > 0.6) {
      b.hpBarMat.color.setHex(0x3dff87);
    } else if (ratio > 0.3) {
      b.hpBarMat.color.setHex(0xffb838);
    } else {
      b.hpBarMat.color.setHex(0xff4242);
    }
    if (b.hp > 0 && !b.intactGroup.visible) {
      b.intactGroup.visible = true;
      b.brokenGroup.visible = false;
      b.breachAlarmPlayed = false;
    }
  }

  repairNearby(pos: THREE.Vector3, amount: number, radius = 3.8): string | null {
    for (const def of this.defenses.values()) {
      if (def.kind === 'barricade' && def.hp < def.maxHp) {
        if (def.socket.position.distanceTo(pos) <= radius) {
          def.hp = Math.min(def.maxHp, def.hp + amount);
          this.updateBarricadeVisual(def);
          this.spawnSparks(def.socket.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 'yellow', 4);
          return def.socket.label;
        }
      } else if (def.kind === 'turret' && def.ammo < def.maxAmmo) {
        if (def.socket.position.distanceTo(pos) <= radius) {
          def.ammo = def.maxAmmo;
          def.reloading = false;
          def.reloadTimer = 0;
          return `${def.socket.label} Reloaded`;
        }
      }
    }
    return null;
  }

  repairMostDamagedBarricade(amount: number): boolean {
    let target: BarricadeInstance | null = null;
    let lowestRatio = 0.99;
    for (const def of this.defenses.values()) {
      if (def.kind !== 'barricade') continue;
      const ratio = def.hp / def.maxHp;
      if (ratio < lowestRatio) {
        lowestRatio = ratio;
        target = def;
      }
    }
    if (!target) return false;
    target.hp = Math.min(target.maxHp, target.hp + amount);
    this.updateBarricadeVisual(target);
    return true;
  }

  getActiveTurretStatus(): { name: string; ammoPct: number; targets: number } | null {
    let best: TurretInstance | null = null;
    for (const def of this.defenses.values()) {
      if (def.kind !== 'turret') continue;
      if (!best || def.lastTargetsInCone > best.lastTargetsInCone) {
        best = def;
      }
    }
    if (!best) return null;
    return {
      name: best.socket.label,
      ammoPct: Math.round((best.ammo / best.maxAmmo) * 100),
      targets: best.lastTargetsInCone,
    };
  }

  getBreachMarkers(): XRayMarker[] {
    const markers: XRayMarker[] = [];
    for (const def of this.defenses.values()) {
      if (def.kind !== 'barricade') continue;
      const recentlyHit = this.elapsedTime - def.lastHitTime < 4.0;
      const isBroken = def.hp <= 0;
      const isLow = def.hp / def.maxHp < 0.45;
      if (isBroken || recentlyHit || isLow) {
        const floorNum = def.socket.floor + 1;
        markers.push({
          id: `breach-${def.socket.id}`,
          kind: 'breach',
          label: isBroken
            ? `BREACHED · F${floorNum}`
            : `UNDER ATTACK · F${floorNum}`,
          worldPos: def.socket.position.clone().add(new THREE.Vector3(0, 2.2, 0)),
          floor: def.socket.floor,
          severity: isBroken ? 'critical' : 'warning',
        });
      }
    }
    return markers;
  }

  // ---------- MAIN TICK ----------

  update(
    dt: number,
    world: IWorldManager,
    combat: DefenseCombatBridge,
    batteryPower: number,
    engineerMode: boolean,
    paintedZombieId: string | null
  ): number {
    const clampedDt = Math.min(dt, 0.05);
    this.elapsedTime += clampedDt;
    let powerConsumed = 0;
    const aliveZombies = combat.getAliveZombies();
    const envTargets = world.getRaycastTargets();

    for (const def of this.defenses.values()) {
      if (def.kind === 'sawtrap') {
        this.updateSawTrap(def, clampedDt, aliveZombies, combat);
      } else if (def.kind === 'turret') {
        powerConsumed += this.updateTurret(
          def,
          clampedDt,
          aliveZombies,
          envTargets,
          combat,
          batteryPower - powerConsumed,
          engineerMode,
          paintedZombieId
        );
      }
    }

    this.updateFX(clampedDt);
    return powerConsumed;
  }

  private updateSawTrap(
    trap: SawTrapInstance,
    dt: number,
    zombies: DefenseZombieRef[],
    combat: DefenseCombatBridge
  ): void {
    trap.bladePivot.rotation.y += dt * 16.5;
    trap.gearRing.rotation.z -= dt * 4;
    trap.sparkTimer -= dt;

    // Tick down per-zombie damage cooldowns
    for (const [zid, t] of trap.hitCooldowns.entries()) {
      if (t - dt <= 0) {
        trap.hitCooldowns.delete(zid);
      } else {
        trap.hitCooldowns.set(zid, t - dt);
      }
    }

    for (const z of zombies) {
      if (!z.isAlive) continue;
      if (Math.abs(z.position.y - trap.socket.position.y) > 1.35) continue;
      const distXZ = Math.hypot(z.position.x - trap.socket.position.x, z.position.z - trap.socket.position.z);
      if (distXZ <= 1.58) {
        combat.slowZombie(z.id, 0.45);
        if (!trap.hitCooldowns.has(z.id)) {
          trap.hitCooldowns.set(z.id, 0.34);
          const away = z.position.clone().sub(trap.socket.position);
          away.y = 0;
          if (away.lengthSq() > 0.01) away.normalize();
          combat.damageZombie(z.id, 34, away, 2.2);
          this.sound.playSawTrapHit();
          if (trap.sparkTimer <= 0) {
            trap.sparkTimer = 0.09;
            this.spawnSparks(
              z.position.clone().add(new THREE.Vector3(0, 0.35, 0)),
              Math.random() > 0.35 ? 'orange' : 'yellow',
              6
            );
          }
        }
      }
    }
  }

  private updateTurret(
    t: TurretInstance,
    dt: number,
    zombies: DefenseZombieRef[],
    envTargets: THREE.Object3D[],
    combat: DefenseCombatBridge,
    availablePower: number,
    engineerMode: boolean,
    paintedZombieId: string | null
  ): number {
    t.coneMesh.visible = engineerMode;
    t.fireCooldown = Math.max(0, t.fireCooldown - dt);

    if (t.muzzleFlashTimer > 0) {
      t.muzzleFlashTimer -= dt;
      if (t.muzzleFlashTimer <= 0) {
        t.muzzleLight.intensity = 0;
      }
    }

    const powered = availablePower > 0.5;
    if (!powered) {
      t.sensorMat.color.setHex(0xff4242);
      t.lastTargetsInCone = 0;
      return 0;
    }

    if (t.reloading) {
      t.sensorMat.color.setHex(0xffb838);
      t.reloadTimer -= dt;
      if (t.reloadTimer <= 0) {
        t.reloading = false;
        t.ammo = t.maxAmmo;
      }
      return 0.15 * dt;
    }

    // Idle standby scan
    const baseDir = t.socket.aimDirection
      ? t.socket.aimDirection.clone().normalize()
      : new THREE.Vector3(-Math.sin(t.socket.rotationY), -0.22, -Math.cos(t.socket.rotationY)).normalize();
    const baseHoriz = new THREE.Vector2(baseDir.x, baseDir.z).normalize();

    const origin = t.socket.position.clone().add(new THREE.Vector3(0, 0.62, 0));
    let target: DefenseZombieRef | null = null;
    let bestScore = Infinity;
    let targetsInCone = 0;

    for (const z of zombies) {
      if (!z.isAlive) continue;
      const targetPt = z.position.clone().add(new THREE.Vector3(0, 1.05, 0));
      const toZ = targetPt.sub(origin);
      const dist = toZ.length();
      if (dist > t.range || dist < 1.2) continue;

      const hLen = Math.hypot(toZ.x, toZ.z);
      if (hLen > 0.01) {
        const dot = (toZ.x / hLen) * baseHoriz.x + (toZ.z / hLen) * baseHoriz.y;
        const ang = Math.acos(THREE.MathUtils.clamp(dot, -1, 1));
        if (ang > t.halfConeAngleRad + 0.16) continue;
      }

      targetsInCone++;
      const isPainted = z.id === paintedZombieId;
      const score = isPainted ? dist * 0.15 : dist;
      if (score < bestScore) {
        bestScore = score;
        target = z;
      }
    }

    t.lastTargetsInCone = targetsInCone;

    if (!target) {
      t.sensorMat.color.setHex(0x38e4ff);
      const sweepYaw = Math.atan2(-baseDir.x, -baseDir.z) + Math.sin(this.elapsedTime * 0.9 + t.socket.position.x) * 0.35;
      t.yaw = this.lerpAngle(t.yaw, sweepYaw, dt * 2.5);
      t.pitch = THREE.MathUtils.lerp(t.pitch, -0.22, dt * 2.5);
      t.headYawPivot.rotation.y = t.yaw;
      t.barrelPitchPivot.rotation.x = t.pitch;
      return 0.05 * dt;
    }

    t.sensorMat.color.setHex(target.id === paintedZombieId ? 0x3dff87 : 0xffaa22);

    const aimPos = target.position.clone().add(new THREE.Vector3(0, 1.08, 0));
    const dirToTarget = aimPos.clone().sub(origin).normalize();
    const desiredYaw = Math.atan2(-dirToTarget.x, -dirToTarget.z);
    const desiredPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dirToTarget.y, -0.95, 0.65)), -1.15, 0.45);

    t.yaw = this.lerpAngle(t.yaw, desiredYaw, dt * 9.5);
    t.pitch = THREE.MathUtils.lerp(t.pitch, desiredPitch, dt * 9.5);
    t.headYawPivot.rotation.y = t.yaw;
    t.barrelPitchPivot.rotation.x = t.pitch;

    // Fire when aligned
    if (t.fireCooldown <= 0 && Math.abs(this.angleDiff(t.yaw, desiredYaw)) < 0.25) {
      // Quick line-of-sight check so turrets don't waste ammo into brick walls
      const distToTarget = origin.distanceTo(aimPos);
      this.raycaster.set(origin, dirToTarget);
      this.raycaster.far = Math.max(0.5, distToTarget - 0.6);
      const blocked = this.raycaster.intersectObjects(envTargets, true);
      if (blocked.length === 0) {
        t.fireCooldown = TURRET_FIRE_INTERVAL;
        t.ammo -= 1;
        t.muzzleFlashTimer = 0.045;
        t.muzzleLight.intensity = 4.2;

        const muzzleWorld = new THREE.Vector3();
        t.muzzleAnchor.getWorldPosition(muzzleWorld);
        this.spawnTracer(muzzleWorld, aimPos, 0xffd166, 0.08);
        combat.damageZombie(target.id, t.damagePerShot, dirToTarget, 2.0);
        this.sound.playTurretFire();

        if (t.ammo <= 0) {
          t.reloading = true;
          t.reloadTimer = TURRET_RELOAD_TIME;
        }
        return 0.65; // battery draw per shot
      }
    }
    return 0.12 * dt;
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color: number, duration: number): void {
    const geo = new THREE.BufferGeometry().setFromPoints([from.clone(), to.clone()]);
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    this.scene.add(line);
    this.tracers.push({ line, mat, life: duration, maxLife: duration });
  }

  private spawnSparks(pos: THREE.Vector3, kind: 'orange' | 'yellow', count: number): void {
    const mat = kind === 'orange' ? this.sparkOrangeMat : this.sparkYellowMat;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.copy(pos);
      this.scene.add(mesh);
      this.sparks.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 6.5,
          1.2 + Math.random() * 4.2,
          (Math.random() - 0.5) * 6.5
        ),
        life: 0.18 + Math.random() * 0.16,
        maxLife: 0.34,
      });
    }
  }

  private updateFX(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.scene.remove(t.line);
        t.line.geometry.dispose();
        t.mat.dispose();
        this.tracers.splice(i, 1);
      } else {
        t.mat.opacity = (t.life / t.maxLife) * 0.88;
      }
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.scene.remove(sp.mesh);
        this.sparks.splice(i, 1);
      } else {
        sp.vel.y -= 13 * dt;
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.mesh.scale.setScalar(Math.max(0.1, sp.life / sp.maxLife));
      }
    }
  }

  private angleDiff(a: number, b: number): number {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  private lerpAngle(a: number, b: number, t: number): number {
    return a + this.angleDiff(a, b) * Math.min(1, t);
  }

  reset(world?: IWorldManager): void {
    for (const def of this.defenses.values()) {
      def.socket.occupiedById = null;
      this.worldGroup.remove(def.mesh);
      if (def.kind === 'turret' && def.cableMesh) {
        this.worldGroup.remove(def.cableMesh);
        def.cableMesh.geometry.dispose();
      }
    }
    this.defenses.clear();
    if (world) {
      for (const s of world.sockets) {
        s.occupiedById = null;
      }
    }
    Object.values(this.previews).forEach((p) => {
      p.visible = false;
    });
    this.activePreviewSocket = null;

    for (const t of this.tracers) {
      this.scene.remove(t.line);
      t.line.geometry.dispose();
      t.mat.dispose();
    }
    this.tracers.length = 0;

    for (const sp of this.sparks) {
      this.scene.remove(sp.mesh);
    }
    this.sparks.length = 0;
  }

  dispose(): void {
    this.reset();
    this.scene.remove(this.worldGroup);
    this.sparkGeo.dispose();
    this.sparkOrangeMat.dispose();
    this.sparkYellowMat.dispose();
    this.previewOrangeMat.dispose();
    this.previewAmberMat.dispose();
    this.turretConeMat.dispose();
  }
}
