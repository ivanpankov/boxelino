import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  FrontSide,
  GreaterDepth,
  Group,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type LineDashedMaterial,
  type Material,
  type Plane,
  Vector2,
} from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
import type { EntitySet } from '../app/EntitySet';
import type { Edge } from '../core/Edge';
import type { ChangeSet, Entities } from '../core/Entities';
import { hasSoftEdge, smoothNormal } from '../core/ops/smooth';
import { triangulateIndexed } from '../core/ops/triangulate';
import { SIDE_FLAGS, texturedSideMaterial, twoSidedFaceMaterial, twoSidedUniforms } from './twoSidedFaces';
import { TextureLibrary, type TextureUniforms } from './TextureLibrary';
import { TexturePlacer } from './textureCoords';
import { EDGE_COLOR_INDEX, EDGE_PALETTE, type EdgeColor, backEdgeLineMaterial, edgeLineMaterial } from './edgePalette';
import { type Material as FaceMaterial, parseColor } from '../core/Material';
import { LIGHT, type Tint, UNTINTED, type ViewportPalette } from './theme';

BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
Mesh.prototype.raycast = acceleratedRaycast;

const CHUNK_SIZE = 5_000;
const FACE_NORMAL: Tint = [1, 1, 1];
/** Scratch for a whole face colour in linear colour, as the vertex colours are. */
const SOLID = new Color();

/**
 * The materials a container's meshes use. `faces` draws every opaque face side in one
 * double-sided pass (`twoSidedFaces.ts`): a side with no material of its own takes the set's
 * front or back colour (the off-white and blue-grey that show orientation, or the colour a
 * painted group or instance passes down); a side with its own material carries its colour in
 * the vertex colours. Translucent sides use `frontT`/`backT`, drawn after the opaque ones.
 * The `tex…` kinds are the same three with a texture drawn on the sides that have one: a chunk uses
 * them only when one of its sides is textured, so a model with no textures never draws with them.
 */
export interface MaterialSet {
  faces: Material;
  frontT: Material;
  backT: Material;
  texFaces: Material;
  texFrontT: Material;
  texBackT: Material;
  line: Material;
  /** Edges behind faces, dashed (drawn only where something is in front of them). */
  backEdge: Material;
  /** Thick profile edges. */
  profile: LineMaterial;
}

/** The parts of a display style that change the materials. */
export interface Look {
  edges: boolean;
  profiles: boolean;
  backEdges: boolean;
  hiddenLine: boolean;
  xray: boolean;
}

export const PLAIN_LOOK: Readonly<Look> = Object.freeze({
  edges: true,
  profiles: false,
  backEdges: false,
  hiddenLine: false,
  xray: false,
});

/** The parts of a display style that change what a chunk contains, so a change rebuilds it. */
export interface ChunkLook {
  /** Ignore face materials (monochrome and hidden line). */
  plain: boolean;
  /** Build thick profile lines. */
  profiles: boolean;
  /** The Hidden Line style, where the dark theme colours selected and hovered faces whole. */
  hiddenLine?: boolean;
}

/** What a material set needs to draw textures: the shared texture uniforms, and the slot a painted group or instance gives its unpainted faces. */
export interface TextureBinding {
  uniforms: TextureUniforms;
  /** 0 for none. */
  inheritedSlot: number;
}

/** For material sets built where no renderer's library is at hand (tests): textures are never in use there. */
let unusedTextures: TextureBinding | undefined;
const noTextures = (): TextureBinding =>
  (unusedTextures ??= { uniforms: new TextureLibrary(1).uniforms, inheritedSlot: 0 });

const XRAY_OPACITY = 0.45;
const PROFILE_WIDTH = 2.5;
const polygonOffset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
const DIM_OPACITY = 0.4;

/**
 * Builds a material set. `dimmed` fades everything (outside the edit context);
 * `inherited` is the colour a painted group or instance gives its unpainted faces;
 * `planes` are the section planes that cut it (world space, three's clipping convention).
 * The theme's colours go on with `colorMaterialSet`, again after a theme change.
 */
export function buildMaterialSet(
  dimmed: boolean,
  inherited?: FaceMaterial,
  planes: Plane[] = [],
  look: Readonly<Look> = PLAIN_LOOK,
  resolution = new Vector2(1, 1),
  palette: Readonly<ViewportPalette> = LIGHT,
  textures: TextureBinding = noTextures(),
): MaterialSet {
  const clipping = planes.length ? { clippingPlanes: planes } : {};
  /** A translucent side's material: its faces all have materials, in the vertex colours. */
  const faceMaterial = (side: typeof FrontSide | typeof BackSide, textured = false) => {
    const transparent = true;
    const options = {
      color: UNTINTED,
      vertexColors: true,
      side,
      transparent,
      opacity: (dimmed ? DIM_OPACITY : 1) * (look.xray ? XRAY_OPACITY : 1),
      depthWrite: !transparent,
      ...polygonOffset,
      ...clipping,
    };
    // Hidden line: faces in the background colour, unshaded, so they only hide what is behind them.
    const material = look.hiddenLine ? new MeshBasicMaterial(options) : new MeshLambertMaterial(options);
    return textured ? texturedSideMaterial(material, textures.uniforms, side === BackSide) : material;
  };
  const own = inherited?.opacity ?? 1;
  const faceOptions = {
    // Hidden line: faces in the background colour, unshaded, so they only hide what is behind them.
    basic: look.hiddenLine,
    front: UNTINTED,
    back: UNTINTED,
    opacity: (dimmed ? DIM_OPACITY : 1) * (look.xray ? XRAY_OPACITY : 1),
    plainOpacity: own,
    transparent: dimmed || own < 1 || look.xray,
    clippingPlanes: planes,
    polygonOffset,
  };
  const textured = { uniforms: textures.uniforms, plainSlot: textures.inheritedSlot };
  const set: MaterialSet = {
    // A painted group or instance whose material has a texture draws its unpainted faces with it.
    faces: twoSidedFaceMaterial(textures.inheritedSlot > 0 ? { ...faceOptions, textured } : faceOptions),
    frontT: faceMaterial(FrontSide),
    backT: faceMaterial(BackSide),
    texFaces: twoSidedFaceMaterial({ ...faceOptions, textured }),
    texFrontT: faceMaterial(FrontSide, true),
    texBackT: faceMaterial(BackSide, true),
    line: edgeLineMaterial({
      transparent: dimmed,
      opacity: dimmed ? 0.35 : 1,
      depthWrite: !dimmed,
      visible: look.edges,
      ...clipping,
    }),
    backEdge: backEdgeLineMaterial({
      dashSize: 60,
      gapSize: 45,
      depthFunc: GreaterDepth,
      depthWrite: false,
      transparent: true,
      opacity: dimmed ? 0.3 : 0.75,
      visible: look.edges && look.backEdges,
      ...clipping,
    }),
    profile: profileMaterial(dimmed, look.edges && look.profiles, planes, resolution),
  };
  colorMaterialSet(set, palette, look, inherited);
  if (textures.inheritedSlot > 0) set.faces.userData.inheritsTexture = true;
  return set;
}

