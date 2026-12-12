import { Plane, Vector3, type Ray } from 'three';
import type { Edge } from '../core/Edge';
import type { Model } from '../core/Model';
import { IN_PLANE_EPS } from '../core/tolerance';
import type { Vertex } from '../core/Vertex';
import type { CameraController } from './CameraController';
import {
  INTERSECT_TOL,
  lineLineIntersection,
  lineRayClosest,
  lineSegmentIntersection,
  onOutlinedFace,
  parallelUnit,
} from './inferenceMath';
import type { MarkerShape } from './markers';
import type { PickResult, Picker } from './Picker';
import { AXIS_ROLES, type AxisRole, type SpaceRole } from './theme';

export type { MarkerShape };

/** The colour role of a snap: what it is, which each theme draws in its own colour. */
export type InferenceRole = Extract<SpaceRole, 'snapPoint' | 'snapOn' | 'guide' | 'parallel' | 'free' | AxisRole>;

export type InferenceKind =
  | 'endpoint'
  | 'midpoint'
  | 'intersection'
  | 'center'
  | 'onEdge'
  | 'onFace'
  | 'axis'
  | 'onAxis'
  | 'parallel'
  | 'perpendicular'
  | 'tracking'
  | 'guide'
  | 'guidePoint'
  | 'ground'
  | 'onLine'
  /** Alt is held: the point of the face under the pointer, or of the fallback plane, with no snap. */
  | 'free';

export interface GuideLine {
  from: Vector3;
  to: Vector3;
  role: InferenceRole;
  /** Dotted: drawn from a tracked point rather than from the start point. */
  dashed: boolean;
}

export interface InferenceResult {
  point: Vector3;
  kind: InferenceKind;
  shape: MarkerShape;
  role: InferenceRole;
  tooltip: string;
  /** Set when the point is constrained to a line (an axis, a parallel, a tracking guide). */
  line?: { origin: Vector3; dir: Vector3 };
  /**
   * The role of the snap direction that gave `line`: what a rubber band along it is drawn in. Unset
   * for a tool's own line, which is no snap direction.
   */
  lineRole?: InferenceRole;
  /** With the `bar` shape: the axis it lies along, in the edited container's space. */
  barDir?: Vector3;
  /** Set when the point is constrained to a plane. */
  plane?: { normal: Vector3; d: number };
  guides: GuideLine[];
  /**
   * Set when a crossing turned out to be this corner of the edited container: the pointer is
   * outside the vertex pick radius, so the pick result does not have it.
   */
  vertex?: Vertex;
  /** True when a lock (arrow key or Shift) forced this result. */
  locked?: boolean;
  /**
   * Set when the result comes from a point, edge or face of the model, in any container: not from
   * the empty ground or space, the origin, an axis or a guide.
   */
  onModel?: boolean;
}

export interface InferenceContext {
  /** Where the tool's current operation started, if it has started. */
  start: Vector3 | null;
  /** A shape tool's drawing plane: "on face" and the fallback land on it instead. */
  plane?: { normal: Vector3; d: number } | null;
  /**
   * Constrains the result to a line (Push/Pull: the face normal through the click). A snapped
   * point elsewhere in the model, or else the point of a face under the pointer, is projected
   * onto the line; without one, the point is the closest point on the line to the pointer ray.
   */
  line?: { origin: Vector3; dir: Vector3 } | null;
  /** With `line`: faces of the edited container not to snap onto (the ones a push changes). */
  ignoreFaces?: ReadonlySet<number>;
  /**
   * With `line`: points on it that the result snaps to when the pointer is within the pick radius
   * of one on screen (Push/Pull: the far face of the solid), each with its tooltip. A point snap
   * elsewhere in the model that lands at another place on the line wins over them.
   */
  stops?: readonly { point: Vector3; tooltip: string }[];
  /**
   * Limits the result to the visible face under the pointer (Align's pivot): a point or edge snap
   * counts only where it lies on that face, and otherwise the result is the point of the face
   * ("On Face"). None where there is no face. Locks, direction guides and tracking do not apply.
   */
  onSurface?: boolean;
}

export interface InferenceOptions {
  /** Pick radius for the pointer type, in CSS px. */
  radius: number;
  /** True while Shift (or its on-screen equivalent) is held: lock the current inference. */
  lockHeld: boolean;
  /**
   * True while Alt (or its on-screen equivalent) is held: no point or direction snaps. The point is
   * where the pointer ray meets the face under it or the fallback plane, or the closest point on a
   * lock or a tool's line. Absent means false.
   */
  free?: boolean;
  /** Event time in ms, for the hover timers. */
  time: number;
}

/** The snaps that are a point of the geometry or on an edge of it. */
const POINT_SNAPS: ReadonlySet<InferenceKind> = new Set([
  'endpoint',
  'midpoint',
  'center',
  'guidePoint',
  'onEdge',
  'intersection',
]);

