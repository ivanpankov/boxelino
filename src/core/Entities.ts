import { Matrix4, Vector3 } from 'three';
import type { Curve } from './Curve';
import { type Dimension, type TextNote, anchorUses, cloneDimension, cloneNote } from './Annotation';
import {
  type ComponentDefinition,
  type ComponentInstance,
  type Group,
  Registry,
  type Tag,
  matrixFromArray,
  matrixToArray,
} from './Group';
import type { Guide } from './Guide';
import type { Material } from './Material';
import { Edge } from './Edge';
import { type SectionPlane, cloneSection } from './Section';
import { type Scene, cloneScene } from './Scene';
import { Face } from './Face';
import { SpatialHash } from './SpatialHash';
import { Vertex } from './Vertex';

type Kind = 'vertices' | 'edges' | 'faces';
type TrackedKind =
  | Kind
  | 'curves'
  | 'guides'
  | 'dimensions'
  | 'notes'
  | 'groups'
  | 'instances'
  | 'definitions'
  | 'tags'
  | 'materials'
  | 'sections'
  | 'scenes';

type Point3 = [number, number, number];
interface VertexState {
  id: number;
  position: Point3;
}
interface EdgeState {
  id: number;
  start: number;
  end: number;
  soft: boolean;
  hidden: boolean;
  curveId?: string;
}
interface FaceState {
  id: number;
  outer: number[];
  inner: number[][];
  normal: Point3;
  frontMaterial?: string;
  backMaterial?: string;
}
interface CurveState {
  id: string;
  kind: Curve['kind'];
  center: Point3;
  normal: Point3;
  radius: number;
}

type GuideState = Guide extends infer G
  ? G extends { origin: Vector3; dir: Vector3 }
    ? { id: number; kind: 'line'; origin: Point3; dir: Point3 }
    : { id: number; kind: 'point'; position: Point3; from?: Point3 }
  : never;

interface GroupState {
  id: number;
  /** The group object itself: its contents are not copied, because they have their own undo steps. */
  group: Group;
  name: string;
  tag?: number;
  material?: string;
  hidden: boolean;
  locked: boolean;
  transform: number[];
}
interface InstanceState {
  id: number;
  definition: number;
  name: string;
  tag?: number;
  material?: string;
  hidden: boolean;
  locked: boolean;
  transform: number[];
}
interface DefinitionState {
  id: number;
  name: string;
  entities: Entities;
}

export interface EntityStateSet {
  vertices: Map<number, VertexState | null>;
  edges: Map<number, EdgeState | null>;
  faces: Map<number, FaceState | null>;
  curves: Map<string, CurveState | null>;
  guides: Map<number, GuideState | null>;
  dimensions: Map<number, Dimension | null>;
  notes: Map<number, TextNote | null>;
  groups: Map<number, GroupState | null>;
  instances: Map<number, InstanceState | null>;
  definitions: Map<number, DefinitionState | null>;
  tags: Map<number, Tag | null>;
  materials: Map<string, Material | null>;
  sections: Map<number, SectionPlane | null>;
  /** The whole scene list, under the key 0, when a command changed it. */
  scenes: Map<0, Scene[]>;
}

export interface EntityDiff {
  before: EntityStateSet;
  after: EntityStateSet;
}

/** What an operation changed, by entity id. Consumed by the renderer and History. */
export class ChangeSet {
  readonly added: Record<Kind, Set<number>> = { vertices: new Set(), edges: new Set(), faces: new Set() };
  readonly removed: Record<Kind, Set<number>> = { vertices: new Set(), edges: new Set(), faces: new Set() };
  readonly modified: Record<Kind, Set<number>> = { vertices: new Set(), edges: new Set(), faces: new Set() };
  /**
   * Edges that gained or lost a face, whether or not anything else about them changed: the display
   * draws an edge with no face in another colour.
   */
  readonly relinkedEdges = new Set<number>();
  readonly addedCurves = new Set<string>();
  readonly removedCurves = new Set<string>();
  readonly modifiedCurves = new Set<string>();
  readonly addedGuides = new Set<number>();
  readonly removedGuides = new Set<number>();
  /** Dimensions added, removed or edited. */
  readonly changedDimensions = new Set<number>();
  /** Text notes added, removed or edited. */
  readonly changedNotes = new Set<number>();
  /** Groups, instances and component definitions added, removed or edited (transform, name, tag, flags). */
  readonly changedGroups = new Set<number>();
  readonly changedInstances = new Set<number>();
  readonly changedDefinitions = new Set<number>();
  readonly changedTags = new Set<number>();
  readonly changedMaterials = new Set<string>();
  /** Section planes added, removed or edited (moved, activated, renamed). */
  readonly changedSections = new Set<number>();
  /** The scene list changed (a scene added, edited, renamed, removed or moved). */
  scenesChanged = false;
  /** The container these changes happened in. Set by `takeChanges`. */
  container: Entities | null = null;
  /** The whole container was replaced (undo/redo): everything must be rebuilt. */
  reset = false;

  get isEmpty(): boolean {
    if (this.reset) return false;
    for (const k of ['vertices', 'edges', 'faces'] as const) {
      if (this.added[k].size || this.removed[k].size) return false;
    }
    return (
      this.modified.vertices.size === 0 &&
      this.modified.edges.size === 0 &&
      this.modified.faces.size === 0 &&
      this.addedCurves.size === 0 &&
      this.removedCurves.size === 0 &&
      this.modifiedCurves.size === 0 &&
      this.addedGuides.size === 0 &&
      this.removedGuides.size === 0 &&
      this.changedDimensions.size === 0 &&
      this.changedNotes.size === 0 &&
      this.changedGroups.size === 0 &&
      this.changedInstances.size === 0 &&
      this.changedDefinitions.size === 0 &&
      this.changedTags.size === 0 &&
      this.changedMaterials.size === 0 &&
      this.changedSections.size === 0 &&
      !this.scenesChanged
    );
  }

  noteAdded(kind: Exclude<Kind, 'curves'>, id: number): void {
    if (this.removed[kind].delete(id)) {
      this.modified[kind].add(id);
      return;
    }
    this.added[kind].add(id);
  }

  noteRemoved(kind: Exclude<Kind, 'curves'>, id: number): void {
    // Added and removed inside one operation cancels out.
    if (!this.added[kind].delete(id)) this.removed[kind].add(id);
    if (kind !== 'vertices') this.modified[kind].delete(id);
  }

  noteModified(kind: Exclude<Kind, 'curves'>, id: number): void {
    if (!this.added[kind].has(id)) this.modified[kind].add(id);
  }

  noteGuideAdded(id: number): void {
    this.removedGuides.delete(id);
    this.addedGuides.add(id);
  }

  noteGuideRemoved(id: number): void {
    if (!this.addedGuides.delete(id)) this.removedGuides.add(id);
  }

  noteCurveAdded(id: string): void {
    if (this.removedCurves.delete(id)) {
      this.modifiedCurves.add(id);
      return;
    }
    this.addedCurves.add(id);
  }

