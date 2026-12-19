/**
 * Shared spatial layout constants for the 3-story corner brick stronghold
 * and surrounding city block. Imported by WorldManager and combat/AI entities
 * to keep geometry, collisions, sockets, and zombie navigation mathematically aligned.
 */

export const WORLD_BOUNDS = {
  cityHalfExtent: 48,
  playableHalfExtent: 40,
  sidewalkHalfExtent: 12.6,
} as const;

export const BUILDING_BOUNDS = {
  minX: -10,
  maxX: 10,
  minZ: -10,
  maxZ: 10,
  innerMinX: -9.6,
  innerMaxX: 9.6,
  innerMinZ: -9.6,
  innerMaxZ: 9.6,
  wallCenterX: 9.8,
  wallCenterZ: 9.8,
  wallThickness: 0.4,
  floorHeight: 4.2,
  slabThickness: 0.28,
  parapetHeight: 1.15,
} as const;

export const FLOOR_Y = {
  0: 0,
  1: 4.2,
  2: 8.4,
} as const;

export interface Rect2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface StairDef {
  id: string;
  fromFloor: 0 | 1;
  toFloor: 1 | 2;
  minX: number;
  maxX: number;
  /** Z where the stair starts at yStart (bottom) */
  zStart: number;
  /** Z where the stair ends at yEnd (top) */
  zEnd: number;
  yStart: number;
  yEnd: number;
}

export interface WallOpeningDef {
  id: string;
  floor: 0 | 1 | 2;
  wall: 'north' | 'south' | 'east' | 'west';
  /** Start/end coordinate along the wall axis (X for N/S walls, Z for E/W walls) */
  minSpan: number;
  maxSpan: number;
  /** Height relative to floor Y */
  bottomOffset: number;
  topOffset: number;
  walkable: boolean;
  label: string;
}

/** Floor 2 central cutout murder-hole aiming straight down into the Floor 1 lobby */
export const MURDER_HOLE: Rect2D = {
  minX: -2.4,
  maxX: 1.6,
  minZ: -1.8,
  maxZ: 2.2,
};

/** Small shaft opening beside the murder-hole for the yellow motorized winch cable */
export const WINCH_XZ = { x: 2.2, z: 0.2 } as const;
export const WINCH_SHAFT: Rect2D = {
  minX: 1.78,
  maxX: 2.62,
  minZ: -0.22,
  maxZ: 0.62,
};

/** Interior staircases ramping smoothly upward */
export const STAIRS: readonly StairDef[] = [
  {
    id: 'stair-f1-f2-ne',
    fromFloor: 0,
    toFloor: 1,
    minX: 6.5,
    maxX: 9.5,
    zStart: 1.0,
    zEnd: -8.0,
    yStart: 0,
    yEnd: 4.2,
  },
  {
    id: 'stair-f2-f3-nw',
    fromFloor: 1,
    toFloor: 2,
    minX: -9.5,
    maxX: -6.5,
    zStart: 1.0,
    zEnd: -8.0,
    yStart: 4.2,
    yEnd: 8.4,
  },
] as const;

/** Floor slab cutouts matching the interior stairs */
export const STAIR_OPENINGS: Readonly<Record<1 | 2, Rect2D>> = {
  1: { minX: 6.45, maxX: 9.6, minZ: -8.0, maxZ: 1.1 },
  2: { minX: -9.6, maxX: -6.45, minZ: -8.0, maxZ: 1.1 },
};

/** 4 heavy Floor 1 load-bearing concrete pillars */
export const PILLAR_POSITIONS: ReadonlyArray<{ x: number; z: number; halfSize: number }> = [
  { x: -4.2, z: -4.2, halfSize: 0.44 },
  { x: 4.2, z: -4.2, halfSize: 0.44 },
  { x: -4.2, z: 4.2, halfSize: 0.44 },
  { x: 4.2, z: 4.2, halfSize: 0.44 },
];