const AXIS_NAMES = ['Red', 'Green', 'Blue'] as const;
const AXIS_DIRS = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)] as const;

/** How long the pointer must rest on a point before it is remembered for tracking. */
export const TRACK_DWELL_MS = 500;
/** How long it must rest on an edge before that edge becomes the parallel/perpendicular reference. */
export const EDGE_DWELL_MS = 350;
const MAX_TRACKED = 2;
/** Guide lines snap from further away than points do: this many pick radii. */
const LINE_RADIUS_FACTOR = 1.6;
/** Hits further than this many view distances away are not usable as drawing points. */
const MAX_PLANE_DISTANCES = 50;
/**
 * A view is nearly level when its direction's blue part is smaller than this (about 15° up or down):
 * a level drawing plane is then close to edge-on, and an upright one is used.
 */
export const HORIZONTAL_VIEW = 0.25;
/** Directions this close to the viewing direction (cosine) are end-on: aiming at them is meaningless. */
const END_ON = 0.97;

type LineKind = 'axis' | 'originAxis' | 'parallel' | 'perpendicular' | 'tracking' | 'guide';

/** A direction the cursor can snap to: a line through `origin`. */
interface LineDef {
  kind: LineKind;
  origin: Vector3;
  dir: Vector3;
  role: InferenceRole;
  tooltip: string;
  /** Where the guide line is drawn from (the start point, or the tracked point). */
  guideFrom: Vector3;
}

type Lock =
  | { line: LineDef }
  | { plane: { normal: Vector3; d: number; tooltip: string; shape: MarkerShape; role: InferenceRole } };

interface Dwell {
  key: string;
  since: number;
}

/**
 * Turns what is under the cursor into a drawing point.
 *
 * Order of preference: endpoint, midpoint, the origin, intersection, on edge, then directions
 * from the start point (axes, parallel and perpendicular to the last hovered edge), the origin
 * axes themselves and remembered points ("tracking"), then on face, then the drawing plane. Directions
 * beat "on face": faces cover most of a drawing, so the other order would make axis snapping unreachable over a face.
 *
 * The engine is stateful: it holds locks (arrow keys, Shift), the remembered points
 * and the reference edge. Tools call `clearLocks` after each committed step and
 * `reset` when they stop.
 */
export class InferenceEngine {
  private arrowLock: LineDef | null = null;
  private shiftLock: Lock | null = null;
  private tracked: Vector3[] = [];
  private referenceEdge: Edge | null = null;
  private last: InferenceResult | null = null;
  private pointDwell: Dwell = { key: '', since: 0 };
  private edgeDwell: Dwell = { key: '', since: 0 };

  constructor(
    private readonly camera: CameraController,
    private readonly picker: Picker,
    private readonly model: Model,
  ) {}

  // ----------------------------------------------------------------- state

  get trackedPoints(): readonly Vector3[] {
    return this.tracked;
  }

  get edgeReference(): Edge | null {
    return this.referenceEdge;
  }

  /** True while an arrow-key or Shift lock is active. */
  get locked(): boolean {
    return this.arrowLock !== null || this.shiftLock !== null;
  }

  /** The line the pointer is locked to, if any. */
  get lockedLine(): { origin: Vector3; dir: Vector3 } | null {
    const line = this.arrowLock ?? (this.shiftLock && 'line' in this.shiftLock ? this.shiftLock.line : null);
    return line ? { origin: line.origin, dir: line.dir } : null;
  }

  /** Drops the arrow-key and Shift locks. Called after each committed step. */
  clearLocks(): void {
    this.arrowLock = null;
    this.shiftLock = null;
  }

  /** Forgets everything: locks, remembered points and the reference edge. */
  reset(): void {
    this.clearLocks();
    this.tracked = [];
    this.referenceEdge = null;
    this.last = null;
    this.pointDwell = { key: '', since: 0 };
    this.edgeDwell = { key: '', since: 0 };
  }

  /**
   * Arrow keys: → red, ← green, ↑ blue lock the direction from `start`; ↓ locks parallel (or, if
   * perpendicular is showing, perpendicular) to the reference edge. Pressing the same key again
   * unlocks.
   */
  lockAxis(axis: 'x' | 'y' | 'z' | 'parallel', start: Vector3 | null): void {
    if (!start) return;
    let wanted: LineDef | null = null;
    if (axis === 'parallel') {
      // The user asked for the edge direction explicitly, so axis-aligned edges count too.
      const lines = this.edgeLines(start, true);
      const kind = this.last?.kind === 'perpendicular' ? 'perpendicular' : 'parallel';
      wanted = lines.find((l) => l.kind === kind) ?? lines[0] ?? null;
    } else {
      wanted = this.axisLine({ x: 0, y: 1, z: 2 }[axis], start);
    }
    if (!wanted) return;
    const current = this.arrowLock;
    const same = current && current.kind === wanted.kind && parallelUnit(current.dir, wanted.dir);
    this.shiftLock = null;
    this.arrowLock = same ? null : wanted;
  }

