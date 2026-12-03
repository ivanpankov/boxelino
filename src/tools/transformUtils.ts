import { Matrix4, Vector3 } from 'three';
import type { EntitySet } from '../app/EntitySet';
import type { Entities } from '../core/Entities';
import type { Edge } from '../core/Edge';
import type { Face } from '../core/Face';
import type { Vertex } from '../core/Vertex';
import type { PickResult } from '../render/Picker';
import { autoFold } from '../core/ops/autoFold';
import { copyGeometry } from '../core/ops/copy';
import { copyNodeProps } from '../core/ops/group';
import { insertGeometry } from '../core/ops/insertGeometry';
import { containerBounds, verticesOf } from '../core/ops/query';
import { transformVertices } from '../core/ops/transform';
import { Entities as EntitiesClass } from '../core/Entities';
import { restore, snapshot } from '../core/serialize';
import type { SectionPlane } from '../core/Section';
import { nextSectionName, sectionRectangle } from '../core/ops/section';
import { copyRegion } from '../core/ops/region';
import { refitPlane } from '../core/ops/refitPlane';
import { type EditPreview, PREVIEW_FACE_LIMIT, type PreviewSpec } from '../render/EditPreview';
import type { SpaceRole } from '../render/theme';
import type { ToolContext } from './Tool';

export interface TransformSource {
  vertexIds: number[];
  edgeIds: number[];
  faceIds: number[];
  /** Groups and component instances of the edited container, moved as whole objects by changing their transform. */
  groupIds: number[];
  instanceIds: number[];
  /** Section planes of the edited container: moved along their normal, or turned. */
  sectionIds?: number[];
}

export function sourceFromPointer(
  selection: EntitySet,
  entities: Entities,
  pick: PickResult | null,
): TransformSource | null {
  const picked = !selection.size && pick?.kind === 'node' ? pick.node : undefined;
  const groupIds = selection.size ? [...selection.groups] : picked?.kind === 'group' ? [picked.id] : [];
  const instanceIds = selection.size ? [...selection.instances] : picked?.kind === 'instance' ? [picked.id] : [];
  const sectionIds = selection.size
    ? [...selection.sections]
    : pick?.kind === 'section' && pick.section
      ? [pick.section.id]
      : [];
  const edgeIds = selection.size ? [...selection.edges] : pick?.kind === 'edge' && pick.edge ? [pick.edge.id] : [];
  const faceIds = selection.size ? [...selection.faces] : pick?.kind === 'face' && pick.face ? [pick.face.id] : [];
  const vertexIds = selection.size
    ? [...verticesOf(resolveEdges(entities, edgeIds), resolveFaces(entities, faceIds))].map((vertex) => vertex.id)
    : pick?.kind === 'vertex' && pick.vertex
      ? [pick.vertex.id]
      : [...verticesOf(resolveEdges(entities, edgeIds), resolveFaces(entities, faceIds))].map((vertex) => vertex.id);
  return vertexIds.length || groupIds.length || instanceIds.length || sectionIds.length
    ? { vertexIds, edgeIds, faceIds, groupIds, instanceIds, sectionIds }
    : null;
}

export function resolveVertices(entities: Entities, source: TransformSource): Vertex[] {
  return source.vertexIds.flatMap((id) => {
    const vertex = entities.vertices.get(id);
    return vertex ? [vertex] : [];
  });
}

export function resolveEdges(entities: Entities, ids: Iterable<number>): Edge[] {
  return [...ids].flatMap((id) => {
    const edge = entities.edges.get(id);
    return edge ? [edge] : [];
  });
}

export function resolveFaces(entities: Entities, ids: Iterable<number>): Face[] {
  return [...ids].flatMap((id) => {
    const face = entities.faces.get(id);
    return face ? [face] : [];
  });
}

export function selectionSegments(
  entities: Entities,
  source: TransformSource,
  matrix = new Matrix4(),
): [Vector3, Vector3][] {
  const edges = new Set(resolveEdges(entities, source.edgeIds));
  for (const face of resolveFaces(entities, source.faceIds)) {
    for (const loop of face.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const edge = entities.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
        if (edge) edges.add(edge);
      }
    }
  }
  const segments = [...edges].map((edge): [Vector3, Vector3] => [
    edge.start.position.clone().applyMatrix4(matrix),
    edge.end.position.clone().applyMatrix4(matrix),
  ]);
  for (const node of resolveNodes(entities, source)) {
    const corners = boxCorners(node.entities).map((c) => c.applyMatrix4(node.transform).applyMatrix4(matrix));
    for (const [a, b] of BOX_EDGES) segments.push([corners[a]!, corners[b]!]);
  }
  for (const id of source.sectionIds ?? []) {
    const section = entities.sections.get(id);
    if (!section) continue;
    const moved = transformedSection(section, matrix, true);
    const corners = sectionRectangle(entities, moved);
    for (let i = 0; i < 4; i++) segments.push([corners[i]!, corners[(i + 1) % 4]!]);
  }
  return segments;
}

