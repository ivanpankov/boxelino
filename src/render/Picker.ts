import {
  Box3,
  Matrix3,
  Matrix4,
  Plane,
  Raycaster,
  Vector2,
  Vector3,
  type Intersection,
  type Mesh,
  type Ray,
} from 'three';
import type { Edge } from '../core/Edge';
import { Edge as EdgeClass } from '../core/Edge';
import type { ChangeSet, Entities } from '../core/Entities';
import type { Face } from '../core/Face';
import type { Guide } from '../core/Guide';
import { isNodeHidden, isNodePickable } from '../core/Group';
import { loopHasEdge } from '../core/geometry';
import type { Model } from '../core/Model';
import { boundsOf, containerBounds } from '../core/ops/query';
import { clipPlanesAlong, clipSegment, clippedBy } from '../core/ops/section';
import { type SectionPlane, clippingPlaneOf } from '../core/Section';
import { Vertex as VertexClass, type Vertex } from '../core/Vertex';
import type { CameraController } from './CameraController';
import { INTERSECT_TOL } from './inferenceMath';
import { GUIDE_REACH, type ModelRenderer } from './ModelRenderer';

export interface PickFilter {
  vertices: boolean;
  edges: boolean;
  faces: boolean;
  /** Construction guides; picked only when nothing else is under the cursor. */
  guides?: boolean;
  /** Groups and component instances of the edited container, picked as whole objects. */
  nodes?: boolean;
  /** With `nodes`: only their faces count, so a node pick always has a `surfaceNormal`. */
  nodeFacesOnly?: boolean;
  /** Section planes of the edited container, picked by their border. */
  sections?: boolean;
}

export type PickKind = 'vertex' | 'edge' | 'face' | 'guide' | 'node' | 'section' | 'none';

/** A group or component instance in the edited container. */
export interface NodeRef {
  kind: 'group' | 'instance';
  id: number;
}

export interface FaceHit {
  face: Face;
  point: Vector3;
  /** Distance along the pick ray. */
  distance: number;
}

export interface PickResult {
  kind: PickKind;
  /** World point of the pick: the vertex, the closest point on the edge, or the face hit. */
  point: Vector3 | null;
  vertex?: Vertex;
  edge?: Edge;
  face?: Face;
  guide?: Guide;
  /** Set when `kind` is `'node'`: the group or instance hit, at any depth inside it. */
  node?: NodeRef;
  /** Set when `kind` is `'node'` and a face of it was hit: that face's unit normal, in the edited container's space. */
  surfaceNormal?: Vector3;
  /** Set when `kind` is `'section'`. */
  section?: SectionPlane;
  /** The nearest face under the cursor, whatever `kind` is. */
  faceHit: FaceHit | null;
}

/**
 * The nearest visible face under a screen position, wherever it is: loose or at any depth in any
 * container. Its geometry is in the edited container's space.
 */
export interface Surface {
  /** Where the pointer ray meets the face's plane. */
  point: Vector3;
  /** The face's unit normal. */
  normal: Vector3;
  /** The face's outline, then its holes. */
  loops: Vector3[][];
  /** Distance along the pick ray. */
  distance: number;
  owner: SurfaceOwner;
}

/**
 * Whose face a surface is: a loose face of the edited container; one at any depth in a group or
 * instance that is a direct child of it, with whether that child can be picked (it is not locked);
 * or one outside the edited container.
 */
export type SurfaceOwner = { kind: 'own' } | { kind: 'node'; node: NodeRef; pickable: boolean } | { kind: 'outside' };

/** Leaves out a nested container when `walk` reaches it: `child` is group or instance `ref` of `parent`. */
type Skip = (parent: Entities, ref: NodeRef, child: Entities, matrix: Matrix4) => boolean;

interface TopNode {
  ref: NodeRef;
  entities: Entities;
  matrix: Matrix4;
}

interface NodeHit {
  node: NodeRef;
  point: Vector3;
  /** The hit face's normal, for `via: 'face'`. */
  normal?: Vector3;
  distance: number;
  via: 'face' | 'edge';
}

interface Screen {
  x: number;
  y: number;
}

/** How many of the closest candidates are tested for being hidden behind a face. */
const MAX_OCCLUSION_TESTS = 4;
const EDGE_NEAR_CLIP = 1;
/** Screen-space grid cell size (CSS px), for the edge/vertex candidate search. Bigger
 * than any realistic pick radius, so a query only ever needs the 3×3 neighbourhood. */
const GRID_CELL_PX = 48;

interface Cell {
  vertices: Vertex[];
  edges: Edge[];
}

/**
 * Finds what is under a screen position. Faces are ray-cast; edges and vertices are matched in screen
 * space within a pixel radius that depends on the pointer type. Priority: vertex > edge > face.
 */
export class Picker {
  private readonly raycaster = new Raycaster();
  private readonly occlusionRaycaster = new Raycaster();
  private readonly nodeRaycaster = new Raycaster();
  private grid: Map<string, Cell> | null = null;
  private gridKey = '';
  private gridRevision = -1;
  private readonly vertexCells = new Map<number, string[]>();
  private readonly edgeCells = new Map<number, string[]>();
  private readonly edgeVertices = new Map<number, [number, number]>();

  constructor(
    private readonly model: Model,
    private readonly renderer: ModelRenderer,
    private readonly camera: CameraController,
  ) {
    this.model.onChange((changes) => this.updateGrid(changes));
  }

  /** The container being edited. Everything the picker returns is in its space. */
  private get entities(): Entities {
    return this.model.activeEntities;
  }

  /**
   * The active section planes that cut the edited container, in its space: what they hide is neither
   * picked nor hides anything behind it.
   */
  clipPlanes(): Plane[] {
    const planes = clipPlanesAlong(this.model, this.model.activeContext);
    return this.model.activeContext.length ? planes.map((p) => p.applyMatrix4(this.model.space.inverse)) : planes;
  }