/** Key interactive workshop & utility station coordinates */
export const PRINTER_POS = { x: 0, y: 4.2, z: -7.5 } as const;
export const BATTERY_BANK_POS = { x: -2.9, y: 4.2, z: -7.7 } as const;
export const KIT_TRAY_POS = { x: 2.65, y: 4.2, z: -7.45 } as const;
export const SOLAR_HUB_POS = { x: 4.5, y: 8.9, z: -6.2 } as const;

/** Wall openings across all floors */
export const WALL_OPENINGS: readonly WallOpeningDef[] = [
  // Floor 1 (y = 0)
  {
    id: 'f1-south-door',
    floor: 0,
    wall: 'south',
    minSpan: -1.8,
    maxSpan: 1.8,
    bottomOffset: 0,
    topOffset: 3.1,
    walkable: true,
    label: 'F1 South Storefront Door',
  },
  {
    id: 'f1-north-door',
    floor: 0,
    wall: 'north',
    minSpan: -1.6,
    maxSpan: 1.6,
    bottomOffset: 0,
    topOffset: 3.1,
    walkable: true,
    label: 'F1 North Alley Door',
  },
  {
    id: 'f1-east-window',
    floor: 0,
    wall: 'east',
    minSpan: 2.8,
    maxSpan: 5.6,
    bottomOffset: 0,
    topOffset: 2.9,
    walkable: true,
    label: 'F1 East Breach Window',
  },
  {
    id: 'f1-west-window',
    floor: 0,
    wall: 'west',
    minSpan: 1.1,
    maxSpan: 3.9,
    bottomOffset: 0,
    topOffset: 2.9,
    walkable: true,
    label: 'F1 West Breach Window',
  },
  {
    id: 'f1-south-window-e',
    floor: 0,
    wall: 'south',
    minSpan: 2.5,
    maxSpan: 5.5,
    bottomOffset: 0.9,
    topOffset: 2.9,
    walkable: false,
    label: 'F1 South East Window',
  },
  {
    id: 'f1-south-window-w',
    floor: 0,
    wall: 'south',
    minSpan: -5.5,
    maxSpan: -2.5,
    bottomOffset: 0.9,
    topOffset: 2.9,
    walkable: false,
    label: 'F1 South West Window',
  },
  // Floor 2 (y = 4.2)
  {
    id: 'f2-west-fire-door',
    floor: 1,
    wall: 'west',
    minSpan: 1.3,
    maxSpan: 3.7,
    bottomOffset: 0,
    topOffset: 3.0,
    walkable: true,
    label: 'F2 West Fire-Escape Door',
  },
  {
    id: 'f2-east-overpass-door',
    floor: 1,
    wall: 'east',
    minSpan: 1.3,
    maxSpan: 3.7,
    bottomOffset: 0,
    topOffset: 3.0,
    walkable: true,
    label: 'F2 East Overpass Breach',
  },
  {
    id: 'f2-south-window-l',
    floor: 1,
    wall: 'south',
    minSpan: -5.8,
    maxSpan: -2.6,
    bottomOffset: 0.95,
    topOffset: 3.0,
    walkable: false,
    label: 'F2 South Window Left',
  },
  {
    id: 'f2-south-window-c',
    floor: 1,
    wall: 'south',
    minSpan: -1.5,
    maxSpan: 1.5,
    bottomOffset: 0.95,
    topOffset: 3.0,
    walkable: false,
    label: 'F2 South Window Center',
  },
  {
    id: 'f2-south-window-r',
    floor: 1,
    wall: 'south',
    minSpan: 2.6,
    maxSpan: 5.8,
    bottomOffset: 0.95,
    topOffset: 3.0,
    walkable: false,
    label: 'F2 South Window Right',
  },
  {
    id: 'f2-west-window',
    floor: 1,
    wall: 'west',
    minSpan: 5.0,
    maxSpan: 7.6,
    bottomOffset: 0.95,
    topOffset: 3.0,
    walkable: false,
    label: 'F2 West Lookout Window',
  },
  {
    id: 'f2-east-window',
    floor: 1,
    wall: 'east',
    minSpan: 5.0,
    maxSpan: 7.6,
    bottomOffset: 0.95,
    topOffset: 3.0,
    walkable: false,
    label: 'F2 East Lookout Window',
  },
];