  // ------------------------------------------------------------------ infer

  infer(pick: PickResult, x: number, y: number, ctx: InferenceContext, opts: InferenceOptions): InferenceResult | null {
    if (opts.free) return this.inferFreely(pick, x, y, ctx, opts);
    if (ctx.onSurface) {
      this.last = null; // nothing here for a later Shift to lock on to
      return this.computeOnSurface(pick, x, y, opts);
    }
    this.updateShiftLock(opts.lockHeld);
    this.updateEdgeReference(pick, opts.time);

    if (ctx.line) {
      const surfaces = { ignore: ctx.ignoreFaces };
      const along = this.computeOnLine(ctx.line, this.withForeignSnap(pick, x, y, opts), x, y, opts, surfaces);
      const onLine = this.lineStop(ctx.stops, along, x, y, opts) ?? along;
      this.last = onLine;
      return onLine;
    }
    let result = this.compute(pick, x, y, ctx, opts);
    // A locked result may be a point projected onto the lock, which the pointer is not resting on.
    if (this.rememberPoint(result?.locked ? null : result, opts.time)) result = this.compute(pick, x, y, ctx, opts); // new guides
    this.last = result;
    return result;
  }

  /**
   * The result with no snaps (Alt held). A lock made before still holds the point to its line or
   * plane, from the pointer ray alone; otherwise the point is that of the face under the pointer or
   * of the fallback plane, found as for "On Face". Nothing is locked or remembered meanwhile: there
   * is no snap for Shift to lock on to, and resting on a point or an edge starts no timer.
   */
  private inferFreely(
    pick: PickResult,
    x: number,
    y: number,
    ctx: InferenceContext,
    opts: InferenceOptions,
  ): InferenceResult | null {
    this.last = null;
    this.updateShiftLock(opts.lockHeld); // drops a lock when Shift is let go, makes none with nothing to lock
    this.pointDwell = { key: '', since: opts.time };
    this.edgeDwell = { key: '', since: opts.time };

    if (ctx.onSurface) {
      const surface = this.picker.surfaceAt(x, y);
      return surface ? freely(surface.point, { onModel: true }) : null;
    }
    const ray = this.picker.ray(x, y);
    if (ctx.line) {
      const dir = ctx.line.dir.clone().normalize();
      const point = lineRayClosest(ctx.line.origin, dir, ray);
      return point ? { ...freely(point), line: { origin: ctx.line.origin, dir } } : null;
    }
    const locked = this.computeLocked(pick, x, y, opts);
    if (locked) return locked;
    const surface = this.facePoint(this.faceBehind(pick), ray, ctx);
    return surface && freely(surface.point, surface);
  }

  /** The pick as a face pick where a face lies under the pointer, though a vertex or an edge was picked. */
  private faceBehind(pick: PickResult): PickResult {
    if (pick.kind === 'face' || pick.kind === 'node' || !pick.faceHit) return pick;
    return { ...pick, kind: 'face', face: pick.faceHit.face, point: pick.faceHit.point.clone() };
  }

  private updateShiftLock(held: boolean): void {
    if (!held) {
      this.shiftLock = null;
      return;
    }
    if (this.shiftLock || this.arrowLock || !this.last) return;
    const r = this.last;
    if (r.line) this.shiftLock = { line: this.lineFromResult(r) };
    else if (r.plane) this.shiftLock = { plane: { ...r.plane, tooltip: r.tooltip, shape: r.shape, role: r.role } };
  }

  private lineFromResult(r: InferenceResult): LineDef {
    const kind: LineKind =
      r.kind === 'axis' || r.kind === 'parallel' || r.kind === 'perpendicular' || r.kind === 'guide'
        ? r.kind
        : r.kind === 'onAxis'
          ? 'axis'
          : 'tracking';
    return {
      kind,
      origin: r.line!.origin,
      dir: r.line!.dir,
      role: r.lineRole ?? r.role,
      tooltip: r.tooltip,
      guideFrom: r.guides[0]?.from ?? r.line!.origin,
    };
  }

  private updateEdgeReference(pick: PickResult, time: number): void {
    if (this.referenceEdge && !this.model.activeEntities.edges.has(this.referenceEdge.id)) this.referenceEdge = null;
    if (pick.kind !== 'edge' || !pick.edge) {
      this.edgeDwell = { key: '', since: time };
      return;
    }
    const key = String(pick.edge.id);
    if (this.edgeDwell.key !== key) this.edgeDwell = { key, since: time };
    else if (time - this.edgeDwell.since >= EDGE_DWELL_MS) this.referenceEdge = pick.edge;
  }