  /** The ray through a screen position (CSS px in the viewport), in the edited container's space. */
  ray(x: number, y: number): Ray {
    const { width, height } = this.camera.viewportSize;
    const cam = this.camera.camera;
    cam.updateMatrixWorld();
    this.raycaster.setFromCamera(new Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), cam);
    const ray = this.raycaster.ray.clone();
    return this.model.activeContext.length ? ray.applyMatrix4(this.model.space.inverse) : ray;
  }

  /**
   * The point under a screen position on the nearest visible face anywhere in the model, inside
   * groups and components too, whatever is being edited: what orbit and pan hold on to. Unlike
   * everything else here, it is in world space.
   */
  surfacePoint(x: number, y: number): Vector3 | null {
    const ray = this.ray(x, y);
    if (this.model.activeContext.length) ray.applyMatrix4(this.model.space.matrix);
    let best: { point: Vector3; distance: number } | null = null;
    for (const c of this.walk(this.model.root, new Matrix4())) {
      this.nodeRaycaster.ray.copy(ray).applyMatrix4(c.matrix.clone().invert());
      this.nodeRaycaster.near = 0;
      this.nodeRaycaster.far = Infinity;
      for (const hit of this.nodeRaycaster.intersectObjects(this.renderer.faceMeshesOf(c.entities), false)) {
        const point = hit.point.clone().applyMatrix4(c.matrix);
        if (clippedBy(c.planes, point)) continue;
        const distance = point.distanceTo(ray.origin);
        if (!best || distance < best.distance) best = { point, distance };
        break;
      }
    }
    return best?.point ?? null;
  }

  /**
   * The nearest face drawn at a screen position: one of the edited container (then `face` names
   * it) or one inside any other container. Null over nothing, and where the live preview is in
   * front. In the edited container's space, for snapping.
   */
  visibleSurface(x: number, y: number): { point: Vector3; distance: number; face?: Face } | null {
    const ray = this.ray(x, y);
    const own = this.nearestFace(ray, this.clipPlanes());
    let best: { point: Vector3; distance: number; face?: Face } | null = own;
    const active = this.entities;
    for (const c of this.walk(this.model.root, this.model.space.inverse.clone())) {
      if (c.entities === active) continue;
      this.nodeRaycaster.ray.copy(ray).applyMatrix4(c.matrix.clone().invert());
      this.nodeRaycaster.near = 0;
      this.nodeRaycaster.far = Infinity;
      for (const hit of this.nodeRaycaster.intersectObjects(this.renderer.faceMeshesOf(c.entities), false)) {
        const point = hit.point.clone().applyMatrix4(c.matrix);
        if (clippedBy(c.planes, point)) continue;
        const distance = point.distanceTo(ray.origin);
        if (!best || distance < best.distance) best = { point, distance };
        break;
      }
    }
    if (!best) return null;
    this.raycaster.ray.copy(ray);
    const preview = this.raycaster.intersectObjects(this.renderer.previewOccluders, false)[0];
    return preview && preview.distance < best.distance ? null : best;
  }

  /**
   * The nearest visible face under a screen position, with its normal, outline and owner. Locked
   * groups and instances count: a face of one is not passed through to what is behind it. Hidden ones
   * and what section planes cut away do not. `exclude` names groups and instances of the edited
   * container to see through, wherever it is shown, so also in another instance of an edited
   * component.
   */
  surfaceAt(x: number, y: number, exclude: readonly NodeRef[] = []): Surface | null {
    const ray = this.ray(x, y);
    const planes = this.clipPlanes();
    const active = this.entities;
    const excluded = (ref: NodeRef) => exclude.some((e) => e.kind === ref.kind && e.id === ref.id);

    let best: { face: Face; matrix: Matrix4; distance: number; owner: SurfaceOwner } | null = null;
    const own = this.nearestFace(ray, planes);
    if (own) best = { face: own.face, matrix: new Matrix4(), distance: own.distance, owner: { kind: 'own' } };

    const visit = (c: { entities: Entities; matrix: Matrix4; planes: readonly Plane[] }, owner: SurfaceOwner) => {
      const meshes = this.renderer.faceMeshesOf(c.entities);
      this.nodeRaycaster.ray.copy(ray).applyMatrix4(c.matrix.clone().invert());
      this.nodeRaycaster.near = 0;
      this.nodeRaycaster.far = Infinity;
      for (const hit of this.nodeRaycaster.intersectObjects(meshes, false)) {
        const point = hit.point.clone().applyMatrix4(c.matrix);
        if (clippedBy(c.planes, point) || hit.faceIndex == null) continue;
        const distance = point.distanceTo(ray.origin);
        if (best && distance >= best.distance) break; // hits come nearest first
        const id = this.renderer.faceIdOfTriangleIn(c.entities, hit.faceIndex, meshes.indexOf(hit.object as Mesh));
        const face = id === undefined ? undefined : c.entities.faces.get(id);
        if (!face) continue;
        best = { face, matrix: c.matrix, distance, owner };
        break;
      }
    };

    for (const top of this.topNodes(true)) {
      if (excluded(top.ref)) continue;
      const rect = this.nodeScreenRect(top);
      if (!rect || x < rect.x0 || x > rect.x1 || y < rect.y0 || y > rect.y1) continue;
      const collection = top.ref.kind === 'group' ? this.entities.groups : this.entities.instances;
      const pickable = isNodePickable(this.model.registry, collection.get(top.ref.id)!);
      const owner: SurfaceOwner = { kind: 'node', node: top.ref, pickable };
      for (const c of this.walk(top.entities, top.matrix, 0, planes)) visit(c, owner);
    }

    if (this.model.activeContext.length) {
      // The edited container where it is edited is the identity here: it was looked at above.
      const skip: Skip = (parent, ref, child, matrix) =>
        (parent === active && excluded(ref)) || (child === active && isIdentity(matrix));
      for (const c of this.walk(this.model.root, this.model.space.inverse.clone(), 0, [], skip))
        visit(c, { kind: 'outside' });
    }

    return best && surfaceOf(best, ray);
  }

  /** Whether a face anywhere in the model, or the live preview, lies in front of `point`. */
  hiddenBySurface(point: Vector3): boolean {
    return this.occluded(point, this.clipPlanes());
  }

  /** The camera position, in the edited container's space. */
  localEye(): Vector3 {
    const eye = this.camera.position();
    return this.model.activeContext.length ? eye.applyMatrix4(this.model.space.inverse) : eye;
  }

  /** The viewing direction, in the edited container's space. */
  localForward(): Vector3 {
    const { forward } = this.camera.basis();
    return this.model.activeContext.length ? forward.clone().transformDirection(this.model.space.inverse) : forward;
  }

  /** A point of the edited container in world space. */
  private toWorld(p: Vector3): Vector3 {
    return this.model.activeContext.length ? p.clone().applyMatrix4(this.model.space.matrix) : p;
  }

  pick(x: number, y: number, radius: number, filter: PickFilter): PickResult {
    const ray = this.ray(x, y);
    const planes = this.clipPlanes();
    const faceHit = this.nearestFace(ray, planes);
    const result: PickResult = { kind: 'none', point: null, faceHit };

    if (filter.vertices) {
      const hit = this.pickVertex(x, y, radius, planes);
      if (hit) return { ...result, kind: 'vertex', vertex: hit, point: hit.position.clone() };
    }
    if (filter.edges) {
      const hit = this.pickEdge(x, y, radius, ray, planes);
      if (hit) return { ...result, kind: 'edge', edge: hit.edge, point: hit.point };
    }
    if (filter.sections && this.renderer.showSectionPlanes) {
      const hit = this.pickSection(x, y, radius, ray);
      if (hit) return { ...result, kind: 'section', section: hit.section, point: hit.point };
    }
    let nodeHit: NodeHit | null = null;
    if (filter.nodes) {
      nodeHit = this.pickNode(x, y, radius, ray, planes, !filter.nodeFacesOnly);
      if (nodeHit?.via === 'edge') return { ...result, kind: 'node', node: nodeHit.node, point: nodeHit.point };
    }
    if (nodeHit && (!faceHit || !filter.faces || nodeHit.distance < faceHit.distance)) {
      return { ...result, kind: 'node', node: nodeHit.node, point: nodeHit.point, surfaceNormal: nodeHit.normal };
    }
    if (filter.faces && faceHit) {
      return { ...result, kind: 'face', face: faceHit.face, point: faceHit.point.clone() };
    }
    if (filter.guides && this.renderer.showGuides) {
      const guide = this.pickGuide(x, y, radius);
      if (guide) return { ...result, kind: 'guide', guide };
    }
    return result;
  }

  private pickGuide(x: number, y: number, radius: number): Guide | null {
    let best: { guide: Guide; d: number } | null = null;
    for (const guide of this.entities.guides.values()) {
      let d = Infinity;
      if (guide.kind === 'point') {
        const s = this.project(guide.position);
        if (s) d = Math.hypot(s.x - x, s.y - y);
      } else {
        const a = guide.origin.clone().addScaledVector(guide.dir, -GUIDE_REACH);
        const b = guide.origin.clone().addScaledVector(guide.dir, GUIDE_REACH);
        const seg = this.segmentToScreen(a, b);
        if (seg) d = distanceToSegment(x, y, seg[0], seg[1]);
      }
      if (d <= radius && (!best || d < best.d)) best = { guide, d };
    }
    return (best as { guide: Guide } | null)?.guide ?? null;
  }

  /** The shown section plane whose drawn border is nearest the pointer, within `radius` pixels. */
  private pickSection(
    x: number,
    y: number,
    radius: number,
    ray: Ray,
  ): { section: SectionPlane; point: Vector3 } | null {
    let best: { section: SectionPlane; point: Vector3; d: number } | null = null;
    for (const section of this.entities.sections.values()) {
      if (section.hidden) continue; // not drawn, so not picked
      const corners = this.renderer.sectionOutline(section.id);
      for (let i = 0; i < corners.length; i++) {
        const a = corners[i]!;
        const b = corners[(i + 1) % corners.length]!;
        const seg = this.segmentToScreen(a, b);
        if (!seg) continue;
        const d = distanceToSegment(x, y, seg[0], seg[1]);
        if (d <= radius && (!best || d < best.d)) best = { section, point: closestOnSegmentToRay(ray, a, b), d };
      }
    }
    return best && { section: best.section, point: best.point };
  }

  // ------------------------------------------------------------------ faces

  private nearestFace(ray: Ray, planes: readonly Plane[]): FaceHit | null {
    const meshes = this.renderer.faceMeshes;
    if (!meshes.length) return null;
    this.raycaster.ray.copy(ray);
    this.raycaster.near = 0;
    this.raycaster.far = Infinity;
    const hit = this.raycaster
      .intersectObjects(meshes, false)
      .find((h) => !clippedBy(planes, h.point) && !this.previewHides(h, meshes));
    if (!hit || hit.faceIndex == null) return null;
    const id = this.renderer.faceIdOfTriangle(hit.faceIndex, meshes.indexOf(hit.object as Mesh));
    const face = id === undefined ? undefined : this.entities.faces.get(id);
    return face ? { face, point: hit.point.clone(), distance: hit.distance } : null;
  }

  /** Whether a ray hit on the edited container's faces is on a face the live preview hides (it draws it elsewhere). */
  private previewHides(hit: Intersection, meshes: Mesh[]): boolean {
    const hidden = this.renderer.previewHidden.faces;
    if (!hidden.size || hit.faceIndex == null) return false;
    const id = this.renderer.faceIdOfTriangle(hit.faceIndex, meshes.indexOf(hit.object as Mesh));
    return id !== undefined && hidden.has(id);
  }

  /**
   * True when a face that is not cut away lies between the camera and `point` (in the edited
   * container's space): a face of the edited container (not one the live preview hides), a face
   * of the preview, which shows where they are now, or a face of any other visible container.
   */
  private occluded(point: Vector3, planes: readonly Plane[]): boolean {
    const faces = this.renderer.faceMeshes;
    const preview = this.renderer.previewOccluders;
    const forward = this.localForward();
    const r = this.occlusionRaycaster;
    let far: number;
    if (this.camera.mode === 'perspective') {
      const eye = this.localEye();
      const dist = eye.distanceTo(point);
      r.ray.origin.copy(eye);
      r.ray.direction.copy(point).sub(eye).normalize();
      far = dist - Math.max(dist * 2e-4, 0.5);
    } else {
      const back = 1e6;
      r.ray.origin.copy(point).addScaledVector(forward, -back);
      r.ray.direction.copy(forward);
      far = back - 0.5;
    }
    r.near = 0;
    r.far = far;
    if (
      r.intersectObjects(faces, false).some((h) => !clippedBy(planes, h.point) && !this.previewHides(h, faces)) ||
      r.intersectObjects(preview, false).some((h) => !clippedBy(planes, h.point))
    )
      return true;
    return this.occludedByOthers(r.ray.origin, r.ray.direction, far);
  }

  /**
   * Whether a face of a visible container other than the edited one crosses the ray from `origin`
   * along `direction` (unit, edited container's space) closer than `far`.
   */
  private occludedByOthers(origin: Vector3, direction: Vector3, far: number): boolean {
    const root = this.model.root;
    if (!this.model.activeContext.length && !root.groups.size && !root.instances.size) return false;
    const active = this.entities;
    const r = this.nodeRaycaster;
    for (const c of this.walk(root, this.model.space.inverse.clone())) {
      if (c.entities === active) continue;
      const meshes = this.renderer.faceMeshesOf(c.entities);
      if (!meshes.length) continue;
      r.ray.origin.copy(origin);
      r.ray.direction.copy(direction);
      r.ray.applyMatrix4(c.matrix.clone().invert());
      r.near = 0;
      r.far = Infinity;
      for (const hit of r.intersectObjects(meshes, false)) {
        const p = hit.point.clone().applyMatrix4(c.matrix);
        const distance = p.distanceTo(origin);
        if (distance >= far) break; // hits come nearest first
        if (!clippedBy(c.planes, p)) return true;
      }
    }
    return false;
  }

  // -------------------------------------------------- screen-space matching

  /** Screen position (CSS px) of a world point, or null when it is behind the camera. */
  project(point: Vector3): Screen | null {
    return this.projectWorld(this.toWorld(point));
  }

  private projectWorld(p: Vector3): Screen | null {
    if (this.camera.mode === 'perspective') {
      const { forward } = this.camera.basis();
      if (p.clone().sub(this.camera.position()).dot(forward) < EDGE_NEAR_CLIP) return null;
    }
    const { width, height } = this.camera.viewportSize;
    const ndc = p.clone().project(this.camera.camera);
    return { x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height };
  }

  /** Projects a segment, clipping the part behind the camera. Null if nothing is in front. */
  private segmentToScreen(a: Vector3, b: Vector3): [Screen, Screen] | null {
    let p = a;
    let q = b;
    if (this.camera.mode === 'perspective') {
      const forward = this.localForward();
      const eye = this.localEye();
      const da = p.clone().sub(eye).dot(forward) - EDGE_NEAR_CLIP;
      const db = q.clone().sub(eye).dot(forward) - EDGE_NEAR_CLIP;
      if (da < 0 && db < 0) return null;
      if (da < 0) p = p.clone().lerp(q, da / (da - db));
      else if (db < 0) q = q.clone().lerp(p, db / (db - da));
    }
    const sa = this.project(p);
    const sb = this.project(q);
    return sa && sb ? [sa, sb] : null;
  }

  /**
   * The corner at `point`, if hovering it would pick or snap to it: a vertex of the edited
   * container, or one with an id of -1 for geometry that cannot be picked (see `foreignSnap`).
   */
  vertexAt(point: Vector3): Vertex | null {
    const s = this.project(point);
    if (!s) return null;
    // A pixel of slack: only the 3D distance decides which vertex is meant.
    const here = (v: Vertex) => v.position.distanceTo(point) <= INTERSECT_TOL;
    const own = this.pickVertex(s.x, s.y, 1, this.clipPlanes(), here);
    if (own) return own;
    const foreign = this.foreignSnap(s.x, s.y, 1)?.vertex;
    return foreign && here(foreign) ? foreign : null;
  }

  private pickVertex(
    x: number,
    y: number,
    radius: number,
    planes: readonly Plane[],
    accept: (v: Vertex) => boolean = () => true,
  ): Vertex | null {
    const candidates: { v: Vertex; d: number }[] = [];
    const hidden = this.renderer.previewHidden.edges;
    for (const v of this.candidatesNear(x, y, radius).vertices) {
      if (!accept(v) || clippedBy(planes, v.position)) continue;
      // A vertex whose edges the live preview all hides is drawn elsewhere (or nowhere) now.
      if (hidden.size && v.edges.size && [...v.edges].every((e) => hidden.has(e.id))) continue;
      const s = this.project(v.position);
      if (!s) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d <= radius) candidates.push({ v, d });
    }
    candidates.sort((a, b) => a.d - b.d);
    for (const c of candidates.slice(0, MAX_OCCLUSION_TESTS)) {
      if (!this.occluded(c.v.position, planes)) return c.v;
    }
    return null;
  }

  private pickEdge(
    x: number,
    y: number,
    radius: number,
    ray: Ray,
    planes: readonly Plane[],
  ): { edge: Edge; point: Vector3 } | null {
    const candidates: { edge: Edge; d: number; a: Vector3; b: Vector3 }[] = [];
    const hidden = this.renderer.previewHidden.edges;
    for (const edge of this.candidatesNear(x, y, radius).edges) {
      if (hidden.has(edge.id)) continue; // the live preview draws it elsewhere
      // Only the part of the edge that a section plane leaves can be picked.
      const shown: [Vector3, Vector3] | null = planes.length
        ? clipSegment([edge.start.position, edge.end.position], planes)
        : [edge.start.position, edge.end.position];
      if (!shown) continue;
      const seg = this.segmentToScreen(shown[0], shown[1]);
      if (!seg) continue;
      const d = distanceToSegment(x, y, seg[0], seg[1]);
      if (d <= radius) candidates.push({ edge, d, a: shown[0], b: shown[1] });
    }
    candidates.sort((a, b) => a.d - b.d);
    for (const c of candidates.slice(0, MAX_OCCLUSION_TESTS)) {
      const point = closestOnSegmentToRay(ray, c.a, c.b);
      if (!this.occluded(point, planes)) return { edge: c.edge, point };
    }
    return null;
  }

  // ------------------------------------------------- groups and instances

  /**
   * The groups and instances of the edited container that can be picked: visible, not moved away
   * by the live preview, and not locked unless `includeLocked`.
   */
  private topNodes(includeLocked = false): TopNode[] {
    const registry = this.model.registry;
    const out: TopNode[] = [];
    const moved = this.renderer.previewMovedNodes(this.entities);
    const skip = (item: { id: number; hidden: boolean; locked: boolean; tag?: number }) =>
      moved.has(item.id) || (includeLocked ? isNodeHidden(registry, item) : !isNodePickable(registry, item));
    for (const group of this.entities.groups.values()) {
      if (skip(group)) continue;
      out.push({ ref: { kind: 'group', id: group.id }, entities: group.entities, matrix: group.transform });
    }
    for (const instance of this.entities.instances.values()) {
      const definition = registry.definitions.get(instance.definition);
      if (!definition || skip(instance)) continue;
      out.push({
        ref: { kind: 'instance', id: instance.id },
        entities: definition.entities,
        matrix: instance.transform,
      });
    }
    return out;
  }

  /**
   * A container and every visible container nested in it, each with the matrix to the starting
   * space and the section planes that cut it there (`planes` plus each active plane on the way).
   * Groups and instances the live preview has moved away are left out, with all they hold, as
   * are those `skip` names.
   */
  private *walk(
    entities: Entities,
    matrix: Matrix4,
    depth = 0,
    planes: readonly Plane[] = [],
    skip?: Skip,
  ): Generator<{ entities: Entities; matrix: Matrix4; planes: readonly Plane[] }> {
    const own = entities.activeSection;
    const here = own ? [...planes, clippingPlaneOf(own).applyMatrix4(matrix)] : planes;
    yield { entities, matrix, planes: here };
    if (depth >= 32) return;
    const registry = this.model.registry;
    const moved = this.renderer.previewMovedNodes(entities);
    const hidden = (item: { id: number; hidden: boolean; tag?: number }) =>
      moved.has(item.id) || isNodeHidden(registry, item);
    for (const group of entities.groups.values()) {
      if (hidden(group)) continue;
      const placed = matrix.clone().multiply(group.transform);
      if (!skip?.(entities, { kind: 'group', id: group.id }, group.entities, placed))
        yield* this.walk(group.entities, placed, depth + 1, here, skip);
    }
    for (const instance of entities.instances.values()) {
      const definition = registry.definitions.get(instance.definition);
      if (!definition || hidden(instance)) continue;
      const placed = matrix.clone().multiply(instance.transform);
      if (!skip?.(entities, { kind: 'instance', id: instance.id }, definition.entities, placed))
        yield* this.walk(definition.entities, placed, depth + 1, here, skip);
    }
  }

  private boundsCache = new WeakMap<Entities, { key: string; box: Box3 | null }>();

  /** Bounds of a container and everything in it, cached until something inside changes. */
  private boundsOfNode(entities: Entities): Box3 | null {
    let key = '';
    for (const c of this.walk(entities, new Matrix4())) key += `${c.entities.revision},`;
    const cached = this.boundsCache.get(entities);
    if (cached?.key === key) return cached.box;
    const box = containerBounds(entities);
    this.boundsCache.set(entities, { key, box });
    return box;
  }

  /** The screen rectangle a node's bounds cover, or null when it is out of view. */
  private nodeScreenRect(node: TopNode): Rect | null {
    const box = this.boundsOfNode(node.entities);
    if (!box) return null;
    let rect: Rect | null = null;
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          const s = this.project(new Vector3(x, y, z).applyMatrix4(node.matrix));
          if (!s) return { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity }; // partly behind the camera: do not cull
          rect = rect
            ? {
                x0: Math.min(rect.x0, s.x),
                y0: Math.min(rect.y0, s.y),
                x1: Math.max(rect.x1, s.x),
                y1: Math.max(rect.y1, s.y),
              }
            : { x0: s.x, y0: s.y, x1: s.x, y1: s.y };
        }
      }
    }
    return rect;
  }

  /**
   * The nearest group or instance under the pointer, at any depth inside it: a face hit by
   * the ray, or an edge within `radius` pixels that no face hides. An edge wins over a face (like
   * own geometry); a hidden edge does not, so a click on a solid's face is not taken by an edge behind it.
   * Without `withEdges` only faces are looked at.
   */
  private pickNode(
    x: number,
    y: number,
    radius: number,
    ray: Ray,
    contextPlanes: readonly Plane[],
    withEdges: boolean,
  ): NodeHit | null {
    let faceBest: NodeHit | null = null;
    const edges: { node: NodeRef; a: Vector3; b: Vector3; d: number }[] = [];
    for (const top of this.topNodes()) {
      const rect = this.nodeScreenRect(top);
      if (!rect || x < rect.x0 - radius || x > rect.x1 + radius || y < rect.y0 - radius || y > rect.y1 + radius)
        continue;
      for (const c of this.walk(top.entities, top.matrix, 0, contextPlanes)) {
        const inverse = c.matrix.clone().invert();
        this.nodeRaycaster.ray.copy(ray).applyMatrix4(inverse);
        this.nodeRaycaster.near = 0;
        this.nodeRaycaster.far = Infinity;
        for (const hit of this.nodeRaycaster.intersectObjects(this.renderer.faceMeshesOf(c.entities), false)) {
          const point = hit.point.clone().applyMatrix4(c.matrix);
          if (clippedBy(c.planes, point)) continue;
          const distance = point.distanceTo(ray.origin);
          if (!faceBest || distance < faceBest.distance) {
            const normal = hit.face?.normal.clone().applyMatrix3(new Matrix3().getNormalMatrix(c.matrix)).normalize();
            faceBest = { node: top.ref, point, distance, via: 'face', normal };
          }
          break;
        }
        if (!withEdges) continue;
        for (const edge of c.entities.edges.values()) {
          if (!this.renderer.isShown(edge)) continue;
          const shown = clipSegment(
            [edge.start.position.clone().applyMatrix4(c.matrix), edge.end.position.clone().applyMatrix4(c.matrix)],
            c.planes,
          );
          if (!shown) continue;
          const [a, b] = shown;
          const seg = this.segmentToScreen(a, b);
          if (!seg) continue;
          const d = distanceToSegment(x, y, seg[0], seg[1]);
          if (d <= radius) edges.push({ node: top.ref, a, b, d });
        }
      }
    }
    edges.sort((a, b) => a.d - b.d);
    for (const c of edges.slice(0, MAX_OCCLUSION_TESTS)) {
      const point = closestOnSegmentToRay(ray, c.a, c.b);
      if (!this.occluded(point, contextPlanes)) {
        return { node: c.node, point, distance: point.distanceTo(ray.origin), via: 'edge' };
      }
    }
    return faceBest;
  }

  /**
   * A vertex or edge near the pointer in geometry that cannot be picked: other containers,
   * and the insides of groups and instances. Only for snapping. The result is in
   * the edited container's space, as a vertex or an edge with ids of -1. Like the edited
   * container's own, a vertex or edge hidden behind a face is passed over.
   */
  foreignSnap(x: number, y: number, radius: number): PickResult | null {
    const root = this.model.root;
    if (!this.model.activeContext.length && !root.groups.size && !root.instances.size) return null;
    const active = this.entities;
    const inverse = this.model.space.inverse;
    const ray = this.ray(x, y);
    const planes = this.clipPlanes();
    const vertices: { p: Vector3; d: number }[] = [];
    const edges: { a: Vector3; b: Vector3; d: number }[] = [];

    for (const c of this.walk(root, inverse.clone())) {
      if (c.entities === active) continue;
      const own = boundsOf(c.entities);
      if (!own) continue;
      const rect = this.screenRectOf(own, c.matrix);
      if (rect && (x < rect.x0 - radius || x > rect.x1 + radius || y < rect.y0 - radius || y > rect.y1 + radius))
        continue;
      for (const v of c.entities.vertices.values()) {
        const p = v.position.clone().applyMatrix4(c.matrix);
        if (clippedBy(c.planes, p)) continue;
        const s = this.project(p);
        const d = s ? Math.hypot(s.x - x, s.y - y) : Infinity;
        if (d <= radius) vertices.push({ p, d });
      }
      for (const edge of c.entities.edges.values()) {
        if (!this.renderer.isShown(edge)) continue;
        const shown = clipSegment(
          [edge.start.position.clone().applyMatrix4(c.matrix), edge.end.position.clone().applyMatrix4(c.matrix)],
          c.planes,
        );
        if (!shown) continue;
        const [a, b] = shown;
        const seg = this.segmentToScreen(a, b);
        if (!seg) continue;
        const d = distanceToSegment(x, y, seg[0], seg[1]);
        if (d <= radius) edges.push({ a, b, d });
      }
    }

    const base = { faceHit: null };
    vertices.sort((m, n) => m.d - n.d);
    for (const c of vertices.slice(0, MAX_OCCLUSION_TESTS)) {
      if (this.occluded(c.p, planes)) continue;
      const vertex = new VertexClass(-1, c.p.clone());
      return { ...base, kind: 'vertex', vertex, point: c.p.clone() };
    }
    edges.sort((m, n) => m.d - n.d);
    for (const c of edges.slice(0, MAX_OCCLUSION_TESTS)) {
      const point = closestOnSegmentToRay(ray, c.a, c.b);
      if (this.occluded(point, planes)) continue;
      const edge = new EdgeClass(-1, new VertexClass(-1, c.a), new VertexClass(-1, c.b));
      return { ...base, kind: 'edge', edge, point };
    }
    return null;
  }

  private screenRectOf(box: Box3, matrix: Matrix4): Rect | null {
    let rect: Rect | null = null;
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          const s = this.project(new Vector3(x, y, z).applyMatrix4(matrix));
          if (!s) return null;
          rect = rect
            ? {
                x0: Math.min(rect.x0, s.x),
                y0: Math.min(rect.y0, s.y),
                x1: Math.max(rect.x1, s.x),
                y1: Math.max(rect.y1, s.y),
              }
            : { x0: s.x, y0: s.y, x1: s.x, y1: s.y };
        }
      }
    }
    return rect;
  }

  // -------------------------------------------------------- screen-space grid

  /** Vertices and edges whose screen footprint is within `radius` of (`x`, `y`). A
   * superset: callers still check the exact distance. Rebuilt lazily when the camera,
   * viewport or model has changed since the last query. */
  private candidatesNear(x: number, y: number, radius: number): Cell {
    const grid = this.ensureGrid();
    const span = Math.ceil(radius / GRID_CELL_PX) + 1;
    const cx0 = Math.floor(x / GRID_CELL_PX);
    const cy0 = Math.floor(y / GRID_CELL_PX);
    const vertices = new Set<Vertex>();
    const edges = new Set<Edge>();
    for (let cx = cx0 - span; cx <= cx0 + span; cx++) {
      for (let cy = cy0 - span; cy <= cy0 + span; cy++) {
        const cell = grid.get(`${cx},${cy}`);
        if (!cell) continue;
        for (const v of cell.vertices) vertices.add(v);
        for (const e of cell.edges) edges.add(e);
      }
    }
    return { vertices: [...vertices], edges: [...edges] };
  }

  private ensureGrid(): Map<string, Cell> {
    const key = this.gridStateKey();
    if (this.grid && key === this.gridKey && this.gridRevision === this.entities.revision) return this.grid;
    this.gridKey = key;
    this.grid = this.buildGrid();
    this.gridRevision = this.entities.revision;
    return this.grid;
  }

  private gridStateKey(): string {
    const s = this.camera.state;
    const { width, height } = this.camera.viewportSize;
    return [
      this.model.activeContext.length
        ? `${this.model.activeContext.join('/')}@${this.model.space.matrix.elements.join(',')}`
        : '',
      this.renderer.showHidden,
      this.camera.mode,
      width,
      height,
      s.target.x,
      s.target.y,
      s.target.z,
      s.yaw,
      s.elevation,
      s.distance,
    ].join(',');
  }

  private buildGrid(): Map<string, Cell> {
    const grid = new Map<string, Cell>();
    this.grid = grid;
    this.vertexCells.clear();
    this.edgeCells.clear();
    this.edgeVertices.clear();

    for (const v of this.entities.vertices.values()) {
      this.addVertexToGrid(v);
    }
    for (const e of this.entities.edges.values()) {
      this.addEdgeToGrid(e);
    }
    return grid;
  }

  private updateGrid(changes: ChangeSet): void {
    if (changes.reset) {
      this.invalidateGrid();
      return;
    }
    if (!this.grid || (changes.container && changes.container !== this.entities)) return;
    if (this.gridKey !== this.gridStateKey()) {
      this.invalidateGrid();
      return;
    }

    const touchedVertices = new Set<number>([
      ...changes.added.vertices,
      ...changes.removed.vertices,
      ...changes.modified.vertices,
    ]);
    const changedEdgeIds = new Set<number>([
      ...changes.added.edges,
      ...changes.removed.edges,
      ...changes.modified.edges,
    ]);

    for (const id of changedEdgeIds) {
      const previousEndpoints = this.edgeVertices.get(id);
      if (previousEndpoints) {
        touchedVertices.add(previousEndpoints[0]);
        touchedVertices.add(previousEndpoints[1]);
      }
      this.removeEdgeFromGrid(id);

      const edge = this.entities.edges.get(id);
      if (edge) {
        touchedVertices.add(edge.start.id);
        touchedVertices.add(edge.end.id);
        this.addEdgeToGrid(edge);
      }
    }

    for (const id of touchedVertices) {
      this.removeVertexFromGrid(id);
      const vertex = this.entities.vertices.get(id);
      if (vertex) this.addVertexToGrid(vertex);
    }
    this.gridRevision = this.entities.revision;
  }

  private invalidateGrid(): void {
    this.grid = null;
    this.gridKey = '';
    this.gridRevision = -1;
    this.vertexCells.clear();
    this.edgeCells.clear();
    this.edgeVertices.clear();
  }

  private cellAt(cx: number, cy: number): [string, Cell] {
    const key = `${cx},${cy}`;
    let cell = this.grid!.get(key);
    if (!cell) {
      cell = { vertices: [], edges: [] };
      this.grid!.set(key, cell);
    }
    return [key, cell];
  }

  private addVertexToGrid(vertex: Vertex): void {
    if (![...vertex.edges].some((edge) => this.renderer.isShown(edge))) return;
    const screen = this.project(vertex.position);
    if (!screen) return;
    const [key, cell] = this.cellAt(Math.floor(screen.x / GRID_CELL_PX), Math.floor(screen.y / GRID_CELL_PX));
    cell.vertices.push(vertex);
    this.vertexCells.set(vertex.id, [key]);
  }

  private removeVertexFromGrid(id: number): void {
    for (const key of this.vertexCells.get(id) ?? []) {
      const cell = this.grid?.get(key);
      if (!cell) continue;
      cell.vertices = cell.vertices.filter((vertex) => vertex.id !== id);
      if (!cell.vertices.length && !cell.edges.length) this.grid?.delete(key);
    }
    this.vertexCells.delete(id);
  }

  private addEdgeToGrid(edge: Edge): void {
    this.edgeVertices.set(edge.id, [edge.start.id, edge.end.id]);
    if (!this.renderer.isShown(edge)) return;
    const segment = this.segmentToScreen(edge.start.position, edge.end.position);
    if (!segment) return;
    const [a, b] = segment;
    const { width, height } = this.camera.viewportSize;
    const margin = GRID_CELL_PX * 2;
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    if (maxX < -margin || minX > width + margin || maxY < -margin || minY > height + margin) return;
    const cx0 = Math.floor(Math.max(minX, -margin) / GRID_CELL_PX);
    const cx1 = Math.floor(Math.min(maxX, width + margin) / GRID_CELL_PX);
    const cy0 = Math.floor(Math.max(minY, -margin) / GRID_CELL_PX);
    const cy1 = Math.floor(Math.min(maxY, height + margin) / GRID_CELL_PX);
    const keys: string[] = [];
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const [key, cell] = this.cellAt(cx, cy);
        cell.edges.push(edge);
        keys.push(key);
      }
    }
    this.edgeCells.set(edge.id, keys);
  }

  private removeEdgeFromGrid(id: number): void {
    for (const key of this.edgeCells.get(id) ?? []) {
      const cell = this.grid?.get(key);
      if (!cell) continue;
      cell.edges = cell.edges.filter((edge) => edge.id !== id);
      if (!cell.vertices.length && !cell.edges.length) this.grid?.delete(key);
    }
    this.edgeCells.delete(id);
    this.edgeVertices.delete(id);
  }

  // ------------------------------------------------------- rectangle select

  /**
   * Edges and faces for a rectangle select (CSS px). A window selects what is fully
   * inside; a crossing selects whatever the rectangle touches. Hidden geometry counts.
   */
  entitiesInRect(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    crossing: boolean,
  ): { edges: Edge[]; faces: Face[]; nodes: NodeRef[] } {
    const rect = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
    const inside = (s: Screen) => s.x >= rect.x0 && s.x <= rect.x1 && s.y >= rect.y0 && s.y <= rect.y1;
    const edges: Edge[] = [];
    const faces: Face[] = [];
    const planes = this.clipPlanes();

    for (const e of this.entities.edges.values()) {
      if (!this.renderer.isShown(e)) continue;
      if (planes.length && !clipSegment([e.start.position, e.end.position], planes)) continue;
      if (crossing) {
        const seg = this.segmentToScreen(e.start.position, e.end.position);
        if (seg && segmentTouchesRect(seg[0], seg[1], rect)) edges.push(e);
      } else {
        const a = this.project(e.start.position);
        const b = this.project(e.end.position);
        if (a && b && inside(a) && inside(b)) edges.push(e);
      }
    }

    for (const f of this.entities.faces.values()) {
      if (planes.length && f.outer.every((v) => clippedBy(planes, v.position))) continue;
      const poly = f.outer.map((v) => this.project(v.position));
      if (poly.some((p) => p === null)) {
        // Partly behind the camera: only a crossing select can reasonably touch it.
        if (crossing && f.outer.some((v, i) => this.touchesRect(v, f.outer[(i + 1) % f.outer.length]!, rect)))
          faces.push(f);
        continue;
      }
      const pts = poly as Screen[];
      if (!crossing) {
        if (pts.every(inside)) faces.push(f);
      } else if (
        pts.some(inside) ||
        pts.some((p, i) => segmentTouchesRect(p, pts[(i + 1) % pts.length]!, rect)) ||
        pointInScreenPolygon({ x: rect.x0, y: rect.y0 }, pts)
      ) {
        faces.push(f);
      }
    }
    const nodes: NodeRef[] = [];
    for (const top of this.topNodes()) {
      const r = this.nodeScreenRect(top);
      if (!r || !Number.isFinite(r.x0)) continue;
      const within = r.x0 >= rect.x0 && r.x1 <= rect.x1 && r.y0 >= rect.y0 && r.y1 <= rect.y1;
      const touches = r.x0 <= rect.x1 && r.x1 >= rect.x0 && r.y0 <= rect.y1 && r.y1 >= rect.y0;
      if (crossing ? touches : within) nodes.push(top.ref);
    }
    return { edges, faces, nodes };
  }

  private touchesRect(a: Vertex, b: Vertex, rect: Rect): boolean {
    const seg = this.segmentToScreen(a.position, b.position);
    return !!seg && segmentTouchesRect(seg[0], seg[1], rect);
  }

  /** Both faces of an edge, for double-click selection. */
  facesOfEdge(edge: Edge): Face[] {
    return [...edge.faces];
  }

  /** The edges of a face, outer and inner loops. */
  edgesOfFace(face: Face): Edge[] {
    const out = new Set<Edge>();
    for (const loop of face.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const e = this.entities.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
        if (e && loopHasEdge(loop, e)) out.add(e);
      }
    }
    return [...out];
  }
}

