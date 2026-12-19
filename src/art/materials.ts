import * as THREE from 'three';
import type { GameMaterialLibrary } from '../types.ts';

const MAX_ANISOTROPY = 4;

/** Deterministic pseudo-random helper so procedural fallbacks look consistent every boot. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureTexture(tex: THREE.Texture, repeatX: number, repeatY: number): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = MAX_ANISOTROPY;
  tex.needsUpdate = true;
  return tex;
}

function createProceduralBrickTexture(repeatX: number, repeatY: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(101);

  // Aged mortar base
  ctx.fillStyle = '#6f6960';
  ctx.fillRect(0, 0, size, size);

  const rows = 8;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const mortar = 3;

  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 0 ? 0 : colW * 0.5;
    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offset + mortar * 0.5;
      const y = r * rowH + mortar * 0.5;
      const w = colW - mortar;
      const h = rowH - mortar;

      const shade = (rand() - 0.5) * 28;
      const red = Math.max(85, Math.min(165, Math.round(132 + shade)));
      const green = Math.max(48, Math.min(95, Math.round(68 + shade * 0.55)));
      const blue = Math.max(38, Math.min(78, Math.round(54 + shade * 0.45)));
      ctx.fillStyle = `rgb(${red},${green},${blue})`;
      ctx.fillRect(x, y, w, h);

      // Subtle top highlight & bottom soot bevel
      ctx.fillStyle = 'rgba(255,220,195,0.08)';
      ctx.fillRect(x, y, w, 2);
      ctx.fillStyle = 'rgba(18,12,10,0.22)';
      ctx.fillRect(x, y + h - 3, w, 3);
    }
  }

  // Grit & soot speckles
  for (let i = 0; i < 1100; i++) {
    const alpha = 0.04 + rand() * 0.09;
    ctx.fillStyle = rand() > 0.45 ? `rgba(20,16,14,${alpha})` : `rgba(200,170,145,${alpha * 0.7})`;
    ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  return configureTexture(tex, repeatX, repeatY) as THREE.CanvasTexture;
}

function createProceduralAsphaltTexture(repeatX: number, repeatY: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(202);

  ctx.fillStyle = '#2d3136';
  ctx.fillRect(0, 0, size, size);

  // Damp grime patches
  for (let i = 0; i < 14; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const gr = 18 + rand() * 44;
    const grad = ctx.createRadialGradient(gx, gy, 2, gx, gy, gr);
    const dark = rand() > 0.4;
    grad.addColorStop(0, dark ? 'rgba(15,18,22,0.34)' : 'rgba(72,78,86,0.22)');
    grad.addColorStop(1, 'rgba(30,33,38,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
  }

  // Fine stone aggregate grain
  for (let i = 0; i < 3800; i++) {
    const v = 30 + Math.floor(rand() * 58);
    ctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    ctx.fillRect(rand() * size, rand() * size, 1.5, 1.5);
  }

  // Hairline cracks
  ctx.strokeStyle = 'rgba(12,14,17,0.65)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 5; i++) {
    let cx = rand() * size;
    let cy = rand() * size;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 6; s++) {
      cx += (rand() - 0.5) * 36;
      cy += (rand() - 0.5) * 36;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  return configureTexture(tex, repeatX, repeatY) as THREE.CanvasTexture;
}

function createProceduralWoodTexture(repeatX: number, repeatY: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(303);

  ctx.fillStyle = '#5c4634';
  ctx.fillRect(0, 0, size, size);

  const planks = 8;
  const plankH = size / planks;

  for (let p = 0; p < planks; p++) {
    const y = p * plankH;
    const tone = (rand() - 0.5) * 26;
    const r = Math.round(118 + tone);
    const g = Math.round(88 + tone * 0.78);
    const b = Math.round(62 + tone * 0.55);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, y + 1, size, plankH - 2);

    // Horizontal grain lines
    for (let gLine = 0; gLine < 10; gLine++) {
      const ly = y + 2 + rand() * (plankH - 4);
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(42,28,18,0.16)' : 'rgba(180,145,112,0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(size, ly + (rand() - 0.5) * 2.5);
      ctx.stroke();
    }

    // Plank butt joint + subtle nail dots
    const jointX = ((p * 97 + 41) % (size - 32)) + 16;
    ctx.fillStyle = '#2d2118';
    ctx.fillRect(jointX, y, 2, plankH);
    ctx.fillStyle = 'rgba(30,22,16,0.6)';
    ctx.fillRect(jointX - 6, y + 6, 2.5, 2.5);
    ctx.fillRect(jointX - 6, y + plankH - 8, 2.5, 2.5);
    ctx.fillRect(jointX + 5, y + 6, 2.5, 2.5);
    ctx.fillRect(jointX + 5, y + plankH - 8, 2.5, 2.5);

    // Dark horizontal seam
    ctx.fillStyle = '#261b13';
    ctx.fillRect(0, y, size, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  return configureTexture(tex, repeatX, repeatY) as THREE.CanvasTexture;
}

function createProceduralMetalTexture(repeatX: number, repeatY: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(404);

  ctx.fillStyle = '#485058';
  ctx.fillRect(0, 0, size, size);

  // Corrugated steel ribbing accents on upper/lower bands
  for (let x = 0; x < size; x += 12) {
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(x, 0, 4, size);
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(x + 6, 0, 4, size);
  }

  // Welded panel border
  ctx.strokeStyle = '#262c33';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, size - 4, size - 4);
  ctx.strokeRect(2, size * 0.5, size - 4, size * 0.5 - 2);
  ctx.beginPath();
  ctx.moveTo(size * 0.5, 2);
  ctx.lineTo(size * 0.5, size - 2);
  ctx.stroke();

  // Rust patches
  for (let i = 0; i < 18; i++) {
    const rx = rand() * size;
    const ry = rand() * size;
    const rr = 8 + rand() * 28;
    const grad = ctx.createRadialGradient(rx, ry, 1, rx, ry, rr);
    grad.addColorStop(0, 'rgba(138,68,28,0.42)');
    grad.addColorStop(1, 'rgba(138,68,28,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(rx - rr, ry - rr, rr * 2, rr * 2);
  }

  // Rivets along seams
  const rivetPositions = [14, 44, 74, 104, 148, 178, 208, 238];
  for (const pos of rivetPositions) {
    for (const edge of [10, size * 0.5 - 10, size * 0.5 + 10, size - 10]) {
      ctx.fillStyle = '#23282e';
      ctx.beginPath();
      ctx.arc(pos, edge, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#838d97';
      ctx.beginPath();
      ctx.arc(pos - 0.8, edge - 0.8, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  return configureTexture(tex, repeatX, repeatY) as THREE.CanvasTexture;
}

function createProceduralConcreteTexture(repeatX: number, repeatY: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(505);

  ctx.fillStyle = '#6c7075';
  ctx.fillRect(0, 0, size, size);

  // Subtle formwork shading mottling
  for (let i = 0; i < 18; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const pr = 20 + rand() * 52;
    const grad = ctx.createRadialGradient(px, py, 2, px, py, pr);
    const lighter = rand() > 0.5;
    grad.addColorStop(0, lighter ? 'rgba(150,154,158,0.2)' : 'rgba(62,65,68,0.22)');
    grad.addColorStop(1, 'rgba(108,112,117,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(px - pr, py - pr, pr * 2, pr * 2);
  }

  // Fine aggregate speckles
  for (let i = 0; i < 2400; i++) {
    const v = 78 + Math.floor(rand() * 68);
    ctx.fillStyle = `rgba(${v},${v + 1},${v + 2},0.35)`;
    ctx.fillRect(rand() * size, rand() * size, 1.5, 1.5);
  }

  // Formwork seams & tie holes
  ctx.strokeStyle = 'rgba(42,45,49,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, size * 0.5);
  ctx.lineTo(size, size * 0.5);
  ctx.moveTo(size * 0.5, 0);
  ctx.lineTo(size * 0.5, size);
  ctx.stroke();

  const holes = [
    [32, 32], [96, 32], [160, 32], [224, 32],
    [32, 160], [96, 160], [160, 160], [224, 160],
  ];
  for (const [hx, hy] of holes) {
    ctx.fillStyle = 'rgba(35,38,42,0.55)';
    ctx.beginPath();
    ctx.arc(hx, hy, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Weathering rain streaks near top edge
  for (let i = 0; i < 9; i++) {
    const sx = rand() * size;
    const sw = 4 + rand() * 10;
    const sh = 24 + rand() * 68;
    const grad = ctx.createLinearGradient(sx, 0, sx, sh);
    grad.addColorStop(0, 'rgba(32,34,38,0.28)');
    grad.addColorStop(1, 'rgba(32,34,38,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(sx, 0, sw, sh);
  }

  const tex = new THREE.CanvasTexture(canvas);
  return configureTexture(tex, repeatX, repeatY) as THREE.CanvasTexture;
}

/**
 * Builds the shared material library with immediate procedural CanvasTexture fallbacks
 * and asynchronous high-resolution texture upgrades from `/assets/tex-*.jpg`.
 */
