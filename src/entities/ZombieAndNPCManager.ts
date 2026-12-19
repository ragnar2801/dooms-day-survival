import * as THREE from 'three';
import {
  FLOOR_HEIGHTS,
  FloorIndex,
  GameMaterialLibrary,
  ISoundEngine,
  IWorldManager,
  XRayMarker,
  ZombieType,
} from '../types';
import {
  CLIMBER_SPAWN_POINTS,
  F1_BREACH_TARGETS,
  FIRE_ESCAPE,
  LEAPER_SPAWN_POINTS,
  MURDER_HOLE,
  NPC_GUARD_SPOTS,
  OVERPASS,
  STAIRS,
  STREET_SPAWN_POINTS,
} from '../world/BuildingData';
import type { DefenseCombatBridge, DefenseZombieRef } from './DefenseManager';
import type { CombatTargetInterface, ZombieHitResult } from './PlayerController';

export interface ZombieKillReward {
  scrap: number;
  motors: number;
  cells: number;
  position: THREE.Vector3;
  type: ZombieType;
}

interface ZombieEntity {
  id: string;
  type: ZombieType;
  mesh: THREE.Group;
  bodyPivot: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  bodyMats: THREE.MeshStandardMaterial[];
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  floor: FloorIndex;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  barricadeDamage: number;
  hitRadius: number;
  height: number;
  isAlive: boolean;
  deathTimer: number;
  hitFlashTimer: number;
  slowTimer: number;
  attackCooldown: number;
  animPhase: number;
  waypointIdx: number;
  hasEnteredBuilding: boolean;
  isLeaping: boolean;
  leapTimer: number;
  leapStart: THREE.Vector3;
  leapEnd: THREE.Vector3;
  targetBreachIdx: number;
  targetPillarIdx: number;
}

interface NPCEntity {
  id: string;
  name: string;
  role: 'marksman' | 'engineer' | 'medic';
  mesh: THREE.Group;
  bodyPivot: THREE.Group;
  rightArm: THREE.Group;
  muzzleAnchor: THREE.Object3D;
  muzzleLight: THREE.PointLight;
  position: THREE.Vector3;
  floor: FloorIndex;
  yaw: number;
  fireCooldown: number;
  muzzleFlashTimer: number;
  repairCooldown: number;
  healCooldown: number;
  animPhase: number;
}

interface TracerBoltFX {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

interface LootBurstFX {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface BarricadeBridge {
  getBlockingBarricadeAt(
    pos: THREE.Vector3,
    radius?: number
  ): { socketId: string; position: THREE.Vector3; hp: number } | null;
  damageBarricadeAtSocket(socketId: string, amount: number): boolean;
  repairMostDamagedBarricade(amount: number): boolean;
}

const NPC_ROSTER: ReadonlyArray<{ name: string; role: 'marksman' | 'engineer' | 'medic' }> = [
  { name: 'MAYA', role: 'marksman' },
  { name: 'JAX', role: 'engineer' },
  { name: 'ELENA', role: 'medic' },
];

const ZOMBIE_STATS: Record<
  ZombieType,
  { hp: number; speed: number; damage: number; barricadeDmg: number; radius: number; height: number; scrap: number }
> = {
  shambler: { hp: 85, speed: 2.35, damage: 9, barricadeDmg: 16, radius: 0.5, height: 1.85, scrap: 12 },
  climber: { hp: 70, speed: 3.15, damage: 11, barricadeDmg: 18, radius: 0.46, height: 1.75, scrap: 18 },
  leaper: { hp: 105, speed: 4.15, damage: 14, barricadeDmg: 22, radius: 0.52, height: 1.7, scrap: 24 },
  juggernaut: { hp: 360, speed: 1.75, damage: 24, barricadeDmg: 48, radius: 0.85, height: 2.6, scrap: 55 },
};

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export class ZombieAndNPCManager implements CombatTargetInterface, DefenseCombatBridge {
  private readonly scene: THREE.Scene;
  private readonly materials: GameMaterialLibrary;
  private readonly sound: ISoundEngine;
  private readonly root = new THREE.Group();

  private readonly zombies: ZombieEntity[] = [];
  private readonly npcs: NPCEntity[] = [];
  private readonly tracers: TracerBoltFX[] = [];
  private readonly lootBursts: LootBurstFX[] = [];
  private readonly spawnQueue: ZombieType[] = [];

  private wave = 1;
  private spawnTimer = 0;
  private spawnInterval = 1.4;
  private nextEntityId = 1;
  private kills = 0;
  private onKillCallback: ((reward: ZombieKillReward) => void) | null = null;
  private onPlayerDamageCallback: ((amount: number) => void) | null = null;

  private readonly tracerGeo: THREE.CylinderGeometry;
  private readonly contactShadowTex: THREE.CanvasTexture;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly scrapGeo = new THREE.BoxGeometry(0.16, 0.12, 0.16);
  private readonly scrapMat = new THREE.MeshBasicMaterial({ color: 0xffa73b, toneMapped: false });
  private readonly npcRaycaster = new THREE.Raycaster();

  constructor(
    scene: THREE.Scene,
    materials: GameMaterialLibrary,
    sound: ISoundEngine
  ) {
    this.scene = scene;
    this.materials = materials;
    this.sound = sound;
    this.root.name = 'zombies-and-npcs-root';
    this.scene.add(this.root);

    this.tracerGeo = new THREE.CylinderGeometry(0.02, 0.032, 1, 6, 1, false);
    this.tracerGeo.rotateX(Math.PI / 2);
    this.contactShadowTex = createContactShadowTexture();
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.68,
    });

    // Start with 1 survivor: Maya on Floor 2 Workshop overlooking the street
    this.addNPC(0, 1);
  }

