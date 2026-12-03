import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  type Vector3,
} from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LIGHT, type SpaceRole, type ViewportPalette } from './theme';

/**
 * Lines wider than one pixel (WebGL draws `LineSegments` 1 px wide): section cuts, profile edges and
 * the lines drawn in space. For `thickSegments`, `material.resolution` follows the canvas size
 * (`ModelRenderer.setResolution`).
 */
export function thickLineMaterial(width: number): LineMaterial {
  return new LineMaterial({ linewidth: width, worldUnits: false });
}

/** Thick segments from flat `[x, y, z, x, y, z, …]` positions. */
export function thickSegments(positions: readonly number[], material: LineMaterial): LineSegments2 {
  const geometry = new LineSegmentsGeometry();
  geometry.setPositions(positions as number[]);
  const lines = new LineSegments2(geometry, material);
  lines.frustumCulled = false;
  return lines;
}

/** The widths in px of a line drawn in space: its core, and the halo showing either side of it. */
export const CORE_WIDTH = 1.5;
export const HALO_WIDTH = 4;
export const HALO_OPACITY = 0.85;

/**
 * The materials of lines drawn in space: a core in a role's colour over a wider halo of the opposite
 * lightness, so the line shows on any background. Several lines may share one.
 */
export interface HaloMaterials {
  core: LineMaterial;
  halo: LineMaterial;
  role: SpaceRole;
}

export interface HaloOptions {
  /** Dash and gap lengths in model units; solid without them. */
  dash?: readonly [dash: number, gap: number];
  /** False draws over everything, as the overlay does. */
  depthTest?: boolean;
}

export function haloMaterials(
  role: SpaceRole,
  palette: Readonly<ViewportPalette>,
  { dash, depthTest = true }: HaloOptions = {},
): HaloMaterials {
  const material = (width: number, opacity: number) => {
    // Both in the transparent pass, where the render order puts every core over its halo.
    const m = new LineMaterial({
      linewidth: width,
      worldUnits: false,
      transparent: true,
      opacity,
      depthWrite: false,
      depthTest,
    });
    if (dash) {
      m.dashed = true;
      [m.dashSize, m.gapSize] = dash;
    }
    return m;
  };
  const materials = { core: material(CORE_WIDTH, 1), halo: material(HALO_WIDTH, HALO_OPACITY), role };
  colorHalo(materials, palette);
  return materials;
}

/** Puts a theme's colours on a line's core and halo, and with `role`, changes what it is drawn as. */
export function colorHalo(materials: HaloMaterials, palette: Readonly<ViewportPalette>, role = materials.role): void {
  materials.role = role;
  materials.core.color.setHex(palette[role]);
  materials.halo.color.setHex(palette.halo);
}

/**
 * Segments drawn in space: the halo and the core, sharing one geometry. `LineSegments2` reads the
 * canvas size for the pixel widths as it draws.
 */
export class HaloLine extends Group {
  readonly core: LineSegments2;
  readonly halo: LineSegments2;

  /** The core draws at `order`, and the halo just before it. */
  constructor(
    readonly materials: HaloMaterials,
    order: number,
  ) {
    super();
    const empty = new LineSegmentsGeometry();
    this.halo = new LineSegments2(empty, materials.halo);
    this.core = new LineSegments2(empty, materials.core);
    this.halo.renderOrder = order - 0.1;
    this.core.renderOrder = order;
    this.halo.frustumCulled = this.core.frustumCulled = false;
    this.add(this.halo, this.core);
  }

  /** Replaces what is drawn with segments from flat `[x, y, z, x, y, z, …]` positions. */
  setSegments(positions: readonly number[]): this {
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions as number[]);
    this.core.geometry.dispose();
    this.core.geometry = this.halo.geometry = geometry;
    if (this.materials.core.dashed) this.core.computeLineDistances();
    return this;
  }

  /** A copy sharing the materials and geometry (three's own clone would construct it with no arguments). */
  override clone(): this {
    const copy = new HaloLine(this.materials, this.core.renderOrder);
    Object3D.prototype.copy.call(copy, this, false);
    copy.core.geometry = copy.halo.geometry = this.core.geometry;
    return copy as this;
  }

  /** Frees the geometry; the materials may be shared. */
  dispose(): void {
    this.core.geometry.dispose();
  }
}

const fill = new MeshBasicMaterial({
  transparent: true,
  opacity: 0.12,
  side: DoubleSide,
  depthWrite: false,
});

/** The role of each look of a section plane's border; amber marks section planes. */
const BORDER_ROLES = {
  active: 'sectionPlane',
  inactive: 'sectionInactive',
  selected: 'selectionSpace',
  hover: 'hover',
} as const;
type SectionLook = keyof typeof BORDER_ROLES;
const borders = Object.fromEntries(Object.keys(BORDER_ROLES).map((look) => [look, new LineBasicMaterial()])) as Record<
  SectionLook,
  LineBasicMaterial
>;

/** Puts a theme's colours on every section plane drawn, now and later. */
export function themeSectionPlanes(palette: Readonly<ViewportPalette>): void {
  fill.color.setHex(palette.sectionPlane);
  for (const [look, role] of Object.entries(BORDER_ROLES)) borders[look as SectionLook].color.setHex(palette[role]);
}
themeSectionPlanes(LIGHT);

/** A section plane as drawn: a translucent rectangle with a border. */
export function sectionPlaneObject(corners: readonly Vector3[], look: SectionLook, filled: boolean): Group {
  const group = new Group();
  const flat = corners.flatMap((c) => c.toArray());
  if (filled) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(flat), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const mesh = new Mesh(geometry, fill);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  const outline: number[] = [];
  for (let i = 0; i < corners.length; i++)
    outline.push(...corners[i]!.toArray(), ...corners[(i + 1) % corners.length]!.toArray());
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(outline), 3));
  const border = new LineSegments(geometry, borders[look]);
  border.frustumCulled = false;
  group.add(border);
  group.userData.sectionLook = look;
  return group;
}
