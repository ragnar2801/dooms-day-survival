import * as THREE from 'three';
import type { GameMaterialLibrary } from '../types.ts';

const MAX_ANISOTROPY = 4;

/** Shared time uniform so every Fresnel hologram animates smoothly from materials.update(dt). */
const sharedHoloTime = { value: 0 };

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

function configureTexture(
  tex: THREE.Texture,
  repeatX: number,
  repeatY: number,
  colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace
): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = colorSpace;
  tex.anisotropy = MAX_ANISOTROPY;
  tex.needsUpdate = true;
  return tex;
}

interface MapGenOptions {
  strength: number;
  roughnessMin: number;
  roughnessMax: number;
  repeatX: number;
  repeatY: number;
  invertHeight?: boolean;
  invertRoughness?: boolean;
  wetPuddles?: boolean;
  rustMatte?: boolean;
  sizeCap?: number;
}

/**
 * Tileable periodic pseudo-noise in [0, 1] used for rain-puddle roughness masks
 * so wet reflections blend cleanly across repeated asphalt tiles.
 */
function samplePeriodicPuddleMask(u: number, v: number): number {
  const t = Math.PI * 2;
  const a = Math.sin(u * t + 0.6) * Math.cos(v * t - 0.35);
  const b = Math.sin(u * t * 2.0 - 1.1 + Math.cos(v * t * 2.0) * 0.7) * 0.52;
  const c = Math.cos(v * t * 3.0 + u * t * 2.0 + 0.4) * 0.28;
  const d = Math.sin(u * t * 4.0 - v * t * 3.0 + 1.9) * 0.16;
  const raw = (a + b + c + d) * 0.5 + 0.5;
  return Math.max(0, Math.min(1, raw));
}

/**
 * Runs a seamless wrap-around 3x3 Sobel height-to-normal filter plus calibrated
 * PBR roughness map generation from any HTMLCanvasElement or loaded HTMLImageElement.
 */