// ------------------------------------------------------------------ helpers

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function distanceToSegment(px: number, py: number, a: Screen, b: Screen): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

/** Point on segment `a`–`b` that is closest to the ray (clamped to the segment). */
function closestOnSegmentToRay(ray: Ray, a: Vector3, b: Vector3): Vector3 {
  const d = new Vector3().subVectors(b, a);
  const w = new Vector3().subVectors(a, ray.origin);
  const dd = d.dot(d);
  const rd = ray.direction;
  const dr = d.dot(rd);
  const denom = dd - dr * dr;
  let t = denom < 1e-12 ? 0 : (dr * w.dot(rd) - d.dot(w)) / denom;
  t = Math.max(0, Math.min(1, t));
  return a.clone().addScaledVector(d, t);
}

function segmentTouchesRect(a: Screen, b: Screen, r: Rect): boolean {
  const inside = (p: Screen) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
  if (inside(a) || inside(b)) return true;
  const corners: Screen[] = [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x1, y: r.y1 },
    { x: r.x0, y: r.y1 },
  ];
  return corners.some((c, i) => segmentsIntersect(a, b, c, corners[(i + 1) % 4]!));
}

function segmentsIntersect(a: Screen, b: Screen, c: Screen, d: Screen): boolean {
  const o = (p: Screen, q: Screen, r: Screen) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const o1 = o(a, b, c);
  const o2 = o(a, b, d);
  const o3 = o(c, d, a);
  const o4 = o(c, d, b);
  return o1 !== o2 && o3 !== o4;
}

