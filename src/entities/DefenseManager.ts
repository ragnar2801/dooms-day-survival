import * as THREE from 'three';
import {
  DefenseSocket,
  FloorIndex,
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

interface TracerBoltFX {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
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
const TURRET_FIRE_INTERVAL = 0.19;
const TURRET_RANGE = 28;
const TURRET_HALF_CONE_RAD = 0.68;

function createSmartphoneRadarTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#041a24';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#38e4ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 52, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(56, 228, 255, 0.45)';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 30, 0, Math.PI * 2);
    ctx.moveTo(size / 2, 8);
    ctx.lineTo(size / 2, size - 8);
    ctx.moveTo(8, size / 2);
    ctx.lineTo(size - 8, size / 2);
    ctx.stroke();
    // Radar lock reticle
    ctx.strokeStyle = '#3dff87';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(46, 46, 36, 36);
    ctx.fillStyle = '#ff5c45';
    ctx.beginPath();
    ctx.arc(size / 2 + 12, size / 2 - 14, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class DefenseManager {
  private readonly scene: THREE.Scene;
  private readonly materials: GameMaterialLibrary;
  private readonly sound: ISoundEngine;
  private readonly worldGroup = new THREE.Group();

  private readonly defenses = new Map<string, PlacedDefense>(); // keyed by socket.id
  private readonly previews: Record<KitId, THREE.Group>;
  private readonly previewRings: THREE.Mesh[] = [];
  private readonly turretPreviewHeadPivot: THREE.Group;
  private activePreviewSocket: DefenseSocket | null = null;
  private activePreviewKit: KitId | null = null;
  private elapsedTime = 0;

  // FX & shared assets
  private readonly tracers: TracerBoltFX[] = [];
  private readonly sparks: SparkFX[] = [];
  private readonly tracerGeo: THREE.CylinderGeometry;
  private readonly sparkGeo: THREE.BoxGeometry;
  private readonly sparkOrangeMat: THREE.MeshBasicMaterial;
  private readonly sparkYellowMat: THREE.MeshBasicMaterial;
  private readonly previewOrangeMat: THREE.MeshBasicMaterial;
  private readonly previewGreenMat: THREE.MeshBasicMaterial;
  private readonly previewCyanMat: THREE.MeshBasicMaterial;
  private readonly previewWireGreenMat: THREE.LineBasicMaterial;
  private readonly previewWireCyanMat: THREE.LineBasicMaterial;
  private readonly turretConeMat: THREE.MeshBasicMaterial;
  private readonly radarScreenTex: THREE.CanvasTexture;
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

    this.tracerGeo = new THREE.CylinderGeometry(0.02, 0.032, 1, 6, 1, false);
    this.tracerGeo.rotateX(Math.PI / 2);
    this.sparkGeo = new THREE.BoxGeometry(0.07, 0.07, 0.07);
    this.sparkOrangeMat = new THREE.MeshBasicMaterial({ color: 0xff8a2b, toneMapped: false });
    this.sparkYellowMat = new THREE.MeshBasicMaterial({ color: 0xffe875, toneMapped: false });

    this.previewGreenMat = new THREE.MeshBasicMaterial({
      color: 0x3dff87,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.previewCyanMat = new THREE.MeshBasicMaterial({
      color: 0x3ce8ff,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.previewOrangeMat = new THREE.MeshBasicMaterial({
      color: 0xff9a2e,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.previewWireGreenMat = new THREE.LineBasicMaterial({
      color: 0x62ffa0,
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
    });
    this.previewWireCyanMat = new THREE.LineBasicMaterial({
      color: 0x6ef0ff,
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
    });
    this.turretConeMat = new THREE.MeshBasicMaterial({
      color: 0x38d4ff,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.radarScreenTex = createSmartphoneRadarTexture();

    const turretPreview = this.buildTurretPreview();
    this.turretPreviewHeadPivot = turretPreview.headPivot;
    this.previews = {
      barricade: this.buildBarricadePreview(),
      sawtrap: this.buildSawTrapPreview(),
      turret: turretPreview.root,
    };
    Object.values(this.previews).forEach((p) => {
      p.visible = false;
      this.worldGroup.add(p);
    });
  }

  private addWireCage(mesh: THREE.Mesh, mat: THREE.LineBasicMaterial): void {
    const edges = new THREE.EdgesGeometry(mesh.geometry);
    const wire = new THREE.LineSegments(edges, mat);
    mesh.add(wire);
  }

  private buildLockRing(radius: number, color: number): THREE.Mesh {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.84, radius, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );
    ring.position.y = 0.06;
    this.previewRings.push(ring);
    return ring;
  }

  // ---------- HOLOGRAM PREVIEW MESHES ----------

  private buildBarricadePreview(): THREE.Group {
    const g = new THREE.Group();
    const panel = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.95, 0.18), this.previewGreenMat);
    panel.position.y = 0.98;
    this.addWireCage(panel, this.previewWireGreenMat);

    const diagGeo = new THREE.BoxGeometry(2.85, 0.14, 0.24);
    const diagA = new THREE.Mesh(diagGeo, this.previewGreenMat);
    diagA.position.y = 0.98;
    diagA.rotation.z = 0.66;
    this.addWireCage(diagA, this.previewWireGreenMat);

    const diagB = new THREE.Mesh(diagGeo, this.previewGreenMat);
    diagB.position.y = 0.98;
    diagB.rotation.z = -0.66;
    this.addWireCage(diagB, this.previewWireGreenMat);

    const topBar = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.12, 0.26), this.previewGreenMat);
    topBar.position.y = 1.95;
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.14, 0.26), this.previewGreenMat);
    botBar.position.y = 0.08;
    g.add(panel, diagA, diagB, topBar, botBar, this.buildLockRing(1.42, 0x3dff87));
    return g;
  }

  private buildSawTrapPreview(): THREE.Group {
    const g = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.45, 1.45, 0.12, 24),
      this.previewOrangeMat
    );
    disc.position.y = 0.08;
    this.addWireCage(disc, this.previewWireGreenMat);

    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.32, 0.28, 12),
      this.previewGreenMat
    );
    hub.position.y = 0.16;
    g.add(disc, hub, this.buildLockRing(1.68, 0xffa638));
    return g;
  }

  private buildTurretPreview(): { root: THREE.Group; headPivot: THREE.Group } {
    const root = new THREE.Group();
    // Base clamp legs silhouette
    for (const sx of [-0.36, 0.36]) {
      for (const sz of [-0.28, 0.28]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.48, 0.09), this.previewGreenMat);
        leg.position.set(sx, 0.24, sz);
        leg.rotation.z = sx > 0 ? 0.35 : -0.35;
        this.addWireCage(leg, this.previewWireGreenMat);
        root.add(leg);
      }
    }

    // Pitch-matching head pivot so downward cones (murder-hole/roof) angle accurately!
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.54, 0);

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.34, 0.66), this.previewCyanMat);
    this.addWireCage(body, this.previewWireCyanMat);
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 0.72, 10).rotateX(Math.PI / 2),
      this.previewCyanMat
    );
    barrel.position.set(0, 0.02, -0.52);

    const cone = this.buildFiringConeMesh(15, TURRET_HALF_CONE_RAD, 1.0);
    cone.position.set(0, 0, -0.18);
    headPivot.add(body, barrel, cone);

    root.add(headPivot, this.buildLockRing(0.88, 0x3ce8ff));
    return { root, headPivot };
  }

  private buildFiringConeMesh(length: number, halfAngleRad: number, opacityScale = 1): THREE.Group {
    const coneGroup = new THREE.Group();
    const radius = Math.tan(halfAngleRad) * length;
    const cyanGeo = new THREE.ConeGeometry(radius, length, 24, 1, true);
    cyanGeo.translate(0, -length * 0.5, 0);
    cyanGeo.rotateX(Math.PI / 2);
    const inner = new THREE.Mesh(
      cyanGeo,
      new THREE.MeshBasicMaterial({
        color: 0x38d4ff,
        transparent: true,
        opacity: 0.14 * opacityScale,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );

    const amberGeo = new THREE.ConeGeometry(radius * 0.52, length * 0.88, 16, 1, true);
    amberGeo.translate(0, -length * 0.44, 0);
    amberGeo.rotateX(Math.PI / 2);
    const core = new THREE.Mesh(
      amberGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffb338,
        transparent: true,
        opacity: 0.12 * opacityScale,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );
    coneGroup.add(inner, core);
    return coneGroup;
  }

  // ---------- DEPLOYED DEFENSE MESHES ----------

  private buildBarricadeInstance(socket: DefenseSocket, id: string): BarricadeInstance {
    const root = new THREE.Group();
    root.position.copy(socket.position);
    root.rotation.y = socket.rotationY;

    const intactGroup = new THREE.Group();
    const lowerPlate = new THREE.Mesh(
      new THREE.BoxGeometry(2.36, 1.05, 0.2),
      this.materials.scrapMetal
    );
    lowerPlate.position.set(0, 0.525, 0);
    lowerPlate.castShadow = true;
    lowerPlate.receiveShadow = true;

    const upperPlate = new THREE.Mesh(
      new THREE.BoxGeometry(2.36, 0.62, 0.18),
      this.materials.scrapMetal
    );
    upperPlate.position.set(0, 1.68, 0);
    upperPlate.castShadow = true;

    // Chamfered hazard-orange X-frame clamp struts
    const diagGeo = new THREE.BoxGeometry(2.8, 0.135, 0.28);
    const d1 = new THREE.Mesh(diagGeo, this.materials.hazardOrange);
    d1.position.set(0, 0.98, 0.02);
    d1.rotation.z = 0.66;
    d1.castShadow = true;
    const d2 = new THREE.Mesh(diagGeo, this.materials.hazardOrange);
    d2.position.set(0, 0.98, -0.02);
    d2.rotation.z = -0.66;
    d2.castShadow = true;

    // Heavy hydraulic steel side pistons + anchor clamps
    for (const sx of [-1.14, 1.14]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 2.04, 0.34),
        this.materials.darkPolymer
      );
      post.position.set(sx, 1.02, 0);
      post.castShadow = true;
      const piston = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.055, 1.6, 10),
        this.materials.scrapMetal
      );
      piston.position.set(sx * 0.92, 0.96, 0.14);
      const sleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, 0.62, 10),
        this.materials.hazardOrange
      );
      sleeve.position.set(sx * 0.92, 0.42, 0.14);
      intactGroup.add(post, piston, sleeve);
    }

    // HDR Glowing HP indicator strip along top bar
    const hpBg = new THREE.Mesh(
      new THREE.BoxGeometry(1.74, 0.11, 0.32),
      this.materials.darkPolymer
    );
    hpBg.position.set(0, 2.06, 0);
    const hpBarMat = new THREE.MeshBasicMaterial({ color: 0x3dff87, toneMapped: false });
    const hpBarFill = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.065, 0.345), hpBarMat);
    hpBarFill.position.set(0, 2.06, 0);

    intactGroup.add(lowerPlate, upperPlate, d1, d2, hpBg, hpBarFill);

    // Broken remnant (shown when breached; player can rebuild right over it!)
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

    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(1.4, 1.48, 0.095, 24),
      this.materials.scrapMetal
    );
    plate.position.y = 0.048;
    plate.receiveShadow = true;

    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const clamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.15, 0.24),
        this.materials.hazardOrange
      );
      clamp.position.set(Math.cos(ang) * 1.26, 0.085, Math.sin(ang) * 1.26);
      clamp.rotation.y = -ang;
      const bolt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.045, 0.18, 6),
        this.materials.darkPolymer
      );
      bolt.position.set(Math.cos(ang) * 1.26, 0.095, Math.sin(ang) * 1.26);
      root.add(clamp, bolt);
    }

    // Geared planetary motor housing + HDR orange warning halo
    const gearRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.48, 0.085, 8, 20).rotateX(Math.PI / 2),
      this.materials.hazardOrange
    );
    gearRing.position.y = 0.15;

    const warningRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.38, 0.025, 6, 28).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xff8c24, toneMapped: false })
    );
    warningRing.position.y = 0.1;

    const motorCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.35, 0.24, 14),
      this.materials.darkPolymer
    );
    motorCap.position.y = 0.17;

    const bladePivot = new THREE.Group();
    bladePivot.position.y = 0.245;
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.24, 1.24, 0.032, 24),
      this.materials.scrapMetal
    );
    bladePivot.add(disc);
    const toothGeo = new THREE.BoxGeometry(0.24, 0.036, 0.12);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const tooth = new THREE.Mesh(toothGeo, this.materials.hazardOrange);
      tooth.position.set(Math.cos(a) * 1.27, 0, Math.sin(a) * 1.27);
      tooth.rotation.y = -a + 0.35;
      bladePivot.add(tooth);
    }

    const led = new THREE.Mesh(
      new THREE.CylinderGeometry(0.095, 0.095, 0.055, 12),
      new THREE.MeshBasicMaterial({ color: 0xffb82e, toneMapped: false })
    );
    led.position.y = 0.295;

    root.add(plate, gearRing, warningRing, motorCap, bladePivot, led);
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

    let initYaw = socket.rotationY;
    let initPitch = -0.22;
    if (socket.aimDirection) {
      const d = socket.aimDirection.clone().normalize();
      initYaw = Math.atan2(-d.x, -d.z);
      initPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(d.y, -0.95, 0.65)), -1.15, 0.45);
    }

    // 4 riveted articulated orange-and-black 3D-printed spider legs
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const legGroup = new THREE.Group();
      legGroup.rotation.y = ang;
      const hip = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.115, 0.36), this.materials.hazardOrange);
      hip.position.set(0, 0.35, 0.19);
      hip.rotation.x = 0.28;
      hip.castShadow = true;
      const joint = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 0.13, 10).rotateZ(Math.PI / 2),
        this.materials.scrapMetal
      );
      joint.position.set(0, 0.3, 0.34);
      const knee = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.44, 0.088), this.materials.darkPolymer);
      knee.position.set(0, 0.18, 0.39);
      knee.rotation.x = -0.35;
      knee.castShadow = true;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.065, 0.18), this.materials.hazardOrange);
      foot.position.set(0, 0.032, 0.46);
      legGroup.add(hip, joint, knee, foot);
      root.add(legGroup);
    }

    const baseHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25, 0.29, 0.18, 16),
      this.materials.darkPolymer
    );
    baseHub.position.y = 0.34;
    baseHub.castShadow = true;
    root.add(baseHub);

    const headYawPivot = new THREE.Group();
    headYawPivot.position.y = 0.48;
    headYawPivot.rotation.y = initYaw;
    root.add(headYawPivot);

    const servoCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.205, 0.225, 0.125, 16),
      this.materials.hazardOrange
    );
    headYawPivot.add(servoCollar);

    const barrelPitchPivot = new THREE.Group();
    barrelPitchPivot.position.y = 0.14;
    barrelPitchPivot.rotation.x = initPitch;
    headYawPivot.add(barrelPitchPivot);

    // Cordless drill motor housing with cooling vents
    const drillBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.24, 0.58),
      this.materials.hazardOrange
    );
    drillBody.castShadow = true;
    for (let v = 0; v < 3; v++) {
      const vent = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.025, 0.08),
        this.materials.darkPolymer
      );
      vent.position.set(0, 0.02 + v * 0.055, 0.1);
      barrelPitchPivot.add(vent);
    }
    const pack = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.18, 0.24),
      this.materials.darkPolymer
    );
    pack.position.set(0, -0.14, 0.2);

    // Smartphone optical sensor mount with procedural glowing radar CanvasTexture screen!
    const phoneFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.135, 0.045),
      this.materials.darkPolymer
    );
    phoneFrame.position.set(0, 0.2, -0.14);
    const sensorMat = new THREE.MeshBasicMaterial({
      map: this.radarScreenTex,
      color: 0xffffff,
      toneMapped: false,
    });
    const phoneScreen = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.105, 0.052), sensorMat);
    phoneScreen.position.set(0, 0.2, -0.145);

    const ammoDrum = new THREE.Mesh(
      new THREE.CylinderGeometry(0.115, 0.115, 0.125, 14).rotateZ(Math.PI / 2),
      this.materials.scrapMetal
    );
    ammoDrum.position.set(0.21, -0.02, -0.04);

    // Twin SMG barrels + flash hider
    for (const bx of [-0.045, 0.045]) {
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.032, 0.72, 10).rotateX(Math.PI / 2),
        this.materials.scrapMetal
      );
      barrel.position.set(bx, 0.02, -0.54);
      barrelPitchPivot.add(barrel);
    }
    const shroud = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.13, 0.36),
      this.materials.darkPolymer
    );
    shroud.position.set(0, 0.02, -0.36);

    const muzzleAnchor = new THREE.Object3D();
    muzzleAnchor.position.set(0, 0.02, -0.92);
    const muzzleLight = new THREE.PointLight(0xffcb5c, 0, 11, 2);
    muzzleAnchor.add(muzzleLight);

    const coneMesh = new THREE.Mesh(
      new THREE.ConeGeometry(Math.tan(TURRET_HALF_CONE_RAD) * 14, 14, 20, 1, true)
        .translate(0, -7, 0)
        .rotateX(Math.PI / 2),
      this.turretConeMat
    );
    coneMesh.visible = false;
    barrelPitchPivot.add(drillBody, pack, phoneFrame, phoneScreen, ammoDrum, shroud, muzzleAnchor, coneMesh);

    // Braided drooping black/yellow power cable tube running to socket.powerHubPos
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
      const tubeGeo = new THREE.TubeGeometry(curve, 20, 0.036, 6, false);
      const cableMat = new THREE.MeshStandardMaterial({
        color: 0x202428,
        emissive: 0xffb82e,
        emissiveIntensity: 0.28,
        roughness: 0.52,
        metalness: 0.35,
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

  // ---------- BULLETPROOF SAME-FLOOR PREVIEW & PLACEMENT ----------

  private isSocketEligible(socket: DefenseSocket, kit: KitId): boolean {
    if (socket.type !== KIT_TO_SOCKET[kit]) return false;
    if (socket.occupiedById === null) return true;
    // Allow replacing/rebuilding a broken barricade right in place!
    if (kit === 'barricade') {
      const existing = this.defenses.get(socket.id);
      if (existing && existing.kind === 'barricade' && existing.hp <= 0) {
        return true;
      }
    }
    return false;
  }

  updatePreview(
    kit: KitId | null,
    playerPos: THREE.Vector3,
    aimRay: { origin: THREE.Vector3; direction: THREE.Vector3 },
    world: IWorldManager,
    playerFloor?: FloorIndex
  ): DefenseSocket | null {
    Object.values(this.previews).forEach((p) => {
      p.visible = false;
    });
    this.activePreviewSocket = null;
    this.activePreviewKit = kit;

    if (!kit) return null;

    const effectiveFloor: FloorIndex =
      playerFloor ?? (playerPos.y >= 7.6 ? 2 : playerPos.y >= 3.4 ? 1 : 0);

    // Filter strictly to current floor (plus murder-hole trap right under Floor 2)
    const candidates: DefenseSocket[] = [];
    for (const s of world.sockets) {
      if (!this.isSocketEligible(s, kit)) continue;
      if (s.floor === effectiveFloor || (effectiveFloor === 1 && kit === 'sawtrap' && s.id === 'trap-f1-murder')) {
        candidates.push(s);
      }
    }

    if (candidates.length === 0) return null;

    let bestSocket: DefenseSocket | null = null;
    let bestScore = Infinity;

    for (const s of candidates) {
      const distToPlayer = s.position.distanceTo(playerPos);
      if (distToPlayer > 22) continue;

      const toSocket = s.position.clone().sub(aimRay.origin);
      const proj = toSocket.dot(aimRay.direction);
      if (proj < -1.0) continue;
      const closestPt = aimRay.origin.clone().addScaledVector(aimRay.direction, Math.max(0, proj));
      const rayDist = closestPt.distanceTo(s.position);

      const score = rayDist * 1.4 + distToPlayer * 0.35;
      if (rayDist < 10.0 && score < bestScore) {
        bestScore = score;
        bestSocket = s;
      }
    }

    // Fallback: closest valid matching socket on effectiveFloor within 15m
    if (!bestSocket) {
      for (const s of candidates) {
        const d = s.position.distanceTo(playerPos);
        if (d <= 15 && d < bestScore) {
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
      this.turretPreviewHeadPivot.rotation.x = THREE.MathUtils.clamp(
        Math.asin(THREE.MathUtils.clamp(d.y, -0.95, 0.65)),
        -1.15,
        0.45
      );
    } else if (kit === 'turret') {
      preview.rotation.y = bestSocket.rotationY;
      this.turretPreviewHeadPivot.rotation.x = -0.22;
    } else {
      preview.rotation.y = bestSocket.rotationY;
    }

    return bestSocket;
  }

  getPreviewSocket(): DefenseSocket | null {
    return this.activePreviewSocket;
  }

  tryPlaceAtPreview(kit: KitId): DefenseSocket | null {
    if (!this.activePreviewSocket || this.activePreviewKit !== kit) return null;
    const socket = this.activePreviewSocket;
    if (!this.isSocketEligible(socket, kit)) return null;

    // Cleanly replace broken barricade mesh if rebuilding on a breached socket
    const existing = this.defenses.get(socket.id);
    if (existing) {
      this.worldGroup.remove(existing.mesh);
      if (existing.kind === 'turret' && existing.cableMesh) {
        this.worldGroup.remove(existing.cableMesh);
        existing.cableMesh.geometry.dispose();
      }
      this.defenses.delete(socket.id);
    }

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
    this.spawnSparks(socket.position.clone().add(new THREE.Vector3(0, 0.7, 0)), 'orange', 12);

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
      this.spawnSparks(def.socket.position.clone().add(new THREE.Vector3(0, 0.9, 0)), 'orange', 16);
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
          this.spawnSparks(def.socket.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 'yellow', 5);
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
          label: isBroken ? `BREACHED · F${floorNum}` : `UNDER ATTACK · F${floorNum}`,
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

    // Gentle pulse on preview lock-on floor rings
    const ringScale = 0.96 + Math.sin(this.elapsedTime * 5.2) * 0.06;
    for (const ring of this.previewRings) {
      ring.scale.setScalar(ringScale);
    }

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
    trap.bladePivot.rotation.y += dt * 17;
    trap.gearRing.rotation.z -= dt * 4.2;
    trap.sparkTimer -= dt;

    for (const [zid, t] of trap.hitCooldowns.entries()) {
      if (t - dt <= 0) trap.hitCooldowns.delete(zid);
      else trap.hitCooldowns.set(zid, t - dt);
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
              7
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
      if (t.muzzleFlashTimer <= 0) t.muzzleLight.intensity = 0;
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
      const score = z.id === paintedZombieId ? dist * 0.15 : dist;
      if (score < bestScore) {
        bestScore = score;
        target = z;
      }
    }

    t.lastTargetsInCone = targetsInCone;

    if (!target) {
      t.sensorMat.color.setHex(0xffffff);
      const sweepYaw =
        Math.atan2(-baseDir.x, -baseDir.z) +
        Math.sin(this.elapsedTime * 0.9 + t.socket.position.x) * 0.35;
      t.yaw = this.lerpAngle(t.yaw, sweepYaw, dt * 2.5);
      t.pitch = THREE.MathUtils.lerp(t.pitch, -0.22, dt * 2.5);
      t.headYawPivot.rotation.y = t.yaw;
      t.barrelPitchPivot.rotation.x = t.pitch;
      return 0.05 * dt;
    }

    t.sensorMat.color.setHex(target.id === paintedZombieId ? 0x62ffa0 : 0xffd166);

    const aimPos = target.position.clone().add(new THREE.Vector3(0, 1.08, 0));
    const dirToTarget = aimPos.clone().sub(origin).normalize();
    const desiredYaw = Math.atan2(-dirToTarget.x, -dirToTarget.z);
    const desiredPitch = THREE.MathUtils.clamp(
      Math.asin(THREE.MathUtils.clamp(dirToTarget.y, -0.95, 0.65)),
      -1.15,
      0.45
    );

    t.yaw = this.lerpAngle(t.yaw, desiredYaw, dt * 9.5);
    t.pitch = THREE.MathUtils.lerp(t.pitch, desiredPitch, dt * 9.5);
    t.headYawPivot.rotation.y = t.yaw;
    t.barrelPitchPivot.rotation.x = t.pitch;

    if (t.fireCooldown <= 0 && Math.abs(this.angleDiff(t.yaw, desiredYaw)) < 0.25) {
      const distToTarget = origin.distanceTo(aimPos);
      this.raycaster.set(origin, dirToTarget);
      this.raycaster.far = Math.max(0.5, distToTarget - 0.6);
      const blocked = this.raycaster.intersectObjects(envTargets, true);
      if (blocked.length === 0) {
        t.fireCooldown = TURRET_FIRE_INTERVAL;
        t.ammo -= 1;
        t.muzzleFlashTimer = 0.055;
        t.muzzleLight.intensity = 6.5;

        const muzzleWorld = new THREE.Vector3();
        t.muzzleAnchor.getWorldPosition(muzzleWorld);
        this.spawnTracerBolt(muzzleWorld, aimPos, 0xffd05c, 1.05, 0.09);
        combat.damageZombie(target.id, t.damagePerShot, dirToTarget, 2.0);
        this.sound.playTurretFire();

        if (t.ammo <= 0) {
          t.reloading = true;
          t.reloadTimer = TURRET_RELOAD_TIME;
        }
        return 0.65;
      }
    }
    return 0.12 * dt;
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

  private spawnSparks(pos: THREE.Vector3, kind: 'orange' | 'yellow', count: number): void {
    const mat = kind === 'orange' ? this.sparkOrangeMat : this.sparkYellowMat;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.copy(pos);
      this.scene.add(mesh);
      this.sparks.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 6.8,
          1.4 + Math.random() * 4.5,
          (Math.random() - 0.5) * 6.8
        ),
        life: 0.2 + Math.random() * 0.16,
        maxLife: 0.36,
      });
    }
  }

  private updateFX(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.scene.remove(t.mesh);
        t.mat.dispose();
        this.tracers.splice(i, 1);
      } else {
        const k = t.life / t.maxLife;
        t.mat.opacity = k * 0.92;
        t.mesh.scale.x = Math.max(0.2, k);
        t.mesh.scale.y = Math.max(0.2, k);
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
      for (const s of world.sockets) s.occupiedById = null;
    }
    Object.values(this.previews).forEach((p) => {
      p.visible = false;
    });
    this.activePreviewSocket = null;

    for (const t of this.tracers) {
      this.scene.remove(t.mesh);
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
    this.tracerGeo.dispose();
    this.sparkGeo.dispose();
    this.sparkOrangeMat.dispose();
    this.sparkYellowMat.dispose();
    this.previewOrangeMat.dispose();
    this.previewGreenMat.dispose();
    this.previewCyanMat.dispose();
    this.previewWireGreenMat.dispose();
    this.previewWireCyanMat.dispose();
    this.turretConeMat.dispose();
    this.radarScreenTex.dispose();
  }
}