function generateNormalAndRoughnessMaps(
  source: HTMLCanvasElement | HTMLImageElement,
  opts: MapGenOptions
): { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  const size = Math.min(opts.sizeCap ?? 256, Math.max(64, Math.min(srcW || 256, srcH || 256)));

  const [, sCtx] = makeCanvas(size);
  sCtx.drawImage(source, 0, 0, size, size);
  const imgData = sCtx.getImageData(0, 0, size, size).data;

  const total = size * size;
  const heights = new Float32Array(total);
  const luma = new Float32Array(total);
  const rustFactor = opts.rustMatte ? new Float32Array(total) : null;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const r = imgData[o] / 255;
    const g = imgData[o + 1] / 255;
    const b = imgData[o + 2] / 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = lum;
    heights[i] = opts.invertHeight ? 1.0 - lum : lum;
    if (rustFactor) {
      // Burnt-orange rust has strong R > B dominance compared to cool gunmetal steel
      rustFactor[i] = Math.max(0, Math.min(1, (r - b) * 3.1));
    }
  }

  const [normCanvas, nCtx] = makeCanvas(size);
  const normImg = nCtx.createImageData(size, size);
  const nData = normImg.data;

  const [roughCanvas, rCtx] = makeCanvas(size);
  const roughImg = rCtx.createImageData(size, size);
  const rData = roughImg.data;

  const roughSpan = opts.roughnessMax - opts.roughnessMin;
  const invSize = 1 / size;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    const v = y * invSize;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const u = x * invSize;

      // Wrap-around 3x3 Sobel gradients for seamless tiling
      const tl = heights[ym * size + xm];
      const tc = heights[ym * size + x];
      const tr = heights[ym * size + xp];
      const ml = heights[y * size + xm];
      const mr = heights[y * size + xp];
      const bl = heights[yp * size + xm];
      const bc = heights[yp * size + x];
      const br = heights[yp * size + xp];

      let gx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * opts.strength;
      let gy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * opts.strength;

      const idx = y * size + x;
      let roughNorm = opts.invertRoughness ? 1.0 - luma[idx] : luma[idx];
      let roughVal = opts.roughnessMin + roughNorm * roughSpan;

      if (opts.wetPuddles) {
        const pMask = samplePeriodicPuddleMask(u, v);
        // Smooth flat rain puddles: sharp drop in roughness (0.10..0.16) and flattened normal
        if (pMask > 0.56) {
          const wet = Math.min(1, (pMask - 0.56) / 0.19);
          const smoothWet = wet * wet * (3 - 2 * wet);
          roughVal = roughVal * (1 - smoothWet) + 0.11 * smoothWet;
          gx *= 1 - smoothWet * 0.88;
          gy *= 1 - smoothWet * 0.88;
        }
      }

      if (rustFactor) {
        const rf = rustFactor[idx];
        roughVal = Math.max(roughVal, opts.roughnessMin + rf * roughSpan * 1.15);
      }

      roughVal = Math.max(0.06, Math.min(1.0, roughVal));

      // Encode tangent-space normal
      let nx = -gx;
      let ny = -gy;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const o = idx * 4;
      nData[o] = Math.round((nx * 0.5 + 0.5) * 255);
      nData[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nData[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nData[o + 3] = 255;

      const rv = Math.round(roughVal * 255);
      rData[o] = rv;
      rData[o + 1] = rv;
      rData[o + 2] = rv;
      rData[o + 3] = 255;
    }
  }

  nCtx.putImageData(normImg, 0, 0);
  rCtx.putImageData(roughImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(normCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  configureTexture(normalMap, opts.repeatX, opts.repeatY, THREE.NoColorSpace);
  configureTexture(roughnessMap, opts.repeatX, opts.repeatY, THREE.NoColorSpace);

  return { normalMap, roughnessMap };
}

/** Procedural 3D-printed FDM horizontal layer-line normal map for hazard-orange printed gear. */
function createFdmLayerNormalMap(repeatX = 2, repeatY = 2): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const rand = mulberry32(909);

  const rowJitter = new Float32Array(size);
  for (let y = 0; y < size; y++) {
    rowJitter[y] = (rand() - 0.5) * 0.16;
  }

  for (let y = 0; y < size; y++) {
    // 64 crisp FDM extrusion beads per tile
    const phase = (y / size) * 64 * Math.PI * 2;
    const ny = Math.cos(phase) * (0.48 + rowJitter[y]);
    for (let x = 0; x < size; x++) {
      const microX = (Math.sin(x * 0.35 + y * 0.11) * 0.03);
      const len = Math.hypot(microX, ny, 1.0);
      const o = (y * size + x) * 4;
      data[o] = Math.round(((microX / len) * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  return configureTexture(tex, repeatX, repeatY, THREE.NoColorSpace) as THREE.CanvasTexture;
}

/** Procedural stippled tactical polymer grip normal map for weapon receivers & casings. */
function createPolymerStippleNormalMap(repeatX = 3, repeatY = 3): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(707);

  // Neutral gray height canvas -> run through Sobel
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 4200; i++) {
    const v = 90 + Math.floor(rand() * 80);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.beginPath();
    ctx.arc(rand() * size, rand() * size, 1.0 + rand() * 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  const { normalMap, roughnessMap } = generateNormalAndRoughnessMaps(canvas, {
    strength: 1.35,
    roughnessMin: 0.42,
    roughnessMax: 0.56,
    repeatX,
    repeatY,
    sizeCap: 256,
  });
  roughnessMap.dispose();
  return normalMap;
}

function createProceduralBrickTexture(repeatX: number, repeatY: number): {
  texture: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
} {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(101);

  ctx.fillStyle = '#8a847b';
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

      ctx.fillStyle = 'rgba(255,220,195,0.08)';
      ctx.fillRect(x, y, w, 2);
      ctx.fillStyle = 'rgba(18,12,10,0.24)';
      ctx.fillRect(x, y + h - 3, w, 3);
    }
  }

  for (let i = 0; i < 1100; i++) {
    const alpha = 0.04 + rand() * 0.09;
    ctx.fillStyle = rand() > 0.45 ? `rgba(20,16,14,${alpha})` : `rgba(200,170,145,${alpha * 0.7})`;
    ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2);
  }

  const texture = configureTexture(new THREE.CanvasTexture(canvas), repeatX, repeatY) as THREE.CanvasTexture;
  return { texture, canvas };
}

function createProceduralAsphaltTexture(repeatX: number, repeatY: number): {
  texture: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
} {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(202);

  ctx.fillStyle = '#2d3136';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 14; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const gr = 18 + rand() * 44;
    const grad = ctx.createRadialGradient(gx, gy, 2, gx, gy, gr);
    const dark = rand() > 0.4;
    grad.addColorStop(0, dark ? 'rgba(14,17,21,0.36)' : 'rgba(74,80,88,0.24)');
    grad.addColorStop(1, 'rgba(30,33,38,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
  }

  for (let i = 0; i < 3800; i++) {
    const v = 30 + Math.floor(rand() * 58);
    ctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    ctx.fillRect(rand() * size, rand() * size, 1.5, 1.5);
  }

  ctx.strokeStyle = 'rgba(12,14,17,0.68)';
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

  const texture = configureTexture(new THREE.CanvasTexture(canvas), repeatX, repeatY) as THREE.CanvasTexture;
  return { texture, canvas };
}

function createProceduralWoodTexture(repeatX: number, repeatY: number): {
  texture: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
} {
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

    for (let gLine = 0; gLine < 10; gLine++) {
      const ly = y + 2 + rand() * (plankH - 4);
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(42,28,18,0.18)' : 'rgba(180,145,112,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(size, ly + (rand() - 0.5) * 2.5);
      ctx.stroke();
    }

    const jointX = ((p * 97 + 41) % (size - 32)) + 16;
    ctx.fillStyle = '#2d2118';
    ctx.fillRect(jointX, y, 2, plankH);
    ctx.fillStyle = 'rgba(30,22,16,0.6)';
    ctx.fillRect(jointX - 6, y + 6, 2.5, 2.5);
    ctx.fillRect(jointX - 6, y + plankH - 8, 2.5, 2.5);
    ctx.fillRect(jointX + 5, y + 6, 2.5, 2.5);
    ctx.fillRect(jointX + 5, y + plankH - 8, 2.5, 2.5);

    ctx.fillStyle = '#261b13';
    ctx.fillRect(0, y, size, 2);
  }

  const texture = configureTexture(new THREE.CanvasTexture(canvas), repeatX, repeatY) as THREE.CanvasTexture;
  return { texture, canvas };
}

function createProceduralMetalTexture(repeatX: number, repeatY: number): {
  texture: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
} {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(404);

  ctx.fillStyle = '#485058';
  ctx.fillRect(0, 0, size, size);

  for (let x = 0; x < size; x += 12) {
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x, 0, 4, size);
    ctx.fillStyle = 'rgba(0,0,0,0.14)';
    ctx.fillRect(x + 6, 0, 4, size);
  }

  ctx.strokeStyle = '#262c33';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, size - 4, size - 4);
  ctx.strokeRect(2, size * 0.5, size - 4, size * 0.5 - 2);
  ctx.beginPath();
  ctx.moveTo(size * 0.5, 2);
  ctx.lineTo(size * 0.5, size - 2);
  ctx.stroke();

  for (let i = 0; i < 18; i++) {
    const rx = rand() * size;
    const ry = rand() * size;
    const rr = 8 + rand() * 28;
    const grad = ctx.createRadialGradient(rx, ry, 1, rx, ry, rr);
    grad.addColorStop(0, 'rgba(138,68,28,0.48)');
    grad.addColorStop(1, 'rgba(138,68,28,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(rx - rr, ry - rr, rr * 2, rr * 2);
  }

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

  const texture = configureTexture(new THREE.CanvasTexture(canvas), repeatX, repeatY) as THREE.CanvasTexture;
  return { texture, canvas };
}

