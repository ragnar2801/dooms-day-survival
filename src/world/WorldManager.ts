import * as THREE from 'three';
import {
  DefenseSocket,
  FLOOR_HEIGHTS,
  FloorIndex,
  GameMaterialLibrary,
  IWorldManager,
  ScavengeCrate,
  SocketType,
} from '../types';
import {
  BATTERY_BANK_POS,
  BUILDING_BOUNDS,
  CRATE_SPAWN_POINTS,
  FIRE_ESCAPE,
  FLOOR_Y,
  inRect,
  KIT_TRAY_POS,
  MURDER_HOLE,
  OVERPASS,
  PILLAR_POSITIONS,
  POWER_HUBS,
  PRINTER_POS,
  sampleStairHeight,
  STAIR_OPENINGS,
  STAIRS,
  WALL_OPENINGS,
  WINCH_SHAFT,
  WINCH_XZ,
  WORLD_BOUNDS,
} from './BuildingData';

interface PillarVisual {
  group: THREE.Group;
  crackMat: THREE.MeshBasicMaterial;
  rubbleGroup: THREE.Group;
  beaconMat: THREE.MeshBasicMaterial;
}

interface SpotlightRig {
  pivot: THREE.Group;
  coneMat: THREE.ShaderMaterial;
  baseYaw: number;
  sweepAmp: number;
  speed: number;
  phase: number;
}

interface SocketVisual {
  socket: DefenseSocket;
  mat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  beacon: THREE.Mesh;
  beaconMat: THREE.ShaderMaterial;
  lockRing: THREE.Mesh;
  lockRingMat: THREE.MeshBasicMaterial;
  baseColor: number;
}

interface FireRig {
  group: THREE.Group;
  tongues: THREE.Mesh[];
  light: THREE.PointLight;
  phase: number;
  baseIntensity: number;
}

export class WorldManager implements IWorldManager {
  public readonly group = new THREE.Group();
  public readonly sockets: DefenseSocket[] = [];
  public readonly crates: ScavengeCrate[] = [];
  public readonly printerPos = new THREE.Vector3(PRINTER_POS.x, PRINTER_POS.y, PRINTER_POS.z);
  public readonly winchXZ = { x: WINCH_XZ.x, z: WINCH_XZ.z };
  public readonly pillarPositions: THREE.Vector3[] = PILLAR_POSITIONS.map(
    (p) => new THREE.Vector3(p.x, 0, p.z)
  );
  public structuralIntegrity = 100;

  private readonly materials: GameMaterialLibrary;
  private readonly raycastTargets: THREE.Object3D[] = [];
  private readonly pillarVisuals: PillarVisual[] = [];
  private readonly socketVisuals: SocketVisual[] = [];
  private readonly spotlights: SpotlightRig[] = [];
  private readonly hazardLights: THREE.MeshBasicMaterial[] = [];
  private readonly streetFires: FireRig[] = [];
  private readonly dustShaftMats: THREE.ShaderMaterial[] = [];

  // Active socket highlight state driven by Engineer Mode
  private highlightKitType: SocketType | null = null;
  private highlightFloor: FloorIndex = 1;
  private highlightLockedId: string | null = null;

  // Animated workshop & rooftop elements
  private printerGantryX!: THREE.Group;
  private printerGantryZ!: THREE.Group;
  private laserCyanMat!: THREE.MeshBasicMaterial;
  private laserAmberMat!: THREE.MeshBasicMaterial;
  private printedPart!: THREE.Mesh;
  private printWeldGlow!: THREE.Mesh;
  private winchDrum!: THREE.Mesh;
  private winchHook!: THREE.Group;
  private winchBeaconMats: THREE.MeshBasicMaterial[] = [];
  private turbineBlades!: THREE.Group;
  private aviationBeaconMat!: THREE.MeshBasicMaterial;

  // Atmospheric elements
  private rainLines!: THREE.LineSegments;
  private rainVelocities!: Float32Array;
  private ashPoints!: THREE.Points;
  private skyMat!: THREE.ShaderMaterial;
  private moonLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private interiorLights: THREE.PointLight[] = [];
  private elapsed = 0;

  // Shared helper materials created locally so WorldManager owns their styling
  private readonly localBrickExt: THREE.MeshStandardMaterial;
  private readonly localWood: THREE.MeshStandardMaterial;
  private readonly localAsphalt: THREE.MeshStandardMaterial;
  private readonly localMetal: THREE.MeshStandardMaterial;
  private readonly concreteDark: THREE.MeshStandardMaterial;
  private readonly sandbagMat: THREE.MeshStandardMaterial;
  private readonly rustSteelMat: THREE.MeshStandardMaterial;
  private readonly winchYellowMat: THREE.MeshStandardMaterial;
  private readonly barrelBlueMat: THREE.MeshStandardMaterial;
  private readonly solarMat: THREE.MeshStandardMaterial;
  private readonly carMats: THREE.MeshStandardMaterial[] = [];

  constructor(materials: GameMaterialLibrary) {
    this.materials = materials;
    this.group.name = 'DoomsdayWorld';

    // Reuse shared GameMaterialLibrary instances directly so async TextureLoader
    // upgrades to /assets/tex-*.jpg propagate seamlessly to all world geometry.
    this.localBrickExt = materials.brick;
    this.localWood = materials.woodFloor;
    this.localAsphalt = materials.asphalt;
    this.localMetal = materials.scrapMetal;

    this.concreteDark = new THREE.MeshStandardMaterial({
      color: 0x3b4047,
      roughness: 0.95,
      metalness: 0.04,
    });
    this.sandbagMat = new THREE.MeshStandardMaterial({
      color: 0x7b715c,
      roughness: 0.96,
      metalness: 0.0,
    });
    this.rustSteelMat = new THREE.MeshStandardMaterial({
      color: 0x4b352b,
      roughness: 0.72,
      metalness: 0.68,
    });
    this.winchYellowMat = new THREE.MeshStandardMaterial({
      color: 0xf4b41a,
      roughness: 0.45,
      metalness: 0.35,
      emissive: 0x4a3000,
      emissiveIntensity: 0.35,
    });
    this.barrelBlueMat = new THREE.MeshStandardMaterial({
      color: 0x1d5d8f,
      roughness: 0.48,
      metalness: 0.12,
    });
    this.solarMat = new THREE.MeshStandardMaterial({
      color: 0x13223b,
      roughness: 0.22,
      metalness: 0.72,
      emissive: 0x0a1c38,
      emissiveIntensity: 0.35,
    });
    const carPalette = [0x4c2924, 0x2c3742, 0x525049, 0x25382e, 0x3a2e38];
    for (const col of carPalette) {
      this.carMats.push(
        new THREE.MeshStandardMaterial({
          color: col,
          roughness: 0.58,
          metalness: 0.52,
        })
      );
    }

    // Build entire environment cleanly
    this.buildSkyAndLighting();
    this.buildCityStreetsAndSidewalks();
    this.buildSurroundingRuins();
    this.buildWreckedCarsAndStreetlamps();
    this.buildStrongholdFloors();
    this.buildStrongholdWalls();
    this.buildLoadBearingPillars();
    this.buildInteriorStaircases();
    this.buildFloor2Workshop();
    this.buildWinchPulleyRig();
    this.buildRooftopGearAndParapets();
    this.buildExteriorFireEscape();
    this.buildCollapsedOverpass();
    this.buildDefenseSockets();
    this.buildWeatherParticles();

    // Seed initial supply crates for Wave 1 scavenging
    this.spawnWaveCrates(1);
  }

  /** Helper: add mesh to group and optionally mark as raycast collider */
  private addBox(
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    opts?: { cast?: boolean; receive?: boolean; raycast?: boolean; name?: string }
  ): THREE.Mesh {
    const geom = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = opts?.cast ?? true;
    mesh.receiveShadow = opts?.receive ?? true;
    if (opts?.name) mesh.name = opts.name;
    parent.add(mesh);
    if (opts?.raycast) {
      this.raycastTargets.push(mesh);
    }
    return mesh;
  }