/**
 * Where a section plane goes under `matrix`. With `alongNormal` only the part of the move
 * along the plane's normal counts (a plane is moved along its normal).
 */
export function transformedSection(
  section: SectionPlane,
  matrix: Matrix4,
  alongNormal: boolean,
): Pick<SectionPlane, 'origin' | 'normal'> {
  const origin = new Vector3(...section.origin);
  const normal = new Vector3(...section.normal);
  const moved = origin.clone().applyMatrix4(matrix);
  if (alongNormal) {
    const offset = normal.dot(moved.clone().sub(origin));
    return { origin: origin.addScaledVector(normal, offset).toArray(), normal: normal.toArray() };
  }
  const turned = normal.clone().transformDirection(matrix);
  return { origin: moved.toArray(), normal: turned.toArray() };
}

/**
 * Moves (along their normals) or turns the selected section planes. With `copy`, the moved
 * planes are new, inactive planes with names of their own, hidden like the originals, which stay.
 */
export function transformSections(
  entities: Entities,
  source: TransformSource,
  matrix: Matrix4,
  alongNormal: boolean,
  copy: boolean,
): void {
  for (const id of source.sectionIds ?? []) {
    const section = entities.sections.get(id);
    if (!section) continue;
    const next = transformedSection(section, matrix, alongNormal);
    if (copy)
      entities.addSection(next.origin, next.normal, nextSectionName(entities), false, undefined, section.hidden);
    else entities.updateSection(id, next);
  }
}

export function selectionCenter(entities: Entities, source: TransformSource): Vector3 | null {
  const points = sourcePoints(entities, source);
  if (!points.length) return null;
  return points.reduce((center, p) => center.add(p), new Vector3()).divideScalar(points.length);
}

const BOX_EDGES = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
] as const;

/** The eight corners of a container's bounds, in its own space. */
function boxCorners(entities: Entities): Vector3[] {
  const box = containerBounds(entities);
  if (!box) return [];
  const { min, max } = box;
  return [
    new Vector3(min.x, min.y, min.z),
    new Vector3(max.x, min.y, min.z),
    new Vector3(max.x, max.y, min.z),
    new Vector3(min.x, max.y, min.z),
    new Vector3(min.x, min.y, max.z),
    new Vector3(max.x, min.y, max.z),
    new Vector3(max.x, max.y, max.z),
    new Vector3(min.x, max.y, max.z),
  ];
}

interface ResolvedNode {
  kind: 'group' | 'instance';
  id: number;
  entities: Entities;
  transform: Matrix4;
}

/** The selected groups and instances that still exist, with the container each one shows. */
export function resolveNodes(entities: Entities, source: TransformSource): ResolvedNode[] {
  const out: ResolvedNode[] = [];
  for (const id of source.groupIds) {
    const g = entities.groups.get(id);
    if (g) out.push({ kind: 'group', id, entities: g.entities, transform: g.transform });
  }
  for (const id of source.instanceIds) {
    const i = entities.instances.get(id);
    const d = i && entities.registry.definitions.get(i.definition);
    if (i && d) out.push({ kind: 'instance', id, entities: d.entities, transform: i.transform });
  }
  return out;
}

/** Vertex positions plus the corners of every selected group's and instance's bounds, in the edited container's space. */
export function sourcePoints(entities: Entities, source: TransformSource): Vector3[] {
  const points = resolveVertices(entities, source).map((v) => v.position.clone());
  for (const node of resolveNodes(entities, source)) {
    for (const corner of boxCorners(node.entities)) points.push(corner.applyMatrix4(node.transform));
  }
  return points;
}

/**
 * Applies `matrix` (in the edited container's space) to the selected groups and instances
 * by changing their transforms, or places transformed copies of them when `copy`. A copied
 * group is an independent group; a copied instance shares its definition.
 */
export function transformNodes(entities: Entities, source: TransformSource, matrix: Matrix4, copy: boolean): void {
  for (const node of resolveNodes(entities, source)) {
    const transform = matrix.clone().multiply(node.transform);
    if (!copy) {
      if (node.kind === 'group') entities.updateGroup(node.id, { transform });
      else entities.updateInstance(node.id, { transform });
    } else if (node.kind === 'group') {
      const original = entities.groups.get(node.id)!;
      const contents = new EntitiesClass(entities.registry);
      restore(contents, snapshot(original.entities));
      const added = entities.addGroup(transform, original.name, contents);
      copyNodeProps(added, original);
    } else {
      const original = entities.instances.get(node.id)!;
      const added = entities.addInstance(original.definition, transform, original.name);
      copyNodeProps(added, original);
    }
  }
}