  /** Remembers a point the pointer has rested on. Returns true when a new one was added. */
  private rememberPoint(r: InferenceResult | null, time: number): boolean {
    if (!r || (r.kind !== 'endpoint' && r.kind !== 'midpoint')) {
      this.pointDwell = { key: '', since: time };
      return false;
    }
    const key = r.point
      .toArray()
      .map((v) => v.toFixed(3))
      .join(',');
    if (this.pointDwell.key !== key) {
      this.pointDwell = { key, since: time };
      return false;
    }
    if (time - this.pointDwell.since < TRACK_DWELL_MS) return false;
    if (this.tracked.some((p) => p.distanceTo(r.point) < INTERSECT_TOL)) return false;
    this.tracked.push(r.point.clone());
    if (this.tracked.length > MAX_TRACKED) this.tracked.shift();
    return true;
  }

  // ---------------------------------------------------------------- compute

  private compute(
    pick: PickResult,
    x: number,
    y: number,
    ctx: InferenceContext,
    opts: InferenceOptions,
  ): InferenceResult | null {
    pick = this.withForeignSnap(pick, x, y, opts);
    return this.computeLocked(pick, x, y, opts) ?? this.computeFree(pick, x, y, ctx, opts);
  }

  /** Geometry the tool cannot pick (other containers, the insides of groups) still gives snaps. */
  private withForeignSnap(pick: PickResult, x: number, y: number, opts: InferenceOptions): PickResult {
    if (pick.kind === 'vertex' || pick.kind === 'edge') return pick;
    return this.picker.foreignSnap(x, y, opts.radius) ?? pick;
  }

  /** The snap under the pointer, with no lock applied. */
  private computeFree(
    pick: PickResult,
    x: number,
    y: number,
    ctx: InferenceContext,
    opts: InferenceOptions,
  ): InferenceResult | null {
    const ray = this.picker.ray(x, y);
    const lineRadius = opts.radius * LINE_RADIUS_FACTOR;

    if (pick.kind === 'vertex' && pick.point) return onModel(endpoint(pick.point));

    if (pick.kind === 'edge' && pick.edge && pick.point) {
      const mid = pick.edge.start.position.clone().add(pick.edge.end.position).multiplyScalar(0.5);
      const s = this.picker.project(mid);
      if (s && Math.hypot(s.x - x, s.y - y) <= opts.radius) {
        return onModel({
          point: mid,
          kind: 'midpoint',
          shape: 'triangle',
          role: 'snapPoint',
          tooltip: 'Midpoint',
          guides: [],
        });
      }
    }

    const guidePoint = this.nearestGuidePoint(x, y, opts.radius);
    if (guidePoint) return guidePoint;

    const center = this.curveCenter(pick);
    if (center) {
      const s = this.picker.project(center);
      if (s && Math.hypot(s.x - x, s.y - y) <= opts.radius) {
        return onModel({
          point: center,
          kind: 'center',
          shape: 'circle',
          role: 'snapPoint',
          tooltip: 'Center',
          guides: [],
        });
      }
    }

    const origin = this.originPoint();
    if (this.screenDistance(origin, x, y) <= opts.radius && !this.behindFace(pick, ray, origin)) {
      return { point: origin, kind: 'endpoint', shape: 'ringDot', role: 'snapPoint', tooltip: 'Origin', guides: [] };
    }

    const lines = this.candidateLines(ctx.start, ctx.plane);

    const crossing = this.intersections(pick, lines, x, y, lineRadius);
    if (crossing) return crossing;

    if (pick.kind === 'edge' && pick.point) {
      return onModel({
        point: pick.point,
        kind: 'onEdge',
        shape: 'hourglass',
        role: 'snapOn',
        tooltip: 'On Edge',
        guides: [],
      });
    }

    const along = this.nearestLine(lines, ray, x, y, lineRadius, pick);
    if (along) return along;

    return this.facePoint(pick, ray, ctx);
  }

  /**
   * "On Face" and the fallback: the point of the face or group face under the pointer, or, with
   * nothing there, of the tool's drawing plane or the ground. No snap of any kind.
   */
  private facePoint(pick: PickResult, ray: Ray, ctx: InferenceContext): InferenceResult | null {
    if (pick.kind === 'face' && pick.point && pick.face) {
      const plane = ctx.plane ?? { normal: pick.face.normal.clone(), d: pick.face.d };
      const point = ctx.plane ? ray.intersectPlane(new Plane(plane.normal, -plane.d), new Vector3()) : pick.point;
      if (point) return onFace(point, plane);
    }

    // A face of a group or component under the pointer: its point, not the ground behind it.
    if (pick.kind === 'node' && pick.point && pick.surfaceNormal) {
      const normal = pick.surfaceNormal.clone();
      const plane = ctx.plane ?? { normal, d: normal.dot(pick.point) };
      const point = ctx.plane ? ray.intersectPlane(new Plane(plane.normal, -plane.d), new Vector3()) : pick.point;
      if (point) return onFace(point, plane);
    }

    return this.onDrawingPlane(ray, ctx.start, ctx.plane);
  }