/** Whether the set's `faces` draw the texture a painted group or instance gives its unpainted faces, which then need `texCoord`. */
const inheritsTexture = (set: MaterialSet): boolean => set.faces.userData.inheritsTexture === true;

/**
 * Puts a theme's colours on a material set, in place: the front and back of faces with no material,
 * unless a painted group or instance gives them its own, and the dashed back edges. Hidden line takes
 * one face colour for everything. Edge lines take theirs from the edge palette (`setEdgeColors`).
 */
export function colorMaterialSet(
  set: MaterialSet,
  palette: Readonly<ViewportPalette>,
  look: Readonly<Look>,
  inherited?: FaceMaterial,
): void {
  for (const faces of [set.faces, set.texFaces]) {
    const uniforms = twoSidedUniforms(faces)!;
    uniforms.frontColor.value.set(look.hiddenLine ? palette.hiddenLineFace : (inherited?.color ?? palette.faceFront));
    uniforms.backColor.value.set(look.hiddenLine ? palette.hiddenLineFace : (inherited?.color ?? palette.faceBack));
  }
  for (const material of [set.frontT, set.backT, set.texFrontT, set.texBackT])
    (material as MeshBasicMaterial).color.set(look.hiddenLine ? palette.hiddenLineFace : UNTINTED);
  (set.backEdge as LineDashedMaterial).color.set(palette.hidden);
}

function profileMaterial(dimmed: boolean, visible: boolean, planes: Plane[], resolution: Vector2): LineMaterial {
  const material = new LineMaterial({
    vertexColors: true,
    linewidth: PROFILE_WIDTH,
    worldUnits: false,
    transparent: dimmed,
    opacity: dimmed ? 0.35 : 1,
  });
  material.visible = visible;
  material.resolution.copy(resolution);
  if (planes.length) material.clippingPlanes = planes;
  return material;
}

type MeshKind = keyof MaterialSet;

/** Face picking only needs the side culling of these; they are never drawn. */
const PICK_FRONT = new MeshBasicMaterial({ side: FrontSide });
const PICK_BACK = new MeshBasicMaterial({ side: BackSide });
const OCCLUDE = new MeshBasicMaterial({ side: DoubleSide });

/** Frees the GPU side of a material set that is no longer used. */
export function disposeMaterialSet(set: MaterialSet): void {
  for (const material of new Set(Object.values(set))) material.dispose();
}

/** Applies a material set to every mesh below `root`, by the kind stored on each mesh. */
export function applyMaterials(root: Group, materials: MaterialSet): void {
  root.traverse((object) => {
    const kind = object.userData.kind as MeshKind | undefined;
    if (!kind) return;
    (object as Mesh).material = materials[kind];
    if (kind === 'faces' && inheritsTexture(materials)) ensureTexCoords((object as Mesh).geometry);
  });
}

/**
 * Gives the opaque faces of a chunk the `texCoord` attribute, made on first use: a painted group's
 * texture reaches faces that have none of their own, in a set chosen after the chunk was built (and
 * by copies of the chunk that other groups paint), so the chunk cannot know in advance.
 */
function ensureTexCoords(geometry: BufferGeometry): void {
  const make = geometry.userData.texCoords as (() => BufferAttribute) | undefined;
  if (make && !geometry.getAttribute('texCoord')) geometry.setAttribute('texCoord', make());
}

interface FaceChunk {
  /** Every triangle (indexed, one vertex per face corner), with a BVH: what face picking ray-casts. Never drawn, so it is not in the scene. */
  geometry: BufferGeometry;
  /** The meshes face picking ray-casts. Null in a geometry built with `pickable: false`. */
  pick: { front: Mesh; back: Mesh } | null;
  /** A double-sided mesh of the same triangles, made on first use (`occluders`). */
  occluder?: Mesh;
  /** The drawn meshes, one per side and material layer. They share the pick geometry's position and normal buffers. */
  render: Mesh[];
  renderGeometries: BufferGeometry[];
  colors: { front: BufferAttribute; back: BufferAttribute };
  /** The chunk's face ids, ascending (the drawing order). */
  faceIds: Int32Array;
  /** The first vertex (corner) of each face, plus one last entry: the vertex count. */
  faceStart: Int32Array;
  /**
   * The colour (RGBA) of each face side before the selection and hover tint: its material. Null
   * when no face of the chunk has a material on that side, so every one is white.
   */
  base: { front: Float32Array | null; back: Float32Array | null };
  /** The double-sided mesh's per-vertex flags (`SIDE_FLAGS`), bound to it when it exists. */
  sides: BufferAttribute;
  triangleFace: Int32Array;
  /** Whether the picking BVH is built: on first pick, or in idle time (`prepareSome`), not with the chunk. */
  bvh: boolean;
}

interface EdgeChunk {
  geometry: BufferGeometry;
  lines: LineSegments;
  backEdge: LineSegments;
  /** The drawn edges' ids, ascending: edge `i` is vertices `2i` and `2i + 1`. */
  edgeIds: Int32Array;
  /**
   * Thick profile lines, when profiles are on: the chunk's profile edges in order, with their end
   * points, and the ones the lines draw now (all but the suppressed ones).
   */
  profile: { lines: LineSegments2; edges: number[]; positions: number[]; drawn: number[] } | null;
}