export function createGameMaterials(): GameMaterialLibrary {
  const brickFallback = createProceduralBrickTexture(2, 2);
  const asphaltFallback = createProceduralAsphaltTexture(10, 10);
  const woodFallback = createProceduralWoodTexture(3, 3);
  const metalFallback = createProceduralMetalTexture(2, 2);
  const concreteMap = createProceduralConcreteTexture(2, 2);

  const brick = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: brickFallback,
    roughness: 0.88,
    metalness: 0.04,
  });

  const asphalt = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: asphaltFallback,
    roughness: 0.56,
    metalness: 0.14,
  });

  const woodFloor = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: woodFallback,
    roughness: 0.82,
    metalness: 0.05,
  });

  const scrapMetal = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: metalFallback,
    roughness: 0.52,
    metalness: 0.72,
  });

  const concrete = new THREE.MeshStandardMaterial({
    color: 0xd9dde2,
    map: concreteMap,
    roughness: 0.9,
    metalness: 0.05,
  });

  const hazardOrange = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    emissive: 0x5c1f02,
    emissiveIntensity: 0.35,
    roughness: 0.38,
    metalness: 0.18,
  });

  const darkPolymer = new THREE.MeshStandardMaterial({
    color: 0x1d242d,
    roughness: 0.62,
    metalness: 0.34,
  });

  const hologramGreen = new THREE.MeshBasicMaterial({
    color: 0x3dff87,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const hologramCyan = new THREE.MeshBasicMaterial({
    color: 0x38d4ff,
    transparent: true,
    opacity: 0.36,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Asynchronously upgrade procedural fallbacks with generated seamless textures
  const loader = new THREE.TextureLoader();
  const upgrades: Array<{
    url: string;
    material: THREE.MeshStandardMaterial;
    fallback: THREE.Texture;
    repeatX: number;
    repeatY: number;
  }> = [
    { url: '/assets/tex-brick.jpg', material: brick, fallback: brickFallback, repeatX: 2, repeatY: 2 },
    { url: '/assets/tex-asphalt.jpg', material: asphalt, fallback: asphaltFallback, repeatX: 10, repeatY: 10 },
    { url: '/assets/tex-wood.jpg', material: woodFloor, fallback: woodFallback, repeatX: 3, repeatY: 3 },
    { url: '/assets/tex-metal.jpg', material: scrapMetal, fallback: metalFallback, repeatX: 2, repeatY: 2 },
  ];

  for (const item of upgrades) {
    loader.load(
      item.url,
      (loaded) => {
        configureTexture(loaded, item.repeatX, item.repeatY);
        item.material.map = loaded;
        item.material.needsUpdate = true;
        item.fallback.dispose();
      },
      undefined,
      () => {
        // Keep procedural fallback seamlessly if asset fails to load.
      }
    );
  }

  let pulseTime = 0;

  return {
    brick,
    asphalt,
    woodFloor,
    scrapMetal,
    concrete,
    hazardOrange,
    darkPolymer,
    hologramGreen,
    hologramCyan,
    update(dt: number): void {
      pulseTime += dt;
      // Gentle < 1 Hz opacity pulse for readable, WCAG-safe holographic previews.
      hologramGreen.opacity = 0.34 + 0.14 * (0.5 + 0.5 * Math.sin(pulseTime * 3.1));
      hologramCyan.opacity = 0.28 + 0.14 * (0.5 + 0.5 * Math.sin(pulseTime * 2.4 + 1.1));
    },
  };
}