  /**
   * Inference constrained to a line: points (endpoints, midpoints, centres, guide points, edges)
   * are projected onto it with a dotted guide from where they came; otherwise the pointer ray's
   * closest point on the line. With `surfaces` (a tool's own line) the point of a visible face
   * under the pointer is projected too, except on the faces in `ignore`, and a point hidden
   * behind a face is passed over.
   */
  private computeOnLine(
    line: { origin: Vector3; dir: Vector3 },
    pick: PickResult,
    x: number,
    y: number,
    opts: InferenceOptions,
    surfaces?: { ignore?: ReadonlySet<number> },
  ): InferenceResult | null {
    const dir = line.dir.clone().normalize();
    let snap = this.computeFree(pick, x, y, { start: null }, opts);
    const snaps: InferenceKind[] = ['endpoint', 'midpoint', 'center', 'guidePoint', 'onEdge', 'onAxis', 'intersection'];
    if (!snap || !snaps.includes(snap.kind) || (surfaces && this.picker.hiddenBySurface(snap.point))) {
      snap = surfaces ? this.onSurface(x, y, surfaces.ignore) : null;
    }
    if (snap) {
      const point = line.origin.clone().addScaledVector(dir, snap.point.clone().sub(line.origin).dot(dir));
      // A point snap's gold would not show as a thin line: its projection is drawn as a guide.
      const role = snap.role === 'snapPoint' ? 'guide' : snap.role;
      const guides =
        point.distanceTo(snap.point) > INTERSECT_TOL
          ? [{ from: snap.point.clone(), to: point, role, dashed: true }]
          : [];
      return {
        point,
        kind: snap.kind,
        shape: snap.shape,
        role: snap.role,
        barDir: snap.barDir,
        tooltip: snap.tooltip,
        line: { origin: line.origin, dir },
        guides,
        // A point projected from somewhere else is no longer on what it was found on.
        onModel: snap.onModel && point.distanceTo(snap.point) <= INTERSECT_TOL,
      };
    }
    const point = lineRayClosest(line.origin, dir, this.picker.ray(x, y));
    return point
      ? {
          point,
          kind: 'onLine',
          shape: 'none',
          role: 'parallel',
          tooltip: '',
          line: { origin: line.origin, dir },
          guides: [],
        }
      : null;
  }

  /**
   * The stop on the tool's line within the pick radius of the pointer, as a result along that line;
   * null when there is none, or when `along` snapped to a point that is somewhere else on the line.
   */
  private lineStop(
    stops: InferenceContext['stops'],
    along: InferenceResult | null,
    x: number,
    y: number,
    opts: InferenceOptions,
  ): InferenceResult | null {
    if (!stops?.length || !along?.line) return null;
    const pointSnap = POINT_SNAPS.has(along.kind) || along.kind === 'onAxis';
    for (const stop of stops) {
      if (pointSnap && along.point.distanceTo(stop.point) > INTERSECT_TOL) continue;
      const s = this.picker.project(stop.point);
      if (!s || Math.hypot(s.x - x, s.y - y) > opts.radius) continue;
      return { ...onFace(stop.point.clone()), tooltip: stop.tooltip, line: along.line };
    }
    return null;
  }

  /** The snap under the pointer if it lies on the visible face there, else that face's point. */
  private computeOnSurface(pick: PickResult, x: number, y: number, opts: InferenceOptions): InferenceResult | null {
    const surface = this.picker.surfaceAt(x, y);
    if (!surface) return null;
    const snap = this.computeFree(this.withForeignSnap(pick, x, y, opts), x, y, { start: null }, opts);
    if (snap && POINT_SNAPS.has(snap.kind) && onOutlinedFace(snap.point, surface.normal, surface.loops))
      return { ...snap, line: undefined, guides: [] };
    return onFace(surface.point);
  }

  /** The point of the visible face under the pointer, wherever it is nested, unless it is in `ignore`. */
  private onSurface(x: number, y: number, ignore?: ReadonlySet<number>): InferenceResult | null {
    const hit = this.picker.visibleSurface(x, y);
    if (!hit || (hit.face && ignore?.has(hit.face.id))) return null;
    return onFace(hit.point);
  }