function createProceduralConcreteTexture(repeatX: number, repeatY: number): {
  texture: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
} {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const rand = mulberry32(505);

  ctx.fillStyle = '#6c7075';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 18; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const pr = 20 + rand() * 52;
    const grad = ctx.createRadialGradient(px, py, 2, px, py, pr);
    const lighter = rand() > 0.5;
    grad.addColorStop(0, lighter ? 'rgba(150,154,158,0.22)' : 'rgba(62,65,68,0.24)');
    grad.addColorStop(1, 'rgba(108,112,117,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(px - pr, py - pr, pr * 2, pr * 2);
  }

  for (let i = 0; i < 2400; i++) {
    const v = 78 + Math.floor(rand() * 68);
    ctx.fillStyle = `rgba(${v},${v + 1},${v + 2},0.36)`;
    ctx.fillRect(rand() * size, rand() * size, 1.5, 1.5);
  }

  ctx.strokeStyle = 'rgba(42,45,49,0.5)';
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
    ctx.fillStyle = 'rgba(35,38,42,0.58)';
    ctx.beginPath();
    ctx.arc(hx, hy, 3, 0, Math.PI * 2);
    ctx.fill();
  }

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

  const texture = configureTexture(new THREE.CanvasTexture(canvas), repeatX, repeatY) as THREE.CanvasTexture;
  return { texture, canvas };
}