/** West exterior iron fire-escape coordinates (climber approach) */
export const FIRE_ESCAPE = {
  xCenter: -11.4,
  landingMinX: -12.8,
  landingMaxX: -10.0,
  f2LandingMinZ: 1.0,
  f2LandingMaxZ: 4.0,
  f3LandingMinZ: -4.5,
  f3LandingMaxZ: -1.5,
  bottomX: -11.4,
  bottomZ: 4.4,
  /** Waypoints from street up to F2 doorway and F3 roof */
  climberPath: [
    { x: -11.4, y: 0.0, z: 5.2 },
    { x: -11.4, y: 2.1, z: -2.4 },
    { x: -11.4, y: 4.2, z: 2.5 },
    { x: -11.4, y: 6.3, z: 2.5 },
    { x: -11.4, y: 8.4, z: -3.0 },
  ],
} as const;

/** East exterior collapsed highway overpass coordinates (leaper approach) */
export const OVERPASS = {
  xTip: 10.8,
  xBase: 34.0,
  zMin: 0.0,
  zMax: 5.0,
  zCenter: 2.5,
  yTip: 4.25,
  yBase: 0.0,
  leapTarget: { x: 8.9, y: 4.2, z: 2.5 },
  roofLeapTarget: { x: 8.8, y: 8.4, z: 2.5 },
  /** Path along the broken concrete deck from street rubble to the leap edge */
  leaperPath: [
    { x: 35.0, y: 0.0, z: 2.5 },
    { x: 26.0, y: 1.5, z: 2.5 },
    { x: 18.0, y: 2.95, z: 2.5 },
    { x: 11.4, y: 4.25, z: 2.5 },
  ],
} as const;

/** 360-degree street spawn positions for shamblers/juggernauts */
export const STREET_SPAWN_POINTS: ReadonlyArray<{ x: number; y: number; z: number; lane: 'south' | 'north' | 'east' | 'west' }> = [
  // South intersection & avenue
  { x: -14, y: 0, z: 28, lane: 'south' },
  { x: -4, y: 0, z: 32, lane: 'south' },
  { x: 6, y: 0, z: 30, lane: 'south' },
  { x: 16, y: 0, z: 26, lane: 'south' },
  // North alley
  { x: -10, y: 0, z: -28, lane: 'north' },
  { x: 0, y: 0, z: -32, lane: 'north' },
  { x: 11, y: 0, z: -27, lane: 'north' },
  // West avenue
  { x: -29, y: 0, z: 12, lane: 'west' },
  { x: -31, y: 0, z: 2, lane: 'west' },
  { x: -28, y: 0, z: -10, lane: 'west' },
  // East street
  { x: 27, y: 0, z: 16, lane: 'east' },
  { x: 29, y: 0, z: -12, lane: 'east' },
];

export const CLIMBER_SPAWN_POINTS: ReadonlyArray<{ x: number; y: number; z: number }> = [
  { x: -16.5, y: 0, z: 7.5 },
  { x: -18.0, y: 0, z: 3.5 },
  { x: -14.5, y: 0, z: 11.5 },
];

export const LEAPER_SPAWN_POINTS: ReadonlyArray<{ x: number; y: number; z: number }> = [
  { x: 36.5, y: 0, z: 1.5 },
  { x: 37.0, y: 0, z: 3.8 },
  { x: 34.5, y: 0, z: 5.5 },
];

/** Default entry breach approach points for F1 zombies */
export const F1_BREACH_TARGETS: ReadonlyArray<{ socketId: string; x: number; z: number; outsideX: number; outsideZ: number; insideX: number; insideZ: number }> = [
  { socketId: 'barricade-f1-south', x: 0, z: 9.8, outsideX: 0, outsideZ: 10.9, insideX: 0, insideZ: 8.6 },
  { socketId: 'barricade-f1-north', x: 0, z: -9.8, outsideX: 0, outsideZ: -10.9, insideX: 0, insideZ: -8.6 },
  { socketId: 'barricade-f1-east', x: 9.8, z: 4.2, outsideX: 10.9, outsideZ: 4.2, insideX: 8.6, insideZ: 4.2 },
  { socketId: 'barricade-f1-west', x: -9.8, z: 2.5, outsideX: -10.9, outsideZ: 2.5, insideX: -8.6, insideZ: 2.5 },
];