  /**
   * A lock forces the result onto its line or plane, wherever the pointer is. On a locked line,
   * a point under the pointer is projected onto it, as for a tool's own line.
   */
  private computeLocked(pick: PickResult, x: number, y: number, opts: InferenceOptions): InferenceResult | null {
    const line = this.arrowLock ?? (this.shiftLock && 'line' in this.shiftLock ? this.shiftLock.line : null);
    if (line) {
      // A line seen end-on has no point under the pointer: the lock does nothing then.
      const closest = lineRayClosest(line.origin, line.dir, this.picker.ray(x, y));
      if (!closest) return null;
      // Free: the point nearest the pointer ray, not one projected from a snap.
      if (opts.free) return { ...this.lineResult(line, closest), locked: true };
      const on = this.computeOnLine(line, pick, x, y, opts)!;
      const along = this.lineResult(line, on.point);
      if (on.kind === 'onLine') return { ...along, locked: true };
      return { ...on, lineRole: line.role, guides: [...along.guides, ...on.guides], locked: true };
    }
    if (this.shiftLock && 'plane' in this.shiftLock) {
      const plane = this.shiftLock.plane;
      const p = this.picker.ray(x, y).intersectPlane(new Plane(plane.normal, -plane.d), new Vector3());
      if (p) {
        return {
          point: p,
          kind: plane.shape === 'none' ? 'ground' : 'onFace',
          shape: plane.shape,
          role: plane.role,
          tooltip: plane.tooltip,
          plane: { normal: plane.normal, d: plane.d },
          guides: [],
          locked: true,
        };
      }
    }
    return null;
  }

  private lineResult(def: LineDef, p: Vector3): InferenceResult {
    // Along an axis, or from a remembered point along one, the marker is a short bar on that axis.
    const bar = (AXIS_ROLES as readonly InferenceRole[]).includes(def.role);
    return {
      point: p,
      kind: def.kind === 'originAxis' ? 'onAxis' : def.kind,
      shape: bar ? 'bar' : 'none',
      role: def.role,
      barDir: bar ? def.dir : undefined,
      tooltip: def.tooltip,
      line: { origin: def.origin, dir: def.dir },
      lineRole: def.role,
      // An origin axis is drawn in the scene already: a marker on it, and no guide line.
      guides:
        def.kind === 'originAxis'
          ? []
          : [{ from: def.guideFrom, to: p, role: def.role, dashed: def.kind === 'tracking' || def.kind === 'guide' }],
    };
  }

  // ------------------------------------------------------------ line candidates

  private axisLine(i: number, start: Vector3): LineDef {
    return {
      kind: 'axis',
      origin: start,
      dir: AXIS_DIRS[i]!.clone(),
      role: AXIS_ROLES[i]!,
      tooltip: `On ${AXIS_NAMES[i]} Axis`,
      guideFrom: start,
    };
  }

  /**
   * Parallel and perpendicular to the reference edge, through `start`. Directions that
   * are already an axis are skipped (the axis snaps cover them) unless `includeAxisAligned`.
   */
  private edgeLines(start: Vector3, includeAxisAligned = false): LineDef[] {
    const e = this.referenceEdge;
    if (!e) return [];
    const along = e.directionFrom(e.start);
    // The plane through the edge and the start point. If the start is on the edge's line
    // that plane is undefined, so use the vertical one (or the ground for a vertical edge).
    const normal = new Vector3().crossVectors(along, start.clone().sub(e.start.position));
    if (normal.length() < 1e-6) normal.copy(Math.abs(along.z) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1));
    normal.normalize();
    const across = new Vector3().crossVectors(normal, along).normalize();

