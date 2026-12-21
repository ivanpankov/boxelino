import { releaseLattices } from './noise';
import { boards } from './patterns/boards';
import { bricks } from './patterns/bricks';
import { fabric } from './patterns/fabric';
import { fibres } from './patterns/fibres';
import { metal } from './patterns/metal';
import { rotary } from './patterns/rotary';
import { stone } from './patterns/stone';
import { surface } from './patterns/surfaces';
import { tiles } from './patterns/tiles';
import { veneer } from './patterns/veneer';

/** The groups the library is shown in, in order. */
export const TEXTURE_GROUPS = ['Wood', 'Masonry', 'Tile', 'Stone', 'Surfaces', 'Metal', 'Fabric'] as const;
export type TextureGroup = (typeof TEXTURE_GROUPS)[number];

/** What is known about a texture without generating it. */
export interface TextureInfo {
  /** Stable: files and agents refer to it, so it is never changed or reused. Lower case with hyphens. */
  id: string;
  name: string;
  group: TextureGroup;
  /** Real-world size of one repeat when first used (mm). */
  width: number;
  height: number;
  /** The colour that stands for the texture where it cannot be drawn (`#rrggbb`). */
  color: string;
  /** The size of one brick, board or tile (mm), for patterns made of units: a repeat holds a whole number of them. */
  unit?: { width: number; height: number };
}

interface Entry extends TextureInfo {
  draw: (size: number) => Uint8ClampedArray;
}

const woodBoards = (seed: number, tone: Partial<Parameters<typeof boards>[1]>) => (size: number) =>
  boards(size, {
    seed,
    rows: 4,
    segments: 2,
    light: [196, 152, 98],
    dark: [150, 106, 62],
    variation: 0.12,
    rings: 5,
    warp: 0.8,
    grain: 0.45,
    ringContrast: 0.4,
    knots: 0,
    seam: [52, 36, 24],
    seamWidth: 2,
    ...tone,
  });