/** Floor-keyed guard stations for allied NPC squad */
export const NPC_GUARD_SPOTS: Readonly<Record<0 | 1 | 2, ReadonlyArray<{ x: number; y: number; z: number; lookX: number; lookZ: number }>>> = {
  0: [
    { x: -2.0, y: 0, z: 6.8, lookX: 0, lookZ: 16 },
    { x: 2.2, y: 0, z: -6.2, lookX: 0, lookZ: -16 },
    { x: 6.2, y: 0, z: 4.2, lookX: 15, lookZ: 4.2 },
  ],
  1: [
    { x: -4.2, y: 4.2, z: 7.4, lookX: -5, lookZ: 20 },
    { x: 4.2, y: 4.2, z: 7.4, lookX: 5, lookZ: 20 },
    { x: -6.2, y: 4.2, z: 2.5, lookX: -16, lookZ: 2.5 },
  ],
  2: [
    { x: -6.8, y: 8.4, z: 7.2, lookX: -14, lookZ: 20 },
    { x: 6.8, y: 8.4, z: 7.2, lookX: 14, lookZ: 20 },
    { x: 6.8, y: 8.4, z: 2.5, lookX: 20, lookZ: 2.5 },
  ],
};

/** Pre-computed power hub positions used by turret power cable tubes */
export const POWER_HUBS = {
  f1PillarSE: { x: 4.2, y: 2.6, z: 4.2 },
  f2BatteryBank: { x: -2.9, y: 5.05, z: -7.65 },
  f2PillarTap: { x: 4.2, y: 5.6, z: 4.2 },
  f3SolarHub: { x: 4.5, y: 8.95, z: -6.2 },
} as const;

/** Safe street positions where wave scavenge supply crates can spawn */
export const CRATE_SPAWN_POINTS: ReadonlyArray<{ x: number; y: number; z: number }> = [
  { x: -3.2, y: 0, z: 14.5 },
  { x: 4.8, y: 0, z: 15.2 },
  { x: 1.5, y: 0, z: -14.8 },
  { x: -13.8, y: 0, z: 8.0 },
  { x: 14.2, y: 0, z: -5.5 },
  { x: -8.5, y: 0, z: -13.5 },
  { x: 8.2, y: 0, z: 13.8 },
  { x: -14.2, y: 0, z: -4.2 },
];

/** Exact stair Y height for a world position if inside a stair footprint, else null */
export function sampleStairHeight(x: number, z: number, currentY: number): { y: number; stair: StairDef } | null {
  for (const stair of STAIRS) {
    if (x >= stair.minX - 0.15 && x <= stair.maxX + 0.15) {
      const minZ = Math.min(stair.zStart, stair.zEnd);
      const maxZ = Math.max(stair.zStart, stair.zEnd);
      if (z >= minZ - 0.35 && z <= maxZ + 0.35) {
        const t = Math.max(0, Math.min(1, (z - stair.zStart) / (stair.zEnd - stair.zStart)));
        const y = stair.yStart + t * (stair.yEnd - stair.yStart);
        // Only snap onto stairs if player is within reasonable vertical reach of the ramp surface
        if (Math.abs(currentY - y) <= 1.85) {
          return { y, stair };
        }
      }
    }
  }
  return null;
}

/** Check whether XZ falls inside a Rect2D with optional margin */
export function inRect(x: number, z: number, rect: Rect2D, margin = 0): boolean {
  return (
    x >= rect.minX - margin &&
    x <= rect.maxX + margin &&
    z >= rect.minZ - margin &&
    z <= rect.maxZ + margin
  );
}