  noteCurveRemoved(id: string): void {
    if (!this.addedCurves.delete(id)) this.removedCurves.add(id);
    this.modifiedCurves.delete(id);
  }

  noteCurveModified(id: string): void {
    if (!this.addedCurves.has(id)) this.modifiedCurves.add(id);
  }
}

/** The maps of entities a container holds (what `Entities.adopt` takes over). */
const CONTAINER_MAPS = [
  'vertices',
  'edges',
  'faces',
  'curves',
  'guides',
  'dimensions',
  'notes',
  'groups',
  'instances',
  'sections',
] as const;

/**
 * One container of geometry. All mutation goes through these methods so that the
 * vertex/edge/face links stay consistent and every change is recorded.
 */
export class Entities {
  readonly vertices = new Map<number, Vertex>();
  readonly edges = new Map<number, Edge>();
  readonly faces = new Map<number, Face>();
  /** Circles, arcs and polygons, keyed by `Edge.curveId`. */
  readonly curves = new Map<string, Curve>();
  /** Construction guides: infinite lines and points that drive inference. */
  readonly guides = new Map<number, Guide>();
  /** Linear dimensions. They follow their anchors and go when an anchor is removed. */
  readonly dimensions = new Map<number, Dimension>();
  /** Text notes, with the same anchor rules as dimensions. */
  readonly notes = new Map<number, TextNote>();
  /** Nested containers. Geometry in a group does not stick to geometry outside it. */
  readonly groups = new Map<number, Group>();
  readonly instances = new Map<number, ComponentInstance>();
  /** Section planes. At most one is active. */
  readonly sections = new Map<number, SectionPlane>();
  /** Bumped on every mutation. History uses it to detect no-op commands. */
  revision = 0;
  private hash = new SpatialHash();
  /**
   * Indexing still to do for a container loaded in one go (`load`): the index is filled in slices
   * (`indexSome`, from idle time after a file opens) or all at once by the first use of
   * `spatialHash`, so opening a file does not wait for it.
   */
  private pendingIndex: Generator<void> | null = null;

  /** Vertices, edges and faces near a point, segment or box, without scanning the whole model. */
  get spatialHash(): SpatialHash {
    if (this.pendingIndex) this.indexSome(Infinity);
    return this.hash;
  }

  /**
   * Continues indexing a loaded container until `deadline` (a `performance.now()` time). True
   * when the index is complete. Any edit or query completes it first, so this only moves work
   * into idle time.
   */
  indexSome(deadline: number): boolean {
    const job = this.pendingIndex;
    if (!job) return true;
    do {
      if (job.next().done) {
        this.pendingIndex = null;
        return true;
      }
      // oxlint-disable-next-line no-unmodified-loop-condition -- `performance.now()` advances on its own.
    } while (deadline === Infinity || performance.now() < deadline);
    return false;
  }

  /** Indexes every vertex, edge and face, pausing every so often. Entities added meanwhile are visited too; removed ones are not. */
  private *indexAll(): Generator<void> {
    let n = 0;
    for (const v of this.vertices.values()) {
      this.hash.addVertex(v);
      if ((++n & 2047) === 0) yield;
    }
    for (const e of this.edges.values()) {
      this.hash.addEdge(e);
      if ((++n & 2047) === 0) yield;
    }
    for (const f of this.faces.values()) {
      this.hash.addFace(f);
      if ((++n & 2047) === 0) yield;
    }
  }

  constructor(
    /** Component definitions and tags, shared by every container of one model. Changed only by `Model.adopt`. */
    public registry: Registry = new Registry(),
  ) {}

  /**
   * Takes over everything `source` holds, leaving it empty, and marks this container as wholly
   * replaced. Opening a file builds it apart from the model in use (so a bad file changes
   * nothing) and then moves it in this way, rather than copying and building it a second time. Not
   * inside a command: this is not an undo step.
   */
  adopt(source: Entities): void {
    if (this.registry.session) throw new Error('A container cannot be replaced inside a command');
    // The maps themselves change hands (nothing keeps a container's maps beyond a call), so a
    // large model moves in no time; `source` gets this container's old maps, emptied.
    type Maps = Record<(typeof CONTAINER_MAPS)[number], Map<unknown, unknown>>;
    const mine = this as unknown as Maps;
    const theirs = source as unknown as Maps;
    for (const key of CONTAINER_MAPS) {
      const old = mine[key];
      mine[key] = theirs[key];
      old.clear();
      theirs[key] = old;
    }
    this.hash = source.hash;
    // Indexing still to do restarts over this container's (now the same) maps; re-adding what is already in is harmless.
    this.pendingIndex = source.pendingIndex ? this.indexAll() : null;
    source.hash = new SpatialHash();
    source.pendingIndex = null;
    this.nextId = source.nextId;
    source.nextId = 1;
    this.markReset();
  }

  /**
   * A container for previews (`ops/region.ts`): on `registry`, so face materials resolve, but never
   * recorded in a command, even one that is running. New ids start at `firstFreeId`, so what a
   * preview creates never takes the id of something in the model.
   */
  static scratch(registry: Registry, firstFreeId: number): Entities {
    const entities = new Entities(registry);
    entities.untracked = true;
    entities.nextId = firstFreeId;
    return entities;
  }

  /** The id the next new vertex, edge or face gets unless one is given. */
  get firstFreeId(): number {
    return this.nextId;
  }

  private nextId = 1;
  /** A scratch container: it never joins the registry's tracking session. */
  private untracked = false;
  /** True while undo/redo restores recorded states: removals must not cascade then. */
  private restoring = false;
  /**
   * True while a whole container is loaded (`serialize.restore`): additions are not recorded one by
   * one, because `markReset` then says that everything changed.
   */
  private quiet = false;

  /** Runs `load` without recording each addition, then marks the container as wholly replaced. */
  load(load: () => void): void {
    if (this.registry.session) {
      // Inside a command every change must be recorded for undo.
      load();
      this.markReset();
      return;
    }
    this.quiet = true;
    try {
      load();
    } finally {
      this.quiet = false;
    }
    // What was added quietly is not in the spatial index yet (see `pendingIndex`).
    this.hash.clear();
    this.pendingIndex = this.indexAll();
    this.markReset();
  }
  private changes = new ChangeSet();
  /** The states to record into: this container's entry in the registry's tracking session, if one is open. */
  private trackingSet(): EntityStateSet | null {
    const session = this.registry.session;
    if (!session || this.untracked) return null;
    let set = session.get(this);
    if (!set) {
      set = emptyEntityStateSet();
      session.set(this, set);
    }
    return set;
  }

  /** Returns and clears the changes recorded since the last call. */
  takeChanges(): ChangeSet {
    const c = this.changes;
    c.container = this;
    this.changes = new ChangeSet();
    return c;
  }