/**
 * How a transform treats the selected section planes: Move slides them along their normals,
 * Rotate turns them, Scale leaves them where they are.
 */
export type SectionMode = 'alongNormal' | 'turn' | 'keep';

export interface TransformOptions {
  /** Place transformed copies and keep the originals, instead of moving the originals. */
  copy: boolean;
  sections: SectionMode;
}

/**
 * Commits a Move, Rotate or Scale of `source`: once per matrix (an array of copies passes one
 * matrix per copy). Without `copy` the vertices move and the geometry auto-folds; with it a
 * transformed copy of the edges and faces is inserted. Groups, instances and section planes
 * follow. The Move, Rotate and Scale tools and the agent tools all commit through this.
 */
export function applyTransform(
  entities: Entities,
  source: TransformSource,
  matrices: readonly Matrix4[],
  { copy, sections }: TransformOptions,
): void {
  for (const matrix of matrices) {
    if (copy) {
      insertGeometry(
        entities,
        copyGeometry(
          entities,
          resolveEdges(entities, source.edgeIds),
          resolveFaces(entities, source.faceIds),
          matrix,
          resolveVertices(entities, source),
        ),
      );
    } else {
      autoFold(entities, transformVertices(entities, resolveVertices(entities, source), matrix));
    }
    transformNodes(entities, source, matrix, copy);
    if (sections !== 'keep') transformSections(entities, source, matrix, sections === 'alongNormal', copy);
  }
}

/** Turns by `angle` radians about the line through `center` along `axis` (a unit vector). */
export function rotationMatrix(center: Vector3, axis: Vector3, angle: number): Matrix4 {
  return new Matrix4()
    .makeTranslation(center.x, center.y, center.z)
    .multiply(new Matrix4().makeRotationAxis(axis, angle))
    .multiply(new Matrix4().makeTranslation(-center.x, -center.y, -center.z));
}

/** Scales by `factors` along X, Y and Z, keeping `anchor` in place. */
export function scaleMatrix(anchor: Vector3, factors: Vector3): Matrix4 {
  return new Matrix4()
    .makeTranslation(anchor.x, anchor.y, anchor.z)
    .multiply(new Matrix4().makeScale(factors.x, factors.y, factors.z))
    .multiply(new Matrix4().makeTranslation(-anchor.x, -anchor.y, -anchor.z));
}

/**
 * A live preview of a Move, Rotate or Scale (transforms preview the real geometry), built once per
 * operation. The `rigid` part holds what moves whole and is placed by the matrix, so a frame costs
 * one matrix. The `stretch` part holds the faces and edges with some, not all, of their vertices
 * moving: each frame those vertices are set and the part is rebuilt.
 */
export interface TransformPreview {
  readonly spec: PreviewSpec;
  /** Faces and edges with every vertex moving (in copy mode: the selected faces and edges). */
  readonly rigid: Entities | null;
  /** Faces and edges with some of their vertices moving, as last drawn (stretched, twisted faces folded). */
  readonly stretch: Entities | null;
  /** Shows the transform by `matrix` in the preview showing `spec`. */
  update(preview: EditPreview, matrix: Matrix4): void;
}

/**
 * The live preview of transforming `source`, or null when it would redraw more than `limit` faces
 * (the tool then draws its outline). Groups and instances do not count: they move by a matrix. With
 * `copy`, nothing is hidden: the selected faces and edges, as the commit copies them, and a second
 * drawn copy of each group and instance follow the matrix.
 */