const ENTRIES: readonly Entry[] = [
  {
    id: 'oak',
    name: 'Oak',
    group: 'Wood',
    // One sheet of crown-cut veneer with no joints, three cathedral arches along each 1200 mm repeat.
    width: 1200,
    height: 600,
    color: '#e8b377',
    draw: (size) =>
      veneer(size, {
        seed: 101,
        light: [236, 184, 124],
        dark: [204, 142, 82],
        rings: 22,
        straight: 63,
        arches: 3,
        depth: 1,
        warp: 1.2,
        lines: 0.85,
        pores: 0.25,
        patches: 0.8,
        flecks: 0.55,
      }),
  },
  {
    id: 'walnut',
    name: 'Walnut',
    group: 'Wood',
    // One sheet of crown-cut veneer with no joints: soft, wavy bands and flames in mid brown.
    width: 1200,
    height: 600,
    color: '#82593e',
    draw: (size) =>
      veneer(size, {
        seed: 102,
        light: [150, 104, 73],
        dark: [90, 57, 39],
        rings: 9,
        straight: 15,
        arches: 3,
        depth: 1,
        warp: 1.6,
        lines: 0.7,
        pores: 0.32,
        patches: 0.4,
        flecks: 0.15,
        swirl: 3,
        softness: 0.75,
        yearSpread: 0.55,
        streaks: 0.6,
      }),
  },
  {
    id: 'pine',
    name: 'Pine',
    group: 'Wood',
    // One sheet of pale pine with no joints: wide, soft growth bands and a knot.
    width: 1200,
    height: 600,
    color: '#eecf9e',
    draw: (size) =>
      veneer(size, {
        seed: 103,
        light: [241, 212, 165],
        dark: [216, 164, 102],
        rings: 0.5,
        straight: 7,
        arches: 0,
        depth: 1,
        warp: 0.5,
        lines: 0.6,
        pores: 0.08,
        patches: 0.25,
        flecks: 0,
        swirl: 1.4,
        softness: 0,
        yearSpread: 0.5,
        streaks: 0.1,
        knots: 1,
        knotSize: 0.16,
        knot: [176, 98, 56],
        grain: 0.3,
      }),
  },
  {
    id: 'cherry',
    name: 'Cherry',
    group: 'Wood',
    // One sheet of straight-grained cherry with no joints: fine fibres, short pale dashes and a soft mottle.
    width: 1200,
    height: 600,
    color: '#b85325',
    draw: (size) =>
      fibres(size, {
        seed: 104,
        light: [197, 98, 46],
        dark: [165, 58, 20],
        pale: [216, 132, 72],
        fibres: 0.42,
        bands: 0.6,
        mottle: 0.75,
        dashes: 0.65,
        pores: 0.35,
      }),
  },
  {
    id: 'birch',
    name: 'Birch',
    group: 'Wood',
    // One sheet of whitewashed birch with no joints: faint, fine grain and a few small knots.
    width: 1200,
    height: 600,
    color: '#f5efe7',
    draw: (size) =>
      veneer(size, {
        seed: 105,
        light: [246, 240, 234],
        dark: [222, 208, 194],
        rings: 0.5,
        straight: 48,
        arches: 0,
        depth: 1,
        warp: 1.8,
        lines: 0.24,
        pores: 0.08,
        patches: 0.35,
        flecks: 0,
        swirl: 2,
        softness: 0.3,
        yearSpread: 0.75,
        streaks: 0.25,
        knotsAt: [
          [0.2, 0.14, 1],
          [0.17, 0.3, 1.2],
          [0.55, 0.27, 1.5],
          [0.93, 0.5, 0.9],
          [0.21, 0.82, 1.3],
        ],
        knotSize: 0.048,
        knotRuffle: 2.8,
        knotStretch: 2,
        knot: [224, 213, 202],
        grain: 0.25,
      }),
  },
  {
    id: 'plywood',
    name: 'Plywood',
    group: 'Wood',
    // The face of one sheet with no joints: rotary-cut veneer, broad bands that loop into long islands.
    width: 2440,
    height: 1220,
    color: '#dec8ac',
    draw: (size) =>
      rotary(size, {
        seed: 106,
        light: [226, 207, 182],
        dark: [213, 184, 151],
        figure: 6.5,
        lines: 9,
        patches: 0.45,
        streaks: 0.75,
        grain: 0.06,
      }),
  },
  {
    id: 'dark-planks',
    name: 'Dark planks',
    group: 'Wood',
    width: 2400,
    height: 600,
    unit: { width: 1200, height: 200 },
    color: '#45372e',
    draw: woodBoards(107, {
      rows: 3,
      light: [78, 62, 52],
      dark: [46, 36, 30],
      rings: 4,
      warp: 0.8,
      grain: 0.4,
      ringContrast: 0.35,
      variation: 0.14,
      seam: [22, 18, 16],
    }),
  },

  {
    id: 'red-brick',
    name: 'Red brick',
    group: 'Masonry',
    width: 900,
    height: 600,
    unit: { width: 225, height: 75 },
    color: '#ab5e4b',
    draw: (size) =>
      bricks(size, {
        seed: 201,
        columns: 4,
        courses: 8,
        jointAlong: 10 / 225,
        jointUp: 10 / 75,
        tones: [
          [170, 76, 56],
          [152, 62, 46],
          [184, 92, 64],
          [140, 66, 52],
        ],
        mortar: [190, 182, 168],
        variation: 0.22,
        speckle: 0.5,
      }),
  },
  {
    id: 'white-brick',
    name: 'White brick',
    group: 'Masonry',
    width: 900,
    height: 600,
    unit: { width: 225, height: 75 },
    color: '#e2ded5',
    draw: (size) =>
      bricks(size, {
        seed: 202,
        columns: 4,
        courses: 8,
        jointAlong: 10 / 225,
        jointUp: 10 / 75,
        tones: [
          [238, 234, 226],
          [226, 222, 212],
          [244, 240, 232],
          [230, 224, 214],
        ],
        mortar: [196, 192, 184],
        variation: 0.06,
        speckle: 0.1,
      }),
  },
  {
    id: 'concrete-block',
    name: 'Concrete block',
    group: 'Masonry',
    width: 1200,
    height: 800,
    unit: { width: 400, height: 200 },
    color: '#acaca6',
    draw: (size) =>
      bricks(size, {
        seed: 203,
        columns: 3,
        courses: 4,
        jointAlong: 10 / 400,
        jointUp: 10 / 200,
        tones: [
          [172, 172, 166],
          [162, 162, 158],
          [180, 180, 174],
        ],
        mortar: [142, 142, 136],
        variation: 0.07,
        speckle: 0.22,
      }),
  },

  {
    id: 'ceramic-tile',
    name: 'Ceramic tile',
    group: 'Tile',
    width: 600,
    height: 600,
    unit: { width: 300, height: 300 },
    color: '#e8e8e4',
    draw: (size) =>
      tiles(size, {
        seed: 301,
        across: 2,
        down: 2,
        joint: 4 / 300,
        tile: [232, 232, 228],
        grout: [186, 186, 182],
        variation: 0.04,
        mottle: 0.06,
      }),
  },
  {
    id: 'terracotta-tile',
    name: 'Terracotta tile',
    group: 'Tile',
    width: 600,
    height: 600,
    unit: { width: 300, height: 300 },
    color: '#c77149',
    draw: (size) =>
      tiles(size, {
        seed: 302,
        across: 2,
        down: 2,
        joint: 8 / 300,
        tile: [196, 108, 68],
        grout: [168, 150, 128],
        variation: 0.12,
        mottle: 0.4,
      }),
  },
  {
    id: 'checker-tile',
    name: 'Checker tile',
    group: 'Tile',
    width: 600,
    height: 600,
    unit: { width: 300, height: 300 },
    color: '#888888',
    draw: (size) =>
      tiles(size, {
        seed: 303,
        across: 2,
        down: 2,
        joint: 3 / 300,
        tile: [236, 236, 232],
        alternate: [36, 36, 40],
        grout: [120, 120, 120],
        variation: 0,
        mottle: 0,
      }),
  },

  {
    id: 'granite',
    name: 'Granite',
    group: 'Stone',
    width: 600,
    height: 600,
    color: '#948b8a',
    draw: (size) =>
      stone(size, {
        seed: 401,
        kind: 'granite',
        base: [150, 142, 142],
        accent: [44, 44, 48],
        extra: [
          [224, 218, 210],
          [196, 144, 134],
          [128, 126, 130],
        ],
        contrast: 0.9,
      }),
  },
  {
    id: 'slate',
    name: 'Slate',
    group: 'Stone',
    width: 600,
    height: 600,
    color: '#474f5a',
    draw: (size) =>
      stone(size, {
        seed: 402,
        kind: 'slate',
        base: [86, 96, 108],
        accent: [52, 58, 68],
        contrast: 0.9,
      }),
  },
  {
    id: 'marble',
    name: 'Marble',
    group: 'Stone',
    width: 1200,
    height: 1200,
    color: '#e6e4e1',
    draw: (size) =>
      stone(size, {
        seed: 403,
        kind: 'marble',
        base: [238, 236, 232],
        accent: [118, 122, 132],
        contrast: 0.9,
      }),
  },
  {
    id: 'sandstone',
    name: 'Sandstone',
    group: 'Stone',
    width: 600,
    height: 600,
    color: '#ceae80',
    draw: (size) =>
      stone(size, {
        seed: 404,
        kind: 'sandstone',
        base: [220, 190, 144],
        accent: [194, 160, 114],
        contrast: 0.8,
      }),
  },

  {
    id: 'plaster',
    name: 'Plaster',
    group: 'Surfaces',
    width: 1000,
    height: 1000,
    color: '#e6e2d8',
    draw: (size) => surface(size, { seed: 501, kind: 'plaster', base: [230, 226, 216], accent: [230, 226, 216] }),
  },
  {
    id: 'concrete',
    name: 'Concrete',
    group: 'Surfaces',
    width: 1200,
    height: 1200,
    color: '#a0a09c',
    draw: (size) => surface(size, { seed: 502, kind: 'concrete', base: [160, 160, 156], accent: [88, 88, 86] }),
  },
  {
    id: 'asphalt',
    name: 'Asphalt',
    group: 'Surfaces',
    width: 600,
    height: 600,
    color: '#404043',
    draw: (size) => surface(size, { seed: 503, kind: 'asphalt', base: [60, 60, 64], accent: [112, 110, 106] }),
  },
  {
    id: 'gravel',
    name: 'Gravel',
    group: 'Surfaces',
    width: 500,
    height: 500,
    color: '#7b7164',
    draw: (size) =>
      surface(size, {
        seed: 504,
        kind: 'gravel',
        base: [160, 150, 136],
        accent: [58, 54, 50],
        pebbles: [
          [172, 162, 148],
          [140, 130, 120],
          [198, 186, 166],
          [118, 110, 102],
          [182, 150, 120],
        ],
      }),
  },

  {
    id: 'brushed-steel',
    name: 'Brushed steel',
    group: 'Metal',
    width: 500,
    height: 500,
    color: '#b0b4ba',
    draw: (size) => metal(size, { seed: 601, kind: 'brushed', base: [178, 182, 188], scale: 90, streak: 0.4 }),
  },
  {
    id: 'aluminium',
    name: 'Aluminium',
    group: 'Metal',
    width: 500,
    height: 500,
    color: '#c4c8ce',
    draw: (size) => metal(size, { seed: 602, kind: 'brushed', base: [198, 202, 208], scale: 140, streak: 0.22 }),
  },
  {
    id: 'corrugated-metal',
    name: 'Corrugated metal',
    group: 'Metal',
    width: 456,
    height: 456,
    unit: { width: 76, height: 456 },
    color: '#9aa4ac',
    draw: (size) => metal(size, { seed: 603, kind: 'corrugated', base: [150, 160, 168], scale: 6, streak: 0.5 }),
  },

  {
    id: 'fabric',
    name: 'Fabric',
    group: 'Fabric',
    width: 100,
    height: 100,
    color: '#999184',
    draw: (size) => fabric(size, { seed: 701, kind: 'weave', base: [188, 178, 162], threads: 16, variation: 0.18 }),
  },
  {
    id: 'carpet',
    name: 'Carpet',
    group: 'Fabric',
    width: 300,
    height: 300,
    color: '#6e7680',
    draw: (size) => fabric(size, { seed: 702, kind: 'pile', base: [110, 118, 128], threads: 0, variation: 1 }),
  },
];

const BY_ID = new Map(ENTRIES.map((entry) => [entry.id, entry]));

/** Every texture, in the order the library shows them (Wood first). */
export const TEXTURES: readonly TextureInfo[] = ENTRIES.map(({ draw: _draw, ...info }) => info);
const INFO_BY_ID = new Map(TEXTURES.map((info) => [info.id, info]));

/** What is known about the texture with this id, or `undefined` for an id this version does not have. */
export function textureInfo(id: string): TextureInfo | undefined {
  return INFO_BY_ID.get(id);
}

/**
 * One full repeat of a texture as `size` by `size` RGBA bytes, or `undefined` for an unknown id.
 * The same id and size always give the same bytes.
 */
export function generate(id: string, size: number): Uint8ClampedArray | undefined {
  const entry = BY_ID.get(id);
  if (!entry) return undefined;
  try {
    return entry.draw(size);
  } finally {
    releaseLattices();
  }
}