  /** The recorded `before` states, completed with the states as they are now. Ends tracking for this container. */
  finishTracking(before: EntityStateSet): EntityDiff {
    const after = emptyEntityStateSet();
    for (const id of before.vertices.keys()) after.vertices.set(id, this.vertexState(id));
    for (const id of before.edges.keys()) after.edges.set(id, this.edgeState(id));
    for (const id of before.faces.keys()) after.faces.set(id, this.faceState(id));
    for (const id of before.curves.keys()) after.curves.set(id, this.curveState(id));
    for (const id of before.guides.keys()) after.guides.set(id, this.guideState(id));
    for (const id of before.dimensions.keys()) after.dimensions.set(id, this.dimensionState(id));
    for (const id of before.notes.keys()) after.notes.set(id, this.noteState(id));
    for (const id of before.groups.keys()) after.groups.set(id, this.groupState(id));
    for (const id of before.instances.keys()) after.instances.set(id, this.instanceState(id));
    for (const id of before.definitions.keys()) after.definitions.set(id, this.definitionState(id));
    for (const id of before.tags.keys()) after.tags.set(id, this.tagState(id));
    for (const id of before.materials.keys()) after.materials.set(id, this.materialState(id));
    for (const id of before.sections.keys()) after.sections.set(id, this.sectionState(id));
    if (before.scenes.has(0)) after.scenes.set(0, this.scenesState());
    return { before, after };
  }

  /** Applies a command's plain-data state to just the entities it touched. */
  applyEntityStates(states: EntityStateSet): ChangeSet {
    const prior = emptyEntityStateSet();
    for (const id of states.vertices.keys()) prior.vertices.set(id, this.vertexState(id));
    for (const id of states.edges.keys()) prior.edges.set(id, this.edgeState(id));
    for (const id of states.faces.keys()) prior.faces.set(id, this.faceState(id));
    for (const id of states.curves.keys()) prior.curves.set(id, this.curveState(id));
    for (const id of states.guides.keys()) prior.guides.set(id, this.guideState(id));
    for (const id of states.dimensions.keys()) prior.dimensions.set(id, this.dimensionState(id));
    for (const id of states.notes.keys()) prior.notes.set(id, this.noteState(id));
    for (const id of states.groups.keys()) prior.groups.set(id, this.groupState(id));
    for (const id of states.instances.keys()) prior.instances.set(id, this.instanceState(id));
    for (const id of states.definitions.keys()) prior.definitions.set(id, this.definitionState(id));
    for (const id of states.tags.keys()) prior.tags.set(id, this.tagState(id));
    for (const id of states.materials.keys()) prior.materials.set(id, this.materialState(id));
    for (const id of states.sections.keys()) prior.sections.set(id, this.sectionState(id));
    if (states.scenes.has(0)) prior.scenes.set(0, this.scenesState());
    this.restoring = true;
    try {
      return this.applyStates(states, prior);
    } finally {
      this.restoring = false;
    }
  }

  private applyStates(states: EntityStateSet, prior: EntityStateSet): ChangeSet {
    this.takeChanges();
    for (const id of states.faces.keys()) {
      const face = this.faces.get(id);
      if (face) this.removeFace(face);
    }
    for (const [id, state] of states.edges) {
      if (state === null) {
        const edge = this.edges.get(id);
        if (edge) this.removeEdge(edge);
      }
    }
    for (const [id, state] of states.vertices) {
      if (state === null) {
        const vertex = this.vertices.get(id);
        if (vertex) this.removeVertex(vertex);
      }
    }
    for (const [id, state] of states.curves) {
      if (state === null && this.curves.has(id)) this.removeCurve(id);
    }

    for (const [id, state] of states.guides) {
      if (state === null && this.guides.has(id)) this.removeGuide(id);
    }

    for (const [id, state] of states.vertices) {
      if (!state) continue;
      const position = new Vector3(...state.position);
      const current = this.vertices.get(id);
      if (current) this.moveVertex(current, position);
      else this.addVertex(position, id);
    }
    for (const [id, state] of states.edges) {
      if (!state) continue;
      const current = this.edges.get(id);
      const start = this.vertices.get(state.start);
      const end = this.vertices.get(state.end);
      if (!start || !end) throw new Error(`Cannot restore edge ${id}: endpoint is missing`);
      if (current && (current.start !== start || current.end !== end)) {
        if (current.faces.size) throw new Error(`Cannot restore edge ${id}: it is still used by a face`);
        this.removeEdge(current);
      }
      const edge = this.edges.get(id) ?? this.addEdge(start, end, id);
      this.setEdgeFlags(edge, state.soft, state.hidden);
      this.setEdgeCurveId(edge, state.curveId);
    }
    for (const [id, state] of states.curves) {
      if (!state) continue;
      const current = this.curves.get(id);
      if (current) this.removeCurve(id);
      this.addCurve(state.kind, new Vector3(...state.center), new Vector3(...state.normal), state.radius, id);
    }
    for (const [id, state] of states.guides) {
      if (!state) continue;
      if (this.guides.has(id)) this.removeGuide(id);
      if (state.kind === 'line') this.addGuideLine(new Vector3(...state.origin), new Vector3(...state.dir), id);
      else this.addGuidePoint(new Vector3(...state.position), state.from && new Vector3(...state.from), id);
    }
    for (const [id, state] of states.faces) {
      if (!state) continue;
      const vertices = (ids: number[]) =>
        ids.map((vertexId) => {
          const vertex = this.vertices.get(vertexId);
          if (!vertex) throw new Error(`Cannot restore face ${id}: vertex ${vertexId} is missing`);
          return vertex;
        });
      const face = this.addFace(vertices(state.outer), state.inner.map(vertices), new Vector3(...state.normal), id);
      face.frontMaterial = state.frontMaterial;
      face.backMaterial = state.backMaterial;
    }

    for (const [id, state] of states.dimensions) {
      this.dimensions.delete(id);
      if (state) this.dimensions.set(id, cloneDimension(state));
    }
    for (const [id, state] of states.notes) {
      this.notes.delete(id);
      if (state) this.notes.set(id, cloneNote(state));
    }
    for (const [id, state] of states.sections) {
      this.sections.delete(id);
      if (state) this.sections.set(id, cloneSection(state));
    }
    const scenes = states.scenes.get(0);
    if (scenes) this.registry.scenes = scenes.map(cloneScene);
    for (const [id, state] of states.definitions) {
      this.registry.definitions.delete(id);
      if (state) this.registry.definitions.set(id, { id, name: state.name, entities: state.entities });
    }
    for (const [id, state] of states.materials) {
      this.registry.materials.delete(id);
      if (state) this.registry.materials.set(id, structuredClone(state));
    }
    for (const [id, state] of states.tags) {
      this.registry.tags.delete(id);
      if (state) this.registry.tags.set(id, { ...state });
    }
    this.registry.nextId = Math.max(this.registry.nextId, ...[...states.tags.keys()].map((id) => id + 1));
    for (const [id, state] of states.groups) {
      this.groups.delete(id);
      if (!state) continue;
      const group = state.group;
      group.name = state.name;
      group.tag = state.tag;
      group.material = state.material;
      group.hidden = state.hidden;
      group.locked = state.locked;
      group.transform = matrixFromArray(state.transform);
      this.groups.set(id, group);
    }
    for (const [id, state] of states.instances) {
      this.instances.delete(id);
      if (!state) continue;
      this.instances.set(id, { ...state, transform: matrixFromArray(state.transform) });
    }
    this.nextId = Math.max(
      this.nextId,
      ...[
        ...states.dimensions.keys(),
        ...states.notes.keys(),
        ...states.groups.keys(),
        ...states.instances.keys(),
        ...states.sections.keys(),
      ].map((id) => id + 1),
    );

    this.changes = compareEntityStates(prior, states);
    this.noteEdgesAndFacesOfMovedVertices();
    return this.takeChanges();
  }