/*
 * Compact vertex formats (navigation at 500k is bound by vertex fetch). Face colours are 8-bit RGBA
 * and normals 16-bit, both normalized, so the shaders still see 0..1 and
 * -1..1; edges carry a one-byte palette index (`edgePalette.ts`). Every compact attribute has 1 or
 * 4 components: Direct3D 11, which Chrome on Windows draws through
 * (ANGLE), has no 3-component 8- or 16-bit vertex formats, and ANGLE would convert such a buffer
 * on the CPU at every upload. Positions stay float32: millimetre coordinates need the precision.
 */

/** An RGBA colour buffer of `count` vertices: uint8, normalized. */
function compactColors(count: number): BufferAttribute {
  return new BufferAttribute(new Uint8Array(count * 4), 4, true);
}

/** A colour component (0..1) as the byte a compact colour buffer holds. */
function toByte(value: number): number {
  return Math.round(value * 255);
}

/** Normals (x, y, z per vertex) as an int16 ×4 normalized buffer; the fourth component is unused. */
function compactNormals(normals: ArrayLike<number>, count: number): BufferAttribute {
  const out = new Int16Array(count * 4);
  for (let i = 0; i < count; i++) {
    out[i * 4] = Math.round(normals[i * 3]! * 32767);
    out[i * 4 + 1] = Math.round(normals[i * 3 + 1]! * 32767);
    out[i * 4 + 2] = Math.round(normals[i * 3 + 2]! * 32767);
  }
  return new BufferAttribute(out, 4, true);
}

/** The index type for a chunk of `vertexCount` vertices: uint16 while every index fits, else uint32. */
export function indexArrayFor(vertexCount: number): Uint16ArrayConstructor | Uint32ArrayConstructor {
  return vertexCount < 65_536 ? Uint16Array : Uint32Array;
}

/** More pending upload ranges than this on one buffer and the whole buffer is uploaded instead. */
const MAX_UPDATE_RANGES = 32;

/** Marks part of a buffer for upload; the GPU then receives only the changed ranges. */
function markRange(attribute: BufferAttribute, start: number, count: number): void {
  if (attribute.updateRanges.length >= MAX_UPDATE_RANGES) return markAll(attribute);
  attribute.addUpdateRange(start, count);
  attribute.needsUpdate = true;
}

function markAll(attribute: BufferAttribute): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, attribute.array.length);
  attribute.needsUpdate = true;
}

