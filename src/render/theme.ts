/**
 * Every colour the viewport draws, by role and by theme. Renderers and tools ask for a role; this is
 * the one file under `src/render` and `src/tools` that names a colour value (tests/colours.test.ts).
 *
 * A colour is drawn either on the model, so it is chosen against the default face (light in both
 * themes), or in space, so it is chosen against the theme's sky and ground. The three axis colours,
 * the in-space selection blue and ink are also CSS tokens in `style.css` (tests/themeCss.test.ts).
 */

export type ThemeName = 'light' | 'dark';

/** A tint that multiplies a face's own colour, in linear colour as the vertex colours are. */
export type Tint = readonly [r: number, g: number, b: number];

/** The roles of what is drawn in space: snap markers, grips and the lines tools draw. */
export interface SpaceColors {
  /** Lines with no other meaning: previews, rubber bands, dimensions, text leaders. */
  ink: number;
  guide: number;
  /** Selection boxes, grips and previewed copies: the interface's accent. */
  selectionSpace: number;
  /** What a drag acts on: the Push/Pull face and the active grip. */
  target: number;
  sectionPlane: number;
  /** The border of a section plane that cuts nothing. */
  sectionInactive: number;
  /** The border of the section plane under the cursor. */
  hover: number;
  /** Point snaps: endpoint, midpoint, centre, intersection and origin. */
  snapPoint: number;
  /** Snaps onto something: on edge and on face. */
  snapOn: number;
  /** Parallel and perpendicular lines: the same pink as `snapOn`. */
  parallel: number;
  /** The dot that shows snapping is off while Alt is held: a neutral grey no snap uses. */
  free: number;
  axisX: number;
  axisY: number;
  axisZ: number;
}

export type SpaceRole = keyof SpaceColors;
export type AxisRole = 'axisX' | 'axisY' | 'axisZ';
export const AXIS_ROLES: readonly [AxisRole, AxisRole, AxisRole] = ['axisX', 'axisY', 'axisZ'];

export interface ViewportPalette extends SpaceColors {
  name: ThemeName;

  // On the model.
  edge: number;
  /** An edge with no face on either side: it shows against the sky and the ground, so it is ink. */
  loose: number;
  /** Hidden and soft edges when shown, and the dashed back edges. */
  hidden: number;
  selection: number;
  hover: number;
  /** What a release would erase. */
  danger: number;

  /** The light or dark part behind a line or around a marker, opposite to the roles' lightness. */
  halo: number;
  /** The dark outline of a snap marker or grip, in both themes. */
  outline: number;
  grid: number;

  skyZenith: number;
  skyHorizon: number;
  groundHorizon: number;
  groundNadir: number;
  /** The plain colour where the sky or the ground is switched off. */
  background: number;

  /** The front and back of a face with no material. */
  faceFront: number;
  faceBack: number;
  faceSelectedTint: Tint;
  faceHoverTint: Tint;

  /** The Hidden Line style: one colour for every face, and the edges against it. */
  hiddenLineFace: number;
  hiddenLineEdge: number;
  /**
   * The whole colour of a selected or hovered face in Hidden Line, where a tint of the face colour
   * would not show (dark faces). Null: the face is tinted as in the other styles.
   */
  hiddenLineTints: { selected: number; hover: number } | null;
}

const FACE_SELECTED_TINT: Tint = [0.58, 0.74, 1];
const FACE_HOVER_TINT: Tint = [0.82, 0.9, 1];

export const LIGHT: Readonly<ViewportPalette> = Object.freeze({
  name: 'light',

  edge: 0x1a1a1a,
  loose: 0x1a1a1a,
  hidden: 0x6b7280,
  selection: 0x1a4fc9,
  hover: 0x3570e0,
  danger: 0xdc2626,

  ink: 0x111111,
  guide: 0x475569,
  selectionSpace: 0x2f6fed,
  target: 0xea580c,
  sectionPlane: 0xb45309,
  snapPoint: 0xfacc15,
  snapOn: 0xdb2777,
  parallel: 0xdb2777,
  free: 0x525252,
  axisX: 0xc8402a,
  axisY: 0x17845b,
  axisZ: 0x2b5fd9,

  halo: 0xffffff,
  outline: 0x111111,
  sectionInactive: 0x94a3b8,
  grid: 0x6b7280,

  skyZenith: 0x9dc0e6,
  skyHorizon: 0xe6eef6,
  groundHorizon: 0xdcd9d2,
  groundNadir: 0xb4b1a9,
  background: 0xffffff,

  faceFront: 0xf3f1ec,
  faceBack: 0xa9b6c8,
  faceSelectedTint: FACE_SELECTED_TINT,
  faceHoverTint: FACE_HOVER_TINT,

  hiddenLineFace: 0xffffff,
  hiddenLineEdge: 0x1a1a1a,
  hiddenLineTints: null,
});

export const DARK: Readonly<ViewportPalette> = Object.freeze({
  name: 'dark',

  edge: 0x1a1a1a,
  loose: 0xe6e9ef,
  hidden: 0x6b7280,
  selection: 0x1a4fc9,
  hover: 0x3570e0,
  danger: 0xdc2626,

  ink: 0xe6e9ef,
  guide: 0x94a3b8,
  selectionSpace: 0x6c9bff,
  target: 0xfb8c3c,
  sectionPlane: 0xf59e0b,
  snapPoint: 0xfde047,
  snapOn: 0xf472b6,
  parallel: 0xf472b6,
  free: 0xd4d4d4,
  axisX: 0xf0644c,
  axisY: 0x3cc48a,
  axisZ: 0x6b8fff,

  halo: 0x15181e,
  outline: 0x111111,
  sectionInactive: 0x64748b,
  grid: 0x7d8799,

  skyZenith: 0x1b2230,
  skyHorizon: 0x2b3340,
  groundHorizon: 0x2e2c29,
  groundNadir: 0x1e1d1b,
  background: 0x1d2128,

  faceFront: 0xd9dbe0,
  faceBack: 0x8e9bb0,
  faceSelectedTint: FACE_SELECTED_TINT,
  faceHoverTint: FACE_HOVER_TINT,

  hiddenLineFace: 0x20242b,
  hiddenLineEdge: 0xd8dce3,
  hiddenLineTints: Object.freeze({ selected: 0x24498c, hover: 0x2c3d60 }),
});

export const PALETTES: Readonly<Record<ThemeName, Readonly<ViewportPalette>>> = Object.freeze({
  light: LIGHT,
  dark: DARK,
});

/** White light, and a material colour that leaves vertex colours and textures as they are. */
export const UNTINTED = 0xffffff;