  /**
   * An edge's or face's own state names its vertices but not where they are, so a vertex that
   * only moved leaves them looking unchanged. The renderer redraws what the change set names,
   * so the edges and faces at a moved vertex are named as modified, as `moveVertex` does.
   */
  private noteEdgesAndFacesOfMovedVertices(): void {
    for (const id of this.changes.modified.vertices) {
      const vertex = this.vertices.get(id);
      if (!vertex) continue;
      for (const edge of vertex.edges) {
        this.changes.noteModified('edges', edge.id);
        for (const face of edge.faces) this.changes.noteModified('faces', face.id);
      }
    }
  }

  // -------------------------------------------------------------- vertices

  addVertex(position: Vector3, id = this.nextId++): Vertex {
    if (!this.quiet) this.recordBefore('vertices', id);
    if (id >= this.nextId) this.nextId = id + 1;
    const v = new Vertex(id, position.clone());
    this.vertices.set(id, v);
    if (!this.quiet) this.spatialHash.addVertex(v);
    this.revision++;
    if (!this.quiet) this.changes.noteAdded('vertices', id);
    return v;
  }

  /** Only vertices without edges may be removed. */
  removeVertex(v: Vertex): void {
    if (v.edges.size > 0) throw new Error('Vertex still has edges');
    this.dropDimensions('vertex', v.id);
    this.recordBefore('vertices', v.id);
    this.vertices.delete(v.id);
    this.spatialHash.removeVertex(v);
    this.touch();
    this.changes.noteRemoved('vertices', v.id);
  }

  /** Moves a vertex, keeping the spatial index consistent. Used by Push/Pull. */
  moveVertex(v: Vertex, position: Vector3): void {
    if (v.position.equals(position)) return;
    this.recordBefore('vertices', v.id);
    for (const e of v.edges) {
      this.recordBefore('edges', e.id);
      for (const f of e.faces) this.recordBefore('faces', f.id);
    }
    v.position = position.clone();
    this.spatialHash.moveVertex(v);
    this.touch();
    this.markVertexModified(v);
    for (const e of v.edges) {
      this.markEdgeModified(e);
      for (const f of e.faces) {
        this.markFaceModified(f);
        this.spatialHash.addFace(f);
      }
    }
  }

  // ----------------------------------------------------------------- edges

  edgeBetween(a: Vertex, b: Vertex): Edge | undefined {
    // By index, not `for … of`: no iterator per lookup (23 callers, some in loops over every loop step).
    const edges = a.edges;
    for (let i = 0; i < edges.size; i++) {
      const e = edges.at(i);
      if (e.has(b)) return e;
    }
    return undefined;
  }

  /** Callers check `edgeBetween` first: there is at most one edge per vertex pair. */
  addEdge(a: Vertex, b: Vertex, id = this.nextId++): Edge {
    if (!this.quiet) this.recordBefore('edges', id);
    if (id >= this.nextId) this.nextId = id + 1;
    const e = new Edge(id, a, b);
    this.edges.set(id, e);
    a.edges.add(e);
    b.edges.add(e);
    if (!this.quiet) this.spatialHash.addEdge(e);
    this.revision++;
    if (!this.quiet) this.changes.noteAdded('edges', id);
    return e;
  }

  /** Faces using the edge must be removed or updated by the caller first. */
  removeEdge(e: Edge): void {
    this.dropDimensions('edgeMid', e.id);
    this.recordBefore('edges', e.id);
    e.start.edges.delete(e);
    e.end.edges.delete(e);
    e.faces.clear();
    this.edges.delete(e.id);
    this.spatialHash.removeEdge(e);
    this.touch();
    this.changes.noteRemoved('edges', e.id);
  }

  markVertexModified(v: Vertex): void {
    this.recordBefore('vertices', v.id);
    this.touch();
    this.changes.noteModified('vertices', v.id);
  }

  markEdgeModified(e: Edge): void {
    this.recordBefore('edges', e.id);
    this.touch();
    this.changes.noteModified('edges', e.id);
  }

  // ----------------------------------------------------------------- faces

  /** Every consecutive vertex pair of every loop must already be joined by an edge. */
  addFace(outer: Vertex[], inner: Vertex[][], normal: Vector3, id = this.nextId++): Face {
    if (!this.quiet) this.recordBefore('faces', id);
    if (id >= this.nextId) this.nextId = id + 1;
    const f = new Face(id, outer, inner, normal.clone().normalize());
    this.faces.set(id, f);
    // The loops one by one, not `f.loops()`: no array per face.
    this.linkLoop(f, f.outer);
    for (const loop of f.inner) this.linkLoop(f, loop);
    if (!this.quiet) this.spatialHash.addFace(f);
    this.revision++;
    if (!this.quiet) this.changes.noteAdded('faces', id);
    return f;
  }

  /**
   * For loading a file only (inside `load`): adds a face whose loop edges the caller has already
   * found, in loop order (outer, then each hole), and links them without looking each one up again
   * as `addFace` does.
   */
  addLoadedFace(outer: Vertex[], inner: Vertex[][], normal: Vector3, id: number, edges: readonly Edge[]): Face {
    if (!this.quiet) throw new Error('addLoadedFace is only for loading a file');
    if (id >= this.nextId) this.nextId = id + 1;
    const f = new Face(id, outer, inner, normal.clone().normalize());
    this.faces.set(id, f);
    for (let i = 0; i < edges.length; i++) edges[i]!.faces.add(f);
    this.revision++;
    return f;
  }