/** The position of `id` in an ascending list, or -1. */
function indexOf(ids: Int32Array, id: number): number {
  let lo = 0;
  let hi = ids.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = ids[mid]!;
    if (v === id) return mid;
    if (v < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/**
 * The face and edge meshes of one container, in chunks by id range so that a change
 * rebuilds only the chunks it touched. Nested containers use clones of `object` that
 * share these geometries.
 */
export class ContainerGeometry {
  readonly object = new Group();
  private materials: MaterialSet;
  private readonly faceChunks = new Map<number, FaceChunk>();
  private readonly edgeChunks = new Map<number, EdgeChunk>();
  private selection: EntitySet | null = null;
  private hover: EntitySet | null = null;
  /**
   * The faces and edges drawn with a selection or hover colour. A change of selection or hover
   * repaints only these and the newly tinted ones, not the whole container.
   */
  private readonly tintedFaces = new Set<number>();
  private readonly tintedEdges = new Set<number>();
  /** Faces and edges not drawn, because a live preview draws them elsewhere (`suppress`). */
  private suppressedFaces: ReadonlySet<number> = new Set();
  private suppressedEdges: ReadonlySet<number> = new Set();
  private look: ChunkLook;
  /** Whether faces can be picked: false builds no pick meshes and no BVH (a live preview's geometry, never picked). */
  readonly pickable: boolean;
  private palette: Readonly<ViewportPalette>;
  /** Whether an edge has no face on either side. A preview's geometry asks the model, which holds every face. */
  private readonly isLoose: (edge: Edge) => boolean;
  /** Where face materials' textures get their slots; none in a container built without one, which then draws plain colours. */
  private readonly textures: TextureLibrary | null;
  /** The colour a face material is drawn in: its own, unless a preview draws it in another (`recolorMaterial`). */
  private readonly colorOf: (material: FaceMaterial) => string;

  constructor(
    readonly entities: Entities,
    materials: MaterialSet,
    private readonly showEdge: (edge: { visible: boolean }) => boolean,
    look: ChunkLook = { plain: false, profiles: false },
    options: {
      pickable?: boolean;
      palette?: Readonly<ViewportPalette>;
      isLoose?: (edge: Edge) => boolean;
      textures?: TextureLibrary;
      colorOf?: (material: FaceMaterial) => string;
    } = {},
  ) {
    this.materials = materials;
    this.look = { ...look };
    this.pickable = options.pickable ?? true;
    this.palette = options.palette ?? LIGHT;
    this.isLoose = options.isLoose ?? ((edge) => edge.faces.size === 0);
    this.textures = options.textures ?? null;
    this.colorOf = options.colorOf ?? ((material) => material.color);
    this.rebuild();
  }

  /** Follows a style change: rebuilds the faces when materials are switched off or on, the edges when profiles are. */
  setLook(look: ChunkLook): void {
    const faces = look.plain !== this.look.plain;
    const edges = look.profiles !== this.look.profiles;
    const hiddenLine = !!look.hiddenLine !== !!this.look.hiddenLine;
    this.look = { ...look };
    if (faces)
      for (const id of new Set([...this.entities.faces.keys()].map(chunkOf).concat([...this.faceChunks.keys()])))
        this.rebuildFaceChunk(id);
    if (edges) this.rebuildEdges();
    else if (hiddenLine) this.repaintProfiles();
  }

  /**
   * Follows a theme change: only colours are written, no geometry is rebuilt. The edge lines
   * follow the edge palette by themselves; the thick profile lines and the tinted faces hold their
   * colours.
   */
  setTheme(palette: Readonly<ViewportPalette>): void {
    this.palette = palette;
    for (const id of [...this.tintedFaces]) this.paintFace(id);
    this.repaintProfiles();
  }

  /**
   * Draws the face sides that have material `id` in the colour `colorOf` now gives it, without
   * rebuilding anything: only the colour buffers are rewritten and uploaded. A side keeps its
   * opacity, the selection and hover tint, and its texture. Styles that draw no material colours
   * have nothing to change.
   */
  recolorMaterial(id: string): void {
    if (this.look.plain) return;
    const material = this.entities.registry.materials.get(id);
    if (!material) return;
    const [r, g, b] = parseColor(this.colorOf(material));
    for (const chunk of this.faceChunks.values()) {
      let touched = false;
      for (let f = 0; f < chunk.faceIds.length; f++) {
        const face = this.entities.faces.get(chunk.faceIds[f]!);
        if (!face) continue;
        let changed = false;
        for (const side of ['front', 'back'] as const) {
          if ((side === 'front' ? face.frontMaterial : face.backMaterial) !== id) continue;
          const base = chunk.base[side];
          if (!base) continue;
          base[f * 4] = r;
          base[f * 4 + 1] = g;
          base[f * 4 + 2] = b;
          changed = true;
        }
        if (!changed) continue;
        this.writeFace(chunk, f);
        touched = true;
      }
      if (!touched) continue;
      markAll(chunk.colors.front);
      markAll(chunk.colors.back);
    }
  }

  private repaintProfiles(): void {
    for (const chunk of this.edgeChunks.values()) this.paintProfiles(chunk);
  }

  /** Faces and edges a live preview draws elsewhere (`suppress`): the picker neither picks them nor lets them hide anything. */
  get suppressed(): { faces: ReadonlySet<number>; edges: ReadonlySet<number> } {
    return { faces: this.suppressedFaces, edges: this.suppressedEdges };
  }

  /**
   * Meshes of every face, double-sided, for testing whether a point is hidden behind them, without
   * picking them (a live preview's geometry hides the snaps behind it). No BVH: a preview is small
   * and rebuilt as it changes.
   */
  get occluders(): Mesh[] {
    return this.sortedFaceChunks().flatMap((chunk) => {
      if (!chunk.triangleFace.length) return [];
      chunk.occluder ??= new Mesh(chunk.geometry, OCCLUDE);
      return [chunk.occluder];
    });
  }

  /** Face meshes to ray-cast, in chunk order, front/back pairs. Builds the BVHs not built yet. */
  get faceMeshes(): Mesh[] {
    return this.sortedFaceChunks().flatMap((chunk) => {
      if (!chunk.pick || !chunk.triangleFace.length) return [];
      this.buildBvh(chunk);
      return [chunk.pick.front, chunk.pick.back];
    });
  }

  /**
   * Builds picking BVHs not built yet until `deadline` (a `performance.now()` time). True when
   * all are built. For idle time after a file opens, so the first pick does not build them all.
   */
  prepareSome(deadline: number): boolean {
    for (const chunk of this.faceChunks.values()) {
      if (chunk.bvh || !chunk.pick || !chunk.triangleFace.length) continue;
      if (performance.now() >= deadline) return false;
      this.buildBvh(chunk);
    }
    return true;
  }

  private buildBvh(chunk: FaceChunk): void {
    if (chunk.bvh) return;
    // Indirect: the BVH keeps its own triangle order and leaves the geometry's index as built (the
    // drawn `faces` mesh shares it), so a ray hit's `faceIndex` is the triangle as built here.
    chunk.geometry.computeBoundsTree({ indirect: true });
    chunk.bvh = true;
  }

  faceIdOfTriangle(index: number, meshIndex = 0): number | undefined {
    const chunks = this.sortedFaceChunks().filter((chunk) => chunk.triangleFace.length);
    return chunks[Math.floor(meshIndex / 2)]?.triangleFace[index];
  }

  setMaterials(materials: MaterialSet): void {
    this.materials = materials;
    applyMaterials(this.object, materials);
  }

  /**
   * Colours selection and hover on the shared geometry. Null for a container that is not being
   * edited. Repaints only what was tinted before and what is tinted now.
   */
  paint(selection: EntitySet | null, hover: EntitySet | null): void {
    this.selection = selection;
    this.hover = hover;

    const faces = new Set(this.tintedFaces);
    for (const id of selection?.faces ?? []) faces.add(id);
    for (const id of hover?.faces ?? []) faces.add(id);
    if (faces.size * 4 > this.entities.faces.size) {
      for (const chunk of this.faceChunks.values()) this.paintFaceChunk(chunk);
    } else {
      for (const id of faces) this.paintFace(id);
    }

    const edges = new Set(this.tintedEdges);
    for (const id of selection?.edges ?? []) edges.add(id);
    for (const id of hover?.edges ?? []) edges.add(id);
    if (edges.size * 4 > this.entities.edges.size) {
      for (const chunk of this.edgeChunks.values()) this.paintEdgeChunk(chunk);
    } else {
      const profiles = new Set<EdgeChunk>();
      for (const id of edges) {
        const chunk = this.paintEdge(id);
        if (chunk?.profile) profiles.add(chunk);
      }
      for (const chunk of profiles) this.paintProfiles(chunk);
    }
  }

  /**
   * Stops drawing these faces and edges (a live edit preview draws them elsewhere), replacing what
   * was suppressed before. Only their own bytes are rewritten, as a repaint does: no chunk is
   * rebuilt. They stay hidden through repaints and chunk rebuilds until `unsuppress`. Their pick
   * meshes stay as they are; the picker skips them (`suppressed`).
   */
  suppress(faceIds: Iterable<number>, edgeIds: Iterable<number>): void {
    const faces = new Set(faceIds);
    const edges = new Set(edgeIds);
    const changedFaces = new Set([...this.suppressedFaces, ...faces]);
    const changedEdges = new Set([...this.suppressedEdges, ...edges]);
    this.suppressedFaces = faces;
    this.suppressedEdges = edges;

    if (changedFaces.size * 4 > this.entities.faces.size) {
      for (const chunk of this.faceChunks.values()) this.paintFaceChunk(chunk);
    } else {
      for (const id of changedFaces) this.paintFace(id);
    }
    if (changedEdges.size * 4 > this.entities.edges.size) {
      for (const chunk of this.edgeChunks.values()) this.paintEdgeChunk(chunk);
    } else {
      const profiles = new Set<EdgeChunk>();
      for (const id of changedEdges) {
        const chunk = this.paintEdge(id);
        if (chunk?.profile) profiles.add(chunk);
      }
      for (const chunk of profiles) this.paintProfiles(chunk);
    }
  }

  /** Draws every face and edge again (see `suppress`). */
  unsuppress(): void {
    if (this.suppressedFaces.size || this.suppressedEdges.size) this.suppress([], []);
  }

  rebuild(): void {
    for (const id of [...this.faceChunks.keys()]) this.removeFaceChunk(id);
    for (const id of [...this.edgeChunks.keys()]) this.removeEdgeChunk(id);
    this.tintedFaces.clear();
    this.tintedEdges.clear();
    for (const [id, faces] of byChunk(this.entities.faces)) this.rebuildFaceChunk(id, faces);
    for (const [id, edges] of byChunk(this.entities.edges)) this.rebuildEdgeChunk(id, edges);
  }

  /** Rebuilds only the chunks that contain changed ids. */
  update(changes: ChangeSet): void {
    if (changes.reset) return this.rebuild();
    const faceIds = new Set([...changes.added.faces, ...changes.removed.faces, ...changes.modified.faces]);
    // Softening or hardening an edge changes the shading of the faces on both sides.
    for (const id of changes.modified.edges)
      for (const face of this.entities.edges.get(id)?.faces ?? []) faceIds.add(face.id);
    for (const id of new Set([...faceIds].map(chunkOf))) this.rebuildFaceChunk(id);
    const edgeIds = new Set([...changes.added.edges, ...changes.removed.edges, ...changes.modified.edges]);
    const rebuilt = new Set([...edgeIds].map(chunkOf));
    for (const id of rebuilt) this.rebuildEdgeChunk(id);
    // An edge that gained or lost its last face changes colour, and nothing else about it does.
    const profiles = new Set<EdgeChunk>();
    for (const id of changes.relinkedEdges) {
      if (rebuilt.has(chunkOf(id))) continue;
      const chunk = this.paintEdge(id);
      if (chunk?.profile) profiles.add(chunk);
    }
    for (const chunk of profiles) this.paintProfiles(chunk);
  }

  /** Rebuilds every edge chunk (the hidden-edges toggle changed). */
  rebuildEdges(): void {
    const ids = new Set([...this.edgeChunks.keys()]);
    for (const id of this.entities.edges.keys()) ids.add(chunkOf(id));
    for (const id of ids) this.rebuildEdgeChunk(id);
  }

  dispose(): void {
    for (const id of [...this.faceChunks.keys()]) this.removeFaceChunk(id);
    for (const id of [...this.edgeChunks.keys()]) this.removeEdgeChunk(id);
  }

  private sortedFaceChunks(): FaceChunk[] {
    return [...this.faceChunks.entries()].sort(([a], [b]) => a - b).map(([, chunk]) => chunk);
  }

  /** `faces`: the chunk's faces in id order, when the caller already has them. */
  private rebuildFaceChunk(id: number, faces = inChunk(this.entities.faces, id)): void {
    this.removeFaceChunk(id);
    if (!faces.length) return;

    // One vertex per face corner, and the triangles as indices (a quad draws 4 vertices, not 6).
    // Corners are never shared between faces, so each keeps its own normal, colours and flags.
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    const faceIds = new Int32Array(faces.length);
    const faceStart = new Int32Array(faces.length + 1);
    const faceTriangles = new Int32Array(faces.length + 1);
    for (let f = 0; f < faces.length; f++) {
      const face = faces[f]!;
      const start = positions.length / 3;
      faceIds[f] = face.id;
      faceStart[f] = start;
      faceTriangles[f] = indices.length / 3;
      const corners = triangulateIndexed(face, positions, normals, indices, start);
      // Faces joined by soft edges get averaged normals at their corners (smooth shading).
      if (hasSoftEdge(face)) {
        const loop = face.inner.length ? [...face.outer, ...face.inner.flat()] : face.outer;
        for (let i = 0; i < corners; i++) {
          const n = smoothNormal(face, loop[i]!);
          normals[(start + i) * 3] = n.x;
          normals[(start + i) * 3 + 1] = n.y;
          normals[(start + i) * 3 + 2] = n.z;
        }
      }
    }
    const vertexCount = positions.length / 3;
    const triangleCount = indices.length / 3;
    faceStart[faces.length] = vertexCount;
    faceTriangles[faces.length] = triangleCount;
    const IndexArray = indexArrayFor(vertexCount);
    const index = new BufferAttribute(new IndexArray(indices), 1);

    const position = new BufferAttribute(new Float32Array(positions), 3);
    const normal = compactNormals(normals, vertexCount);
    const colors = { front: compactColors(vertexCount), back: compactColors(vertexCount) };

    // Each face side: no material, an opaque one, or a translucent one (drawn by its own mesh).
    const materials = this.entities.registry.materials;
    const plain = this.look.plain;
    const resolve = (materialId: string | undefined): FaceMaterial | undefined =>
      materialId && !plain ? materials.get(materialId) : undefined;
    const base = { front: null as Float32Array | null, back: null as Float32Array | null };
    const translucent = { front: new Uint8Array(faces.length), back: new Uint8Array(faces.length) };
    /** The texture slot of each face side (0: none, or not drawn), null until a face has one. */
    const slot = { front: null as Uint8Array | null, back: null as Uint8Array | null };
    // Translucent sides drawn by their own meshes: plain ones, and textured ones (which need the slots).
    const translucentTriangles = { front: 0, back: 0 };
    const texturedTriangles = { front: 0, back: 0 };
    // The double-sided mesh's per-vertex flags (`SIDE_FLAGS`), and how many triangles it draws.
    const flags = new Uint8Array(vertexCount);
    let opaqueTriangles = 0;
    let opaqueTextured = false;
    for (let f = 0; f < faces.length; f++) {
      const face = faces[f]!;
      const count = faceTriangles[f + 1]! - faceTriangles[f]!;
      let faceFlags = 0;
      for (const side of ['front', 'back'] as const) {
        const material = resolve(side === 'front' ? face.frontMaterial : face.backMaterial);
        const front = side === 'front';
        if (!material) {
          faceFlags |= front ? SIDE_FLAGS.frontPlain : SIDE_FLAGS.backPlain;
          continue;
        }
        const slotId = this.textures?.slotFor(material) ?? 0;
        if (slotId) (slot[side] ??= new Uint8Array(faces.length))[f] = slotId;
        if (material.opacity < 1) {
          faceFlags |= front ? SIDE_FLAGS.frontElsewhere : SIDE_FLAGS.backElsewhere;
          translucent[side][f] = 1;
          translucentTriangles[side] += slotId ? 0 : count;
          texturedTriangles[side] += slotId ? count : 0;
        } else if (slotId) opaqueTextured = true;
        const colours = (base[side] ??= new Float32Array(faces.length * 4).fill(1));
        const [r, g, b] = parseColor(this.colorOf(material));
        colours.set([r, g, b, material.opacity], f * 4);
      }
      if (!translucent.front[f] || !translucent.back[f]) opaqueTriangles += count;
      flags.fill(faceFlags, faceStart[f]!, faceStart[f + 1]!);
    }
    // Each vertex of a textured face carries the slots of its two sides, for the meshes that draw textures.
    let slots: BufferAttribute | null = null;
    if (slot.front || slot.back) {
      const bytes = new Uint8Array(vertexCount * 4);
      for (let f = 0; f < faces.length; f++) {
        const front = slot.front?.[f] ?? 0;
        const back = slot.back?.[f] ?? 0;
        if (!front && !back) continue;
        for (let i = faceStart[f]!; i < faceStart[f + 1]!; i++) {
          bytes[i * 4] = front;
          bytes[i * 4 + 1] = back;
        }
      }
      slots = new BufferAttribute(bytes, 4, false);
    }
    // Where each face's pattern lies: (u, v, hand) per corner. Made when a mesh that draws textures needs it.
    let coordsMade: BufferAttribute | null = null;
    const texCoords = (): BufferAttribute => {
      if (!coordsMade) {
        const coords = new Float32Array(vertexCount * 3);
        const placer = new TexturePlacer();
        for (let f = 0; f < faces.length; f++) placer.write(faces[f]!, coords, faceStart[f]! * 3);
        coordsMade = new BufferAttribute(coords, 3);
      }
      return coordsMade;
    };

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', position);
    geometry.setAttribute('normal', normal);
    geometry.setIndex(index);
    geometry.computeBoundingSphere();
    const triangleFace = new Int32Array(triangleCount);
    for (let f = 0; f < faces.length; f++) triangleFace.fill(faceIds[f]!, faceTriangles[f]!, faceTriangles[f + 1]!);
    const pick = this.pickable ? { front: new Mesh(geometry, PICK_FRONT), back: new Mesh(geometry, PICK_BACK) } : null;

    const render: Mesh[] = [];
    const renderGeometries: BufferGeometry[] = [];
    /** The triangles of the faces `keep` accepts (`count` of them): the chunk's own index when that is all of them. */
    const subset = (count: number, keep: (f: number) => boolean): BufferAttribute => {
      if (count === triangleCount) return index;
      const out = new IndexArray(count * 3);
      let k = 0;
      for (let f = 0; f < faces.length; f++) {
        if (!keep(f)) continue;
        for (let t = faceTriangles[f]! * 3; t < faceTriangles[f + 1]! * 3; t++) out[k++] = indices[t]!;
      }
      return new BufferAttribute(out, 1);
    };
    const addMesh = (kind: MeshKind, part: BufferGeometry, index: BufferAttribute) => {
      part.setAttribute('position', position);
      part.setAttribute('normal', normal);
      part.setIndex(index);
      if (kind === 'faces' && inheritsTexture(this.materials)) ensureTexCoords(part);
      const mesh = new Mesh(part, this.materials[kind]);
      mesh.userData.kind = kind;
      mesh.frustumCulled = false;
      // Shadows cost nothing until the shadow map is switched on.
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (kind !== 'faces' && kind !== 'texFaces') mesh.renderOrder = 1; // translucent: after the opaque faces
      this.object.add(mesh);
      render.push(mesh);
      renderGeometries.push(part);
    };
    // Every face with an opaque side, both sides in one pass: the colour buffers
    // of both sides are bound under their own names, so a repaint reaches this mesh too. With a
    // textured side among them the pass is the textured variant, which has the slots as well.
    const sides = new BufferAttribute(flags, 1);
    if (opaqueTriangles) {
      const part = new BufferGeometry();
      part.setAttribute('colorFront', colors.front);
      part.setAttribute('colorBack', colors.back);
      part.setAttribute('sides', sides);
      if (opaqueTextured && slots) {
        part.setAttribute('slots', slots);
        part.setAttribute('texCoord', texCoords());
      } else part.userData.texCoords = texCoords; // for a painted group's texture, should one be given later
      addMesh(
        opaqueTextured ? 'texFaces' : 'faces',
        part,
        subset(opaqueTriangles, (f) => !translucent.front[f] || !translucent.back[f]),
      );
    }
    for (const side of ['front', 'back'] as const) {
      const T = side === 'front' ? 'frontT' : 'backT';
      const textured = side === 'front' ? 'texFrontT' : 'texBackT';
      for (const [kind, count, isTextured] of [
        [T, translucentTriangles[side], false],
        [textured, texturedTriangles[side], true],
      ] as const) {
        if (!count) continue;
        const part = new BufferGeometry();
        part.setAttribute('color', colors[side]);
        if (isTextured && slots) {
          part.setAttribute('slots', slots);
          part.setAttribute('texCoord', texCoords());
        }
        addMesh(
          kind,
          part,
          subset(count, (f) => translucent[side][f] === 1 && (slot[side]?.[f] ? 1 : 0) === (isTextured ? 1 : 0)),
        );
      }
    }

    const chunk: FaceChunk = {
      geometry,
      pick,
      render,
      renderGeometries,
      colors,
      faceIds,
      faceStart,
      base,
      sides,
      triangleFace,
      bvh: false,
    };
    this.faceChunks.set(id, chunk);
    this.paintFaceChunk(chunk);
  }

  private removeFaceChunk(id: number): void {
    const chunk = this.faceChunks.get(id);
    if (!chunk) return;
    this.object.remove(...chunk.render);
    for (const part of chunk.renderGeometries) part.dispose();
    if (chunk.bvh) chunk.geometry.disposeBoundsTree();
    chunk.geometry.dispose();
    this.faceChunks.delete(id);
  }

  /** `all`: the chunk's edges in id order, when the caller already has them. */
  private rebuildEdgeChunk(id: number, all = inChunk(this.entities.edges, id)): void {
    this.removeEdgeChunk(id);
    const edges = all.filter((edge) => this.showEdge(edge));
    if (!edges.length) return;
    const positions = new Float32Array(edges.length * 6);
    const distances = new Float32Array(edges.length * 2);
    const edgeIds = new Int32Array(edges.length);
    const profiles: number[] = [];
    const profileEdges: number[] = [];
    let distance = 0;
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      const a = edge.start.position;
      const b = edge.end.position;
      if (this.look.profiles && edge.visible && isProfile(edge)) {
        profileEdges.push(edge.id);
        profiles.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
      edgeIds[i] = edge.id;
      const k = i * 6;
      positions[k] = a.x;
      positions[k + 1] = a.y;
      positions[k + 2] = a.z;
      positions[k + 3] = b.x;
      positions[k + 4] = b.y;
      positions[k + 5] = b.z;
      // Line distances, running on from segment to segment as three's `computeLineDistances` makes
      // them, for the dashed back edges that share this geometry.
      distances[i * 2] = distance;
      distance += a.distanceTo(b);
      distances[i * 2 + 1] = distance;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('edgeColor', new BufferAttribute(new Uint8Array(edges.length * 2), 1, true));
    geometry.setAttribute('lineDistance', new BufferAttribute(distances, 1));
    const lines = new LineSegments(geometry, this.materials.line);
    lines.userData.kind = 'line';
    lines.frustumCulled = false;
    const backEdge = new LineSegments(geometry, this.materials.backEdge);
    backEdge.userData.kind = 'backEdge';
    backEdge.frustumCulled = false;
    backEdge.renderOrder = 4;
    this.object.add(lines, backEdge);
    let profile: EdgeChunk['profile'] = null;
    if (profileEdges.length) {
      const profileGeometry = new LineSegmentsGeometry();
      profileGeometry.setPositions(profiles);
      const thick = new LineSegments2(profileGeometry, this.materials.profile);
      thick.userData.kind = 'profile';
      thick.frustumCulled = false;
      this.object.add(thick);
      profile = { lines: thick, edges: profileEdges, positions: profiles, drawn: profileEdges };
    }
    const chunk: EdgeChunk = { geometry, lines, backEdge, edgeIds, profile };
    this.edgeChunks.set(id, chunk);
    this.paintEdgeChunk(chunk);
  }

  private removeEdgeChunk(id: number): void {
    const chunk = this.edgeChunks.get(id);
    if (!chunk) return;
    this.object.remove(chunk.lines, chunk.backEdge);
    chunk.geometry.dispose();
    if (chunk.profile) {
      this.object.remove(chunk.profile.lines);
      chunk.profile.lines.geometry.dispose();
    }
    this.edgeChunks.delete(id);
  }

  /** Writes face `f` of a chunk with its current tint, and keeps `tintedFaces` up to date. */
  private writeFace(chunk: FaceChunk, f: number): void {
    const id = chunk.faceIds[f]!;
    const inHover = this.hover?.faces.has(id) ?? false;
    const target = inHover && this.hover?.style === 'target';
    const selected = !target && (this.selection?.faces.has(id) ?? false);
    const hovered = !selected && inHover;
    const palette = this.palette;
    const tint = selected ? palette.faceSelectedTint : hovered && !target ? palette.faceHoverTint : FACE_NORMAL;
    // A whole colour in place of the face's own. The face Push/Pull will push takes
    // the target orange so, to read as orange on any material and in both themes; the light still
    // shades it. Dark Hidden Line takes selection and hover so too: a tint of a dark face is unseen.
    const whole = this.look.hiddenLine ? palette.hiddenLineTints : null;
    const solid = target
      ? SOLID.setHex(palette.target)
      : whole && (selected || hovered)
        ? SOLID.setHex(selected ? whole.selected : whole.hover)
        : null;
    if (selected || hovered) this.tintedFaces.add(id);
    else this.tintedFaces.delete(id);
    // A suppressed face: the double-sided mesh discards it by its flag, and the translucent meshes
    // draw it with no opacity.
    const suppressed = this.suppressedFaces.has(id);
    const flags = chunk.sides.array as Uint8Array;
    const bits = (suppressed ? SIDE_FLAGS.hidden : 0) | (solid ? SIDE_FLAGS.solid : 0);
    for (let i = chunk.faceStart[f]!; i < chunk.faceStart[f + 1]!; i++)
      flags[i] = (flags[i]! & ~(SIDE_FLAGS.hidden | SIDE_FLAGS.solid)) | bits;
    const start = chunk.faceStart[f]! * 4;
    const end = chunk.faceStart[f + 1]! * 4;
    for (const side of ['front', 'back'] as const) {
      const base = chunk.base[side];
      const r = toByte(solid ? solid.r : (base ? base[f * 4]! : 1) * tint[0]);
      const g = toByte(solid ? solid.g : (base ? base[f * 4 + 1]! : 1) * tint[1]);
      const b = toByte(solid ? solid.b : (base ? base[f * 4 + 2]! : 1) * tint[2]);
      const a = suppressed ? 0 : toByte(base ? base[f * 4 + 3]! : 1);
      const colors = chunk.colors[side].array as Uint8Array;
      for (let i = start; i < end; i += 4) {
        colors[i] = r;
        colors[i + 1] = g;
        colors[i + 2] = b;
        colors[i + 3] = a;
      }
    }
  }

  private paintFace(id: number): void {
    const chunk = this.faceChunks.get(chunkOf(id));
    const f = chunk ? indexOf(chunk.faceIds, id) : -1;
    if (!chunk || f < 0) {
      this.tintedFaces.delete(id);
      return;
    }
    this.writeFace(chunk, f);
    const start = chunk.faceStart[f]! * 4;
    const count = chunk.faceStart[f + 1]! * 4 - start;
    markRange(chunk.colors.front, start, count);
    markRange(chunk.colors.back, start, count);
    markRange(chunk.sides, chunk.faceStart[f]!, count / 4);
  }

  private paintFaceChunk(chunk: FaceChunk): void {
    for (let f = 0; f < chunk.faceIds.length; f++) this.writeFace(chunk, f);
    markAll(chunk.colors.front);
    markAll(chunk.colors.back);
    markAll(chunk.sides);
  }

  /** Writes edge `i` of a chunk with its current colour, and keeps `tintedEdges` up to date. */
  private writeEdge(chunk: EdgeChunk, i: number): void {
    const id = chunk.edgeIds[i]!;
    const color = this.suppressedEdges.has(id) ? 'none' : this.edgeColor(id);
    if (color === 'selected' || color === 'hover' || color === 'erase') this.tintedEdges.add(id);
    else this.tintedEdges.delete(id);
    const colors = (chunk.geometry.getAttribute('edgeColor') as BufferAttribute).array as Uint8Array;
    colors[i * 2] = colors[i * 2 + 1] = EDGE_COLOR_INDEX[color];
  }

  /** Repaints one edge. Returns its chunk, whose profile lines the caller repaints. */
  private paintEdge(id: number): EdgeChunk | undefined {
    const chunk = this.edgeChunks.get(chunkOf(id));
    const i = chunk ? indexOf(chunk.edgeIds, id) : -1;
    if (!chunk || i < 0) {
      this.tintedEdges.delete(id);
      return undefined;
    }
    this.writeEdge(chunk, i);
    markRange(chunk.geometry.getAttribute('edgeColor') as BufferAttribute, i * 2, 2);
    return chunk;
  }

  private paintEdgeChunk(chunk: EdgeChunk): void {
    for (let i = 0; i < chunk.edgeIds.length; i++) this.writeEdge(chunk, i);
    markAll(chunk.geometry.getAttribute('edgeColor') as BufferAttribute);
    this.paintProfiles(chunk);
  }

  private paintProfiles(chunk: EdgeChunk): void {
    const profile = chunk.profile;
    if (!profile) return;
    const geometry = profile.lines.geometry as LineSegmentsGeometry;
    // Suppressed edges are left out of the thick lines, which have no per-segment "not drawn".
    const drawn = this.suppressedEdges.size
      ? profile.edges.filter((id) => !this.suppressedEdges.has(id))
      : profile.edges;
    if (drawn.length !== profile.drawn.length || drawn.some((id, i) => id !== profile.drawn[i])) {
      profile.drawn = drawn;
      profile.lines.visible = drawn.length > 0;
      if (!drawn.length) return;
      const positions =
        drawn === profile.edges
          ? profile.positions
          : profile.edges.flatMap((id, i) =>
              this.suppressedEdges.has(id) ? [] : profile.positions.slice(i * 6, i * 6 + 6),
            );
      geometry.setPositions(positions);
    }
    if (!drawn.length) return;
    const rgb: number[] = [];
    for (const id of drawn) {
      const c = EDGE_PALETTE[this.edgeColor(id)];
      rgb.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    geometry.setColors(rgb);
  }

  private edgeColor(id: number): EdgeColor {
    const hovered = this.hover?.edges.has(id) ?? false;
    const edge = this.entities.edges.get(id);
    const plain = edge?.visible === false ? 'hidden' : edge && this.isLoose(edge) ? 'loose' : 'normal';
    return hovered && this.hover?.style === 'erase'
      ? 'erase'
      : this.selection?.edges.has(id)
        ? 'selected'
        : hovered
          ? 'hover'
          : plain;
  }

  /** The thick lines of profile edges, in this container's space (for tests). */
  get profileEdgeIds(): number[] {
    return [...this.edgeChunks.values()].flatMap((chunk) => chunk.profile?.edges ?? []);
  }

  /** The profile edges the thick lines draw now: all but the suppressed ones (for tests). */
  get drawnProfileEdgeIds(): number[] {
    return [...this.edgeChunks.values()].flatMap((chunk) => (chunk.profile?.lines.visible ? chunk.profile.drawn : []));
  }
}

/** Crease angle (between face normals) from which a two-face edge counts as a profile. */
const PROFILE_CREASE_COS = Math.cos((40 * Math.PI) / 180);

/**
 * The static profile rule: an edge with fewer than two faces (an open border or a loose line), or
 * between two faces that meet at a sharp crease.
 */
export function isProfile(edge: Edge): boolean {
  if (edge.faces.size !== 2) return true;
  const [a, b] = [...edge.faces];
  return Math.abs(a!.normal.dot(b!.normal)) < PROFILE_CREASE_COS;
}

function chunkOf(id: number): number {
  return Math.floor(id / CHUNK_SIZE);
}

/**
 * The entities whose ids fall in chunk `chunk`, by looking up its id range (at most
 * CHUNK_SIZE lookups) rather than scanning the whole container, so a local edit costs the
 * same at 100k faces as at 1k.
 */
function inChunk<T>(map: ReadonlyMap<number, T>, chunk: number): T[] {
  const out: T[] = [];
  const end = (chunk + 1) * CHUNK_SIZE;
  if (map.size < CHUNK_SIZE) {
    for (const [id, item] of map) if (chunkOf(id) === chunk) out.push(item);
    return out.sort((a, b) => idOf(a) - idOf(b));
  }
  for (let id = chunk * CHUNK_SIZE; id < end; id++) {
    const item = map.get(id);
    if (item !== undefined) out.push(item);
  }
  return out;
}

/** Every entity of a container, grouped by chunk in one pass, each group in id order. */
function byChunk<T extends { id: number }>(map: ReadonlyMap<number, T>): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const item of map.values()) {
    const chunk = chunkOf(item.id);
    let list = out.get(chunk);
    if (!list) out.set(chunk, (list = []));
    list.push(item);
  }
  for (const list of out.values()) {
    for (let i = 1; i < list.length; i++) {
      if (list[i - 1]!.id > list[i]!.id) {
        list.sort((a, b) => a.id - b.id);
        break;
      }
    }
  }
  return out;
}

function idOf(item: unknown): number {
  return (item as { id: number }).id;
}