export function transformPreview(
  entities: Entities,
  source: TransformSource,
  copy: boolean,
  limit = PREVIEW_FACE_LIMIT,
): TransformPreview | null {
  const nodes = resolveNodes(entities, source).map((node) => ({ id: node.id, matrix: new Matrix4(), copy }));
  let rigid: Entities | null = null;
  let stretch: Entities | null = null;
  if (copy) {
    const faces = resolveFaces(entities, source.faceIds);
    const edges = resolveEdges(entities, source.edgeIds);
    if (faces.length > limit) return null;
    if (faces.length || edges.length) rigid = copyRegion(entities, faces, edges);
  } else {
    const moving = new Set(resolveVertices(entities, source));
    const rigidFaces = new Set<Face>();
    const stretchFaces = new Set<Face>();
    const rigidEdges = new Set<Edge>();
    const stretchEdges = new Set<Edge>();
    for (const vertex of moving) {
      for (const edge of vertex.edges) {
        const other = edge.start === vertex ? edge.end : edge.start;
        (moving.has(other) ? rigidEdges : stretchEdges).add(edge);
        for (const face of edge.faces) {
          if (rigidFaces.has(face) || stretchFaces.has(face)) continue;
          const whole = [...face.vertexSet()].every((v) => moving.has(v));
          (whole ? rigidFaces : stretchFaces).add(face);
        }
      }
      if (rigidFaces.size + stretchFaces.size > limit) return null;
    }
    if (rigidFaces.size || rigidEdges.size) rigid = copyRegion(entities, rigidFaces, rigidEdges);
    if (stretchFaces.size || stretchEdges.size) stretch = copyRegion(entities, stretchFaces, stretchEdges);
  }

  const parts = [rigid, stretch].filter((part): part is Entities => part !== null);
  // Copy mode hides nothing. Otherwise every face and edge a part draws is hidden in the model,
  // including the unmoved edges of stretched faces, which the stretch part draws in place.
  const hiddenFaces = copy ? [] : parts.flatMap((part) => [...part.faces.keys()]);
  const hiddenEdges = copy ? [] : parts.flatMap((part) => [...part.edges.keys()]);
  const base = stretch;
  const moving = new Set(source.vertexIds);
  let drawn = stretch;
  const rigidIndex = rigid ? 0 : -1;
  const stretchIndex = stretch ? parts.length - 1 : -1;
  return {
    spec: { hiddenFaces, hiddenEdges, parts: parts.map((entities) => ({ entities })), nodes },
    rigid,
    get stretch() {
      return drawn;
    },
    update(preview, matrix) {
      if (rigid) preview.placePart(rigidIndex, matrix);
      if (base) {
        // As the commit leaves them (no merges): moved vertices, refitted planes, and twisted faces
        // folded into triangles. Folding replaces faces, so each frame starts from a fresh copy.
        const part = copyRegion(base, base.faces.values(), base.edges.values());
        for (const vertex of part.vertices.values())
          if (moving.has(vertex.id)) part.moveVertex(vertex, vertex.position.clone().applyMatrix4(matrix));
        for (const face of part.faces.values()) refitPlane(part, face);
        autoFold(part, [...part.faces.values()]);
        drawn = part;
        preview.rebuildPart(stretchIndex, part);
      }
      for (let i = 0; i < nodes.length; i++) preview.placeNode(i, matrix);
    },
  };
}

/** The outline of only the section planes in `source`: a live preview does not draw them. */
function sectionSegments(entities: Entities, source: TransformSource, matrix: Matrix4): [Vector3, Vector3][] {
  if (!source.sectionIds?.length) return [];
  const sections = { vertexIds: [], edgeIds: [], faceIds: [], groupIds: [], instanceIds: [] };
  return selectionSegments(entities, { ...sections, sectionIds: source.sectionIds }, matrix);
}

/**
 * What Move, Rotate and Scale draw while previewing: a live preview of the real geometry, built
 * when the operation first previews (again when copy mode changes or a model change made it stale),
 * or the outline above the size limit.
 */
export class LiveTransform {
  private built: TransformPreview | null | undefined;
  private copy = false;

  /** `limit`: faces above which the outline is drawn instead (a parameter for tests). */
  constructor(private readonly limit = PREVIEW_FACE_LIMIT) {}

  /** Shows `source` transformed by `matrix`. `sections`: whether section planes are outlined where they go. */
  show(
    ctx: ToolContext,
    source: TransformSource,
    matrix: Matrix4,
    { copy = false, role, sections = true }: { copy?: boolean; role?: SpaceRole; sections?: boolean } = {},
  ): void {
    const entities = ctx.model.activeEntities;
    if (this.built === undefined || copy !== this.copy || ctx.preview.stale) {
      this.copy = copy;
      this.built = transformPreview(entities, source, copy, this.limit);
      if (this.built) ctx.preview.show(this.built.spec);
      else ctx.preview.clear();
    }
    if (this.built) {
      this.built.update(ctx.preview, matrix);
      ctx.overlay.setSegments(sections ? sectionSegments(entities, source, matrix) : [], role);
    } else {
      const outline = selectionSegments(entities, sections ? source : { ...source, sectionIds: [] }, matrix);
      ctx.overlay.setSegments(outline, role);
    }
  }

  /** Whether the last `show` drew a live preview (false: the outline). */
  get live(): boolean {
    return !!this.built;
  }

  /** Ends the preview: the display shows the model again. */
  clear(ctx: ToolContext | null): void {
    this.built = undefined;
    ctx?.preview.clear();
  }
}