  /** Records face `f` on the edges around one of its loops. */
  private linkLoop(f: Face, loop: Vertex[]): void {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i]!;
      const b = loop[i + 1 === loop.length ? 0 : i + 1]!;
      const e = this.edgeBetween(a, b);
      if (!e) throw new Error(`Face loop has no edge between vertices ${a.id} and ${b.id}`);
      e.faces.add(f);
      if (!this.quiet) this.changes.relinkedEdges.add(e.id);
    }
  }

  removeFace(f: Face): void {
    this.recordBefore('faces', f.id);
    for (const loop of f.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const e = this.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
        if (e?.faces.delete(f)) this.changes.relinkedEdges.add(e.id);
      }
    }
    this.faces.delete(f.id);
    this.spatialHash.removeFace(f);
    this.touch();
    this.changes.noteRemoved('faces', f.id);
  }

  markFaceModified(f: Face): void {
    this.recordBefore('faces', f.id);
    this.touch();
    this.changes.noteModified('faces', f.id);
  }

  // ---------------------------------------------------------------- curves

  addCurve(kind: Curve['kind'], center: Vector3, normal: Vector3, radius: number, id = String(this.nextId++)): Curve {
    this.recordBefore('curves', id);
    const n = Number(id);
    if (Number.isFinite(n)) this.nextId = Math.max(this.nextId, n + 1);
    const curve: Curve = { id, kind, center: center.clone(), normal: normal.clone(), radius };
    this.curves.set(id, curve);
    this.touch();
    this.changes.noteCurveAdded(id);
    return curve;
  }

  removeCurve(id: string): void {
    this.recordBefore('curves', id);
    this.curves.delete(id);
    this.touch();
    this.changes.noteCurveRemoved(id);
  }

  setCurveGeometry(curve: Curve, center: Vector3, normal: Vector3, radius: number): void {
    if (curve.center.equals(center) && curve.normal.equals(normal) && curve.radius === radius) return;
    this.recordBefore('curves', curve.id);
    this.curves.set(curve.id, {
      id: curve.id,
      kind: curve.kind,
      center: center.clone(),
      normal: normal.clone(),
      radius,
    });
    this.touch();
    this.changes.noteCurveModified(curve.id);
  }

  // ------------------------------------------------------------ dimensions

  addDimension(
    a: Dimension['a'],
    b: Dimension['b'],
    offset: Dimension['offset'],
    text?: string,
    id = this.nextId++,
  ): Dimension {
    this.recordBefore('dimensions', id);
    this.nextId = Math.max(this.nextId, id + 1);
    const dimension: Dimension = { id, a, b, offset, ...(text ? { text } : {}) };
    this.dimensions.set(id, cloneDimension(dimension));
    this.touch();
    this.changes.changedDimensions.add(id);
    return this.dimensions.get(id)!;
  }

  /** Changes the dimension line's offset and/or its text (an empty text returns to the measured value). */
  updateDimension(
    id: number,
    patch: { a?: Dimension['a']; b?: Dimension['b']; offset?: Dimension['offset']; text?: string },
  ): void {
    const current = this.dimensions.get(id);
    if (!current) return;
    this.recordBefore('dimensions', id);
    const next: Dimension = {
      ...current,
      ...(patch.a && { a: patch.a }),
      ...(patch.b && { b: patch.b }),
      ...(patch.offset && { offset: patch.offset }),
    };
    if (patch.text !== undefined) {
      if (patch.text) next.text = patch.text;
      else delete next.text;
    }
    this.dimensions.set(id, cloneDimension(next));
    this.touch();
    this.changes.changedDimensions.add(id);
  }

  removeDimension(id: number): void {
    if (!this.dimensions.has(id)) return;
    this.recordBefore('dimensions', id);
    this.dimensions.delete(id);
    this.touch();
    this.changes.changedDimensions.add(id);
  }

  // ------------------------------------------------- groups and components

  /** Adds a group around `contents` (a fresh container by default). */
  addGroup(
    transform: Matrix4,
    name = 'Group',
    contents: Entities = new Entities(this.registry),
    id = this.nextId++,
  ): Group {
    this.recordBefore('groups', id);
    this.nextId = Math.max(this.nextId, id + 1);
    const group: Group = { id, entities: contents, transform: transform.clone(), name, hidden: false, locked: false };
    this.groups.set(id, group);
    this.touch();
    this.changes.changedGroups.add(id);
    return group;
  }

  removeGroup(id: number): void {
    if (!this.groups.has(id)) return;
    this.recordBefore('groups', id);
    this.groups.delete(id);
    this.touch();
    this.changes.changedGroups.add(id);
  }

  updateGroup(
    id: number,
    patch: Partial<Pick<Group, 'transform' | 'name' | 'tag' | 'material' | 'hidden' | 'locked'>>,
  ): void {
    const group = this.groups.get(id);
    if (!group) return;
    this.recordBefore('groups', id);
    if (patch.transform) group.transform = patch.transform.clone();
    if (patch.name !== undefined) group.name = patch.name;
    if ('tag' in patch) group.tag = patch.tag;
    if ('material' in patch) group.material = patch.material;
    if (patch.hidden !== undefined) group.hidden = patch.hidden;
    if (patch.locked !== undefined) group.locked = patch.locked;
    this.touch();
    this.changes.changedGroups.add(id);
  }

  // --------------------------------------------------------------- materials

  addMaterial(name: string, color: string, opacity = 1, id = `m${this.registry.nextMaterial++}`): Material {
    this.recordBefore('materials', id);
    const n = /^m(\d+)$/.exec(id);
    if (n) this.registry.nextMaterial = Math.max(this.registry.nextMaterial, Number(n[1]) + 1);
    const material: Material = { id, name, color, opacity };
    this.registry.materials.set(id, material);
    this.touch();
    this.changes.changedMaterials.add(id);
    return material;
  }

  updateMaterial(id: string, patch: Partial<Omit<Material, 'id'>>): void {
    const material = this.registry.materials.get(id);
    if (!material) return;
    this.recordBefore('materials', id);
    Object.assign(material, patch);
    if ('texture' in patch && patch.texture === undefined) delete material.texture;
    if ('group' in patch && patch.group === undefined) delete material.group;
    this.touch();
    this.changes.changedMaterials.add(id);
  }

  /**
   * Removes a material and clears it from every face, group and instance that used it, in
   * every container, so one undo step brings all of it back.
   */
  removeMaterial(id: string): void {
    if (!this.registry.materials.has(id)) return;
    for (const container of this.allContainers()) {
      for (const face of [...container.faces.values()]) {
        if (face.frontMaterial === id || face.backMaterial === id) {
          container.setFaceMaterials(
            face,
            face.frontMaterial === id ? undefined : face.frontMaterial,
            face.backMaterial === id ? undefined : face.backMaterial,
          );
        }
      }
      for (const g of [...container.groups.values()])
        if (g.material === id) container.updateGroup(g.id, { material: undefined });
      for (const i of [...container.instances.values()])
        if (i.material === id) container.updateInstance(i.id, { material: undefined });
    }
    this.recordBefore('materials', id);
    this.registry.materials.delete(id);
    this.touch();
    this.changes.changedMaterials.add(id);
  }

  /** Every container of the model: the root, each group's, and each used component definition's. */
  allContainers(): Entities[] {
    const seen = new Set<Entities>();
    const out: Entities[] = [];
    const walk = (entities: Entities) => {
      if (seen.has(entities)) return;
      seen.add(entities);
      out.push(entities);
      for (const g of entities.groups.values()) walk(g.entities);
      for (const i of entities.instances.values()) {
        const d = this.registry.definitions.get(i.definition);
        if (d) walk(d.entities);
      }
    };
    walk(this.registry.root ?? this);
    if (!seen.has(this)) walk(this);
    return out;
  }

  // -------------------------------------------------------------------- tags

  addTag(name: string, id = this.registry.nextId++): Tag {
    this.recordBefore('tags', id);
    this.registry.nextId = Math.max(this.registry.nextId, id + 1);
    const tag: Tag = { id, name, visible: true };
    this.registry.tags.set(id, tag);
    this.touch();
    this.changes.changedTags.add(id);
    return tag;
  }

  /** Items that still name a removed tag count as untagged. */
  removeTag(id: number): void {
    if (!this.registry.tags.has(id)) return;
    this.recordBefore('tags', id);
    this.registry.tags.delete(id);
    this.touch();
    this.changes.changedTags.add(id);
  }

  updateTag(id: number, patch: { name?: string; visible?: boolean }): void {
    const tag = this.registry.tags.get(id);
    if (!tag) return;
    this.recordBefore('tags', id);
    if (patch.name !== undefined) tag.name = patch.name;
    if (patch.visible !== undefined) tag.visible = patch.visible;
    this.touch();
    this.changes.changedTags.add(id);
  }

  addDefinition(
    name: string,
    contents: Entities = new Entities(this.registry),
    id = this.registry.nextId++,
  ): ComponentDefinition {
    this.recordBefore('definitions', id);
    this.registry.nextId = Math.max(this.registry.nextId, id + 1);
    const definition: ComponentDefinition = { id, name, entities: contents };
    this.registry.definitions.set(id, definition);
    this.touch();
    this.changes.changedDefinitions.add(id);
    return definition;
  }

  removeDefinition(id: number): void {
    if (!this.registry.definitions.has(id)) return;
    this.recordBefore('definitions', id);
    this.registry.definitions.delete(id);
    this.touch();
    this.changes.changedDefinitions.add(id);
  }

  renameDefinition(id: number, name: string): void {
    const definition = this.registry.definitions.get(id);
    if (!definition) return;
    this.recordBefore('definitions', id);
    definition.name = name;
    this.touch();
    this.changes.changedDefinitions.add(id);
  }

  addInstance(definition: number, transform: Matrix4, name = 'Component', id = this.nextId++): ComponentInstance {
    this.recordBefore('instances', id);
    this.nextId = Math.max(this.nextId, id + 1);
    const instance: ComponentInstance = {
      id,
      definition,
      transform: transform.clone(),
      name,
      hidden: false,
      locked: false,
    };
    this.instances.set(id, instance);
    this.touch();
    this.changes.changedInstances.add(id);
    return instance;
  }

  removeInstance(id: number): void {
    if (!this.instances.has(id)) return;
    this.recordBefore('instances', id);
    this.instances.delete(id);
    this.touch();
    this.changes.changedInstances.add(id);
  }

  updateInstance(
    id: number,
    patch: Partial<
      Pick<ComponentInstance, 'transform' | 'name' | 'tag' | 'material' | 'hidden' | 'locked' | 'definition'>
    >,
  ): void {
    const instance = this.instances.get(id);
    if (!instance) return;
    this.recordBefore('instances', id);
    if (patch.transform) instance.transform = patch.transform.clone();
    if (patch.name !== undefined) instance.name = patch.name;
    if ('tag' in patch) instance.tag = patch.tag;
    if ('material' in patch) instance.material = patch.material;
    if (patch.hidden !== undefined) instance.hidden = patch.hidden;
    if (patch.locked !== undefined) instance.locked = patch.locked;
    if (patch.definition !== undefined) instance.definition = patch.definition;
    this.touch();
    this.changes.changedInstances.add(id);
  }

  addNote(anchor: TextNote['anchor'], position: TextNote['position'], text: string, id = this.nextId++): TextNote {
    this.recordBefore('notes', id);
    this.nextId = Math.max(this.nextId, id + 1);
    const note: TextNote = { id, ...(anchor && { anchor }), position, text };
    this.notes.set(id, cloneNote(note));
    this.touch();
    this.changes.changedNotes.add(id);
    return this.notes.get(id)!;
  }

  updateNote(id: number, patch: { text?: string; position?: TextNote['position']; anchor?: TextNote['anchor'] }): void {
    const current = this.notes.get(id);
    if (!current) return;
    this.recordBefore('notes', id);
    this.notes.set(
      id,
      cloneNote({
        ...current,
        ...(patch.text !== undefined && { text: patch.text }),
        ...(patch.position && { position: patch.position }),
        ...(patch.anchor && { anchor: patch.anchor }),
      }),
    );
    this.touch();
    this.changes.changedNotes.add(id);
  }

  removeNote(id: number): void {
    if (!this.notes.has(id)) return;
    this.recordBefore('notes', id);
    this.notes.delete(id);
    this.touch();
    this.changes.changedNotes.add(id);
  }

  private dropDimensions(kind: 'vertex' | 'edgeMid', id: number): void {
    if (this.restoring) return;
    for (const n of [...this.notes.values()]) if (n.anchor && anchorUses(n.anchor, kind, id)) this.removeNote(n.id);
    for (const d of [...this.dimensions.values()]) {
      if (anchorUses(d.a, kind, id) || anchorUses(d.b, kind, id)) this.removeDimension(d.id);
    }
  }

  // ------------------------------------------------------------------ scenes

  /** Replaces the model's scene list. Every scene edit goes through here, so it undoes as one step. */
  setScenes(scenes: readonly Scene[]): void {
    const next = scenes.map(cloneScene);
    if (JSON.stringify(next) === JSON.stringify(this.registry.scenes)) return;
    this.recordBefore('scenes', 0);
    this.registry.scenes = next;
    for (const s of next) this.registry.nextId = Math.max(this.registry.nextId, s.id + 1);
    this.touch();
    this.changes.scenesChanged = true;
  }

  // -------------------------------------------------------- section planes

  /** Adds a section plane. An active one makes every other plane of this container inactive. */
  addSection(
    origin: SectionPlane['origin'],
    normal: SectionPlane['normal'],
    name = 'Section',
    active = true,
    id = this.nextId++,
    hidden = false,
  ): SectionPlane {
    this.recordBefore('sections', id);
    this.nextId = Math.max(this.nextId, id + 1);
    if (active) this.deactivateSectionsExcept(id);
    const section: SectionPlane = cloneSection({ id, origin, normal: unit(normal), active, name, hidden });
    this.sections.set(id, section);
    this.touch();
    this.changes.changedSections.add(id);
    return section;
  }

  /** Moves, turns, renames, shows or hides a plane, or makes it active (which makes the others inactive). */
  updateSection(id: number, patch: Partial<Omit<SectionPlane, 'id'>>): void {
    const current = this.sections.get(id);
    if (!current) return;
    const next = cloneSection({ ...current, ...patch, ...(patch.normal && { normal: unit(patch.normal) }) });
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    if (next.active && !current.active) this.deactivateSectionsExcept(id);
    this.recordBefore('sections', id);
    this.sections.set(id, next);
    this.touch();
    this.changes.changedSections.add(id);
  }

  removeSection(id: number): void {
    if (!this.sections.has(id)) return;
    this.recordBefore('sections', id);
    this.sections.delete(id);
    this.touch();
    this.changes.changedSections.add(id);
  }

  /** The active section plane of this container, if any. */
  get activeSection(): SectionPlane | undefined {
    for (const s of this.sections.values()) if (s.active) return s;
    return undefined;
  }

  private deactivateSectionsExcept(id: number): void {
    for (const other of [...this.sections.values()])
      if (other.id !== id && other.active) this.updateSection(other.id, { active: false });
  }

  // ---------------------------------------------------------------- guides

  addGuideLine(origin: Vector3, dir: Vector3, id = this.nextId++): Guide {
    this.recordBefore('guides', id);
    this.nextId = Math.max(this.nextId, id + 1);
    const guide: Guide = { id, kind: 'line', origin: origin.clone(), dir: dir.clone().normalize() };
    this.guides.set(id, guide);
    this.touch();
    this.changes.noteGuideAdded(id);
    return guide;
  }

  addGuidePoint(position: Vector3, from?: Vector3, id = this.nextId++): Guide {
    this.recordBefore('guides', id);
    this.nextId = Math.max(this.nextId, id + 1);
    const guide: Guide = { id, kind: 'point', position: position.clone(), ...(from && { from: from.clone() }) };
    this.guides.set(id, guide);
    this.touch();
    this.changes.noteGuideAdded(id);
    return guide;
  }

  removeGuide(id: number): void {
    if (!this.guides.has(id)) return;
    this.recordBefore('guides', id);
    this.guides.delete(id);
    this.touch();
    this.changes.noteGuideRemoved(id);
  }

  setEdgeFlags(e: Edge, soft: boolean, hidden: boolean): void {
    if (e.soft === soft && e.hidden === hidden) return;
    this.recordBefore('edges', e.id);
    e.soft = soft;
    e.hidden = hidden;
    this.markEdgeModified(e);
  }

  setEdgeCurveId(e: Edge, curveId: string | undefined): void {
    if (e.curveId === curveId) return;
    this.recordBefore('edges', e.id);
    e.curveId = curveId;
    this.markEdgeModified(e);
  }

  setFaceNormal(face: Face, normal: Vector3): void {
    if (face.normal.equals(normal)) return;
    this.recordBefore('faces', face.id);
    face.normal.copy(normal);
    this.markFaceModified(face);
    this.spatialHash.addFace(face);
  }

  setFaceMaterials(face: Face, front: string | undefined, back: string | undefined): void {
    if (face.frontMaterial === front && face.backMaterial === back) return;
    this.recordBefore('faces', face.id);
    face.frontMaterial = front;
    face.backMaterial = back;
    this.markFaceModified(face);
  }

  // ------------------------------------------------------------ whole-state

  /** Empties the container. Used by `restore`. */
  clear(): void {
    for (const id of this.vertices.keys()) {
      this.recordBefore('vertices', id);
      this.changes.noteRemoved('vertices', id);
    }
    for (const id of this.edges.keys()) {
      this.recordBefore('edges', id);
      this.changes.noteRemoved('edges', id);
    }
    for (const id of this.faces.keys()) {
      this.recordBefore('faces', id);
      this.changes.noteRemoved('faces', id);
    }
    for (const id of this.curves.keys()) {
      this.recordBefore('curves', id);
      this.changes.noteCurveRemoved(id);
    }
    this.vertices.clear();
    this.edges.clear();
    this.faces.clear();
    for (const id of this.guides.keys()) {
      this.recordBefore('guides', id);
      this.changes.noteGuideRemoved(id);
    }
    for (const id of this.dimensions.keys()) {
      this.recordBefore('dimensions', id);
      this.changes.changedDimensions.add(id);
    }
    for (const id of this.notes.keys()) {
      this.recordBefore('notes', id);
      this.changes.changedNotes.add(id);
    }
    for (const id of this.groups.keys()) {
      this.recordBefore('groups', id);
      this.changes.changedGroups.add(id);
    }
    for (const id of this.instances.keys()) {
      this.recordBefore('instances', id);
      this.changes.changedInstances.add(id);
    }
    for (const id of this.sections.keys()) {
      this.recordBefore('sections', id);
      this.changes.changedSections.add(id);
    }
    this.sections.clear();
    this.groups.clear();
    this.instances.clear();
    this.curves.clear();
    this.guides.clear();
    this.dimensions.clear();
    this.notes.clear();
    this.pendingIndex = null;
    this.hash.clear();
    this.nextId = 1;
    this.touch();
  }

  /** Marks the container as wholly replaced (after `clear` + rebuild). */
  markReset(): void {
    this.changes = new ChangeSet();
    this.changes.reset = true;
    this.touch();
  }

  private touch(): void {
    this.revision++;
  }

  private recordBefore(kind: TrackedKind, id: number | string): void {
    const tracking = this.trackingSet();
    if (!tracking) return;
    if (kind === 'scenes') {
      if (!tracking.scenes.has(0)) tracking.scenes.set(0, this.scenesState());
    } else if (kind === 'sections') {
      const key = Number(id);
      if (!tracking.sections.has(key)) tracking.sections.set(key, this.sectionState(key));
    } else if (kind === 'materials') {
      const key = String(id);
      if (!tracking.materials.has(key)) tracking.materials.set(key, this.materialState(key));
    } else if (kind === 'tags') {
      const key = Number(id);
      if (!tracking.tags.has(key)) tracking.tags.set(key, this.tagState(key));
    } else if (kind === 'groups') {
      const key = Number(id);
      if (!tracking.groups.has(key)) tracking.groups.set(key, this.groupState(key));
    } else if (kind === 'instances') {
      const key = Number(id);
      if (!tracking.instances.has(key)) tracking.instances.set(key, this.instanceState(key));
    } else if (kind === 'definitions') {
      const key = Number(id);
      if (!tracking.definitions.has(key)) tracking.definitions.set(key, this.definitionState(key));
    } else if (kind === 'notes') {
      const key = Number(id);
      if (!tracking.notes.has(key)) tracking.notes.set(key, this.noteState(key));
    } else if (kind === 'dimensions') {
      const key = Number(id);
      if (!tracking.dimensions.has(key)) tracking.dimensions.set(key, this.dimensionState(key));
    } else if (kind === 'guides') {
      const key = Number(id);
      if (!tracking.guides.has(key)) tracking.guides.set(key, this.guideState(key));
    } else if (kind === 'curves') {
      const key = String(id);
      if (!tracking.curves.has(key)) tracking.curves.set(key, this.curveState(key));
    } else {
      const key = Number(id);
      if (kind === 'vertices') {
        if (!tracking.vertices.has(key)) tracking.vertices.set(key, this.vertexState(key));
      } else if (kind === 'edges') {
        if (!tracking.edges.has(key)) tracking.edges.set(key, this.edgeState(key));
      } else if (!tracking.faces.has(key)) {
        tracking.faces.set(key, this.faceState(key));
      }
    }
  }

  private vertexState(id: number): VertexState | null {
    const vertex = this.vertices.get(id);
    return vertex ? { id, position: vertex.position.toArray() as Point3 } : null;
  }

  private edgeState(id: number): EdgeState | null {
    const edge = this.edges.get(id);
    return edge
      ? {
          id,
          start: edge.start.id,
          end: edge.end.id,
          soft: edge.soft,
          hidden: edge.hidden,
          ...(edge.curveId && { curveId: edge.curveId }),
        }
      : null;
  }

  private faceState(id: number): FaceState | null {
    const face = this.faces.get(id);
    return face
      ? {
          id,
          outer: face.outer.map((v) => v.id),
          inner: face.inner.map((loop) => loop.map((v) => v.id)),
          normal: face.normal.toArray() as Point3,
          ...(face.frontMaterial !== undefined && { frontMaterial: face.frontMaterial }),
          ...(face.backMaterial !== undefined && { backMaterial: face.backMaterial }),
        }
      : null;
  }

  private materialState(id: string): Material | null {
    const m = this.registry.materials.get(id);
    return m ? structuredClone(m) : null;
  }

  private tagState(id: number): Tag | null {
    const tag = this.registry.tags.get(id);
    return tag ? { ...tag } : null;
  }

  private groupState(id: number): GroupState | null {
    const g = this.groups.get(id);
    return g
      ? {
          id,
          group: g,
          name: g.name,
          ...(g.tag !== undefined && { tag: g.tag }),
          ...(g.material !== undefined && { material: g.material }),
          hidden: g.hidden,
          locked: g.locked,
          transform: matrixToArray(g.transform),
        }
      : null;
  }

  private instanceState(id: number): InstanceState | null {
    const i = this.instances.get(id);
    return i
      ? {
          id,
          definition: i.definition,
          name: i.name,
          ...(i.tag !== undefined && { tag: i.tag }),
          ...(i.material !== undefined && { material: i.material }),
          hidden: i.hidden,
          locked: i.locked,
          transform: matrixToArray(i.transform),
        }
      : null;
  }

  private definitionState(id: number): DefinitionState | null {
    const d = this.registry.definitions.get(id);
    return d ? { id, name: d.name, entities: d.entities } : null;
  }

  private scenesState(): Scene[] {
    return this.registry.scenes.map(cloneScene);
  }

  private sectionState(id: number): SectionPlane | null {
    const section = this.sections.get(id);
    return section ? cloneSection(section) : null;
  }

  private noteState(id: number): TextNote | null {
    const note = this.notes.get(id);
    return note ? cloneNote(note) : null;
  }

  private dimensionState(id: number): Dimension | null {
    const dimension = this.dimensions.get(id);
    return dimension ? cloneDimension(dimension) : null;
  }

  private guideState(id: number): GuideState | null {
    const guide = this.guides.get(id);
    if (!guide) return null;
    if (guide.kind === 'line') {
      return { id, kind: 'line', origin: guide.origin.toArray() as Point3, dir: guide.dir.toArray() as Point3 };
    }
    return {
      id,
      kind: 'point',
      position: guide.position.toArray() as Point3,
      ...(guide.from && { from: guide.from.toArray() as Point3 }),
    };
  }

  private curveState(id: string): CurveState | null {
    const curve = this.curves.get(id);
    return curve
      ? {
          id,
          kind: curve.kind,
          center: curve.center.toArray() as Point3,
          normal: curve.normal.toArray() as Point3,
          radius: curve.radius,
        }
      : null;
  }
}