/**
 * Animated Fresnel hologram ShaderMaterial with scrolling horizontal scanlines,
 * subtle blueprint grid modulation, and HDR rim glow compatible with selective UnrealBloomPass.
 */
export function createFresnelHologramMaterial(
  colorHex: number,
  opacity = 0.48
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uTime: sharedHoloTime,
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPosition.xyz;
        vec4 mvPosition = viewMatrix * worldPosition;
        vViewPos = -mvPosition.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float ndv = abs(dot(n, v));
        float fresnel = pow(clamp(1.0 - ndv, 0.0, 1.0), 2.1);

        // Smooth scrolling holographic scanlines + subtle sweep pulse
        float scan = 0.72 + 0.28 * sin(vWorldPos.y * 28.0 - uTime * 5.2);
        float sweep = smoothstep(0.65, 1.0, sin(vWorldPos.y * 1.9 - uTime * 2.1));
        float alpha = (0.16 + fresnel * 0.92 + sweep * 0.26) * scan * uOpacity;

        // Subtle HDR rim boost for crisp selective bloom halo
        vec3 hdrCol = uColor * (0.9 + fresnel * 0.65 + sweep * 0.35);
        gl_FragColor = vec4(hdrCol, clamp(alpha, 0.0, 0.96));
      }
    `,
  });
}

/**
 * Builds the shared PBR material library with immediate procedural CanvasTexture albedo + Sobel
 * normal/roughness maps on frame 0, then asynchronously upgrades from `/assets/tex-*.jpg`.
 */
export function createGameMaterials(): GameMaterialLibrary {
  const brickProc = createProceduralBrickTexture(2, 2);
  const asphaltProc = createProceduralAsphaltTexture(10, 10);
  const woodProc = createProceduralWoodTexture(3, 3);
  const metalProc = createProceduralMetalTexture(2, 2);
  const concreteProc = createProceduralConcreteTexture(2, 2);

  const brickMaps = generateNormalAndRoughnessMaps(brickProc.canvas, {
    strength: 2.35,
    roughnessMin: 0.72,
    roughnessMax: 0.96,
    repeatX: 2,
    repeatY: 2,
    invertHeight: true, // mortar (lighter) recessed, clay bricks raised
    invertRoughness: false, // mortar (lighter) rougher ~0.95, clay slightly smoother
  });

  const asphaltMaps = generateNormalAndRoughnessMaps(asphaltProc.canvas, {
    strength: 1.85,
    roughnessMin: 0.66,
    roughnessMax: 0.88,
    repeatX: 10,
    repeatY: 10,
    wetPuddles: true,
  });

  const woodMaps = generateNormalAndRoughnessMaps(woodProc.canvas, {
    strength: 2.15,
    roughnessMin: 0.5,
    roughnessMax: 0.88,
    repeatX: 3,
    repeatY: 3,
    invertRoughness: true,
  });

  const metalMaps = generateNormalAndRoughnessMaps(metalProc.canvas, {
    strength: 2.55,
    roughnessMin: 0.24,
    roughnessMax: 0.8,
    repeatX: 2,
    repeatY: 2,
    invertRoughness: true,
    rustMatte: true,
  });

  const concreteMaps = generateNormalAndRoughnessMaps(concreteProc.canvas, {
    strength: 1.95,
    roughnessMin: 0.72,
    roughnessMax: 0.95,
    repeatX: 2,
    repeatY: 2,
    invertRoughness: true,
  });

  const fdmNormal = createFdmLayerNormalMap(2, 2);
  const polymerNormal = createPolymerStippleNormalMap(3, 3);

  const brick = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: brickProc.texture,
    normalMap: brickMaps.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: brickMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
  });

  const asphalt = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: asphaltProc.texture,
    normalMap: asphaltMaps.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: asphaltMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.16,
    envMapIntensity: 1.45,
  });

  const woodFloor = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: woodProc.texture,
    normalMap: woodMaps.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: woodMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.05,
  });

  const scrapMetal = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: metalProc.texture,
    normalMap: metalMaps.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: metalMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.82,
    envMapIntensity: 1.35,
  });

  const concrete = new THREE.MeshStandardMaterial({
    color: 0xd9dde2,
    map: concreteProc.texture,
    normalMap: concreteMaps.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: concreteMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.05,
  });

  const hazardOrange = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    normalMap: fdmNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    emissive: 0x7c2d06,
    emissiveIntensity: 0.55,
    roughness: 0.34,
    metalness: 0.22,
    envMapIntensity: 1.15,
  });

  const darkPolymer = new THREE.MeshStandardMaterial({
    color: 0x1d242d,
    normalMap: polymerNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.48,
    metalness: 0.38,
    envMapIntensity: 1.1,
  });

  // HDR neon hologram colors tuned just above the 0.88 UnrealBloomPass threshold
  const hologramGreen = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(0.24, 1.32, 0.62),
    transparent: true,
    opacity: 0.44,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const hologramCyan = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(0.22, 1.02, 1.36),
    transparent: true,
    opacity: 0.38,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  // Asynchronously upgrade procedural fallbacks + recompute PBR normal/roughness from loaded JPEGs
  const loader = new THREE.TextureLoader();
  const upgrades: Array<{
    url: string;
    material: THREE.MeshStandardMaterial;
    fallbackAlbedo: THREE.Texture;
    fallbackNormal: THREE.Texture;
    fallbackRough: THREE.Texture;
    opts: MapGenOptions;
  }> = [
    {
      url: '/assets/tex-brick.jpg',
      material: brick,
      fallbackAlbedo: brickProc.texture,
      fallbackNormal: brickMaps.normalMap,
      fallbackRough: brickMaps.roughnessMap,
      opts: {
        strength: 2.4,
        roughnessMin: 0.72,
        roughnessMax: 0.96,
        repeatX: 2,
        repeatY: 2,
        invertHeight: true,
        invertRoughness: false,
        sizeCap: 512,
      },
    },
    {
      url: '/assets/tex-asphalt.jpg',
      material: asphalt,
      fallbackAlbedo: asphaltProc.texture,
      fallbackNormal: asphaltMaps.normalMap,
      fallbackRough: asphaltMaps.roughnessMap,
      opts: {
        strength: 1.9,
        roughnessMin: 0.66,
        roughnessMax: 0.88,
        repeatX: 10,
        repeatY: 10,
        wetPuddles: true,
        sizeCap: 512,
      },
    },
    {
      url: '/assets/tex-wood.jpg',
      material: woodFloor,
      fallbackAlbedo: woodProc.texture,
      fallbackNormal: woodMaps.normalMap,
      fallbackRough: woodMaps.roughnessMap,
      opts: {
        strength: 2.2,
        roughnessMin: 0.5,
        roughnessMax: 0.88,
        repeatX: 3,
        repeatY: 3,
        invertRoughness: true,
        sizeCap: 512,
      },
    },
    {
      url: '/assets/tex-metal.jpg',
      material: scrapMetal,
      fallbackAlbedo: metalProc.texture,
      fallbackNormal: metalMaps.normalMap,
      fallbackRough: metalMaps.roughnessMap,
      opts: {
        strength: 2.6,
        roughnessMin: 0.24,
        roughnessMax: 0.8,
        repeatX: 2,
        repeatY: 2,
        invertRoughness: true,
        rustMatte: true,
        sizeCap: 512,
      },
    },
  ];

  for (const item of upgrades) {
    loader.load(
      item.url,
      (loaded) => {
        configureTexture(loaded, item.opts.repeatX, item.opts.repeatY, THREE.SRGBColorSpace);
        item.material.map = loaded;

        const img = loaded.image as HTMLImageElement | HTMLCanvasElement | undefined;
        if (img && typeof document !== 'undefined') {
          try {
            const pbr = generateNormalAndRoughnessMaps(img, item.opts);
            item.material.normalMap = pbr.normalMap;
            item.material.roughnessMap = pbr.roughnessMap;
            item.fallbackNormal.dispose();
            item.fallbackRough.dispose();
          } catch {
            // Keep procedural normal/roughness maps if canvas readback fails.
          }
        }

        item.material.needsUpdate = true;
        item.fallbackAlbedo.dispose();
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
      sharedHoloTime.value = pulseTime;
      // Gentle < 1 Hz opacity pulse for readable, WCAG-safe holographic previews.
      hologramGreen.opacity = 0.36 + 0.14 * (0.5 + 0.5 * Math.sin(pulseTime * 3.1));
      hologramCyan.opacity = 0.3 + 0.14 * (0.5 + 0.5 * Math.sin(pulseTime * 2.4 + 1.1));
    },
  };
}