    const make = (dir: Vector3, kind: LineKind, tooltip: string): LineDef => ({
      kind,
      origin: start,
      dir,
      role: 'parallel',
      tooltip,
      guideFrom: start,
    });
    const out: LineDef[] = [];
    for (const [dir, kind, tooltip] of [
      [along, 'parallel', 'Parallel to Edge'],
      [across, 'perpendicular', 'Perpendicular to Edge'],
    ] as const) {
      if (!includeAxisAligned && AXIS_DIRS.some((a) => parallelUnit(a, dir))) continue;
      out.push(make(dir.clone(), kind, tooltip));
    }
    return out;
  }

  /** Every direction currently worth snapping to, from `start` and, with a tool's plane, on it. */
  private candidateLines(start: Vector3 | null, plane?: InferenceContext['plane']): LineDef[] {
    const out: LineDef[] = [...this.originAxes()];
    if (start) {
      AXIS_DIRS.forEach((_, i) => out.push(this.axisLine(i, start)));
      out.push(...this.edgeLines(start));
    }
    for (const guide of this.model.activeEntities.guides.values()) {
      if (guide.kind !== 'line') continue;
      out.push({
        kind: 'guide',
        origin: guide.origin,
        dir: guide.dir,
        role: 'guide',
        tooltip: 'On Guide',
        guideFrom: guide.origin,
      });
    }
    for (const point of this.tracked) {
      AXIS_DIRS.forEach((dir, i) => {
        // The same line as one from the start point adds nothing.
        const duplicate = start !== null && parallelUnit(dir, AXIS_DIRS[i]!) && onLine(start, point, dir);
        if (duplicate) return;
        out.push({
          kind: 'tracking',
          origin: point,
          dir: dir.clone(),
          role: AXIS_ROLES[i]!,
          tooltip: 'From Point',
          guideFrom: point,
        });
      });
    }
    return start && plane ? out.filter((line) => !leavesAt(line, start, plane.normal)) : out;
  }

  /** Where the world origin is, in the edited container's space. */
  private originPoint(): Vector3 {
    const origin = new Vector3();
    return this.model.activeContext.length ? origin.applyMatrix4(this.model.space.inverse) : origin;
  }

  /**
   * The three axes through the origin that the scene draws, in the edited container's space. They
   * hold no geometry, so only the engine knows them: lines to snap to, like guides.
   */
  private originAxes(): LineDef[] {
    const origin = this.originPoint();
    const inverse = this.model.activeContext.length ? this.model.space.inverse : null;
    return AXIS_DIRS.map((dir, i) => ({
      kind: 'originAxis',
      origin: origin.clone(),
      dir: inverse ? dir.clone().transformDirection(inverse) : dir.clone(),
      role: AXIS_ROLES[i]!,
      tooltip: `On ${AXIS_NAMES[i]} Axis`,
      guideFrom: origin.clone(),
    }));
  }

  /** True when a face of the edited container lies between the camera and `p`, a point near the cursor ray. */
  /** Whether a face under the pointer, of the edited container or of a group or component, hides `p`. */
  private behindFace(pick: PickResult, ray: Ray, p: Vector3): boolean {
    const nodeFace = pick.kind === 'node' && pick.surfaceNormal && pick.point;
    const distance = Math.min(
      pick.faceHit?.distance ?? Infinity,
      nodeFace ? pick.point!.clone().sub(ray.origin).dot(ray.direction) : Infinity,
    );
    if (distance === Infinity) return false;
    const depth = p.clone().sub(ray.origin).dot(ray.direction);
    return distance < depth - Math.max(depth * 2e-4, 0.5);
  }

  private nearestGuidePoint(x: number, y: number, radius: number): InferenceResult | null {
    let best: { p: Vector3; d: number } | null = null;
    for (const guide of this.model.activeEntities.guides.values()) {
      if (guide.kind !== 'point') continue;
      const d = this.screenDistance(guide.position, x, y);
      if (d <= radius && (!best || d < best.d)) best = { p: guide.position, d };
    }
    const hit = best as { p: Vector3; d: number } | null;
    return hit
      ? { point: hit.p.clone(), kind: 'guidePoint', shape: 'plus', role: 'guide', tooltip: 'Guide Point', guides: [] }
      : null;
  }

  /** The center of a curve the pointer is on, or has rested on long enough to reference. */
  private curveCenter(pick: PickResult): Vector3 | null {
    const edge = pick.kind === 'edge' ? pick.edge : undefined;
    const curveId = edge?.curveId ?? this.referenceEdge?.curveId;
    const curve = curveId ? this.model.activeEntities.curves.get(curveId) : undefined;
    return curve?.center ?? null;
  }

  private screenDistance(p: Vector3, x: number, y: number): number {
    const s = this.picker.project(p);
    return s ? Math.hypot(s.x - x, s.y - y) : Infinity;
  }

  /** The candidate direction whose guide passes closest to the cursor, within the radius. */
  private nearestLine(
    lines: LineDef[],
    ray: Ray,
    x: number,
    y: number,
    radius: number,
    pick: PickResult,
  ): InferenceResult | null {
    const rank: Record<LineKind, number> = {
      axis: 0,
      originAxis: 1,
      parallel: 1,
      perpendicular: 1,
      guide: 1,
      tracking: 2,
    };
    const forward = this.picker.localForward();
    let best: { def: LineDef; p: Vector3; d: number } | null = null;
    for (const def of lines) {
      if (Math.abs(def.dir.dot(forward)) > END_ON) continue; // end-on, for example the blue axis from above
      const p = lineRayClosest(def.origin, def.dir, ray);
      const fixed = def.kind === 'tracking' || def.kind === 'guide' || def.kind === 'originAxis';
      if (!p || (!fixed && p.distanceTo(def.origin) < INTERSECT_TOL)) continue;
      const d = this.screenDistance(p, x, y);
      if (d > radius) continue;
      if (def.kind === 'originAxis' && this.behindFace(pick, ray, p)) continue; // hidden behind a face
      // Prefer the nearer guide; on a near tie prefer axes over parallels over tracking.
      const better = !best || d < best.d - 1 || (Math.abs(d - best.d) <= 1 && rank[def.kind] < rank[best.def.kind]);
      if (better) best = { def, p, d };
    }
    return best ? this.lineResult(best.def, best.p) : null;
  }

  /** Where a guide meets the hovered edge, or where two guides meet. */
  private intersections(
    pick: PickResult,
    lines: LineDef[],
    x: number,
    y: number,
    radius: number,
  ): InferenceResult | null {
    let best: { p: Vector3; d: number; defs: LineDef[]; onEdge: boolean } | null = null;
    const consider = (p: Vector3 | null, defs: LineDef[], onEdge = false) => {
      if (!p) return;
      const d = this.screenDistance(p, x, y);
      if (d <= radius && (!best || d < best.d)) best = { p, d, defs, onEdge };
    };

    if (pick.kind === 'edge' && pick.edge) {
      const { start, end } = pick.edge;
      for (const def of lines) {
        consider(lineSegmentIntersection(def.origin, def.dir, start.position, end.position), [def], true);
      }
    }
    // Lines from the same origin only meet at that origin, so they are not crossings,
    // except guides, which are independent lines that happen to share a point.
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i]!;
        const b = lines[j]!;
        if (a.kind !== 'guide' && b.kind !== 'guide' && a.origin.equals(b.origin)) continue;
        consider(lineLineIntersection(a.origin, a.dir, b.origin, b.dir), [a, b]);
      }
    }

    if (!best) return null;
    const { p, defs, onEdge } = best as { p: Vector3; defs: LineDef[]; onEdge: boolean };
    // A crossing on a corner is that corner, so the label does not change as the pointer leaves it.
    const corner = this.picker.vertexAt(p);
    if (corner) {
      const result = onModel(endpoint(corner.position.clone()));
      return corner.id === -1 ? result : { ...result, vertex: corner };
    }
    return {
      point: p,
      kind: 'intersection',
      onModel: onEdge,
      shape: 'x',
      role: 'snapPoint',
      tooltip: 'Intersection',
      guides: defs.map((def) => ({
        from: def.guideFrom,
        to: p,
        role: def.role,
        dashed: def.kind === 'tracking' || def.kind === 'guide',
      })),
    };
  }

  // ----------------------------------------------------------------- plane

  /**
   * With nothing to snap to: a shape tool's own drawing plane when it has one, else the
   * ground, or once an operation has started, the plane through its start point
   * (horizontal, or vertical facing the camera when the view is nearly level).
   */
  private onDrawingPlane(
    ray: Ray,
    start: Vector3 | null,
    forcedPlane?: { normal: Vector3; d: number } | null,
  ): InferenceResult | null {
    const forward = this.picker.localForward();
    let normal = new Vector3(0, 0, 1);
    let d = 0;
    if (forcedPlane) {
      normal = forcedPlane.normal;
      d = forcedPlane.d;
    } else if (start) {
      if (Math.abs(forward.z) >= HORIZONTAL_VIEW) {
        d = start.z;
      } else {
        normal = new Vector3(forward.x, forward.y, 0).normalize().negate();
        d = normal.dot(start);
      }
    }
    const hit = ray.intersectPlane(new Plane(normal, -d), new Vector3());
    if (!hit) return null;
    const depth = hit.clone().sub(this.picker.localEye()).dot(forward);
    if (depth <= 0 || depth > this.camera.state.distance * MAX_PLANE_DISTANCES) return null;
    return { point: hit, kind: 'ground', shape: 'none', role: 'guide', tooltip: '', plane: { normal, d }, guides: [] };
  }
}