function emptyEntityStateSet(): EntityStateSet {
  return {
    vertices: new Map(),
    edges: new Map(),
    faces: new Map(),
    curves: new Map(),
    guides: new Map(),
    dimensions: new Map(),
    notes: new Map(),
    groups: new Map(),
    instances: new Map(),
    definitions: new Map(),
    tags: new Map(),
    materials: new Map(),
    sections: new Map(),
    scenes: new Map(),
  };
}

function compareEntityStates(previous: EntityStateSet, next: EntityStateSet): ChangeSet {
  const changes = new ChangeSet();
  compareNumeric(previous.vertices, next.vertices, changes, 'vertices');
  compareNumeric(previous.edges, next.edges, changes, 'edges');
  compareNumeric(previous.faces, next.faces, changes, 'faces');
  for (const [id, before] of previous.curves) {
    const after = next.curves.get(id) ?? null;
    if (!before && after) changes.noteCurveAdded(id);
    else if (before && !after) changes.noteCurveRemoved(id);
    else if (before && after && JSON.stringify(before) !== JSON.stringify(after)) changes.noteCurveModified(id);
  }
  for (const [id, before] of previous.guides) {
    const after = next.guides.get(id) ?? null;
    if (!before && after) changes.noteGuideAdded(id);
    else if (before && !after) changes.noteGuideRemoved(id);
    else if (before && after && JSON.stringify(before) !== JSON.stringify(after)) {
      changes.noteGuideRemoved(id);
      changes.noteGuideAdded(id);
    }
  }
  for (const [id, before] of previous.dimensions) {
    const after = next.dimensions.get(id) ?? null;
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.changedDimensions.add(id);
  }
  for (const [id, before] of previous.notes) {
    const after = next.notes.get(id) ?? null;
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.changedNotes.add(id);
  }
  for (const [id, before] of previous.materials)
    if (JSON.stringify(before) !== JSON.stringify(next.materials.get(id) ?? null)) changes.changedMaterials.add(id);
  if (previous.scenes.has(0) && JSON.stringify(previous.scenes.get(0)) !== JSON.stringify(next.scenes.get(0)))
    changes.scenesChanged = true;
  for (const [id, before] of previous.sections)
    if (JSON.stringify(before) !== JSON.stringify(next.sections.get(id) ?? null)) changes.changedSections.add(id);
  for (const [id, before] of previous.tags)
    if (JSON.stringify(before) !== JSON.stringify(next.tags.get(id) ?? null)) changes.changedTags.add(id);
  const plain = (s: object | null) =>
    JSON.stringify(s, (key, value) => (key === 'group' || key === 'entities' ? undefined : value));
  for (const [id, before] of previous.groups)
    if (plain(before) !== plain(next.groups.get(id) ?? null)) changes.changedGroups.add(id);
  for (const [id, before] of previous.instances)
    if (plain(before) !== plain(next.instances.get(id) ?? null)) changes.changedInstances.add(id);
  for (const [id, before] of previous.definitions) {
    const after = next.definitions.get(id) ?? null;
    if (plain(before) !== plain(after) || before?.entities !== after?.entities) changes.changedDefinitions.add(id);
  }
  return changes;
}

function compareNumeric<T extends { id: number }>(
  previous: Map<number, T | null>,
  next: Map<number, T | null>,
  changes: ChangeSet,
  kind: 'vertices' | 'edges' | 'faces',
): void {
  for (const [id, before] of previous) {
    const after = next.get(id) ?? null;
    if (!before && after) changes.noteAdded(kind, id);
    else if (before && !after) changes.noteRemoved(kind, id);
    else if (before && after && JSON.stringify(before) !== JSON.stringify(after)) changes.noteModified(kind, id);
  }
}

function unit(v: readonly number[]): [number, number, number] {
  const length = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  return [v[0]! / length, v[1]! / length, v[2]! / length];
}