  /** Shared Fresnel edge-fading volumetric cone/shaft shader material */
  private createVolumetricBeamMaterial(
    colorHex: number,
    opacity: number,
    fadePower = 2.1
  ): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: opacity },
        uFadePower: { value: fadePower },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        uniform float uFadePower;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          float fresnel = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), uFadePower);
          float vFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.52, vUv.y);
          float alpha = fresnel * vFade * uOpacity;
          gl_FragColor = vec4(uColor * (1.25 + fresnel * 0.4), alpha);
        }
      `,
    });
  }

  /** Procedural FBM cloud & moon sky dome shader + moody dusk-to-night shadows & dust shafts */
  private buildSkyAndLighting(): void {
    const skyGeo = new THREE.SphereGeometry(128, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uZenith: { value: new THREE.Color(0x060b16) },
        uMid: { value: new THREE.Color(0x162138) },
        uHorizon: { value: new THREE.Color(0x6e311d) },
        uMoonDir: { value: new THREE.Vector3(-0.46, 0.54, 0.7).normalize() },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uZenith;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uMoonDir;
        varying vec3 vWorldPos;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.52;
          mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p = m * p * 2.03;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldPos);
          float h = clamp(dir.y, -0.1, 1.0);

          // Base twilight gradient with glowing burning-city horizon haze
          vec3 col = mix(uHorizon, uMid, smoothstep(-0.02, 0.25, max(0.0, h)));
          col = mix(col, uZenith, smoothstep(0.22, 0.86, max(0.0, h)));

          // Directional distant city fire glow along SE/NW horizon
          float fireBand = pow(max(0.0, 1.0 - abs(h - 0.03) * 4.5), 2.4);
          float azGlow = 0.5 + 0.5 * sin(atan(dir.z, dir.x) * 2.0 - 0.7);
          col += vec3(0.55, 0.16, 0.04) * fireBand * (0.45 + 0.55 * azGlow);

          // Hazy silver-blue moon disk + atmospheric halo
          float moonDot = max(0.0, dot(dir, uMoonDir));
          float moonDisk = smoothstep(0.9968, 0.9985, moonDot);
          float moonHalo = pow(moonDot, 16.0) * 0.42 + pow(moonDot, 128.0) * 0.7;
          col += vec3(0.68, 0.82, 1.05) * (moonHalo + moonDisk * 1.6);

          // Drifting FBM twilight storm clouds
          if (dir.y > 0.01) {
            vec2 cloudUv = dir.xz / (dir.y + 0.24) * 1.45 + vec2(uTime * 0.012, uTime * 0.006);
            float c = fbm(cloudUv);
            float c2 = fbm(cloudUv * 2.1 - vec2(uTime * 0.008, 0.0));
            float density = smoothstep(0.38, 0.78, c * 0.7 + c2 * 0.35);
            vec3 cloudDark = vec3(0.06, 0.09, 0.15);
            vec3 cloudLitMoon = vec3(0.32, 0.44, 0.62) * pow(moonDot, 4.0);
            vec3 cloudLitCity = vec3(0.58, 0.23, 0.09) * fireBand * 0.85;
            vec3 cloudCol = cloudDark + cloudLitMoon + cloudLitCity;
            float horizonFade = smoothstep(0.01, 0.18, dir.y);
            col = mix(col, cloudCol, density * 0.76 * horizonFade);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(skyGeo, this.skyMat);
    sky.name = 'SkyDome';
    this.group.add(sky);

    // Cool-indigo dusk hemisphere lighting balanced against warm interior/fire bounces
    this.hemiLight = new THREE.HemisphereLight(0x7c97c4, 0x302116, 0.66);
    this.group.add(this.hemiLight);

    // Crisp moonlight directional key light with tightened shadow frustum (zero acne)
    this.moonLight = new THREE.DirectionalLight(0xb8d0fa, 1.18);
    this.moonLight.position.set(-24, 38, 28);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(2048, 2048);
    this.moonLight.shadow.camera.near = 6;
    this.moonLight.shadow.camera.far = 96;
    const sc = 28;
    this.moonLight.shadow.camera.left = -sc;
    this.moonLight.shadow.camera.right = sc;
    this.moonLight.shadow.camera.top = sc;
    this.moonLight.shadow.camera.bottom = -sc;
    this.moonLight.shadow.bias = -0.0003;
    this.moonLight.shadow.normalBias = 0.035;
    this.group.add(this.moonLight);

    // Warm dusky rim fill from East horizon so brick silhouettes & rebar pop cleanly
    const rimLight = new THREE.DirectionalLight(0xe68443, 0.48);
    rimLight.position.set(34, 15, -24);
    this.group.add(rimLight);

    // Interior warm bulbs (F1 lobby & F2 workshop)
    const f1Warm = new THREE.PointLight(0xffa952, 26, 20, 1.55);
    f1Warm.position.set(0, 3.6, 0.5);
    this.group.add(f1Warm);
    this.interiorLights.push(f1Warm);

    const f1DoorEmergency = new THREE.PointLight(0xff6b2b, 15, 14, 1.65);
    f1DoorEmergency.position.set(0, 3.1, 8.2);
    this.group.add(f1DoorEmergency);
    this.interiorLights.push(f1DoorEmergency);

    const f1NorthLight = new THREE.PointLight(0xff9642, 14, 15, 1.65);
    f1NorthLight.position.set(0, 3.1, -6.5);
    this.group.add(f1NorthLight);
    this.interiorLights.push(f1NorthLight);

    const f2ShopLight = new THREE.PointLight(0xffcf88, 36, 22, 1.48);
    f2ShopLight.position.set(0, 7.6, -5.6);
    this.group.add(f2ShopLight);
    this.interiorLights.push(f2ShopLight);

    const f2MurderGlow = new THREE.PointLight(0x47ccff, 14, 14, 1.75);
    f2MurderGlow.position.set(-0.4, 5.2, 0.2);
    this.group.add(f2MurderGlow);
    this.interiorLights.push(f2MurderGlow);

    const f2SouthWarm = new THREE.PointLight(0xffa24f, 18, 16, 1.58);
    f2SouthWarm.position.set(0, 7.4, 6.2);
    this.group.add(f2SouthWarm);
    this.interiorLights.push(f2SouthWarm);

    const f3Warm = new THREE.PointLight(0xffb566, 14, 18, 1.55);
    f3Warm.position.set(2.2, 10.6, 0.2);
    this.group.add(f3Warm);
    this.interiorLights.push(f3Warm);

    // Subtle HDR hanging ceiling bulb meshes (bloom softly in ULTRA mode)
    const bulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.75, 1.28, 0.72),
      toneMapped: false,
    });
    const cordMat = new THREE.MeshBasicMaterial({ color: 0x16181d });
    const bulbSpots: Array<[number, number, number]> = [
      [0, 3.55, 0.5],
      [0, 3.15, 8.2],
      [0, 3.15, -6.5],
      [0, 7.45, -6.8],
      [0, 7.45, 6.2],
    ];
    for (const [bx, by, bz] of bulbSpots) {
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.45, 6), cordMat);
      cord.position.set(bx, by + 0.28, bz);
      this.group.add(cord);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), bulbMat);
      bulb.position.set(bx, by, bz);
      this.group.add(bulb);
    }

    // Soft warm volumetric dust-beam shaft under the F2 workshop hood lamp
    const shopShaftMat = this.createVolumetricBeamMaterial(0xffcf88, 0.068, 2.0);
    const shopShaft = new THREE.Mesh(new THREE.ConeGeometry(2.65, 3.4, 20, 1, true), shopShaftMat);
    shopShaft.position.set(PRINTER_POS.x, FLOOR_Y[1] + 1.85, PRINTER_POS.z);
    this.group.add(shopShaft);
    this.dustShaftMats.push(shopShaftMat);

    // Slanted cool moonlight dust shafts entering broken F2 South windows
    const moonShaftMat = this.createVolumetricBeamMaterial(0x8bb8ff, 0.042, 2.2);
    this.dustShaftMats.push(moonShaftMat);
    for (const wx of [-4.2, 0.0, 4.2]) {
      const shaft = new THREE.Mesh(new THREE.ConeGeometry(1.75, 5.2, 16, 1, true), moonShaftMat);
      shaft.position.set(wx + 0.45, FLOOR_Y[1] + 1.45, 7.4);
      shaft.rotation.x = 0.72;
      shaft.rotation.z = -0.22;
      this.group.add(shaft);
    }
  }

  /** Wet asphalt intersection, painted crosswalks, double yellow lines, and curved concrete sidewalks */
  private buildCityStreetsAndSidewalks(): void {
    const citySize = WORLD_BOUNDS.cityHalfExtent * 2;
    const roadGeo = new THREE.PlaneGeometry(citySize + 24, citySize + 24);
    const road = new THREE.Mesh(roadGeo, this.localAsphalt);
    road.rotation.x = -Math.PI / 2;
    road.position.y = -0.14;
    road.receiveShadow = true;
    road.name = 'WetAsphaltStreet';
    this.group.add(road);
    this.raycastTargets.push(road);

    // Procedural crosswalk & road lane marking strips (high-readability wet paint)
    const yellowLineMat = new THREE.MeshStandardMaterial({
      color: 0xd69e2e,
      roughness: 0.65,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const whiteLineMat = new THREE.MeshStandardMaterial({
      color: 0xbac0c8,
      roughness: 0.68,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    // Double yellow centerlines framing the intersection around our stronghold
    const addLine = (w: number, d: number, x: number, z: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, -0.125, z);
      m.receiveShadow = true;
      this.group.add(m);
    };

    for (const offset of [-0.24, 0.24]) {
      // North-South streets (x = ±19.5)
      addLine(0.16, 26, -19.5 + offset, 33, yellowLineMat);
      addLine(0.16, 26, -19.5 + offset, -33, yellowLineMat);
      addLine(0.16, 26, 19.5 + offset, 33, yellowLineMat);
      addLine(0.16, 26, 19.5 + offset, -33, yellowLineMat);
      // East-West streets (z = ±19.5)
      addLine(26, 0.16, -33, 19.5 + offset, yellowLineMat);
      addLine(26, 0.16, 33, 19.5 + offset, yellowLineMat);
      addLine(26, 0.16, -33, -19.5 + offset, yellowLineMat);
      addLine(26, 0.16, 33, -19.5 + offset, yellowLineMat);
    }

    // Faded crosswalk zebra stripes at all 4 approaches
    for (let i = -3; i <= 3; i++) {
      const s = i * 1.45;
      addLine(0.65, 3.0, s, 14.5, whiteLineMat);
      addLine(0.65, 3.0, s, -14.5, whiteLineMat);
      addLine(3.0, 0.65, -14.5, s, whiteLineMat);
      addLine(3.0, 0.65, 14.5, s, whiteLineMat);
    }

    // Raised concrete sidewalk apron around our corner stronghold ([-12.6, 12.6])
    const sw = WORLD_BOUNDS.sidewalkHalfExtent * 2;
    this.addBox(this.group, sw, 0.14, sw, 0, -0.07, 0, this.materials.concrete, {
      cast: false,
      receive: true,
      raycast: true,
      name: 'SidewalkApron',
    });

    // Dark beveled curb border strips with subtle yellow corner safety paint
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x565b63, roughness: 0.9 });
    const curbYellow = new THREE.MeshStandardMaterial({ color: 0xc28a1d, roughness: 0.78 });
    this.addBox(this.group, sw + 0.2, 0.16, 0.26, 0, -0.06, 12.6, curbMat, { cast: false });
    this.addBox(this.group, sw + 0.2, 0.16, 0.26, 0, -0.06, -12.6, curbMat, { cast: false });
    this.addBox(this.group, 0.26, 0.16, sw + 0.2, 12.6, -0.06, 0, curbMat, { cast: false });
    this.addBox(this.group, 0.26, 0.16, sw + 0.2, -12.6, -0.06, 0, curbMat, { cast: false });

    // Corner yellow painted curb caps & steel bollards
    const corners: Array<[number, number]> = [
      [-12.4, 12.4],
      [12.4, 12.4],
      [-12.4, -12.4],
      [12.4, -12.4],
    ];
    for (const [cx, cz] of corners) {
      this.addBox(this.group, 2.2, 0.18, 0.3, cx * 0.92, -0.05, cz, curbYellow, { cast: false });
      const bollard = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.13, 0.9, 8),
        this.rustSteelMat
      );
      bollard.position.set(cx * 0.96, 0.45, cz * 0.96);
      bollard.castShadow = true;
      this.group.add(bollard);
    }

    // Subtle puddle gloss patches around the street for wet night look
    const puddleMat = new THREE.MeshStandardMaterial({
      color: 0x161f2b,
      roughness: 0.08,
      metalness: 0.78,
      transparent: true,
      opacity: 0.55,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const puddles: Array<[number, number, number, number]> = [
      [-7.5, 19.5, 6.2, 3.8],
      [8.2, 22.0, 5.4, 4.1],
      [-21.0, 4.5, 5.0, 6.0],
      [2.0, -21.0, 7.5, 4.0],
      [18.5, -14.5, 5.2, 4.2],
    ];
    for (const [px, pz, sx, sz] of puddles) {
      const p = new THREE.Mesh(new THREE.CircleGeometry(1, 16), puddleMat);
      p.rotation.x = -Math.PI / 2;
      p.scale.set(sx * 0.5, sz * 0.5, 1);
      p.position.set(px, -0.12, pz);
      p.receiveShadow = true;
      this.group.add(p);
    }

    // Opposite-side concrete sidewalk aprons
    const oppBlocks: Array<[number, number, number, number]> = [
      [-34, 34, 22, 22],
      [34, 34, 22, 22],
      [-34, -34, 22, 22],
      [34, -34, 22, 22],
      [0, 38, 22, 16],
      [0, -38, 22, 16],
      [-38, 0, 16, 22],
    ];
    for (const [ox, oz, ow, od] of oppBlocks) {
      this.addBox(this.group, ow, 0.14, od, ox, -0.07, oz, this.concreteDark, {
        cast: false,
        receive: true,
      });
    }
  }

  /** Surrounding ruined brick building shells & distant skyline silhouette towers */
  private buildSurroundingRuins(): void {
    const ruinGroup = new THREE.Group();
    ruinGroup.name = 'RuinedCitySkyline';
    const litWindowMat = new THREE.MeshBasicMaterial({ color: 0x3b2a19 });
    const darkWindowMat = new THREE.MeshBasicMaterial({ color: 0x070a0f });

    const shells: Array<{ x: number; z: number; w: number; d: number; h: number; mat: THREE.Material }> = [
      { x: -34, z: -34, w: 17, d: 17, h: 20, mat: this.localBrickExt },
      { x: 34, z: -34, w: 18, d: 16, h: 24, mat: this.concreteDark },
      { x: -34, z: 34, w: 16, d: 18, h: 17, mat: this.localBrickExt },
      { x: 34, z: 34, w: 18, d: 17, h: 22, mat: this.concreteDark },
      { x: -39, z: 0, w: 11, d: 18, h: 14, mat: this.localBrickExt },
      { x: 0, z: -40, w: 20, d: 10, h: 15, mat: this.concreteDark },
      { x: 0, z: 40, w: 19, d: 10, h: 12, mat: this.localBrickExt },
    ];

    for (const s of shells) {
      const bldg = this.addBox(ruinGroup, s.w, s.h, s.d, s.x, s.h * 0.5 - 0.14, s.z, s.mat, {
        cast: true,
        receive: true,
      });
      bldg.name = 'RuinedBuilding';
      // Jagged collapsed roof parapet chunks
      this.addBox(ruinGroup, s.w * 0.45, 2.2, s.d * 0.4, s.x - s.w * 0.22, s.h + 0.9, s.z - s.d * 0.2, s.mat);
      this.addBox(ruinGroup, s.w * 0.25, 1.4, s.d * 0.3, s.x + s.w * 0.3, s.h + 0.5, s.z + s.d * 0.22, s.mat);

      // Dark window grid facing the center intersection
      const floors = Math.floor(s.h / 4.2);
      for (let f = 1; f < floors; f++) {
        for (let k = -1; k <= 1; k++) {
          const isDimLit = (f + k + Math.abs(Math.round(s.x))) % 11 === 0;
          const winMat = isDimLit ? litWindowMat : darkWindowMat;
          if (Math.abs(s.z) > 18) {
            const faceZ = s.z > 0 ? s.z - s.d * 0.5 - 0.05 : s.z + s.d * 0.5 + 0.05;
            const win = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 2.1), winMat);
            win.position.set(s.x + k * (s.w * 0.28), f * 3.8, faceZ);
            win.rotation.y = s.z > 0 ? Math.PI : 0;
            ruinGroup.add(win);
          }
          if (Math.abs(s.x) > 18) {
            const faceX = s.x > 0 ? s.x - s.w * 0.5 - 0.05 : s.x + s.w * 0.5 + 0.05;
            const win = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 2.1), winMat);
            win.position.set(faceX, f * 3.8, s.z + k * (s.d * 0.28));
            win.rotation.y = s.x > 0 ? -Math.PI / 2 : Math.PI / 2;
            ruinGroup.add(win);
          }
        }
      }
    }

    // Outer distant skyline silhouettes beyond the playable block
    const skylineMat = new THREE.MeshBasicMaterial({ color: 0x0c111a });
    const skylineTowers = [
      [-62, -56, 18, 48, 16],
      [-32, -68, 22, 62, 18],
      [8, -70, 24, 54, 18],
      [48, -62, 20, 44, 18],
      [66, -24, 16, 56, 22],
      [66, 20, 18, 42, 20],
      [54, 58, 20, 50, 18],
      [14, 68, 24, 38, 16],
      [-26, 66, 20, 46, 18],
      [-62, 46, 18, 52, 16],
      [-68, -10, 16, 40, 22],
    ];
    for (const [tx, tz, tw, th, td] of skylineTowers) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(tw, th, td), skylineMat);
      tower.position.set(tx, th * 0.5 - 2, tz);
      ruinGroup.add(tower);
    }

    this.group.add(ruinGroup);
  }

  /** Wrecked abandoned cars & flickering streetlamps casting warm amber pools */
  private buildWreckedCarsAndStreetlamps(): void {
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.92 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x192533,
      roughness: 0.25,
      metalness: 0.8,
      transparent: true,
      opacity: 0.72,
    });

    const carPlacements: Array<{ x: number; z: number; rot: number; colorIdx: number; hazard?: boolean; van?: boolean }> = [
      { x: -17.0, z: 18.2, rot: 0.42, colorIdx: 0, hazard: true },
      { x: 16.5, z: 21.8, rot: -0.65, colorIdx: 1 },
      { x: -21.2, z: -16.8, rot: 1.28, colorIdx: 2, van: true },
      { x: 19.0, z: -19.2, rot: -2.4, colorIdx: 3, hazard: true },
      { x: -1.5, z: 24.5, rot: 0.14, colorIdx: 4 },
      { x: -24.5, z: -1.2, rot: 1.52, colorIdx: 1 },
    ];

    for (const c of carPlacements) {
      const car = new THREE.Group();
      car.position.set(c.x, -0.14, c.z);
      car.rotation.y = c.rot;
      const mat = this.carMats[c.colorIdx % this.carMats.length];

      const bodyL = c.van ? 4.8 : 4.2;
      const bodyW = c.van ? 2.0 : 1.85;
      const bodyH = c.van ? 0.95 : 0.68;
      this.addBox(car, bodyW, bodyH, bodyL, 0, 0.62, 0, mat);

      if (c.van) {
        this.addBox(car, bodyW - 0.08, 1.05, bodyL * 0.78, 0, 1.52, -0.35, mat);
      } else {
        this.addBox(car, bodyW - 0.2, 0.62, 2.15, 0, 1.24, -0.18, mat);
        this.addBox(car, bodyW - 0.26, 0.48, 2.22, 0, 1.22, -0.18, glassMat, { cast: false });
      }

      // 4 wheels
      for (const wx of [-bodyW * 0.48, bodyW * 0.48]) {
        for (const wz of [-bodyL * 0.31, bodyL * 0.31]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 10), tireMat);
          wheel.rotation.z = Math.PI / 2;
          wheel.position.set(wx, 0.36, wz);
          car.add(wheel);
        }
      }

      if (c.hazard) {
        const hMat = new THREE.MeshBasicMaterial({ color: 0xff8a1e });
        this.hazardLights.push(hMat);
        const hL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.1), hMat);
        hL.position.set(-bodyW * 0.34, 0.72, bodyL * 0.5 + 0.02);
        const hR = hL.clone();
        hR.position.x = bodyW * 0.34;
        car.add(hL, hR);
      }

      this.group.add(car);
    }

    // Perimeter streetlamps casting warm amber pools on the wet intersection
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x262a31, roughness: 0.55, metalness: 0.75 });
    const lampSpots: Array<{ x: number; z: number; armAngle: number; lit: boolean }> = [
      { x: -12.0, z: 12.0, armAngle: -Math.PI * 0.25, lit: true },
      { x: 12.0, z: 12.0, armAngle: -Math.PI * 0.75, lit: true },
      { x: -12.0, z: -12.0, armAngle: Math.PI * 0.25, lit: true },
      { x: 12.0, z: -12.0, armAngle: Math.PI * 0.75, lit: true },
      { x: -24.0, z: 16.0, armAngle: 0, lit: false },
      { x: 24.0, z: -16.0, armAngle: Math.PI, lit: false },
    ];

    for (const lp of lampSpots) {
      const lamp = new THREE.Group();
      lamp.position.set(lp.x, 0, lp.z);
      lamp.rotation.y = lp.armAngle;

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 6.4, 8), poleMat);
      pole.position.y = 3.2;
      pole.castShadow = true;
      lamp.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1.8), poleMat);
      arm.position.set(0, 6.3, 0.85);
      lamp.add(arm);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.16, 0.72), poleMat);
      head.position.set(0, 6.24, 1.65);
      lamp.add(head);

      if (lp.lit) {
        const glowMat = new THREE.MeshBasicMaterial({ color: 0xffb85c });
        const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.58), glowMat);
        glow.rotation.x = Math.PI / 2;
        glow.position.set(0, 6.14, 1.65);
        lamp.add(glow);

        const pt = new THREE.PointLight(0xffa64d, 18, 17, 1.65);
        pt.position.set(0, 5.8, 1.65);
        lamp.add(pt);
      }

      this.group.add(lamp);
    }

    // 4 Blazing Scrap Oil Drums & Wrecked Car Engine Fires (HDR bloom flames + wet puddle reflections)
    const fireSites: Array<{ x: number; z: number; wreckHood?: boolean; phase: number }> = [
      { x: -11.4, z: 16.0, phase: 0.4 },
      { x: 11.4, z: 16.6, phase: 1.9 },
      { x: -15.6, z: 17.5, wreckHood: true, phase: 3.1 },
      { x: 12.2, z: -13.6, phase: 4.8 },
    ];
    const outerFlameMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 0.52, 0.08),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const innerFlameMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.8, 1.55, 0.35),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const emberBedMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.1, 0.48, 0.06),
      toneMapped: false,
    });

    for (const fs of fireSites) {
      const fg = new THREE.Group();
      fg.position.set(fs.x, -0.14, fs.z);

      let baseY = 0.88;
      if (!fs.wreckHood) {
        // Rusted burn barrel with glowing ember coals on top
        const barrel = new THREE.Mesh(
          new THREE.CylinderGeometry(0.38, 0.42, 0.92, 12),
          this.rustSteelMat
        );
        barrel.position.y = 0.46;
        barrel.castShadow = true;
        fg.add(barrel);
        for (const ry of [0.22, 0.68]) {
          const rib = new THREE.Mesh(
            new THREE.TorusGeometry(0.4, 0.025, 6, 12),
            this.materials.darkPolymer
          );
          rib.rotation.x = Math.PI / 2;
          rib.position.y = ry;
          fg.add(rib);
        }
        const coals = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 10), emberBedMat);
        coals.position.y = 0.9;
        fg.add(coals);
        baseY = 0.92;
      } else {
        baseY = 1.05;
      }

      // Layered HDR flame tongues
      const tongues: THREE.Mesh[] = [];
      for (let t = 0; t < 4; t++) {
        const isInner = t >= 2;
        const h = isInner ? 0.82 : 1.25;
        const r = isInner ? 0.2 : 0.34;
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(r, h, 7),
          isInner ? innerFlameMat : outerFlameMat
        );
        cone.position.set(
          Math.cos(t * 1.7) * 0.12,
          baseY + h * 0.45,
          Math.sin(t * 1.9) * 0.12
        );
        cone.rotation.z = (t % 2 === 0 ? 1 : -1) * 0.14;
        fg.add(cone);
        tongues.push(cone);
      }

      const fLight = new THREE.PointLight(0xff7722, 22, 18, 1.5);
      fLight.position.y = baseY + 1.1;
      fg.add(fLight);

      this.group.add(fg);
      this.streetFires.push({
        group: fg,
        tongues,
        light: fLight,
        phase: fs.phase,
        baseIntensity: fs.wreckHood ? 24 : 18,
      });
    }

    // Scattered street rubble near overpass and corners
    const rubbleMat = this.concreteDark;
    for (let i = 0; i < 18; i++) {
      const angle = (i / 18) * Math.PI * 2;
      const r = 13.5 + (i % 4) * 3.5;
      const rx = Math.cos(angle) * r;
      const rz = Math.sin(angle) * r;
      if (Math.abs(rx) < 3.5 && Math.abs(rz) > 10) continue; // keep door approaches clean
      this.addBox(
        this.group,
        0.5 + (i % 3) * 0.35,
        0.25 + (i % 2) * 0.22,
        0.45 + ((i + 1) % 3) * 0.28,
        rx,
        -0.02,
        rz,
        rubbleMat,
        { cast: false, receive: true }
      );
    }
  }

  /** Helper: build a rectangular slab section covering [minX..maxX] x [minZ..maxZ] with cutouts removed */
  private addSlabWithCutouts(
    yTop: number,
    thickness: number,
    mat: THREE.Material,
    cutouts: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>,
    name: string
  ): void {
    const minX = BUILDING_BOUNDS.innerMinX;
    const maxX = BUILDING_BOUNDS.innerMaxX;
    const minZ = BUILDING_BOUNDS.innerMinZ;
    const maxZ = BUILDING_BOUNDS.innerMaxZ;

    // Collect sorted X and Z split lines from all cutouts
    const xs = new Set<number>([minX, maxX]);
    const zs = new Set<number>([minZ, maxZ]);
    for (const c of cutouts) {
      xs.add(Math.max(minX, Math.min(maxX, c.minX)));
      xs.add(Math.max(minX, Math.min(maxX, c.maxX)));
      zs.add(Math.max(minZ, Math.min(maxZ, c.minZ)));
      zs.add(Math.max(minZ, Math.min(maxZ, c.maxZ)));
    }
    const sx = Array.from(xs).sort((a, b) => a - b);
    const sz = Array.from(zs).sort((a, b) => a - b);

    for (let i = 0; i < sx.length - 1; i++) {
      for (let j = 0; j < sz.length - 1; j++) {
        const x0 = sx[i];
        const x1 = sx[i + 1];
        const z0 = sz[j];
        const z1 = sz[j + 1];
        if (x1 - x0 < 0.02 || z1 - z0 < 0.02) continue;
        const cx = (x0 + x1) * 0.5;
        const cz = (z0 + z1) * 0.5;
        const insideCutout = cutouts.some(
          (c) => cx > c.minX && cx < c.maxX && cz > c.minZ && cz < c.maxZ
        );
        if (insideCutout) continue;

        this.addBox(
          this.group,
          x1 - x0,
          thickness,
          z1 - z0,
          cx,
          yTop - thickness * 0.5,
          cz,
          mat,
          { cast: true, receive: true, raycast: true, name }
        );
      }
    }
  }

  /** Build F1 concrete floor, F2 workshop wooden slab (with murder-hole + stair + winch cutouts), and F3 roof slab */
  private buildStrongholdFloors(): void {
    // Floor 1 Lobby concrete slab flush at y = 0
    this.addBox(this.group, 19.6, 0.22, 19.6, 0, -0.11, 0, this.materials.concrete, {
      cast: false,
      receive: true,
      raycast: true,
      name: 'Floor1Slab',
    });

    // Floor 2 Workshop slab (y = 4.2) with exact murder-hole, NE stair, and winch cutouts!
    this.addSlabWithCutouts(
      FLOOR_Y[1],
      BUILDING_BOUNDS.slabThickness,
      this.localWood,
      [MURDER_HOLE, STAIR_OPENINGS[1], WINCH_SHAFT],
      'Floor2Slab'
    );

    // Underside steel I-beam joists visible from F1 lobby
    const joistMat = this.rustSteelMat;
    for (const jz of [-6.0, -2.1, 2.5, 6.2]) {
      this.addBox(this.group, 19.0, 0.22, 0.22, 0, FLOOR_Y[1] - 0.36, jz, joistMat, { cast: true });
    }

    // Hazard-orange 3D-printed safety toe-rails & corner posts around the Central Murder-Hole
    this.buildMurderHoleFrame();

    // Floor 3 Rooftop slab (y = 8.4) with exact NW stair and winch shaft cutouts
    this.addSlabWithCutouts(
      FLOOR_Y[2],
      BUILDING_BOUNDS.slabThickness,
      this.concreteDark,
      [STAIR_OPENINGS[2], WINCH_SHAFT],
      'Floor3RoofSlab'
    );
  }

  /** Iconic hazard-orange safety collar & low shooting rails around the Floor 2 murder-hole */
  private buildMurderHoleFrame(): void {
    const hole = MURDER_HOLE;
    const y = FLOOR_Y[1];
    const hw = hole.maxX - hole.minX;
    const hd = hole.maxZ - hole.minZ;
    const cx = (hole.minX + hole.maxX) * 0.5;
    const cz = (hole.minZ + hole.maxZ) * 0.5;
    const thick = 0.12;
    const curbH = 0.18;

    const rimMat = this.materials.hazardOrange;
    // Inner hazard rim lining the slab cutout
    this.addBox(this.group, hw + 0.2, 0.32, thick, cx, y - 0.1, hole.minZ - thick * 0.5, rimMat);
    this.addBox(this.group, hw + 0.2, 0.32, thick, cx, y - 0.1, hole.maxZ + thick * 0.5, rimMat);
    this.addBox(this.group, thick, 0.32, hd + 0.2, hole.minX - thick * 0.5, y - 0.1, cz, rimMat);
    this.addBox(this.group, thick, 0.32, hd + 0.2, hole.maxX + thick * 0.5, y - 0.1, cz, rimMat);

    // 4 low 3D-printed corner posts (0.58m tall) + low toe-rails so downward shooting is crystal clear!
    const corners: Array<[number, number]> = [
      [hole.minX - 0.08, hole.minZ - 0.08],
      [hole.maxX + 0.08, hole.minZ - 0.08],
      [hole.minX - 0.08, hole.maxZ + 0.08],
      [hole.maxX + 0.08, hole.maxZ + 0.08],
    ];
    for (const [px, pz] of corners) {
      this.addBox(this.group, 0.2, 0.62, 0.2, px, y + 0.31, pz, this.materials.darkPolymer);
      this.addBox(this.group, 0.24, 0.12, 0.24, px, y + 0.62, pz, rimMat);
    }

    // Low safety toe-rails (height 0.42m - easy to aim over straight down into F1)
    const railMat = this.materials.hazardOrange;
    this.addBox(this.group, hw + 0.16, 0.07, 0.07, cx, y + 0.44, hole.minZ - 0.08, railMat);
    this.addBox(this.group, hw + 0.16, 0.07, 0.07, cx, y + 0.44, hole.maxZ + 0.08, railMat);
    this.addBox(this.group, 0.07, 0.07, hd + 0.16, hole.minX - 0.08, y + 0.44, cz, railMat);
    this.addBox(this.group, 0.07, 0.07, hd + 0.16, hole.maxX + 0.08, y + 0.44, cz, railMat);
    this.addBox(this.group, hw + 0.16, curbH, 0.09, cx, y + curbH * 0.5, hole.minZ - 0.08, this.materials.darkPolymer);
    this.addBox(this.group, hw + 0.16, curbH, 0.09, cx, y + curbH * 0.5, hole.maxZ + 0.08, this.materials.darkPolymer);
  }

  /** Build a wall along X (north/south) or Z (east/west) cutting out exact door & window openings */
  private buildWallWithOpenings(
    floor: FloorIndex,
    wall: 'north' | 'south' | 'east' | 'west'
  ): void {
    const yBase = FLOOR_Y[floor];
    const yTop = yBase + BUILDING_BOUNDS.floorHeight;
    const h = BUILDING_BOUNDS.floorHeight;
    const t = BUILDING_BOUNDS.wallThickness;
    const isNS = wall === 'north' || wall === 'south';
    const fixedCoord =
      wall === 'north'
        ? -BUILDING_BOUNDS.wallCenterZ
        : wall === 'south'
        ? BUILDING_BOUNDS.wallCenterZ
        : wall === 'west'
        ? -BUILDING_BOUNDS.wallCenterX
        : BUILDING_BOUNDS.wallCenterX;

    const minSpan = -BUILDING_BOUNDS.maxX;
    const maxSpan = BUILDING_BOUNDS.maxX;
    const ops = WALL_OPENINGS.filter((o) => o.floor === floor && o.wall === wall).sort(
      (a, b) => a.minSpan - b.minSpan
    );

    const addWallSeg = (s0: number, s1: number, yb: number, yt: number, mat: THREE.Material) => {
      const len = s1 - s0;
      const segH = yt - yb;
      if (len < 0.04 || segH < 0.04) return;
      const sc = (s0 + s1) * 0.5;
      const yc = (yb + yt) * 0.5;
      if (isNS) {
        this.addBox(this.group, len, segH, t, sc, yc, fixedCoord, mat, {
          raycast: true,
          name: `Wall-F${floor}-${wall}`,
        });
      } else {
        this.addBox(this.group, t, segH, len, fixedCoord, yc, sc, mat, {
          raycast: true,
          name: `Wall-F${floor}-${wall}`,
        });
      }
    };

    let cursor = minSpan;
    for (const op of ops) {
      if (op.minSpan > cursor) {
        addWallSeg(cursor, op.minSpan, yBase, yTop, this.localBrickExt);
      }
      // Below window sill
      if (op.bottomOffset > 0.02) {
        addWallSeg(op.minSpan, op.maxSpan, yBase, yBase + op.bottomOffset, this.localBrickExt);
        // Concrete sill cap
        const sillY = yBase + op.bottomOffset;
        if (isNS) {
          this.addBox(this.group, op.maxSpan - op.minSpan + 0.16, 0.11, t + 0.16, (op.minSpan + op.maxSpan) * 0.5, sillY, fixedCoord, this.materials.concrete);
        } else {
          this.addBox(this.group, t + 0.16, 0.11, op.maxSpan - op.minSpan + 0.16, fixedCoord, sillY, (op.minSpan + op.maxSpan) * 0.5, this.materials.concrete);
        }
      }
      // Above opening lintel
      if (op.topOffset < h - 0.02) {
        addWallSeg(op.minSpan, op.maxSpan, yBase + op.topOffset, yTop, this.localBrickExt);
        // Industrial steel/concrete lintel beam
        const linY = yBase + op.topOffset;
        if (isNS) {
          this.addBox(this.group, op.maxSpan - op.minSpan + 0.24, 0.18, t + 0.12, (op.minSpan + op.maxSpan) * 0.5, linY + 0.08, fixedCoord, this.concreteDark);
        } else {
          this.addBox(this.group, t + 0.12, 0.18, op.maxSpan - op.minSpan + 0.24, fixedCoord, linY + 0.08, (op.minSpan + op.maxSpan) * 0.5, this.concreteDark);
        }
      }
      cursor = op.maxSpan;
    }

    if (cursor < maxSpan) {
      addWallSeg(cursor, maxSpan, yBase, yTop, this.localBrickExt);
    }
  }

  /** Construct all brick walls for F1 & F2 plus decorative exterior cornices & drainpipes */
  private buildStrongholdWalls(): void {
    const walls: Array<'north' | 'south' | 'east' | 'west'> = ['north', 'south', 'east', 'west'];
    for (const w of walls) {
      this.buildWallWithOpenings(0, w);
      this.buildWallWithOpenings(1, w);
    }

    // Concrete belt courses between floors for rich urban silhouette
    for (const y of [FLOOR_Y[1], FLOOR_Y[2]]) {
      this.addBox(this.group, 20.4, 0.28, 0.55, 0, y - 0.02, 10.02, this.concreteDark, { cast: true });
      this.addBox(this.group, 20.4, 0.28, 0.55, 0, y - 0.02, -10.02, this.concreteDark, { cast: true });
      this.addBox(this.group, 0.55, 0.28, 20.4, 10.02, y - 0.02, 0, this.concreteDark, { cast: true });
      this.addBox(this.group, 0.55, 0.28, 20.4, -10.02, y - 0.02, 0, this.concreteDark, { cast: true });
    }

    // Exterior alternating projecting stone corner quoins
    const corners: Array<[number, number]> = [
      [-10.0, 10.0],
      [10.0, 10.0],
      [-10.0, -10.0],
      [10.0, -10.0],
    ];
    for (const [cx, cz] of corners) {
      this.addBox(this.group, 0.52, 9.6, 0.52, cx, 4.8, cz, this.concreteDark);
      for (let q = 0; q < 14; q++) {
        const alt = q % 2 === 0;
        this.addBox(
          this.group,
          alt ? 0.86 : 0.62,
          0.42,
          alt ? 0.62 : 0.86,
          cx + (cx > 0 ? -0.04 : 0.04),
          0.35 + q * 0.66,
          cz + (cz > 0 ? -0.04 : 0.04),
          this.materials.concrete,
          { cast: false, receive: true }
        );
      }
    }

    // Exposed twisted steel rebar stubs protruding inside fractured breach edges
    const stubMat = new THREE.MeshStandardMaterial({ color: 0x5c3624, roughness: 0.62, metalness: 0.88 });
    const rebarSpots: Array<{ x: number; y: number; z: number; rx: number; rz: number }> = [
      { x: 9.7, y: 2.6, z: 3.0, rx: 0.25, rz: 1.45 },
      { x: 9.7, y: 1.9, z: 5.4, rx: -0.2, rz: 1.55 },
      { x: -9.7, y: 2.7, z: 1.3, rx: 0.22, rz: -1.45 },
      { x: -9.7, y: 2.1, z: 3.7, rx: -0.3, rz: -1.52 },
      { x: 9.7, y: 6.9, z: 1.5, rx: 0.18, rz: 1.48 },
      { x: 9.7, y: 6.3, z: 3.5, rx: -0.22, rz: 1.58 },
    ];
    for (const rs of rebarSpots) {
      const stub = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.72, 6), stubMat);
      stub.position.set(rs.x, rs.y, rs.z);
      stub.rotation.set(rs.rx, 0, rs.rz);
      this.group.add(stub);
    }

    // Broken window glass shards resting along window sills catching cool dusk sky reflections
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0x7ba5c7,
      roughness: 0.06,
      metalness: 0.88,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
    });
    for (const wx of [-4.2, 0.0, 4.2]) {
      const shardL = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.56, 3), shardMat);
      shardL.position.set(wx - 0.95, FLOOR_Y[1] + 1.18, 9.8);
      shardL.rotation.set(0.1, 0.3, -0.32);
      const shardR = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.44, 3), shardMat);
      shardR.position.set(wx + 0.98, FLOOR_Y[1] + 1.12, 9.8);
      shardR.rotation.set(-0.08, -0.2, 0.42);
      this.group.add(shardL, shardR);
    }

    // Faded vintage storefront awning frame over South entrance
    this.addBox(this.group, 4.8, 0.14, 1.3, 0, 3.35, 10.55, this.rustSteelMat);
    this.addBox(this.group, 0.12, 0.12, 1.25, -2.1, 3.65, 10.35, this.rustSteelMat).rotation.x = 0.45;
    this.addBox(this.group, 0.12, 0.12, 1.25, 2.1, 3.65, 10.35, this.rustSteelMat).rotation.x = 0.45;

    // Subtle weathered industrial brick wall trim sign above F1 South door
    const signCanvas = document.createElement('canvas');
    signCanvas.width = 512;
    signCanvas.height = 96;
    const ctx = signCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#141920';
      ctx.fillRect(0, 0, 512, 96);
      ctx.strokeStyle = '#e67e22';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, 504, 88);
      ctx.fillStyle = '#f39c12';
      ctx.font = 'bold 38px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SECTOR 4 · FOUNDRY', 256, 48);
    }
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.72 });
    const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 0.72), signMat);
    signMesh.position.set(0, 3.78, 10.32);
    this.group.add(signMesh);
  }

  /** 4 heavy concrete load-bearing pillars with visible rebar, cracks, and structural damage state */
  private buildLoadBearingPillars(): void {
    const rebarMat = new THREE.MeshStandardMaterial({
      color: 0x5c3624,
      roughness: 0.6,
      metalness: 0.85,
    });

    for (const p of PILLAR_POSITIONS) {
      const pg = new THREE.Group();
      pg.position.set(p.x, 0, p.z);

      // Base steel plinth
      this.addBox(pg, 1.04, 0.24, 1.04, 0, 0.12, 0, this.rustSteelMat);
      // Main concrete shaft
      this.addBox(pg, 0.84, 3.92, 0.84, 0, 2.08, 0, this.materials.concrete, {
        raycast: true,
        name: 'LoadBearingPillar',
      });
      // Top capital collar supporting F2 joists
      this.addBox(pg, 1.06, 0.24, 1.06, 0, 3.86, 0, this.concreteDark);

      // Internal exposed rebar bars peeking along notched corners
      for (const rx of [-0.39, 0.39]) {
        for (const rz of [-0.39, 0.39]) {
          const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.2, 6), rebarMat);
          bar.position.set(rx, 1.45, rz);
          pg.add(bar);
        }
      }

      // Dynamic fracture crack strips (glow orange/crimson as structuralIntegrity drops)
      const crackMat = new THREE.MeshBasicMaterial({
        color: 0xff4b2b,
        transparent: true,
        opacity: 0.05,
      });
      const crack1 = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.09), crackMat);
      crack1.position.set(0, 1.35, 0.43);
      crack1.rotation.z = 0.28;
      const crack2 = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.09), crackMat);
      crack2.position.set(0, 2.05, -0.43);
      crack2.rotation.y = Math.PI;
      crack2.rotation.z = -0.35;
      const crack3 = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.1), crackMat);
      crack3.position.set(0.43, 1.72, 0);
      crack3.rotation.y = Math.PI / 2;
      crack3.rotation.z = 0.42;
      pg.add(crack1, crack2, crack3);

      // Spalled rubble chunks hidden at full HP, revealed as integrity drops
      const rubbleGroup = new THREE.Group();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        const r = 0.65 + (i % 2) * 0.22;
        this.addBox(rubbleGroup, 0.22, 0.14, 0.19, Math.cos(a) * r, 0.07, Math.sin(a) * r, this.concreteDark, {
          cast: false,
        });
      }
      rubbleGroup.visible = false;
      pg.add(rubbleGroup);

      // Small structural telemetry LED band
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0x3dff87 });
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 0.9), beaconMat);
      band.position.y = 2.6;
      pg.add(band);

      this.pillarVisuals.push({ group: pg, crackMat, rubbleGroup, beaconMat });
      this.group.add(pg);
    }
  }

  /** NE (F1->F2) and NW (F2->F3) interior wooden staircases matching STAIRS exactly */
  private buildInteriorStaircases(): void {
    const numSteps = 14;
    for (const s of STAIRS) {
      const stairG = new THREE.Group();
      stairG.name = s.id;
      const w = s.maxX - s.minX;
      const cx = (s.minX + s.maxX) * 0.5;
      const run = s.zEnd - s.zStart; // -9.0
      const rise = s.yEnd - s.yStart; // +4.2
      const length = Math.hypot(run, rise);
      const pitch = Math.atan2(rise, Math.abs(run));

      // Twin sloped steel/wood stringers
      for (const sx of [s.minX + 0.14, s.maxX - 0.14]) {
        const str = new THREE.Mesh(
          new THREE.BoxGeometry(0.14, 0.24, length),
          this.rustSteelMat
        );
        str.position.set(sx, (s.yStart + s.yEnd) * 0.5 - 0.12, (s.zStart + s.zEnd) * 0.5);
        str.rotation.x = pitch;
        str.castShadow = true;
        str.receiveShadow = true;
        stairG.add(str);
      }

      // Individual wooden treads with slight lip
      for (let i = 0; i < numSteps; i++) {
        const t = (i + 0.5) / numSteps;
        const tz = s.zStart + t * run;
        const ty = s.yStart + t * rise;
        const treadDepth = Math.abs(run) / numSteps + 0.06;
        this.addBox(stairG, w - 0.08, 0.08, treadDepth, cx, ty - 0.04, tz, this.localWood, {
          cast: true,
          receive: true,
          raycast: true,
        });
      }

      // Handrail on the open interior side of the stair
      const railX = s.fromFloor === 0 ? s.minX + 0.1 : s.maxX - 0.1;
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.08, length),
        this.materials.hazardOrange
      );
      rail.position.set(railX, (s.yStart + s.yEnd) * 0.5 + 0.92, (s.zStart + s.zEnd) * 0.5);
      rail.rotation.x = pitch;
      stairG.add(rail);

      // Baluster posts supporting handrail
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        const bz = s.zStart + t * run;
        const by = s.yStart + t * rise;
        this.addBox(stairG, 0.07, 0.96, 0.07, railX, by + 0.48, bz, this.materials.darkPolymer);
      }

      // Top landing floor guardrails around the stairwell opening (leaving top entry open at z <= -7.9)
      const topY = s.yEnd;
      const opening = s.toFloor === 1 ? STAIR_OPENINGS[1] : STAIR_OPENINGS[2];
      const openEdgeX = s.toFloor === 1 ? opening.minX : opening.maxX;
      this.addBox(
        stairG,
        0.08,
        0.08,
        opening.maxZ - opening.minZ,
        openEdgeX,
        topY + 0.95,
        (opening.minZ + opening.maxZ) * 0.5,
        this.materials.hazardOrange
      );
      this.addBox(
        stairG,
        opening.maxX - opening.minX,
        0.08,
        0.08,
        (opening.minX + opening.maxX) * 0.5,
        topY + 0.95,
        opening.maxZ,
        this.materials.hazardOrange
      );
      this.addBox(stairG, 0.09, 0.98, 0.09, openEdgeX, topY + 0.49, opening.maxZ, this.materials.darkPolymer);
      this.addBox(stairG, 0.09, 0.98, 0.09, openEdgeX, topY + 0.49, opening.minZ, this.materials.darkPolymer);

      this.group.add(stairG);
    }
  }

  /** Floor 2 Hero Setpiece: Advanced Dual-Laser 3D Fabricator Workbench + Battery Rack + Pegboard + Kit Tray */
  private buildFloor2Workshop(): void {
    const wy = FLOOR_Y[1];
    const bench = new THREE.Group();
    bench.name = 'DualLaser3DFabricator';
    bench.position.set(PRINTER_POS.x, wy, PRINTER_POS.z);

    // Heavy reinforced steel workbench base & lower shelf
    this.addBox(bench, 4.4, 0.14, 1.5, 0, 0.92, 0, this.localMetal, { raycast: true });
    this.addBox(bench, 4.2, 0.08, 1.32, 0, 0.3, 0, this.concreteDark);
    for (const lx of [-2.05, 2.05]) {
      for (const lz of [-0.62, 0.62]) {
        this.addBox(bench, 0.12, 0.9, 0.12, lx, 0.45, lz, this.materials.darkPolymer);
      }
    }

    // 3D Printer aluminum extrusion gantry frame
    const frameW = 2.6;
    const frameH = 1.65;
    const frameD = 1.15;
    const baseY = 0.99;
    for (const fx of [-frameW * 0.5, frameW * 0.5]) {
      for (const fz of [-frameD * 0.5, frameD * 0.5]) {
        this.addBox(bench, 0.09, frameH, 0.09, fx, baseY + frameH * 0.5, fz, this.materials.darkPolymer);
      }
    }
    this.addBox(bench, frameW + 0.1, 0.09, 0.09, 0, baseY + frameH, -frameD * 0.5, this.materials.hazardOrange);
    this.addBox(bench, frameW + 0.1, 0.09, 0.09, 0, baseY + frameH, frameD * 0.5, this.materials.hazardOrange);
    this.addBox(bench, 0.09, 0.09, frameD + 0.1, -frameW * 0.5, baseY + frameH, 0, this.materials.darkPolymer);
    this.addBox(bench, 0.09, 0.09, frameD + 0.1, frameW * 0.5, baseY + frameH, 0, this.materials.darkPolymer);

    // Heated build plate + partially printed hazard-orange kit piece
    this.addBox(bench, 1.9, 0.08, 0.95, 0, baseY + 0.04, 0, this.concreteDark);
    const bedGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 0.8),
      new THREE.MeshBasicMaterial({ color: 0xff6b22, transparent: true, opacity: 0.25 })
    );
    bedGlow.rotation.x = -Math.PI / 2;
    bedGlow.position.y = baseY + 0.085;
    bench.add(bedGlow);

    this.printedPart = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.44, 0.52),
      this.materials.hazardOrange
    );
    this.printedPart.position.set(0, baseY + 0.3, 0);
    bench.add(this.printedPart);

    // Animated Dual-Laser Moving Print Gantries (HDR bloom Cyan + Amber!)
    this.laserCyanMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.28, 1.95, 2.6),
      toneMapped: false,
    });
    this.laserAmberMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.55, 1.35, 0.22),
      toneMapped: false,
    });

    this.printerGantryX = new THREE.Group();
    this.printerGantryX.position.set(-0.5, baseY + 1.08, 0);
    this.addBox(this.printerGantryX, 0.14, 0.14, frameD, 0, 0, 0, this.materials.darkPolymer);
    const headCyan = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.26, 0.24), this.laserCyanMat);
    headCyan.position.set(0, -0.14, 0);
    this.printerGantryX.add(headCyan);
    const beamC = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.028, 0.72, 8),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.22, 1.8, 2.5),
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    beamC.position.set(0, -0.52, 0);
    this.printerGantryX.add(beamC);
    bench.add(this.printerGantryX);

    this.printerGantryZ = new THREE.Group();
    this.printerGantryZ.position.set(0.5, baseY + 1.18, 0);
    this.addBox(this.printerGantryZ, frameW, 0.11, 0.11, 0, 0, 0, this.materials.darkPolymer);
    const headAmber = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.22), this.laserAmberMat);
    headAmber.position.set(0, -0.15, 0);
    this.printerGantryZ.add(headAmber);
    const beamA = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.028, 0.8, 8),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.45, 1.25, 0.18),
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    beamA.position.set(0, -0.56, 0);
    this.printerGantryZ.add(beamA);
    bench.add(this.printerGantryZ);

    // Hot glowing laser print-tip weld spark orb
    this.printWeldGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 10, 8),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(1.4, 2.1, 2.8),
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    this.printWeldGlow.position.set(0, baseY + 0.56, 0);
    bench.add(this.printWeldGlow);

    // Overhead warm shop hood lamp directly above the fabricator
    this.addBox(bench, 3.1, 0.16, 0.55, 0, 3.32, 0.05, this.rustSteelMat);
    const lampStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 0.36),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(1.9, 1.48, 0.92),
        toneMapped: false,
      })
    );
    lampStrip.rotation.x = Math.PI / 2;
    lampStrip.position.set(0, 3.23, 0.05);
    bench.add(lampStrip);

    // Flanged coiled filament spools perched on top rail
    const spoolColors = [0xff6f1f, 0x38d4ff, 0xf2c14e];
    for (let i = 0; i < 3; i++) {
      const spg = new THREE.Group();
      spg.position.set(-0.7 + i * 0.7, baseY + frameH + 0.24, -frameD * 0.35);
      const spool = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, 0.18, 16),
        i === 0
          ? this.materials.hazardOrange
          : new THREE.MeshStandardMaterial({ color: spoolColors[i], roughness: 0.42, metalness: 0.18 })
      );
      spool.rotation.z = Math.PI / 2;
      spg.add(spool);
      for (const fx of [-0.095, 0.095]) {
        const flange = new THREE.Mesh(
          new THREE.CylinderGeometry(0.26, 0.26, 0.024, 16),
          this.materials.darkPolymer
        );
        flange.rotation.z = Math.PI / 2;
        flange.position.x = fx;
        spg.add(flange);
      }
      bench.add(spg);
    }

    // Extra spare coiled orange filament spools & ammo crates tucked beside bench
    for (let s = 0; s < 2; s++) {
      const extraSpool = new THREE.Mesh(
        new THREE.TorusGeometry(0.2, 0.07, 8, 16),
        this.materials.hazardOrange
      );
      extraSpool.rotation.x = Math.PI / 2;
      extraSpool.position.set(-1.65, 0.39 + s * 0.13, 0.38);
      bench.add(extraSpool);
    }
    this.addBox(bench, 0.56, 0.32, 0.36, 1.5, 0.46, 0.35, this.rustSteelMat);
    this.addBox(bench, 0.58, 0.08, 0.38, 1.5, 0.52, 0.35, this.materials.hazardOrange);

    this.group.add(bench);

    // Car-battery power bank rack right beside the printer
    const rack = new THREE.Group();
    rack.position.set(BATTERY_BANK_POS.x, wy, BATTERY_BANK_POS.z);
    this.addBox(rack, 1.3, 1.65, 0.72, 0, 0.825, 0, this.rustSteelMat);
    const batMat = new THREE.MeshStandardMaterial({ color: 0x1b222c, roughness: 0.55 });
    const ledGreen = new THREE.MeshBasicMaterial({ color: 0x3dff87 });
    for (let r = 0; r < 2; r++) {
      for (let b = 0; b < 2; b++) {
        this.addBox(rack, 0.48, 0.42, 0.5, -0.28 + b * 0.56, 0.42 + r * 0.68, 0.04, batMat);
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.04), ledGreen);
        led.position.set(-0.28 + b * 0.56, 0.56 + r * 0.68, 0.3);
        rack.add(led);
      }
    }
    this.group.add(rack);

    // Thick yellow/black jumper conduit cable linking Battery Bank -> 3D Printer
    const cableCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(BATTERY_BANK_POS.x + 0.55, wy + 1.15, BATTERY_BANK_POS.z + 0.25),
      new THREE.Vector3(-1.9, wy + 0.7, -7.25),
      new THREE.Vector3(-1.3, wy + 1.05, -7.45),
    ]);
    const cable = new THREE.Mesh(
      new THREE.TubeGeometry(cableCurve, 14, 0.045, 6, false),
      this.winchYellowMat
    );
    this.group.add(cable);

    // Orange Finished Kit Tray on the right side holding folded kit cases
    const tray = new THREE.Group();
    tray.position.set(KIT_TRAY_POS.x, wy, KIT_TRAY_POS.z);
    this.addBox(tray, 1.1, 0.78, 0.85, 0, 0.39, 0, this.materials.darkPolymer);
    this.addBox(tray, 1.18, 0.08, 0.92, 0, 0.82, 0, this.materials.hazardOrange);
    for (let k = 0; k < 3; k++) {
      this.addBox(tray, 0.36, 0.22, 0.54, -0.3 + k * 0.3, 0.97, 0, this.materials.hazardOrange);
      this.addBox(tray, 0.38, 0.06, 0.56, -0.3 + k * 0.3, 0.97, 0, this.materials.darkPolymer);
    }
    this.group.add(tray);

    // Gun Pegboard mounted behind the workbench on the North brick wall
    const board = new THREE.Group();
    board.position.set(0, wy + 2.35, -9.52);
    this.addBox(board, 4.4, 1.55, 0.08, 0, 0, 0, this.concreteDark);
    const silMat = new THREE.MeshBasicMaterial({ color: 0x0e1217 });
    // Silhouetted rifles, sawblades, wrenches
    this.addBox(board, 1.25, 0.22, 0.06, -1.25, 0.3, 0.06, silMat);
    this.addBox(board, 0.18, 0.36, 0.06, -1.5, 0.08, 0.06, silMat);
    this.addBox(board, 1.05, 0.18, 0.06, 0.15, 0.38, 0.06, silMat);
    const saw1 = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 12), this.localMetal);
    saw1.rotation.x = Math.PI / 2;
    saw1.position.set(1.25, 0.25, 0.07);
    const saw2 = saw1.clone();
    saw2.position.set(1.75, -0.18, 0.07);
    board.add(saw1, saw2);
    this.group.add(board);

    // Glowing cyan blueprint terminal screen on side shelf
    const screenMat = new THREE.MeshBasicMaterial({ color: 0x38d4ff });
    const term = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.56, 0.08), screenMat);
    term.position.set(3.85, wy + 1.55, -8.9);
    term.rotation.y = -0.35;
    this.group.add(term);
    this.addBox(this.group, 1.2, 0.9, 0.72, 3.85, wy + 0.45, -8.95, this.rustSteelMat);
  }

  /** Yellow motorized winch pulley rig spanning F1 -> F2 -> F3 roof gantry at (2.2, 0.2) */
  private buildWinchPulleyRig(): void {
    const wg = new THREE.Group();
    wg.name = 'MotorizedWinchRig';
    wg.position.set(WINCH_XZ.x, 0, WINCH_XZ.z);

    // Base anchor plate & amber floor beacon rings on F1, F2, and F3
    for (const fy of [FLOOR_Y[0], FLOOR_Y[1], FLOOR_Y[2]]) {
      const collar = new THREE.Mesh(
        new THREE.BoxGeometry(0.98, 0.1, 0.98),
        this.winchYellowMat
      );
      collar.position.y = fy + 0.05;
      wg.add(collar);

      const beaconMat = new THREE.MeshBasicMaterial({
        color: 0xffc13b,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
      });
      this.winchBeaconMats.push(beaconMat);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.72, 24), beaconMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = fy + 0.04;
      wg.add(ring);
    }

    // Twin vertical steel guide rails/cables spanning y = 0 -> y = 11.4
    const railMat = this.localMetal;
    for (const rx of [-0.36, 0.36]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 11.4, 8), railMat);
      rail.position.set(rx, 5.7, 0);
      wg.add(rail);
    }
    // Center motorized hoist cable
    const hoistCable = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 11.2, 6), this.materials.darkPolymer);
    hoistCable.position.y = 5.6;
    wg.add(hoistCable);

    // Traveling pulley hook & footrest platform
    this.winchHook = new THREE.Group();
    this.winchHook.position.y = 2.6;
    this.addBox(this.winchHook, 0.68, 0.1, 0.68, 0, -0.35, 0, this.winchYellowMat);
    this.addBox(this.winchHook, 0.24, 0.38, 0.24, 0, 0.2, 0, this.materials.darkPolymer);
    const hookGlow = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.08, 0.32),
      new THREE.MeshBasicMaterial({ color: 0xffd046 })
    );
    hookGlow.position.y = 0.02;
    this.winchHook.add(hookGlow);
    wg.add(this.winchHook);

    // Top yellow industrial gantry crane frame above Roof hatch (y = 8.4 -> 11.4)
    this.addBox(wg, 0.18, 3.0, 0.18, -0.58, 9.9, -0.38, this.winchYellowMat);
    this.addBox(wg, 0.18, 3.0, 0.18, 0.58, 9.9, -0.38, this.winchYellowMat);
    this.addBox(wg, 0.18, 3.0, 0.18, -0.58, 9.9, 0.38, this.winchYellowMat);
    this.addBox(wg, 0.18, 3.0, 0.18, 0.58, 9.9, 0.38, this.winchYellowMat);
    this.addBox(wg, 1.45, 0.28, 1.05, 0, 11.4, 0, this.winchYellowMat);

    // Rotating motorized winch drum housing
    this.winchDrum = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 0.72, 12),
      this.materials.hazardOrange
    );
    this.winchDrum.rotation.z = Math.PI / 2;
    this.winchDrum.position.set(0, 10.95, 0);
    wg.add(this.winchDrum);

    this.group.add(wg);
  }

  /** Floor 3 Rooftop: sandbagged brick parapets, wind turbine, solar panels, rain barrels, & 4 sweeping spotlights */
  private buildRooftopGearAndParapets(): void {
    const ry = FLOOR_Y[2];
    const ph = BUILDING_BOUNDS.parapetHeight;
    const t = BUILDING_BOUNDS.wallThickness;

    // 360-degree parapet walls with recessed corner turret firing slits
    // North parapet (solid)
    this.addBox(this.group, 20.0, ph, t, 0, ry + ph * 0.5, -9.8, this.localBrickExt, { raycast: true });
    // South parapet (with slight turret recesses near SW & SE corners)
    this.addBox(this.group, 14.4, ph, t, 0, ry + ph * 0.5, 9.8, this.localBrickExt, { raycast: true });
    this.addBox(this.group, 2.8, 0.72, t, -8.6, ry + 0.36, 9.8, this.localBrickExt, { raycast: true });
    this.addBox(this.group, 2.8, 0.72, t, 8.6, ry + 0.36, 9.8, this.localBrickExt, { raycast: true });
    // West parapet
    this.addBox(this.group, t, ph, 20.0, -9.8, ry + ph * 0.5, 0, this.localBrickExt, { raycast: true });
    // East parapet (low turret slit at overpass lookout z=2.5)
    this.addBox(this.group, t, ph, 10.5, 9.8, ry + ph * 0.5, -4.75, this.localBrickExt, { raycast: true });
    this.addBox(this.group, t, 0.72, 3.2, 9.8, ry + 0.36, 2.5, this.localBrickExt, { raycast: true });
    this.addBox(this.group, t, ph, 5.9, 9.8, ry + ph * 0.5, 7.05, this.localBrickExt, { raycast: true });

    // Rounded multi-pillow sandbag clusters crowning parapet rims
    const bagGeo = new THREE.SphereGeometry(0.36, 10, 7);
    const bagSpots: Array<[number, number, number]> = [
      [-5.2, 9.7, 0],
      [-2.0, 9.7, 0],
      [2.0, 9.7, 0],
      [5.2, 9.7, 0],
      [-9.7, 5.0, Math.PI / 2],
      [9.7, 6.2, Math.PI / 2],
      [0, -9.7, 0],
      [4.5, -9.7, 0],
    ];
    for (const [bx, bz, rot] of bagSpots) {
      const cluster = new THREE.Group();
      cluster.position.set(bx, ry + ph, bz);
      cluster.rotation.y = rot;
      for (let i = -1; i <= 1; i++) {
        const bag = new THREE.Mesh(bagGeo, this.sandbagMat);
        bag.scale.set(1.06, 0.34, 0.62);
        bag.position.set(i * 0.68, 0.1, (i % 2) * 0.03);
        bag.rotation.y = i * 0.06;
        bag.castShadow = true;
        bag.receiveShadow = true;
        cluster.add(bag);
        if (i !== 1) {
          const top = new THREE.Mesh(bagGeo, this.sandbagMat);
          top.scale.set(1.02, 0.32, 0.58);
          top.position.set(i * 0.68 + 0.34, 0.28, -0.02);
          top.rotation.y = -i * 0.05;
          top.castShadow = true;
          cluster.add(top);
        }
      }
      this.group.add(cluster);
    }

    // Spinning DIY Wind Turbine at (-4.2, 8.4, -6.2)
    const turb = new THREE.Group();
    turb.position.set(-4.2, ry, -6.2);
    this.addBox(turb, 1.1, 0.24, 1.1, 0, 0.12, 0, this.rustSteelMat);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.19, 5.4, 8), this.localMetal);
    mast.position.y = 2.7;
    mast.castShadow = true;
    turb.add(mast);
    // Nacelle & tail vane
    this.addBox(turb, 0.46, 0.42, 0.92, 0, 5.45, 0.1, this.materials.hazardOrange);
    this.addBox(turb, 0.08, 0.56, 0.85, 0, 5.52, -0.78, this.localMetal);
    // Aviation warning beacon
    this.aviationBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff4229 });
    const avi = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), this.aviationBeaconMat);
    avi.position.set(0, 5.82, 0);
    turb.add(avi);
    // 3 angled spinning blades
    this.turbineBlades = new THREE.Group();
    this.turbineBlades.position.set(0, 5.45, 0.6);
    const hub = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.36, 8), this.materials.darkPolymer);
    hub.rotation.x = Math.PI / 2;
    this.turbineBlades.add(hub);
    for (let i = 0; i < 3; i++) {
      const bWrap = new THREE.Group();
      bWrap.rotation.z = (i * Math.PI * 2) / 3;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.25, 0.06), this.materials.concrete);
      blade.position.y = 1.15;
      blade.rotation.y = 0.24;
      blade.castShadow = true;
      bWrap.add(blade);
      this.turbineBlades.add(bWrap);
    }
    turb.add(this.turbineBlades);
    this.group.add(turb);

    // Tilted blue-black solar panel array at (4.5, 8.4, -6.2)
    const solar = new THREE.Group();
    solar.position.set(4.5, ry, -6.2);
    for (let i = -1; i <= 1; i++) {
      const px = i * 1.45;
      this.addBox(solar, 0.1, 0.72, 0.1, px, 0.36, -0.55, this.rustSteelMat);
      this.addBox(solar, 0.1, 0.35, 0.1, px, 0.175, 0.55, this.rustSteelMat);
      const panel = this.addBox(solar, 1.32, 0.07, 1.85, px, 0.62, 0, this.solarMat);
      panel.rotation.x = 0.42;
      const frame = this.addBox(solar, 1.38, 0.05, 1.9, px, 0.59, 0, this.localMetal);
      frame.rotation.x = 0.42;
    }
    // Solar junction power hub box
    this.addBox(solar, 0.55, 0.7, 0.38, 0, 0.48, 0.9, this.winchYellowMat);
    this.group.add(solar);

    // Cluster of blue rainwater barrels at (-1.2, 8.4, -7.5)
    const barrels = new THREE.Group();
    barrels.position.set(-1.2, ry, -7.5);
    this.addBox(barrels, 2.2, 0.14, 1.4, 0, 0.07, 0, this.localWood);
    const bCoords: Array<[number, number]> = [
      [-0.55, -0.25],
      [0.12, -0.25],
      [0.68, -0.18],
      [-0.2, 0.32],
    ];
    for (const [bx, bz] of bCoords) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.98, 12), this.barrelBlueMat);
      b.position.set(bx, 0.63, bz);
      b.castShadow = true;
      barrels.add(b);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.025, 6, 12), this.materials.darkPolymer);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(bx, 0.85, bz);
      barrels.add(rim);
    }
    this.group.add(barrels);

    // 4 Sweeping Corner Volumetric Fresnel Spotlight Cones
    const spotConfigs: Array<{ x: number; z: number; yaw: number; amp: number; speed: number; phase: number }> = [
      { x: -9.5, z: 9.5, yaw: -Math.PI * 0.75, amp: 0.42, speed: 0.45, phase: 0.0 },
      { x: 9.5, z: 9.5, yaw: Math.PI * 0.75, amp: 0.44, speed: 0.38, phase: 1.7 },
      { x: -9.5, z: -9.5, yaw: -Math.PI * 0.25, amp: 0.38, speed: 0.42, phase: 3.1 },
      { x: 9.5, z: -9.5, yaw: Math.PI * 0.25, amp: 0.4, speed: 0.5, phase: 4.5 },
    ];
    const lensMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.2, 1.88, 1.25),
      toneMapped: false,
    });
    for (const sc of spotConfigs) {
      const base = new THREE.Group();
      base.position.set(sc.x, ry + ph + 0.05, sc.z);
      this.addBox(base, 0.42, 0.45, 0.42, 0, 0.22, 0, this.rustSteelMat);

      const pivot = new THREE.Group();
      pivot.position.y = 0.55;
      pivot.rotation.y = sc.yaw;

      const lampHead = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.28, 0.44, 12),
        this.materials.darkPolymer
      );
      lampHead.rotation.x = Math.PI * 0.32;
      pivot.add(lampHead);

      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.22, 12), lensMat);
      lens.position.set(0, -0.14, 0.22);
      lens.rotation.x = 0.55;
      pivot.add(lens);

      // Soft Fresnel edge-fading volumetric searchlight beam
      const coneMat = this.createVolumetricBeamMaterial(0xffe6b0, 0.16, 2.25);
      const coneLen = 24.0;
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(5.2, coneLen, 24, 1, true),
        coneMat
      );
      cone.position.set(0, -coneLen * 0.34, coneLen * 0.36);
      cone.rotation.x = -Math.PI * 0.74;
      pivot.add(cone);

      base.add(pivot);
      this.group.add(base);
      this.spotlights.push({
        pivot,
        coneMat,
        baseYaw: sc.yaw,
        sweepAmp: sc.amp,
        speed: sc.speed,
        phase: sc.phase,
      });
    }
  }

  /** West Exterior Iron Fire Escape (street -> F2 landing -> F3 roof landing) */
  private buildExteriorFireEscape(): void {
    const fe = new THREE.Group();
    fe.name = 'WestIronFireEscape';
    const xMin = FIRE_ESCAPE.landingMinX;
    const xMax = FIRE_ESCAPE.landingMaxX;
    const xMid = (xMin + xMax) * 0.5;
    const w = xMax - xMin;

    // 4 heavy vertical steel support columns anchored all the way to the street (y = 0)
    for (const cz of [-4.4, -1.6, 1.1, 3.9]) {
      this.addBox(fe, 0.16, 9.5, 0.16, xMin + 0.1, 4.75, cz, this.rustSteelMat);
      this.addBox(fe, 0.16, 9.5, 0.16, xMax - 0.1, 4.75, cz, this.rustSteelMat);
    }

    // F2 Landing flush with West F2 fire-escape door (y = 4.2, z in [1.0, 4.0])
    const f2z = (FIRE_ESCAPE.f2LandingMinZ + FIRE_ESCAPE.f2LandingMaxZ) * 0.5;
    const f2d = FIRE_ESCAPE.f2LandingMaxZ - FIRE_ESCAPE.f2LandingMinZ;
    this.addBox(fe, w, 0.16, f2d, xMid, FLOOR_Y[1] - 0.08, f2z, this.localMetal, { raycast: true });
    // F2 Landing safety guardrails
    this.addBox(fe, 0.08, 0.95, f2d, xMin + 0.06, FLOOR_Y[1] + 0.47, f2z, this.rustSteelMat);
    this.addBox(fe, w, 0.08, 0.08, xMid, FLOOR_Y[1] + 0.92, FIRE_ESCAPE.f2LandingMaxZ - 0.06, this.rustSteelMat);

    // F3 Roof Landing (y = 8.4, z in [-4.5, -1.5])
    const f3z = (FIRE_ESCAPE.f3LandingMinZ + FIRE_ESCAPE.f3LandingMaxZ) * 0.5;
    const f3d = FIRE_ESCAPE.f3LandingMaxZ - FIRE_ESCAPE.f3LandingMinZ;
    this.addBox(fe, w, 0.16, f3d, xMid, FLOOR_Y[2] - 0.08, f3z, this.localMetal, { raycast: true });
    this.addBox(fe, 0.08, 0.95, f3d, xMin + 0.06, FLOOR_Y[2] + 0.47, f3z, this.rustSteelMat);

    // Mid-height switchback landing (y = 2.1, z in [-4.4, -1.8])
    this.addBox(fe, w, 0.14, 2.6, xMid, 2.1, -3.1, this.localMetal);

    // Stair flights connecting street -> mid -> F2 -> F3
    const addIronFlight = (y0: number, z0: number, y1: number, z1: number, xo: number) => {
      const steps = 8;
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        this.addBox(fe, 1.05, 0.06, 0.36, xo, y0 + t * (y1 - y0), z0 + t * (z1 - z0), this.rustSteelMat);
      }
      const len = Math.hypot(z1 - z0, y1 - y0);
      const pitch = Math.atan2(y1 - y0, z1 - z0);
      const str = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, len), this.rustSteelMat);
      str.position.set(xo - 0.54, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
      str.rotation.x = -pitch;
      fe.add(str);
    };

    // Street -> mid landing
    addIronFlight(0.2, 4.2, 2.1, -1.8, xMin + 0.65);
    // Mid landing -> F2 landing
    addIronFlight(2.1, -1.8, 4.2, 1.1, xMax - 0.65);
    // F2 landing -> F3 roof landing
    addIronFlight(4.2, 1.1, 8.4, -1.6, xMin + 0.65);

    this.group.add(fe);
  }

  /** East Collapsed Highway Overpass ramping dramatically toward our F2 East breach door */
  private buildCollapsedOverpass(): void {
    const ov = new THREE.Group();
    ov.name = 'CollapsedHighwayOverpass';

    const dx = OVERPASS.xBase - OVERPASS.xTip;
    const dy = OVERPASS.yTip - OVERPASS.yBase;
    const deckLen = Math.hypot(dx, dy);
    const slope = Math.atan2(dy, dx);
    const deckW = OVERPASS.zMax - OVERPASS.zMin;
    const cx = (OVERPASS.xBase + OVERPASS.xTip) * 0.5;
    const cy = (OVERPASS.yBase + OVERPASS.yTip) * 0.5;

    // Massive cracked concrete roadway deck
    const deck = this.addBox(ov, deckLen, 0.68, deckW, cx, cy - 0.34, OVERPASS.zCenter, this.concreteDark, {
      cast: true,
      receive: true,
      raycast: true,
      name: 'OverpassDeck',
    });
    deck.rotation.z = -slope;

    // Concrete Jersey barrier curbs along North & South edges
    for (const bz of [OVERPASS.zMin + 0.22, OVERPASS.zMax - 0.22]) {
      const curb = this.addBox(ov, deckLen, 0.85, 0.36, cx, cy + 0.42, bz, this.materials.concrete);
      curb.rotation.z = -slope;
    }

    // Jagged twisted steel rebar jutting from the broken tip toward F2 East doorway
    for (let i = 0; i < 6; i++) {
      const rz = OVERPASS.zMin + 0.5 + i * 0.8;
      const bar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.038, 1.1 + (i % 2) * 0.45, 6),
        this.rustSteelMat
      );
      bar.rotation.z = Math.PI * 0.48 + ((i % 3) - 1) * 0.14;
      bar.position.set(OVERPASS.xTip - 0.38, OVERPASS.yTip - 0.22, rz);
      ov.add(bar);
    }

    // Battered concrete support piers grounded firmly at street level (y = -0.14)
    for (const px of [14.5, 22.0, 29.0]) {
      const t = (OVERPASS.xBase - px) / dx;
      const pierH = Math.max(0.5, OVERPASS.yBase + t * dy - 0.1);
      this.addBox(ov, 1.4, pierH, deckW - 0.6, px, pierH * 0.5 - 0.14, OVERPASS.zCenter, this.concreteDark, {
        cast: true,
        receive: true,
      });
    }

    // Concrete rubble mound at the collapsed street ramp base (x = 34)
    for (let i = 0; i < 8; i++) {
      this.addBox(
        ov,
        1.2 + (i % 3) * 0.5,
        0.45 + (i % 2) * 0.35,
        1.0 + (i % 2) * 0.6,
        OVERPASS.xBase + 0.6 + (i % 3) * 0.8,
        0.15,
        OVERPASS.zMin + 0.7 + (i / 7) * (deckW - 1.4),
        this.concreteDark,
        { cast: false, receive: true }
      );
    }

    this.group.add(ov);
  }

  /** Populate all 20 exact DefenseSockets (6 barricade, 6 trap, 8 turret) with glowing industrial anchor brackets */
  private buildDefenseSockets(): void {
    const defs: Array<Omit<DefenseSocket, 'occupiedById'>> = [
      // 6 BARRICADE SOCKETS
      {
        id: 'barricade-f1-south',
        type: 'barricade',
        floor: 0,
        label: 'F1 South Storefront Door',
        position: new THREE.Vector3(0, FLOOR_HEIGHTS[0], 9.8),
        rotationY: 0,
      },
      {
        id: 'barricade-f1-north',
        type: 'barricade',
        floor: 0,
        label: 'F1 North Alley Door',
        position: new THREE.Vector3(0, FLOOR_HEIGHTS[0], -9.8),
        rotationY: Math.PI,
      },
      {
        id: 'barricade-f1-east',
        type: 'barricade',
        floor: 0,
        label: 'F1 East Breach Window',
        position: new THREE.Vector3(9.8, FLOOR_HEIGHTS[0], 4.2),
        rotationY: Math.PI / 2,
      },
      {
        id: 'barricade-f1-west',
        type: 'barricade',
        floor: 0,
        label: 'F1 West Breach Window',
        position: new THREE.Vector3(-9.8, FLOOR_HEIGHTS[0], 2.5),
        rotationY: -Math.PI / 2,
      },
      {
        id: 'barricade-f2-west',
        type: 'barricade',
        floor: 1,
        label: 'F2 West Fire-Escape Door',
        position: new THREE.Vector3(-9.8, FLOOR_HEIGHTS[1], 2.5),
        rotationY: -Math.PI / 2,
      },
      {
        id: 'barricade-f2-east',
        type: 'barricade',
        floor: 1,
        label: 'F2 East Overpass Breach',
        position: new THREE.Vector3(9.8, FLOOR_HEIGHTS[1], 2.5),
        rotationY: Math.PI / 2,
      },

      // 6 TRAP SOCKETS
      {
        id: 'trap-f1-murder',
        type: 'trap',
        floor: 0,
        label: 'F1 Murder-Hole Kill Zone',
        position: new THREE.Vector3(-0.4, FLOOR_HEIGHTS[0], 0.2),
        rotationY: 0,
      },
      {
        id: 'trap-f1-south',
        type: 'trap',
        floor: 0,
        label: 'F1 South Lobby Entry',
        position: new THREE.Vector3(0, FLOOR_HEIGHTS[0], 6.2),
        rotationY: 0,
      },
      {
        id: 'trap-f1-stairs',
        type: 'trap',
        floor: 0,
        label: 'F1 NE Stair Landing',
        position: new THREE.Vector3(7.9, FLOOR_HEIGHTS[0], 2.6),
        rotationY: 0,
      },
      {
        id: 'trap-f1-north',
        type: 'trap',
        floor: 0,
        label: 'F1 North Alley Choke',
        position: new THREE.Vector3(0, FLOOR_HEIGHTS[0], -6.2),
        rotationY: 0,
      },
      {
        id: 'trap-f2-west',
        type: 'trap',
        floor: 1,
        label: 'F2 West Fire-Escape Entry',
        position: new THREE.Vector3(-8.0, FLOOR_HEIGHTS[1], 2.5),
        rotationY: 0,
      },
      {
        id: 'trap-f2-east',
        type: 'trap',
        floor: 1,
        label: 'F2 East Overpass Entry',
        position: new THREE.Vector3(8.0, FLOOR_HEIGHTS[1], 2.5),
        rotationY: 0,
      },

      // 8 TURRET SOCKETS
      {
        id: 'turret-f1-south',
        type: 'turret',
        floor: 0,
        label: 'F1 South Inside Sill',
        position: new THREE.Vector3(3.8, FLOOR_HEIGHTS[0] + 0.96, 9.45),
        rotationY: 0,
        aimDirection: new THREE.Vector3(0.12, -0.05, 0.99).normalize(),
        powerHubPos: new THREE.Vector3(POWER_HUBS.f1PillarSE.x, POWER_HUBS.f1PillarSE.y, POWER_HUBS.f1PillarSE.z),
      },
      {
        id: 'turret-f2-south-l',
        type: 'turret',
        floor: 1,
        label: 'F2 South Window Left',
        position: new THREE.Vector3(-4.2, FLOOR_HEIGHTS[1] + 1.0, 9.55),
        rotationY: -0.16,
        aimDirection: new THREE.Vector3(-0.14, -0.45, 0.88).normalize(),
        powerHubPos: new THREE.Vector3(POWER_HUBS.f2BatteryBank.x, POWER_HUBS.f2BatteryBank.y, POWER_HUBS.f2BatteryBank.z),
      },
      {
        id: 'turret-f2-south-r',
        type: 'turret',
        floor: 1,
        label: 'F2 South Window Right',
        position: new THREE.Vector3(4.2, FLOOR_HEIGHTS[1] + 1.0, 9.55),
        rotationY: 0.16,
        aimDirection: new THREE.Vector3(0.14, -0.45, 0.88).normalize(),
        powerHubPos: new THREE.Vector3(POWER_HUBS.f2PillarTap.x, POWER_HUBS.f2PillarTap.y, POWER_HUBS.f2PillarTap.z),
      },
      {
        id: 'turret-f2-murder',
        type: 'turret',
        floor: 1,
        label: 'F2 Murder-Hole Rim',
        position: new THREE.Vector3(-0.4, FLOOR_HEIGHTS[1] + 0.45, -1.96),
        rotationY: 0,
        aimDirection: new THREE.Vector3(0, -0.82, 0.57).normalize(),
        powerHubPos: new THREE.Vector3(POWER_HUBS.f2BatteryBank.x, POWER_HUBS.f2BatteryBank.y, POWER_HUBS.f2BatteryBank.z),
      },
      {
        id: 'turret-f2-west',
        type: 'turret',
        floor: 1,
        label: 'F2 West Fire-Escape Lookout',
        position: new THREE.Vector3(-9.55, FLOOR_HEIGHTS[1] + 1.0, 6.3),
        rotationY: -Math.PI * 0.62,
        aimDirection: new THREE.Vector3(-0.85, -0.35, -0.38).normalize(),
        powerHubPos: new THREE.Vector3(POWER_HUBS.f2BatteryBank.x, POWER_HUBS.f2BatteryBank.y, POWER_HUBS.f2BatteryBank.z),
      },
      {
        id: 'turret-f3-sw',
        type: 'turret',
        floor: 2,
        label: 'F3 Roof SW Corner',
        position: new THREE.Vector3(-9.05, FLOOR_HEIGHTS[2] + 0.78, 9.35),
        rotationY: -0.68,
        aimDirection: new THREE.Vector3(-0.52, -0.58, 0.63).normalize(),
        powerHubPos: new THREE.Vector3(POWER_HUBS.f3SolarHub.x, POWER_HUBS.f3SolarHub.y, POWER_HUBS.f3SolarHub.z),
      },
      {
        id: 'turret-f3-se',
        type: 'turret',
        floor: 2,
        label: 'F3 Roof SE Corner',
        position: new THREE.Vector3(9.05, FLOOR_HEIGHTS[2] + 0.78, 9.35),
        rotationY: 0.68,
        aimDirection: new THREE.Vector3(0.52, -0.58, 0.63).normalize(),
        powerHubPos: new THREE.Vector3(POWER_HUBS.f3SolarHub.x, POWER_HUBS.f3SolarHub.y, POWER_HUBS.f3SolarHub.z),
      },
      {
        id: 'turret-f3-ne',
        type: 'turret',
        floor: 2,
        label: 'F3 Roof East Overpass Overwatch',
        position: new THREE.Vector3(9.35, FLOOR_HEIGHTS[2] + 0.78, 2.5),
        rotationY: Math.PI / 2 - 0.1,
        aimDirection: new THREE.Vector3(0.84, -0.52, 0.12).normalize(),
        powerHubPos: new THREE.Vector3(POWER_HUBS.f3SolarHub.x, POWER_HUBS.f3SolarHub.y, POWER_HUBS.f3SolarHub.z),
      },
      // 4 EXPANDED TACTICAL SOCKETS (24 TOTAL ACROSS ALL 3 FLOORS)
      {
        id: 'barricade-f3-west',
        type: 'barricade',
        floor: 2,
        label: 'F3 Roof West Fire-Escape Access',
        position: new THREE.Vector3(-9.8, FLOOR_HEIGHTS[2], 2.5),
        rotationY: -Math.PI / 2,
      },
      {
        id: 'trap-f3-west',
        type: 'trap',
        floor: 2,
        label: 'F3 Roof Fire-Escape Landing',
        position: new THREE.Vector3(-8.0, FLOOR_HEIGHTS[2], 2.5),
        rotationY: 0,
      },
      {
        id: 'trap-f2-stairs',
        type: 'trap',
        floor: 1,
        label: 'F2 Top of NE Staircase',
        position: new THREE.Vector3(7.8, FLOOR_HEIGHTS[1], 1.8),
        rotationY: 0,
      },
      {
        id: 'turret-f3-nw',
        type: 'turret',
        floor: 2,
        label: 'F3 Roof NW Corner',
        position: new THREE.Vector3(-9.05, FLOOR_HEIGHTS[2] + 0.78, -9.05),
        rotationY: -Math.PI * 0.75,
        aimDirection: new THREE.Vector3(-0.55, -0.52, -0.65).normalize(),
        powerHubPos: new THREE.Vector3(POWER_HUBS.f3SolarHub.x, POWER_HUBS.f3SolarHub.y, POWER_HUBS.f3SolarHub.z),
      },
    ];

    for (const d of defs) {
      const sock: DefenseSocket = { ...d, occupiedById: null };
      this.sockets.push(sock);

      // Subtle glowing industrial anchor bracket visual at every socket
      const color =
        d.type === 'barricade' ? 0x3dff87 : d.type === 'trap' ? 0xff8c24 : 0x38d4ff;
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        toneMapped: false,
      });

      let ring: THREE.Mesh;
      let beaconRadius = 0.52;
      let lockInner = 0.55;
      let lockOuter = 0.72;
      if (d.type === 'barricade') {
        ring = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 0.52), mat);
        ring.rotation.y = d.rotationY;
        ring.position.set(d.position.x, d.position.y + 0.05, d.position.z);
        beaconRadius = 0.72;
        lockInner = 1.05;
        lockOuter = 1.3;
      } else if (d.type === 'trap') {
        ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.96, 24), mat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(d.position.x, d.position.y + 0.04, d.position.z);
        beaconRadius = 0.78;
        lockInner = 0.92;
        lockOuter = 1.16;
      } else {
        ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.44, 20), mat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(d.position.x, d.position.y + 0.04, d.position.z);
        beaconRadius = 0.36;
        lockInner = 0.44;
        lockOuter = 0.62;
      }
      this.group.add(ring);

      // Tall 2.2m vertical holographic beacon pillar (hidden outside Engineer Mode)
      const beaconMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uColor: { value: new THREE.Color(color) },
          uTime: { value: 0 },
          uIntensity: { value: 0.75 },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            vNormalView = normalize(normalMatrix * normal);
            vViewDir = normalize(-mvPos.xyz);
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uTime;
          uniform float uIntensity;
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewDir;
          void main() {
            float fresnel = pow(1.0 - abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.6);
            float scan = 0.62 + 0.38 * sin(vUv.y * 38.0 - uTime * 6.5);
            float vFade = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
            float alpha = (0.28 + fresnel * 0.72) * scan * vFade * uIntensity;
            gl_FragColor = vec4(uColor * (1.2 + uIntensity * 0.85), alpha);
          }
        `,
      });
      const beaconH = d.type === 'turret' ? 1.85 : 2.2;
      const beacon = new THREE.Mesh(
        new THREE.CylinderGeometry(beaconRadius * 0.88, beaconRadius, beaconH, 20, 1, true),
        beaconMat
      );
      beacon.position.set(d.position.x, d.position.y + beaconH * 0.5, d.position.z);
      beacon.visible = false;
      this.group.add(beacon);

      // Animated high-intensity HDR lock-on ground ring (visible when targeted/locked)
      const lockRingMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(1.85),
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const lockRing = new THREE.Mesh(
        new THREE.RingGeometry(lockInner, lockOuter, 28),
        lockRingMat
      );
      lockRing.rotation.x = -Math.PI / 2;
      lockRing.position.set(d.position.x, d.position.y + 0.065, d.position.z);
      lockRing.visible = false;
      this.group.add(lockRing);

      this.socketVisuals.push({
        socket: sock,
        mat,
        ring,
        beacon,
        beaconMat,
        lockRing,
        lockRingMat,
        baseColor: color,
      });
    }
  }

  /** Subtle falling rain streaks + drifting ash embers */
  private buildWeatherParticles(): void {
    const rainCount = 420;
    const positions = new Float32Array(rainCount * 6);
    this.rainVelocities = new Float32Array(rainCount);
    for (let i = 0; i < rainCount; i++) {
      const rx = (Math.random() - 0.5) * 64;
      const ry = Math.random() * 28;
      const rz = (Math.random() - 0.5) * 64;
      this.rainVelocities[i] = 17 + Math.random() * 9;
      positions[i * 6 + 0] = rx;
      positions[i * 6 + 1] = ry;
      positions[i * 6 + 2] = rz;
      positions[i * 6 + 3] = rx - 0.14;
      positions[i * 6 + 4] = ry - 0.95;
      positions[i * 6 + 5] = rz - 0.08;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0x8fb4dc,
      transparent: true,
      opacity: 0.28,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.group.add(this.rainLines);

    // Floating warm ash embers drifting across the ruin
    const ashCount = 90;
    const ashPos = new Float32Array(ashCount * 3);
    for (let i = 0; i < ashCount; i++) {
      ashPos[i * 3 + 0] = (Math.random() - 0.5) * 48;
      ashPos[i * 3 + 1] = 0.5 + Math.random() * 14;
      ashPos[i * 3 + 2] = (Math.random() - 0.5) * 48;
    }
    const ashGeo = new THREE.BufferGeometry();
    ashGeo.setAttribute('position', new THREE.BufferAttribute(ashPos, 3));
    const ashMat = new THREE.PointsMaterial({
      color: 0xffa652,
      size: 0.13,
      transparent: true,
      opacity: 0.65,
    });
    this.ashPoints = new THREE.Points(ashGeo, ashMat);
    this.group.add(this.ashPoints);
  }

  public setSocketHighlight(
    kitType: SocketType | null,
    playerFloor: FloorIndex,
    lockedSocketId: string | null
  ): void {
    this.highlightKitType = kitType;
    this.highlightFloor = playerFloor;
    this.highlightLockedId = lockedSocketId;
  }

  public update(dt: number, isSiege: boolean, timeOfDay01: number, playerPos: THREE.Vector3): void {
    this.elapsed += dt;
    this.materials.update(dt);

    // Dual-laser 3D fabricator animated gantry sweep + HDR weld glow orb
    if (this.printerGantryX && this.printerGantryZ) {
      const speed = isSiege ? 2.8 : 1.65;
      const gx = Math.sin(this.elapsed * speed) * 0.72;
      const gz = Math.cos(this.elapsed * speed * 1.17) * 0.34;
      this.printerGantryX.position.x = gx;
      this.printerGantryZ.position.z = gz;
      const cBoost = Math.sin(this.elapsed * 18) > -0.2 ? 1.0 : 0.45;
      const aBoost = Math.cos(this.elapsed * 15) > -0.2 ? 1.0 : 0.45;
      this.laserCyanMat.color.setRGB(0.28 * cBoost, 1.95 * cBoost, 2.6 * cBoost);
      this.laserAmberMat.color.setRGB(2.55 * aBoost, 1.35 * aBoost, 0.22 * aBoost);
      this.printedPart.scale.y = 0.68 + 0.32 * (0.5 + 0.5 * Math.sin(this.elapsed * 0.55));
      if (this.printWeldGlow) {
        this.printWeldGlow.position.set(gx * 0.5, 1.56 + 0.14 * Math.sin(this.elapsed * 0.55), gz * 0.5);
        this.printWeldGlow.scale.setScalar(0.8 + 0.45 * Math.abs(Math.sin(this.elapsed * 22)));
      }
    }

    // Winch drum spin & traveling hook gentle bob
    if (this.winchDrum && this.winchHook) {
      this.winchDrum.rotation.x += dt * (isSiege ? 2.2 : 0.9);
      const distToWinch = Math.hypot(playerPos.x - WINCH_XZ.x, playerPos.z - WINCH_XZ.z);
      const nearBoost = distToWinch < 2.8 ? 0.25 : 0.0;
      const pulse = 0.45 + 0.35 * Math.sin(this.elapsed * 3.4) + nearBoost;
      for (const m of this.winchBeaconMats) {
        m.opacity = Math.min(0.95, pulse);
      }
      this.winchHook.position.y = THREE.MathUtils.lerp(
        this.winchHook.position.y,
        Math.max(0.6, Math.min(8.6, playerPos.y + 1.0)),
        Math.min(1, dt * 6)
      );
    }

    // Wind turbine steady rotation + aviation beacon blink
    if (this.turbineBlades) {
      this.turbineBlades.rotation.z -= dt * (isSiege ? 2.6 : 1.5);
    }
    if (this.aviationBeaconMat) {
      this.aviationBeaconMat.color.setHex(
        Math.sin(this.elapsed * 4.0) > 0.2 ? 0xff3b22 : 0x45110a
      );
    }

    // Sweeping corner volumetric Fresnel spotlights
    for (const sp of this.spotlights) {
      sp.pivot.rotation.y =
        sp.baseYaw + Math.sin(this.elapsed * sp.speed + sp.phase) * sp.sweepAmp;
      sp.coneMat.uniforms.uOpacity.value = isSiege ? 0.2 : 0.145;
    }

    // Flickering car hazard beacons
    const hazardOn = Math.sin(this.elapsed * 6.2) > 0;
    for (const hm of this.hazardLights) {
      hm.color.setHex(hazardOn ? 0xff9224 : 0x3b1f07);
    }

    // Animate 4 blazing street oil-drum / wreck fires (flames + PointLight bounce on wet puddles)
    for (const f of this.streetFires) {
      const flicker =
        0.82 +
        0.22 * Math.sin(this.elapsed * 9.5 + f.phase) +
        0.1 * Math.cos(this.elapsed * 17.3 + f.phase * 1.4);
      f.light.intensity = f.baseIntensity * flicker;
      for (let i = 0; i < f.tongues.length; i++) {
        const tg = f.tongues[i];
        const sY = 0.8 + 0.35 * Math.sin(this.elapsed * (11 + i * 2.3) + f.phase + i);
        const sXZ = 0.86 + 0.18 * Math.cos(this.elapsed * (8.5 + i * 1.7) + f.phase);
        tg.scale.set(sXZ, sY, sXZ);
        tg.rotation.z = Math.sin(this.elapsed * 7.2 + f.phase + i) * 0.2;
      }
    }

    // Socket anchors + unmistakable Engineer Mode holographic beacon pillars & lock-on ring
    for (const sv of this.socketVisuals) {
      const isOccupied = sv.socket.occupiedById !== null;
      const isLocked = sv.socket.id === this.highlightLockedId;
      const matchesKit =
        this.highlightKitType !== null && sv.socket.type === this.highlightKitType;
      const onTargetFloor =
        sv.socket.floor === this.highlightFloor ||
        (this.highlightFloor === 1 && sv.socket.id === 'trap-f1-murder' && this.highlightKitType === 'trap');

      if (isOccupied && !isLocked) {
        sv.ring.visible = false;
        sv.beacon.visible = false;
        sv.lockRing.visible = false;
        continue;
      }

      sv.ring.visible = true;
      sv.beaconMat.uniforms.uTime.value = this.elapsed;

      if (matchesKit && onTargetFloor) {
        // Engineer Mode: tall pulsing holographic beacon pillar so every valid slot pops!
        sv.beacon.visible = true;
        if (isLocked) {
          sv.beaconMat.uniforms.uColor.value.setHex(
            sv.socket.type === 'trap' ? 0xffb347 : sv.socket.type === 'turret' ? 0x5ae6ff : 0x52ff9b
          );
          sv.beaconMat.uniforms.uIntensity.value = 1.45 + 0.35 * Math.sin(this.elapsed * 8.0);
          sv.mat.opacity = 0.96;
          sv.lockRing.visible = true;
          const expand = 1.0 + 0.16 * Math.sin(this.elapsed * 6.0);
          sv.lockRing.scale.setScalar(expand);
          sv.lockRingMat.opacity = 0.72 + 0.26 * Math.sin(this.elapsed * 6.0);
        } else {
          sv.beaconMat.uniforms.uColor.value.setHex(sv.baseColor);
          sv.beaconMat.uniforms.uIntensity.value = 0.58 + 0.24 * Math.sin(this.elapsed * 3.8 + sv.socket.position.x);
          sv.mat.opacity = 0.65 + 0.25 * Math.sin(this.elapsed * 4.0 + sv.socket.position.z);
          sv.lockRing.visible = false;
        }
      } else {
        // Combat Mode (or non-matching socket): clean low-profile anchor bracket only
        sv.beacon.visible = false;
        sv.lockRing.visible = false;
        sv.mat.opacity = this.highlightKitType ? 0.18 : 0.36 + 0.2 * Math.sin(this.elapsed * 2.8 + sv.socket.position.x);
      }
    }

    // Update pillar damage visuals based on structuralIntegrity
    const dmgFrac = Math.max(0, Math.min(1, (100 - this.structuralIntegrity) / 100));
    for (const pv of this.pillarVisuals) {
      pv.crackMat.opacity = dmgFrac > 0.05 ? Math.min(0.92, dmgFrac * 1.15) : 0.0;
      pv.rubbleGroup.visible = dmgFrac >= 0.3;
      if (dmgFrac > 0.6) {
        pv.beaconMat.color.setHex(Math.sin(this.elapsed * 7) > 0 ? 0xff3322 : 0x801510);
      } else if (dmgFrac > 0.25) {
        pv.beaconMat.color.setHex(0xffa62b);
      } else {
        pv.beaconMat.color.setHex(0x3dff87);
      }
    }

    // Animate rain streaks wrapping smoothly around player
    const rPos = this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = rPos.array as Float32Array;
    for (let i = 0; i < this.rainVelocities.length; i++) {
      const idx = i * 6;
      const fall = this.rainVelocities[i] * dt;
      arr[idx + 1] -= fall;
      arr[idx + 4] -= fall;
      if (arr[idx + 1] < -0.5) {
        const rx = playerPos.x + (Math.random() - 0.5) * 56;
        const ry = 22 + Math.random() * 8;
        const rz = playerPos.z + (Math.random() - 0.5) * 56;
        arr[idx + 0] = rx;
        arr[idx + 1] = ry;
        arr[idx + 2] = rz;
        arr[idx + 3] = rx - 0.14;
        arr[idx + 4] = ry - 0.95;
        arr[idx + 5] = rz - 0.08;
      }
    }
    rPos.needsUpdate = true;

    // Drifting ash embers
    const aPos = this.ashPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const aArr = aPos.array as Float32Array;
    for (let i = 0; i < aArr.length; i += 3) {
      aArr[i] += Math.sin(this.elapsed + i) * 0.45 * dt;
      aArr[i + 1] += 0.35 * dt;
      if (aArr[i + 1] > 14.5) {
        aArr[i + 1] = 0.5;
      }
    }
    aPos.needsUpdate = true;

    // Spin floating beacon ring on uncollected supply crates
    for (const c of this.crates) {
      if (!c.collected && c.mesh) {
        c.mesh.rotation.y += dt * 1.15;
        const beacon = c.mesh.getObjectByName('CrateBeacon');
        if (beacon) {
          beacon.scale.setScalar(1 + 0.18 * Math.sin(this.elapsed * 4.2));
        }
      }
    }

    // Subtle dusk-to-deep-night mood shift driven by timeOfDay01 + animated storm clouds
    const dusk = Math.max(0, Math.min(1, 1 - timeOfDay01 * 0.55));
    this.skyMat.uniforms.uTime.value = this.elapsed;
    this.skyMat.uniforms.uHorizon.value.setRGB(
      0.2 + dusk * 0.28,
      0.11 + dusk * 0.12,
      0.12 + dusk * 0.03
    );
    this.moonLight.intensity = 0.96 + dusk * 0.32;
    this.hemiLight.intensity = 0.54 + dusk * 0.2;
    const lightFlicker = isSiege ? 0.92 + 0.08 * Math.sin(this.elapsed * 11.0) : 1.0;
    for (let i = 0; i < this.interiorLights.length; i++) {
      const base = i === 3 ? 36 : i === 0 ? 26 : 15;
      this.interiorLights[i].intensity = base * lightFlicker;
    }
  }

  public resolvePlayerMovement(
    prevPos: THREE.Vector3,
    nextPos: THREE.Vector3,
    radius: number
  ): { position: THREE.Vector3; floor: FloorIndex } {
    const out = nextPos.clone();

    // 1. Exterior city playable bounds
    const maxPlay = WORLD_BOUNDS.playableHalfExtent - radius;
    out.x = THREE.MathUtils.clamp(out.x, -maxPlay, maxPlay);
    out.z = THREE.MathUtils.clamp(out.z, -maxPlay, maxPlay);

    // 2. Check if stepping onto an interior staircase ramp
    const stairHit = sampleStairHeight(out.x, out.z, prevPos.y);
    let currentFloor: FloorIndex =
      prevPos.y >= 6.4 ? 2 : prevPos.y >= 2.2 ? 1 : 0;

    const droppingIntoHole =
      currentFloor === 1 &&
      this.isInsideMurderHole(out.x, out.z) &&
      (prevPos.y > FLOOR_Y[1] + 0.25 || prevPos.y < FLOOR_Y[1] - 0.05);

    if (stairHit) {
      out.y = stairHit.y;
      currentFloor = stairHit.y >= 6.4 ? 2 : stairHit.y >= 2.2 ? 1 : 0;
    } else if (droppingIntoHole) {
      if (out.y <= FLOOR_Y[0]) {
        out.y = FLOOR_Y[0];
        currentFloor = 0;
      } else if (out.y < FLOOR_Y[1] - 0.4) {
        currentFloor = 0;
      }
    } else {
      // Snap downward smoothly unless jumping above the floor
      const baseFloorY = FLOOR_HEIGHTS[currentFloor];
      if (out.y < baseFloorY) {
        out.y = baseFloorY;
      }
    }

    // Helper: check if position crosses a solid wall plane except at walkable openings
    const blockWallAxis = (
      floor: FloorIndex,
      wall: 'north' | 'south' | 'east' | 'west'
    ) => {
      const isNS = wall === 'north' || wall === 'south';
      const wallCoord =
        wall === 'north'
          ? -BUILDING_BOUNDS.wallCenterZ
          : wall === 'south'
          ? BUILDING_BOUNDS.wallCenterZ
          : wall === 'west'
          ? -BUILDING_BOUNDS.wallCenterX
          : BUILDING_BOUNDS.wallCenterX;
      const halfThick = BUILDING_BOUNDS.wallThickness * 0.5 + radius;

      const prevC = isNS ? prevPos.z : prevPos.x;
      const nextC = isNS ? out.z : out.x;
      const spanC = isNS ? out.x : out.z;

      // Skip if not intersecting wall slab thickness
      if (Math.abs(nextC - wallCoord) >= halfThick) return;
      // Allow passing freely if span is inside a walkable doorway/breach opening on this floor
      const canPass = WALL_OPENINGS.some(
        (o) =>
          o.floor === floor &&
          o.wall === wall &&
          o.walkable &&
          spanC >= o.minSpan + radius * 0.35 &&
          spanC <= o.maxSpan - radius * 0.35
      );
      if (canPass) return;

      // Push player smoothly to the side they came from
      const side = prevC >= wallCoord ? 1 : -1;
      if (isNS) {
        out.z = wallCoord + side * halfThick;
      } else {
        out.x = wallCoord + side * halfThick;
      }
    };

    if (currentFloor === 0) {
      // Floor 1 exterior walls with 4 walkable breach openings
      blockWallAxis(0, 'north');
      blockWallAxis(0, 'south');
      blockWallAxis(0, 'east');
      blockWallAxis(0, 'west');

      // Collide against the 4 heavy concrete load-bearing pillars
      for (const p of PILLAR_POSITIONS) {
        const hs = p.halfSize + radius;
        if (Math.abs(out.x - p.x) < hs && Math.abs(out.z - p.z) < hs) {
          const dx = out.x - p.x;
          const dz = out.z - p.z;
          if (Math.abs(dx) > Math.abs(dz)) {
            out.x = p.x + Math.sign(dx || 1) * hs;
          } else {
            out.z = p.z + Math.sign(dz || 1) * hs;
          }
        }
      }
    } else if (currentFloor === 1) {
      // Allow stepping out onto West Fire Escape landing from West door
      const onFireEscape =
        out.x < BUILDING_BOUNDS.innerMinX &&
        out.z >= FIRE_ESCAPE.f2LandingMinZ - 0.1 &&
        out.z <= FIRE_ESCAPE.f2LandingMaxZ + 0.1;

      if (onFireEscape) {
        out.x = THREE.MathUtils.clamp(out.x, FIRE_ESCAPE.landingMinX + radius, BUILDING_BOUNDS.innerMinX);
        out.z = THREE.MathUtils.clamp(
          out.z,
          FIRE_ESCAPE.f2LandingMinZ + radius,
          FIRE_ESCAPE.f2LandingMaxZ - radius
        );
      } else {
        blockWallAxis(1, 'north');
        blockWallAxis(1, 'south');
        blockWallAxis(1, 'east');
        blockWallAxis(1, 'west');
        // Keep safely inside building if not inside fire escape exit
        out.x = THREE.MathUtils.clamp(
          out.x,
          BUILDING_BOUNDS.innerMinX - 0.85,
          BUILDING_BOUNDS.innerMaxX + 0.2
        );
      }

      // Gently prevent accidental walking off the Murder-Hole edge unless jumping in
      if (!droppingIntoHole && inRect(out.x, out.z, MURDER_HOLE, 0.08)) {
        const dxMin = Math.abs(out.x - MURDER_HOLE.minX);
        const dxMax = Math.abs(MURDER_HOLE.maxX - out.x);
        const dzMin = Math.abs(out.z - MURDER_HOLE.minZ);
        const dzMax = Math.abs(MURDER_HOLE.maxZ - out.z);
        const m = Math.min(dxMin, dxMax, dzMin, dzMax);
        if (m === dxMin) out.x = MURDER_HOLE.minX - 0.1;
        else if (m === dxMax) out.x = MURDER_HOLE.maxX + 0.1;
        else if (m === dzMin) out.z = MURDER_HOLE.minZ - 0.1;
        else out.z = MURDER_HOLE.maxZ + 0.1;
      }

      // Prevent falling into the winch shaft
      if (inRect(out.x, out.z, WINCH_SHAFT, radius * 0.5)) {
        const dx = out.x - WINCH_XZ.x;
        const dz = out.z - WINCH_XZ.z;
        if (Math.abs(dx) > Math.abs(dz)) {
          out.x = WINCH_XZ.x + Math.sign(dx || 1) * (0.45 + radius * 0.5);
        } else {
          out.z = WINCH_XZ.z + Math.sign(dz || 1) * (0.45 + radius * 0.5);
        }
      }

      // Protect sides of the NE stairwell hole unless on the stair itself
      if (!stairHit && inRect(out.x, out.z, STAIR_OPENINGS[1], radius * 0.35)) {
        if (prevPos.x < STAIR_OPENINGS[1].minX) {
          out.x = STAIR_OPENINGS[1].minX - radius * 0.35;
        }
      }

      // Keep clear of the 3D Printer Workbench
      if (out.x > -2.35 && out.x < 2.35 && out.z > -8.45 && out.z < -6.55) {
        out.z = -6.55;
      }
    } else {
      // Floor 3 Rooftop parapet bounds
      const minP = BUILDING_BOUNDS.innerMinX + radius;
      const maxP = BUILDING_BOUNDS.innerMaxX - radius;
      out.x = THREE.MathUtils.clamp(out.x, minP, maxP);
      out.z = THREE.MathUtils.clamp(out.z, minP, maxP);

      // Protect sides of NW stairwell roof cutout unless on stair
      if (!stairHit && inRect(out.x, out.z, STAIR_OPENINGS[2], radius * 0.3)) {
        if (prevPos.x > STAIR_OPENINGS[2].maxX) {
          out.x = STAIR_OPENINGS[2].maxX + radius * 0.3;
        }
      }
      // Protect winch hatch opening
      if (inRect(out.x, out.z, WINCH_SHAFT, radius * 0.5)) {
        const dx = out.x - WINCH_XZ.x;
        const dz = out.z - WINCH_XZ.z;
        if (Math.abs(dx) > Math.abs(dz)) {
          out.x = WINCH_XZ.x + Math.sign(dx || 1) * (0.45 + radius * 0.5);
        } else {
          out.z = WINCH_XZ.z + Math.sign(dz || 1) * (0.45 + radius * 0.5);
        }
      }
    }

    // Re-evaluate final floor index
    const finalFloor: FloorIndex =
      out.y >= 6.4 ? 2 : out.y >= 2.2 ? 1 : 0;

    return { position: out, floor: finalFloor };
  }

  public isInsideMurderHole(x: number, z: number): boolean {
    return inRect(x, z, MURDER_HOLE, 0);
  }

  public damagePillar(amount: number): void {
    this.structuralIntegrity = Math.max(0, this.structuralIntegrity - amount);
  }

  public repairPillars(amount: number): void {
    this.structuralIntegrity = Math.min(100, this.structuralIntegrity + amount);
  }

  public collectNearbyCrate(playerPos: THREE.Vector3): ScavengeCrate | null {
    for (const c of this.crates) {
      if (c.collected) continue;
      if (Math.abs(playerPos.y - c.position.y) > 2.2) continue;
      const dist = Math.hypot(playerPos.x - c.position.x, playerPos.z - c.position.z);
      if (dist <= 2.6) {
        c.collected = true;
        if (c.mesh) {
          c.mesh.visible = false;
        }
        return c;
      }
    }
    return null;
  }

  public spawnWaveCrates(wave: number): void {
    // Clear collected/previous crate meshes cleanly
    for (const c of this.crates) {
      if (c.mesh && c.mesh.parent) {
        c.mesh.parent.remove(c.mesh);
      }
    }
    this.crates.length = 0;

    const count = Math.min(4, 2 + Math.floor(wave / 2));
    const offset = (wave * 3) % CRATE_SPAWN_POINTS.length;
    for (let i = 0; i < count; i++) {
      const sp = CRATE_SPAWN_POINTS[(offset + i * 2) % CRATE_SPAWN_POINTS.length];
      const crateMesh = new THREE.Group();
      crateMesh.position.set(sp.x, sp.y, sp.z);

      // Rugged military supply crate with hazard-orange straps
      this.addBox(crateMesh, 0.92, 0.62, 0.72, 0, 0.31, 0, this.rustSteelMat);
      this.addBox(crateMesh, 0.96, 0.14, 0.76, 0, 0.45, 0, this.materials.hazardOrange);
      this.addBox(crateMesh, 0.14, 0.66, 0.78, -0.26, 0.33, 0, this.materials.hazardOrange);
      this.addBox(crateMesh, 0.14, 0.66, 0.78, 0.26, 0.33, 0, this.materials.hazardOrange);

      // Glowing beacon ring on the wet asphalt so crates read effortlessly from the roof/F2
      const beacon = new THREE.Mesh(
        new THREE.RingGeometry(0.66, 0.88, 20),
        new THREE.MeshBasicMaterial({
          color: 0xffb830,
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
        })
      );
      beacon.name = 'CrateBeacon';
      beacon.rotation.x = -Math.PI / 2;
      beacon.position.y = 0.04;
      crateMesh.add(beacon);

      // Vertical faint light shaft marker
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.32, 3.2, 8, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xffaa2b,
          transparent: true,
          opacity: 0.18,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      shaft.position.y = 1.6;
      crateMesh.add(shaft);

      this.group.add(crateMesh);
      this.crates.push({
        id: `crate-w${wave}-${i}`,
        position: new THREE.Vector3(sp.x, sp.y, sp.z),
        scrap: 35 + wave * 10,
        motors: i === 0 || wave >= 2 ? 1 : 0,
        cells: i === 1 || wave >= 3 ? 1 : 0,
        collected: false,
        mesh: crateMesh,
      });
    }
  }

  public getRaycastTargets(): THREE.Object3D[] {
    return this.raycastTargets;
  }
}