  setOnKillCallback(cb: (reward: ZombieKillReward) => void): void {
    this.onKillCallback = cb;
  }

  setOnPlayerDamageCallback(cb: (amount: number) => void): void {
    this.onPlayerDamageCallback = cb;
  }

  getKillCount(): number {
    return this.kills;
  }

  getNpcCount(): number {
    return this.npcs.length;
  }

  recruitNPC(assignment: FloorIndex | 'split' = 1): boolean {
    if (this.npcs.length >= NPC_ROSTER.length) return false;
    const idx = this.npcs.length;
    const targetFloor: FloorIndex =
      assignment === 'split' ? (idx === 0 ? 1 : idx === 1 ? 0 : 2) : assignment;
    this.addNPC(idx, targetFloor);
    return true;
  }

  private addShadowDisc(parent: THREE.Group, scale = 1.2): void {
    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(scale, scale).rotateX(-Math.PI / 2),
      this.shadowMat
    );
    disc.position.y = 0.025;
    parent.add(disc);
  }

  private addNPC(rosterIndex: number, floor: FloorIndex): void {
    const info = NPC_ROSTER[rosterIndex];
    const spots = NPC_GUARD_SPOTS[floor];
    const spot = spots[rosterIndex % spots.length];

    const mesh = new THREE.Group();
    mesh.name = `npc-${info.name.toLowerCase()}`;
    const bodyPivot = new THREE.Group();
    mesh.add(bodyPivot);
    this.addShadowDisc(mesh, 1.25);

    const coatMat = new THREE.MeshStandardMaterial({
      color: info.role === 'medic' ? 0x2c4858 : info.role === 'engineer' ? 0x42382c : 0x2c3645,
      roughness: 0.72,
      metalness: 0.16,
    });
    const cyanHoloMat = new THREE.MeshBasicMaterial({ color: 0x42ebff, toneMapped: false });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc89a78, roughness: 0.72 });

    // Sculpted Capsule legs
    for (const sx of [-0.145, 0.145]) {
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.62, 6, 10), this.materials.darkPolymer);
      leg.position.set(sx, 0.44, 0);
      leg.castShadow = true;
      bodyPivot.add(leg);
    }

    // Sculpted Torso + Tactical Vest
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.32, 8, 12), coatMat);
    torso.scale.set(1.08, 1, 0.72);
    torso.position.set(0, 1.18, 0);
    torso.castShadow = true;
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.24), this.materials.darkPolymer);
    vest.position.set(0, 1.22, -0.04);
    bodyPivot.add(torso, vest);

    // Glowing HDR Cyan Holo-Armbands (unmistakable ally silhouette!)
    for (const sx of [-0.3, 0.3]) {
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.095, 0.025, 6, 14).rotateX(Math.PI / 2),
        cyanHoloMat
      );
      band.position.set(sx, 1.36, 0);
      bodyPivot.add(band);
    }

    // Sculpted Head + Rounded Tactical Helmet with HDR cyan stripe
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), skinMat);
    head.position.set(0, 1.66, 0);
    head.castShadow = true;
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.175, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
      this.materials.darkPolymer
    );
    helmet.position.set(0, 1.69, 0.01);
    const capStripe = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.032, 0.29), cyanHoloMat);
    capStripe.position.set(0, 1.85, 0);
    bodyPivot.add(head, helmet, capStripe);

    // Left support arm
    const leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.34, 6, 8), coatMat);
    leftArm.position.set(-0.31, 1.22, -0.14);
    leftArm.rotation.x = 0.85;
    bodyPivot.add(leftArm);

    // Right rifle arm + HDR cyan optic rifle
    const rightArm = new THREE.Group();
    rightArm.position.set(0.31, 1.36, 0);
    const rSleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.34, 6, 8), coatMat);
    rSleeve.position.set(0, -0.12, -0.2);
    rSleeve.rotation.x = Math.PI * 0.42;
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.64), this.materials.darkPolymer);
    gun.position.set(0, -0.14, -0.52);
    const gunCyan = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.035, 0.24), cyanHoloMat);
    gunCyan.position.set(0, -0.075, -0.46);
    const muzzleAnchor = new THREE.Object3D();
    muzzleAnchor.position.set(0, -0.12, -0.86);
    const muzzleLight = new THREE.PointLight(0x3ce8ff, 0, 9, 2);
    muzzleAnchor.add(muzzleLight);
    rightArm.add(rSleeve, gun, gunCyan, muzzleAnchor);
    bodyPivot.add(rightArm);

    const pos = new THREE.Vector3(spot.x, spot.y, spot.z);
    const yaw = Math.atan2(-(spot.lookX - spot.x), -(spot.lookZ - spot.z));
    mesh.position.copy(pos);
    mesh.rotation.y = yaw;
    this.root.add(mesh);

    this.npcs.push({
      id: `npc-${info.name.toLowerCase()}`,
      name: info.name,
      role: info.role,
      mesh,
      bodyPivot,
      rightArm,
      muzzleAnchor,
      muzzleLight,
      position: pos,
      floor,
      yaw,
      fireCooldown: 0.4 + Math.random() * 0.5,
      muzzleFlashTimer: 0,
      repairCooldown: 2.0,
      healCooldown: 1.5,
      animPhase: Math.random() * Math.PI * 2,
    });
  }

  // ---------- WAVE SPAWNING ----------

  startWave(wave: number): void {
    this.wave = Math.max(1, wave);
    this.spawnQueue.length = 0;

    const totalCount = 7 + this.wave * 4;
    this.spawnInterval = Math.max(0.42, 1.55 - this.wave * 0.09);
    this.spawnTimer = 0.25;

    for (let i = 0; i < totalCount; i++) {
      const r = Math.random();
      if (this.wave >= 3 && r < 0.14 && i > 2) this.spawnQueue.push('juggernaut');
      else if (this.wave >= 2 && r < 0.34) this.spawnQueue.push('leaper');
      else if (r < 0.52 && this.wave >= 1) this.spawnQueue.push('climber');
      else this.spawnQueue.push('shambler');
    }

    if (this.wave === 1 && !this.spawnQueue.includes('climber')) {
      this.spawnQueue[Math.floor(this.spawnQueue.length / 2)] = 'climber';
    }
    if (this.wave === 2 && !this.spawnQueue.includes('leaper')) {
      this.spawnQueue[2] = 'leaper';
    }
    if (this.wave >= 3 && !this.spawnQueue.includes('juggernaut')) {
      this.spawnQueue[Math.floor(this.spawnQueue.length * 0.7)] = 'juggernaut';
    }
  }

  isWaveCleared(): boolean {
    return this.spawnQueue.length === 0 && this.getAliveCount() === 0;
  }

  getZombiesRemaining(): number {
    return this.spawnQueue.length + this.getAliveCount();
  }

  private getAliveCount(): number {
    let count = 0;
    for (const z of this.zombies) if (z.isAlive) count++;
    return count;
  }

  private spawnZombie(type: ZombieType): void {
    const stats = ZOMBIE_STATS[type];
    const waveHpScale = 1 + (this.wave - 1) * 0.14;
    const id = `z-${this.nextEntityId++}`;

    let spawnPos = new THREE.Vector3(0, 0, 28);
    if (type === 'climber') {
      const sp = CLIMBER_SPAWN_POINTS[Math.floor(Math.random() * CLIMBER_SPAWN_POINTS.length)];
      spawnPos.set(sp.x + (Math.random() - 0.5) * 2.2, sp.y, sp.z + (Math.random() - 0.5) * 2.2);
    } else if (type === 'leaper') {
      const sp = LEAPER_SPAWN_POINTS[Math.floor(Math.random() * LEAPER_SPAWN_POINTS.length)];
      spawnPos.set(sp.x + (Math.random() - 0.5) * 2.0, sp.y, sp.z + (Math.random() - 0.5) * 1.4);
    } else {
      const sp = STREET_SPAWN_POINTS[Math.floor(Math.random() * STREET_SPAWN_POINTS.length)];
      spawnPos.set(sp.x + (Math.random() - 0.5) * 3.8, sp.y, sp.z + (Math.random() - 0.5) * 3.8);
    }

    const built = this.buildZombieMesh(type);
    built.mesh.position.copy(spawnPos);
    this.root.add(built.mesh);

    let bestBreach = 0;
    let bestDist = Infinity;
    for (let i = 0; i < F1_BREACH_TARGETS.length; i++) {
      const b = F1_BREACH_TARGETS[i];
      const d = Math.hypot(b.outsideX - spawnPos.x, b.outsideZ - spawnPos.z);
      if (d < bestDist) {
        bestDist = d;
        bestBreach = i;
      }
    }

    this.zombies.push({
      id,
      type,
      mesh: built.mesh,
      bodyPivot: built.bodyPivot,
      leftArm: built.leftArm,
      rightArm: built.rightArm,
      leftLeg: built.leftLeg,
      rightLeg: built.rightLeg,
      bodyMats: built.bodyMats,
      position: spawnPos,
      velocity: new THREE.Vector3(),
      floor: 0,
      hp: Math.round(stats.hp * waveHpScale),
      maxHp: Math.round(stats.hp * waveHpScale),
      speed: stats.speed * (0.94 + Math.random() * 0.14),
      damage: stats.damage,
      barricadeDamage: stats.barricadeDmg,
      hitRadius: stats.radius,
      height: stats.height,
      isAlive: true,
      deathTimer: 0,
      hitFlashTimer: 0,
      slowTimer: 0,
      attackCooldown: 0.4,
      animPhase: Math.random() * Math.PI * 2,
      waypointIdx: 0,
      hasEnteredBuilding: false,
      isLeaping: false,
      leapTimer: 0,
      leapStart: new THREE.Vector3(),
      leapEnd: new THREE.Vector3(),
      targetBreachIdx: bestBreach,
      targetPillarIdx: Math.floor(Math.random() * 4),
    });
  }

  private buildZombieMesh(type: ZombieType) {
    const mesh = new THREE.Group();
    const bodyPivot = new THREE.Group();
    mesh.add(bodyPivot);

    const scale =
      type === 'juggernaut' ? 1.42 : type === 'climber' ? 0.94 : type === 'leaper' ? 0.96 : 1.0;
    bodyPivot.scale.setScalar(scale);
    this.addShadowDisc(mesh, type === 'juggernaut' ? 2.15 : 1.2);

    const skinColor =
      type === 'shambler'
        ? 0x617556
        : type === 'climber'
          ? 0x4b5c5b
          : type === 'leaper'
            ? 0x73594a
            : 0x3e444d;
    const clothColor =
      type === 'shambler'
        ? 0x312c28
        : type === 'climber'
          ? 0x1e2428
          : type === 'leaper'
            ? 0x36241f
            : 0x1d2126;
    const eyeColor =
      type === 'shambler'
        ? 0xc2ff6e
        : type === 'climber'
          ? 0xe2ff36
          : type === 'leaper'
            ? 0xffa624
            : 0xff4c1a;

    const skinMat = new THREE.MeshStandardMaterial({
      color: skinColor,
      roughness: 0.82,
      metalness: 0.06,
    });
    const clothMat = new THREE.MeshStandardMaterial({
      color: clothColor,
      roughness: 0.9,
      metalness: 0.1,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: eyeColor, toneMapped: false });
    const bodyMats = [skinMat, clothMat];

    // Sculpted gaunt Capsule legs
    const buildZLeg = (side: -1 | 1) => {
      const leg = new THREE.Group();
      leg.position.set(side * 0.145, 0.82, 0);
      const limb = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.62, 6, 8), clothMat);
      limb.position.y = -0.4;
      limb.castShadow = true;
      leg.add(limb);
      return leg;
    };
    const leftLeg = buildZLeg(-1);
    const rightLeg = buildZLeg(1);

    // Hunched sculpted torso & spine
    const torso = new THREE.Mesh(
      new THREE.CapsuleGeometry(type === 'juggernaut' ? 0.32 : 0.21, 0.36, 8, 12),
      clothMat
    );
    torso.scale.set(type === 'juggernaut' ? 1.25 : 1.05, 1, 0.72);
    torso.position.set(0, 1.15, 0.04);
    torso.rotation.x = type === 'leaper' ? 0.38 : 0.18;
    torso.castShadow = true;

    const hump = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), skinMat);
    hump.position.set(0, 1.38, -0.09);
    bodyPivot.add(leftLeg, rightLeg, torso, hump);

    // Archetype signature sculpted details
    if (type === 'juggernaut') {
      // Welded scrap pauldrons + exposed rebar spikes + molten-orange furnace chest reactor core!
      for (const sx of [-0.46, 0.46]) {
        const plate = new THREE.Mesh(
          new THREE.BoxGeometry(0.28, 0.26, 0.4),
          this.materials.scrapMetal
        );
        plate.position.set(sx, 1.4, 0);
        plate.castShadow = true;
        const spike = new THREE.Mesh(
          new THREE.ConeGeometry(0.04, 0.24, 6),
          this.materials.hazardOrange
        );
        spike.position.set(sx * 1.1, 1.59, 0);
        bodyPivot.add(plate, spike);
      }
      const coreRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.16, 0.032, 8, 16),
        this.materials.scrapMetal
      );
      coreRing.position.set(0, 1.18, 0.22);
      const coreMat = new THREE.MeshBasicMaterial({ color: 0xff621a, toneMapped: false });
      const core = new THREE.Mesh(
        new THREE.CylinderGeometry(0.145, 0.145, 0.08, 14).rotateX(Math.PI / 2),
        coreMat
      );
      core.position.set(0, 1.18, 0.215);
      // Twin rear furnace exhaust stacks
      for (const sx of [-0.18, 0.18]) {
        const stack = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.065, 0.56, 8),
          this.materials.scrapMetal
        );
        stack.position.set(sx, 1.52, -0.24);
        bodyPivot.add(stack);
      }
      bodyPivot.add(coreRing, core);
    } else if (type === 'leaper') {
      // Jagged dorsal orange spines for predatory crouch read
      for (let i = 0; i < 4; i++) {
        const spine = new THREE.Mesh(
          new THREE.ConeGeometry(0.042, 0.22, 6),
          this.materials.hazardOrange
        );
        spine.position.set(0, 1.0 + i * 0.15, -0.18 + i * 0.05);
        spine.rotation.x = -0.55;
        bodyPivot.add(spine);
      }
    } else if (type === 'shambler') {
      // Torn hanging jacket flap silhouette
      const flap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.28, 0.08), clothMat);
      flap.position.set(0, 0.85, -0.14);
      flap.rotation.x = 0.22;
      bodyPivot.add(flap);
    }

    // Tapered cranium + protruding jaw + sunken HDR glowing eyes
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.155, 12, 10), skinMat);
    skull.position.set(0, 1.63, 0.11);
    skull.scale.set(0.92, 1.04, 1.08);
    skull.castShadow = true;
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.15), skinMat);
    jaw.position.set(0, 1.52, 0.18);
    const eyeGeo = new THREE.SphereGeometry(0.032, 8, 8);
    const lEye = new THREE.Mesh(eyeGeo, eyeMat);
    lEye.position.set(-0.062, 1.65, 0.245);
    const rEye = new THREE.Mesh(eyeGeo, eyeMat);
    rEye.position.set(0.062, 1.65, 0.245);
    bodyPivot.add(skull, jaw, lEye, rEye);

    // Outstretched swaying Capsule arms (with elongated claws on Climbers!)
    const buildZArm = (side: -1 | 1) => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.34, 1.38, 0.06);
      const limb = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.44, 6, 8), skinMat);
      limb.position.set(0, -0.12, 0.24);
      limb.rotation.x = -1.25;
      limb.castShadow = true;
      arm.add(limb);
      if (type === 'climber') {
        const claw = new THREE.Mesh(
          new THREE.ConeGeometry(0.032, 0.2, 5).rotateX(Math.PI / 2),
          this.materials.hazardOrange
        );
        claw.position.set(0, -0.2, 0.56);
        arm.add(claw);
      }
      return arm;
    };
    const leftArm = buildZArm(-1);
    const rightArm = buildZArm(1);
    bodyPivot.add(leftArm, rightArm);

    return { mesh, bodyPivot, leftArm, rightArm, leftLeg, rightLeg, bodyMats };
  }

  // ---------- COMBAT & DEFENSE BRIDGE INTERFACES ----------

  getAliveZombies(): DefenseZombieRef[] {
    const out: DefenseZombieRef[] = [];
    for (const z of this.zombies) {
      if (z.isAlive) {
        out.push({ id: z.id, position: z.position, floor: z.floor, hp: z.hp, isAlive: z.isAlive });
      }
    }
    return out;
  }

  slowZombie(id: string, duration: number): void {
    const z = this.zombies.find((e) => e.id === id);
    if (z && z.isAlive) z.slowTimer = Math.max(z.slowTimer, duration);
  }

  raycastZombies(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number
  ): { id: string; point: THREE.Vector3; distance: number; isHeadshot: boolean } | null {
    let closest: { id: string; point: THREE.Vector3; distance: number; isHeadshot: boolean } | null = null;
    let bestT = maxDist;

    for (const z of this.zombies) {
      if (!z.isAlive) continue;
      const headCenter = new THREE.Vector3(z.position.x, z.position.y + z.height * 0.86, z.position.z);
      const bodyCenter = new THREE.Vector3(z.position.x, z.position.y + z.height * 0.45, z.position.z);

      const tHead = this.intersectRaySphere(origin, dir, headCenter, z.hitRadius * 0.72);
      if (tHead !== null && tHead >= 0 && tHead < bestT) {
        bestT = tHead;
        closest = {
          id: z.id,
          point: origin.clone().addScaledVector(dir, tHead),
          distance: tHead,
          isHeadshot: true,
        };
        continue;
      }

      const tBody = this.intersectRaySphere(origin, dir, bodyCenter, z.hitRadius * 1.15);
      if (tBody !== null && tBody >= 0 && tBody < bestT) {
        bestT = tBody;
        closest = {
          id: z.id,
          point: origin.clone().addScaledVector(dir, tBody),
          distance: tBody,
          isHeadshot: false,
        };
      }
    }
    return closest;
  }

  private intersectRaySphere(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    center: THREE.Vector3,
    radius: number
  ): number | null {
    const ocX = origin.x - center.x;
    const ocY = origin.y - center.y;
    const ocZ = origin.z - center.z;
    const b = ocX * dir.x + ocY * dir.y + ocZ * dir.z;
    const c = ocX * ocX + ocY * ocY + ocZ * ocZ - radius * radius;
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    return t >= 0 ? t : null;
  }

  damageZombie(
    id: string,
    damage: number,
    knockbackDir: THREE.Vector3,
    knockbackForce: number
  ): { killed: boolean; position: THREE.Vector3 } | null {
    const z = this.zombies.find((e) => e.id === id);
    if (!z || !z.isAlive) return null;

    z.hp -= damage;
    z.hitFlashTimer = 0.14;
    for (const m of z.bodyMats) {
      m.emissive.setHex(0xff3d2e);
      m.emissiveIntensity = 0.85;
    }

    const kbResist = z.type === 'juggernaut' ? 0.25 : 1.0;
    z.velocity.x += knockbackDir.x * knockbackForce * kbResist;
    z.velocity.z += knockbackDir.z * knockbackForce * kbResist;

    this.sound.playZombieHit();

    if (z.hp <= 0) {
      z.hp = 0;
      z.isAlive = false;
      z.deathTimer = 1.65;
      this.kills += 1;

      const stats = ZOMBIE_STATS[z.type];
      const motors = z.type === 'juggernaut' ? 1 : Math.random() < 0.14 ? 1 : 0;
      const cells = z.type === 'juggernaut' ? 1 : Math.random() < 0.08 ? 1 : 0;

      this.spawnLootBurst(
        z.position.clone().add(new THREE.Vector3(0, 0.9, 0)),
        z.type === 'juggernaut' ? 8 : 3
      );

      if (this.onKillCallback) {
        this.onKillCallback({
          scrap: stats.scrap,
          motors,
          cells,
          position: z.position.clone(),
          type: z.type,
        });
      }
      return { killed: true, position: z.position.clone() };
    }
    return { killed: false, position: z.position.clone() };
  }

  damageZombiesAlongSegment(
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number,
    damage: number,
    knockbackForce: number,
    ignoreIds: Set<string>
  ): ZombieHitResult[] {
    const results: ZombieHitResult[] = [];
    const ab = b.clone().sub(a);
    const abLenSq = ab.lengthSq();
    const dir = abLenSq > 0.0001 ? ab.clone().normalize() : new THREE.Vector3(0, 0, -1);

    for (const z of this.zombies) {
      if (!z.isAlive || ignoreIds.has(z.id)) continue;
      const center = new THREE.Vector3(z.position.x, z.position.y + z.height * 0.5, z.position.z);
      const t =
        abLenSq > 0.0001
          ? THREE.MathUtils.clamp(center.clone().sub(a).dot(ab) / abLenSq, 0, 1)
          : 0;
      const closest = a.clone().addScaledVector(ab, t);
      if (closest.distanceTo(center) <= radius + z.hitRadius) {
        const res = this.damageZombie(z.id, damage, dir, knockbackForce);
        if (res) {
          results.push({
            id: z.id,
            position: res.position.add(new THREE.Vector3(0, 1.0, 0)),
            distance: a.distanceTo(closest),
            killed: res.killed,
            isHeadshot: false,
          });
        }
      }
    }
    return results;
  }

  // ---------- MAIN TICK ----------

  update(
    dt: number,
    isSiege: boolean,
    world: IWorldManager,
    defenses: BarricadeBridge,
    playerPos: THREE.Vector3,
    playerFloor: FloorIndex,
    npcFloorAssignment: FloorIndex | 'split',
    paintedZombieId: string | null
  ): void {
    const clampedDt = Math.min(dt, 0.05);

    if (isSiege && this.spawnQueue.length > 0) {
      this.spawnTimer -= clampedDt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = this.spawnInterval;
        const nextType = this.spawnQueue.shift();
        if (nextType) this.spawnZombie(nextType);
      }
    }

    this.updateZombies(clampedDt, world, defenses, playerPos, playerFloor);
    this.updateNPCs(clampedDt, world, defenses, npcFloorAssignment, paintedZombieId);
    this.updateFX(clampedDt);
  }

  private updateZombies(
    dt: number,
    world: IWorldManager,
    defenses: BarricadeBridge,
    playerPos: THREE.Vector3,
    playerFloor: FloorIndex
  ): void {
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];

      if (!z.isAlive) {
        z.deathTimer -= dt;
        z.bodyPivot.rotation.x = THREE.MathUtils.lerp(z.bodyPivot.rotation.x, -Math.PI * 0.48, dt * 6.5);
        if (z.deathTimer < 0.7) {
          z.position.y -= dt * 0.65;
          z.mesh.position.copy(z.position);
        }
        if (z.deathTimer <= 0) {
          this.root.remove(z.mesh);
          this.zombies.splice(i, 1);
        }
        continue;
      }

      if (z.hitFlashTimer > 0) {
        z.hitFlashTimer -= dt;
        if (z.hitFlashTimer <= 0) {
          for (const m of z.bodyMats) {
            m.emissive.setHex(0x000000);
            m.emissiveIntensity = 0;
          }
        }
      }

      z.slowTimer = Math.max(0, z.slowTimer - dt);
      z.attackCooldown = Math.max(0, z.attackCooldown - dt);
      const speedMult = z.slowTimer > 0 ? 0.45 : 1.0;

      z.velocity.x *= Math.exp(-8 * dt);
      z.velocity.z *= Math.exp(-8 * dt);
      z.position.x += z.velocity.x * dt;
      z.position.z += z.velocity.z * dt;

      let targetPt = new THREE.Vector3(playerPos.x, z.position.y, playerPos.z);
      let attackBarricade = false;
      let attackPillar = false;

      if (z.isLeaping) {
        z.leapTimer += dt * 1.45;
        const t = Math.min(1, z.leapTimer);
        z.position.lerpVectors(z.leapStart, z.leapEnd, t);
        z.position.y += Math.sin(t * Math.PI) * 2.15;
        if (t >= 1) {
          z.isLeaping = false;
          z.hasEnteredBuilding = true;
          z.floor = z.leapEnd.y > FLOOR_HEIGHTS[2] - 0.8 ? 2 : 1;
        }
      } else if (z.type === 'climber' && !z.hasEnteredBuilding) {
        const path = FIRE_ESCAPE.climberPath;
        const wp = path[Math.min(z.waypointIdx, path.length - 1)];
        targetPt.set(wp.x, wp.y, wp.z);
        if (z.position.distanceTo(targetPt) < 0.85) {
          if (z.waypointIdx === 2) {
            const block = defenses.getBlockingBarricadeAt(z.position, 2.2);
            if (block) {
              attackBarricade = true;
              if (z.attackCooldown <= 0) {
                z.attackCooldown = 1.05;
                defenses.damageBarricadeAtSocket(block.socketId, z.barricadeDamage);
              }
            } else if (playerFloor === 1) {
              z.hasEnteredBuilding = true;
              z.floor = 1;
              z.position.x = -8.6;
            } else {
              z.waypointIdx++;
            }
          } else if (z.waypointIdx >= path.length - 1) {
            z.hasEnteredBuilding = true;
            z.floor = 2;
            z.position.x = -8.6;
            z.position.y = FLOOR_HEIGHTS[2];
          } else {
            z.waypointIdx++;
          }
        }
      } else if (z.type === 'leaper' && !z.hasEnteredBuilding) {
        const path = OVERPASS.leaperPath;
        const wp = path[Math.min(z.waypointIdx, path.length - 1)];
        targetPt.set(wp.x, wp.y, wp.z);
        if (z.position.distanceTo(targetPt) < 0.95) {
          if (z.waypointIdx >= path.length - 1) {
            z.isLeaping = true;
            z.leapTimer = 0;
            z.leapStart.copy(z.position);
            if (playerFloor === 2 && Math.random() > 0.45) {
              z.leapEnd.set(OVERPASS.roofLeapTarget.x, OVERPASS.roofLeapTarget.y, OVERPASS.roofLeapTarget.z);
            } else {
              z.leapEnd.set(OVERPASS.leapTarget.x, OVERPASS.leapTarget.y, OVERPASS.leapTarget.z);
            }
          } else {
            z.waypointIdx++;
          }
        }
      } else if (!z.hasEnteredBuilding) {
        const breach = F1_BREACH_TARGETS[z.targetBreachIdx];
        const outsidePt = new THREE.Vector3(breach.outsideX, 0, breach.outsideZ);
        const insidePt = new THREE.Vector3(breach.insideX, 0, breach.insideZ);
        if (Math.hypot(z.position.x - outsidePt.x, z.position.z - outsidePt.z) > 1.35) {
          targetPt.copy(outsidePt);
        } else {
          const block = defenses.getBlockingBarricadeAt(outsidePt, 1.9);
          if (block) {
            attackBarricade = true;
            targetPt.copy(block.position);
            if (z.attackCooldown <= 0) {
              z.attackCooldown = 1.05;
              defenses.damageBarricadeAtSocket(block.socketId, z.barricadeDamage);
            }
          } else {
            targetPt.copy(insidePt);
            if (Math.hypot(z.position.x - insidePt.x, z.position.z - insidePt.z) < 1.15) {
              z.hasEnteredBuilding = true;
              z.floor = 0;
            }
          }
        }
      } else {
        if (z.floor === playerFloor) {
          targetPt.set(playerPos.x, z.position.y, playerPos.z);
        } else if (z.floor === 0) {
          const mhCenterX = (MURDER_HOLE.minX + MURDER_HOLE.maxX) * 0.5;
          const mhCenterZ = (MURDER_HOLE.minZ + MURDER_HOLE.maxZ) * 0.5;
          const pillar = world.pillarPositions[z.targetPillarIdx % world.pillarPositions.length];
          if (z.type === 'juggernaut' && pillar) {
            targetPt.set(pillar.x, 0, pillar.z);
            if (Math.hypot(z.position.x - pillar.x, z.position.z - pillar.z) < 1.45) {
              attackPillar = true;
              if (z.attackCooldown <= 0) {
                z.attackCooldown = 1.25;
                world.damagePillar(3.6);
              }
            }
          } else if (z.targetPillarIdx % 3 === 0 && STAIRS[0]) {
            const stair = STAIRS[0];
            if (z.position.z > stair.zEnd + 0.5 && Math.abs(z.position.x - 8.0) < 2.2) {
              targetPt.set(8.0, 0, stair.zEnd);
              const t = THREE.MathUtils.clamp((z.position.z - stair.zStart) / (stair.zEnd - stair.zStart), 0, 1);
              z.position.y = stair.yStart + t * (stair.yEnd - stair.yStart);
              if (t >= 0.96) {
                z.floor = 1;
                z.position.y = FLOOR_HEIGHTS[1];
              }
            } else {
              targetPt.set(8.0, 0, stair.zStart + 0.4);
            }
          } else {
            targetPt.set(
              mhCenterX + Math.sin(z.animPhase * 0.4) * 1.4,
              0,
              mhCenterZ + Math.cos(z.animPhase * 0.4) * 1.4
            );
            if (pillar && Math.hypot(z.position.x - pillar.x, z.position.z - pillar.z) < 1.65) {
              attackPillar = true;
              if (z.attackCooldown <= 0) {
                z.attackCooldown = 1.4;
                world.damagePillar(1.2);
              }
            } else if (
              Math.hypot(z.position.x - mhCenterX, z.position.z - mhCenterZ) < 2.1 &&
              z.attackCooldown <= 0
            ) {
              z.attackCooldown = 2.6;
              world.damagePillar(0.6);
            }
          }
        } else {
          targetPt.set(playerPos.x, z.position.y, playerPos.z);
        }
      }

      if (!z.isLeaping && !attackBarricade && !attackPillar) {
        const dx = targetPt.x - z.position.x;
        const dy = targetPt.y - z.position.y;
        const dz = targetPt.z - z.position.z;
        const dLen = Math.hypot(dx, dy, dz);
        if (dLen > 0.2) {
          const step = z.speed * speedMult * dt;
          z.position.x += (dx / dLen) * step;
          z.position.z += (dz / dLen) * step;
          if (z.type === 'climber' || z.type === 'leaper') z.position.y += (dy / dLen) * step;
          z.mesh.rotation.y = Math.atan2(dx, dz);
        }
      } else {
        const dx = targetPt.x - z.position.x;
        const dz = targetPt.z - z.position.z;
        if (Math.hypot(dx, dz) > 0.05) z.mesh.rotation.y = Math.atan2(dx, dz);
      }

      for (let j = i - 1; j >= Math.max(0, i - 12); j--) {
        const other = this.zombies[j];
        if (!other.isAlive || Math.abs(other.position.y - z.position.y) > 1.5) continue;
        const sx = z.position.x - other.position.x;
        const sz = z.position.z - other.position.z;
        const dSq = sx * sx + sz * sz;
        const minSep = (z.hitRadius + other.hitRadius) * 1.1;
        if (dSq > 0.0001 && dSq < minSep * minSep) {
          const d = Math.sqrt(dSq);
          const push = (minSep - d) * 0.5 * dt * 5;
          z.position.x += (sx / d) * push;
          z.position.z += (sz / d) * push;
        }
      }

      if (
        z.position.distanceTo(playerPos) < z.hitRadius + 1.05 &&
        Math.abs(z.position.y - playerPos.y) < 1.65 &&
        z.attackCooldown <= 0
      ) {
        z.attackCooldown = 1.0;
        if (this.onPlayerDamageCallback) this.onPlayerDamageCallback(z.damage);
      }

      z.animPhase += dt * z.speed * speedMult * 2.1;
      z.leftLeg.rotation.x = Math.sin(z.animPhase) * 0.52;
      z.rightLeg.rotation.x = -Math.sin(z.animPhase) * 0.52;
      const lunge =
        attackBarricade || attackPillar
          ? Math.sin(z.animPhase * 3.0) * 0.45
          : Math.sin(z.animPhase) * 0.22;
      z.leftArm.rotation.x = lunge;
      z.rightArm.rotation.x = -lunge;
      z.bodyPivot.position.y = Math.abs(Math.sin(z.animPhase)) * 0.04;
      z.mesh.position.copy(z.position);
    }
  }

  private updateNPCs(
    dt: number,
    world: IWorldManager,
    defenses: BarricadeBridge,
    assignment: FloorIndex | 'split',
    paintedZombieId: string | null
  ): void {
    const envTargets = world.getRaycastTargets();

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      npc.animPhase += dt * 1.8;
      npc.fireCooldown = Math.max(0, npc.fireCooldown - dt);
      npc.repairCooldown = Math.max(0, npc.repairCooldown - dt);
      npc.healCooldown = Math.max(0, npc.healCooldown - dt);

      if (npc.muzzleFlashTimer > 0) {
        npc.muzzleFlashTimer -= dt;
        if (npc.muzzleFlashTimer <= 0) npc.muzzleLight.intensity = 0;
      }

      const desiredFloor: FloorIndex =
        assignment === 'split' ? (i === 0 ? 1 : i === 1 ? 0 : 2) : assignment;
      if (npc.floor !== desiredFloor) {
        npc.floor = desiredFloor;
        const spot = NPC_GUARD_SPOTS[desiredFloor][i % NPC_GUARD_SPOTS[desiredFloor].length];
        npc.position.set(spot.x, spot.y, spot.z);
        npc.mesh.position.copy(npc.position);
      }

      if (npc.repairCooldown <= 0) {
        npc.repairCooldown = npc.role === 'engineer' ? 2.4 : 5.0;
        defenses.repairMostDamagedBarricade(npc.role === 'engineer' ? 18 : 8);
      }

      npc.bodyPivot.position.y = Math.sin(npc.animPhase) * 0.018;

      const origin = npc.position.clone().add(new THREE.Vector3(0, 1.38, 0));
      let bestTarget: ZombieEntity | null = null;
      let bestScore = Infinity;

      for (const z of this.zombies) {
        if (!z.isAlive) continue;
        const d = origin.distanceTo(z.position);
        if (d > 34) continue;
        const score = z.id === paintedZombieId ? d * 0.1 : d;
        if (score < bestScore) {
          bestScore = score;
          bestTarget = z;
        }
      }

      if (!bestTarget) continue;

      const aimPos = bestTarget.position.clone().add(new THREE.Vector3(0, 1.05, 0));
      const dir = aimPos.clone().sub(origin).normalize();
      npc.yaw = Math.atan2(-dir.x, -dir.z);
      npc.mesh.rotation.y = npc.yaw;

      if (npc.fireCooldown <= 0) {
        const dist = origin.distanceTo(aimPos);
        this.npcRaycaster.set(origin, dir);
        this.npcRaycaster.far = Math.max(0.5, dist - 0.6);
        const blocked = this.npcRaycaster.intersectObjects(envTargets, true);
        if (blocked.length === 0) {
          npc.fireCooldown = npc.role === 'marksman' ? 0.68 : 0.92;
          npc.muzzleFlashTimer = 0.055;
          npc.muzzleLight.intensity = 5.2;

          const muzzleWorld = new THREE.Vector3();
          npc.muzzleAnchor.getWorldPosition(muzzleWorld);
          this.spawnTracerBolt(muzzleWorld, aimPos, 0x3ce8ff, 1.15, 0.1);
          this.damageZombie(bestTarget.id, npc.role === 'marksman' ? 30 : 20, dir, 1.8);
        }
      }
    }
  }

  getMedicHealAmount(playerPos: THREE.Vector3, dt: number): number {
    for (const npc of this.npcs) {
      if (npc.role === 'medic' && npc.position.distanceTo(playerPos) < 10.5) {
        return 3.5 * dt;
      }
    }
    return 0;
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
      opacity: 0.96,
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

  private spawnLootBurst(pos: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.scrapGeo, this.scrapMat);
      mesh.position.copy(pos);
      this.scene.add(mesh);
      this.lootBursts.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 3.8,
          2.8 + Math.random() * 2.5,
          (Math.random() - 0.5) * 3.8
        ),
        life: 0.65 + Math.random() * 0.25,
        maxLife: 0.9,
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

    for (let i = this.lootBursts.length - 1; i >= 0; i--) {
      const b = this.lootBursts[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.scene.remove(b.mesh);
        this.lootBursts.splice(i, 1);
      } else {
        b.vel.y -= 7.5 * dt;
        b.mesh.position.addScaledVector(b.vel, dt);
        b.mesh.rotation.x += dt * 6;
        b.mesh.rotation.y += dt * 8;
        b.mesh.scale.setScalar(Math.max(0.1, b.life / b.maxLife));
      }
    }
  }

  getRadarBlips(playerPos: THREE.Vector3): Array<{ dx: number; dz: number; floor: FloorIndex; kind: 'zombie' | 'ally' | 'crate' }> {
    const blips: Array<{ dx: number; dz: number; floor: FloorIndex; kind: 'zombie' | 'ally' | 'crate' }> = [];
    for (const z of this.zombies) {
      if (!z.isAlive) continue;
      blips.push({
        dx: z.position.x - playerPos.x,
        dz: z.position.z - playerPos.z,
        floor: z.floor,
        kind: 'zombie',
      });
    }
    for (const npc of this.npcs) {
      blips.push({
        dx: npc.position.x - playerPos.x,
        dz: npc.position.z - playerPos.z,
        floor: npc.floor,
        kind: 'ally',
      });
    }
    return blips;
  }

  getXRayMarkers(): XRayMarker[] {
    const markers: XRayMarker[] = [];
    for (const npc of this.npcs) {
      markers.push({
        id: `ally-${npc.id}`,
        kind: 'ally',
        label: `ALLY: ${npc.name} · F${npc.floor + 1}`,
        worldPos: npc.position.clone().add(new THREE.Vector3(0, 2.25, 0)),
        floor: npc.floor,
        severity: 'normal',
      });
    }
    return markers;
  }

  reset(): void {
    for (const z of this.zombies) this.root.remove(z.mesh);
    this.zombies.length = 0;
    this.spawnQueue.length = 0;
    for (const npc of this.npcs) this.root.remove(npc.mesh);
    this.npcs.length = 0;
    for (const t of this.tracers) {
      this.scene.remove(t.mesh);
      t.mat.dispose();
    }
    this.tracers.length = 0;
    for (const b of this.lootBursts) this.scene.remove(b.mesh);
    this.lootBursts.length = 0;
    this.kills = 0;
    this.wave = 1;
    this.addNPC(0, 1);
  }

  dispose(): void {
    this.reset();
    this.scene.remove(this.root);
    this.tracerGeo.dispose();
    this.contactShadowTex.dispose();
    this.shadowMat.dispose();
    this.scrapGeo.dispose();
    this.scrapMat.dispose();
  }
}