function pointInScreenPolygon(p: Screen, poly: Screen[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const IDENTITY_ELEMENTS = new Matrix4().elements;

/** The identity, but for the rounding of a path of transforms and their inverse. */
function isIdentity(m: Matrix4): boolean {
  return m.elements.every((v, i) => Math.abs(v - IDENTITY_ELEMENTS[i]!) < 1e-6);
}

/**
 * The surface of a face hit through `matrix`. Its plane comes from the face's own vertices: the
 * drawn meshes are in single precision, too coarse to tell what lies on the face.
 */
function surfaceOf(
  hit: { face: Face; matrix: Matrix4; distance: number; owner: SurfaceOwner },
  ray: Ray,
): Surface | null {
  const normal = hit.face.normal.clone().applyMatrix3(new Matrix3().getNormalMatrix(hit.matrix)).normalize();
  const loops = hit.face.loops().map((loop) => loop.map((v) => v.position.clone().applyMatrix4(hit.matrix)));
  const plane = new Plane().setFromNormalAndCoplanarPoint(normal, loops[0]![0]!);
  // A ray along the face has no crossing; the hit distance then says where it was met.
  const point = ray.intersectPlane(plane, new Vector3()) ?? ray.at(hit.distance, new Vector3());
  return { point, normal, loops, distance: hit.distance, owner: hit.owner };
}