function endpoint(point: Vector3): InferenceResult {
  return { point, kind: 'endpoint', shape: 'square', role: 'snapPoint', tooltip: 'Endpoint', guides: [] };
}

function onFace(point: Vector3, plane?: { normal: Vector3; d: number }): InferenceResult {
  return onModel({
    point,
    kind: 'onFace',
    shape: 'diamondOutline',
    role: 'snapOn',
    tooltip: 'On Face',
    plane,
    guides: [],
  });
}

/**
 * The result with snapping off: a neutral dot, "Free". It keeps the plane and whether the point is
 * on the model from the face or fallback it came from, as a tool that chooses its drawing plane asks.
 */
function freely(point: Vector3, from: Pick<InferenceResult, 'plane' | 'onModel'> = {}): InferenceResult {
  return {
    point,
    kind: 'free',
    shape: 'dot',
    role: 'free',
    tooltip: 'Free',
    plane: from.plane,
    guides: [],
    onModel: from.onModel,
  };
}

/** Marks a result found on the model's own geometry. */
function onModel(result: InferenceResult): InferenceResult {
  return { ...result, onModel: true };
}

/**
 * True for a line that leaves a plane with this unit normal at `p`, a point of the plane: nothing
 * but `p` is on both, so a shape drawn along it would have no size.
 */
function leavesAt(line: LineDef, p: Vector3, normal: Vector3): boolean {
  return onLine(p, line.origin, line.dir) && Math.abs(line.dir.dot(normal)) > IN_PLANE_EPS;
}

/** True when `p` lies on the line through `origin` with direction `dir`. */
function onLine(p: Vector3, origin: Vector3, dir: Vector3): boolean {
  return new Vector3().crossVectors(p.clone().sub(origin), dir).length() < INTERSECT_TOL;
}
