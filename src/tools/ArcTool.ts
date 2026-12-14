import { Vector3 } from 'three';
import { type Basis, from2D, drawingBasis, to2D, type Vec2, type PlaneDef } from '../core/geometry';
import type { Face } from '../core/Face';
import type { Vertex } from '../core/Vertex';
import { addPolyline } from '../core/ops/addPolyline';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { InferenceContext } from '../render/InferenceEngine';
import { parseLength, parseRadius, parseSegments } from '../units/parse';
import { arcThrough, sampleArc } from './arcMath';
import { pickDrawingPlane } from './drawingPlane';
import type { Tool, ToolContext } from './Tool';
import { SHAPE_PICK_FILTER } from './ShapeTool';
import { NO_SNAP_HINT } from './hints';
import { iconCursor } from './iconCursor';

const DEFAULT_SEGMENTS = 12;
const MIN_SEGMENTS = 3;
const MAX_SEGMENTS = 999;
const SNAP_RADIUS = 10; // CSS px

/**
 * Draws a 2-point arc: click the start, the end, then a third point the arc bulges through. VCB takes
 * the bulge distance, `0.5r` for an exact radius, or `Ns` for the segment count. Near the start's
 * tangent to an existing edge, or near a half circle, the bulge point snaps to it. Closing a region
 * makes a face.
 */
export class ArcTool implements Tool {
  readonly id = 'arc';
  readonly touchToggles = ['axisLocks', 'lockInference', 'noSnap'] as const;
  readonly label = 'Arc';
  readonly shortcut = 'a';
  readonly icon = '<path d="M4 18Q12 4 20 18"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = SHAPE_PICK_FILTER;

  private ctx: ToolContext | null = null;
  private start: Vector3 | null = null;
  private end: Vector3 | null = null;
  private current: Vector3 | null = null;
  private plane: PlaneDef | null = null;
  private basis: Basis | null = null;
  private faceAtFirstClick: Face | null = null;
  private startOnModel = false;
  private axisLock: 'x' | 'y' | 'z' | null = null;
  private tangentDir: Vector3 | null = null;
  private segments = DEFAULT_SEGMENTS;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    this.segments = ctx.preferences?.arcSegments ?? DEFAULT_SEGMENTS;
  }

  deactivate(): void {
    this.reset();
    this.ctx?.inference.reset();
    this.ctx = null;
  }

  inferenceContext(): InferenceContext {
    const plane = this.start && this.plane ? { normal: this.plane.n, d: this.plane.d } : null;
    return { start: this.start, plane };
  }

  onPointerDown(e: ToolPointerEvent): void {
    const p = e.inference?.point;
    if (!p) return;
    if (!this.start) {
      this.start = p.clone();
      this.tangentDir = tangentDirectionAt(e.pick?.vertex);
      this.faceAtFirstClick = e.pick?.kind === 'face' ? (e.pick.face ?? null) : null;
      this.startOnModel = e.inference?.onModel ?? false;
      this.recomputePlane();
    } else if (!this.end) {
      this.end = p.clone();
    } else {
      this.commitBulge(e);
      return;
    }
    this.current = null;
    this.updatePreview(e);
  }

  onPointerMove(e: ToolPointerEvent): void {
    this.current = e.inference?.point?.clone() ?? null;
    this.updatePreview(e);
  }

  /** Press–drag–release: releasing after a drag is the next click, at the release point. */
  onPointerUp(e: ToolPointerEvent): void {
    if (e.dragged && this.start) this.onPointerDown(e);
  }

  onAction(a: ToolAction): boolean {
    if (a.type !== 'lockAxis' || a.axis === 'parallel') return false;
    this.axisLock = this.axisLock === a.axis ? null : a.axis;
    this.recomputePlane();
    return true;
  }

  /** `12s` (segments), `0.5r` (radius) or a plain bulge distance. */
  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;

    const segs = parseSegments(text);
    if (segs !== null) {
      this.segments = Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, segs));
      return true;
    }
    if (!this.start || !this.end || !this.basis) return false;
    const s = to2D(this.basis, this.start);
    const e = to2D(this.basis, this.end);
    const chord = Math.hypot(e.x - s.x, e.y - s.y);
    const mid = { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 };
    const perp = perpUnit(s, e);
    const side = this.current ? Math.sign(dot(sub(to2D(this.basis, this.current), mid), perp)) || 1 : 1;

    const r = parseRadius(text, ctx.units.unit);
    if (r !== null) {
      const a = chord / 2;
      if (r < a) return false;
      const h = r - Math.sqrt(r * r - a * a); // the minor-arc sagitta for this radius
      return this.commitAt({ x: mid.x + perp.x * h * side, y: mid.y + perp.y * h * side });
    }
    const bulge = parseLength(text, ctx.units.unit);
    if (bulge === null) return false;
    const h = Math.abs(bulge);
    const sign = bulge < 0 ? -side : side;
    return this.commitAt({ x: mid.x + perp.x * h * sign, y: mid.y + perp.y * h * sign });
  }

  cancel(): void {
    this.reset();
  }

  statusText(): string {
    if (this.end) return `Click the point the arc bulges through, or type a distance, 0.5r, or Ns. ${NO_SNAP_HINT}`;
    if (this.start) return `Click the end point of the arc. ${NO_SNAP_HINT}`;
    return `Click the start point of the arc. ${NO_SNAP_HINT}`;
  }

  vcbLabel(): string {
    return 'Bulge';
  }

  vcbValue(): string {
    const ctx = this.ctx;
    if (!ctx || !this.start || !this.end || !this.basis || !this.current) return '';
    const s = to2D(this.basis, this.start);
    const e = to2D(this.basis, this.end);
    const q = to2D(this.basis, this.current);
    const mid = { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 };
    const perp = perpUnit(s, e);
    return ctx.units.format(Math.abs(dot(sub(q, mid), perp)));
  }

  // ----------------------------------------------------------------- helpers

  private recomputePlane(): void {
    if (!this.ctx) return;
    this.plane = pickDrawingPlane({
      axisLock: this.axisLock,
      firstPoint: this.start,
      faceAtFirstClick: this.faceAtFirstClick,
      onModel: this.startOnModel,
      forward: this.ctx.picker.localForward(),
    });
    this.basis = this.start ? drawingBasis(this.plane.n, this.start) : null;
  }

  /** The live bulge point, snapped to the tangent or the half circle when close. */
  private snappedQ(e: ToolPointerEvent, raw: Vec2): { q: Vec2; tooltip: string | null } {
    const ctx = this.ctx;
    if (!ctx || !this.start || !this.end || !this.basis) return { q: raw, tooltip: null };
    const s = to2D(this.basis, this.start);
    const en = to2D(this.basis, this.end);
    const candidates: { q: Vec2; tooltip: string }[] = [];

    if (this.tangentDir) {
      const edgeDir = dir2D(this.basis, this.tangentDir);
      const perpEdge: Vec2 = { x: -edgeDir.y, y: edgeDir.x };
      const mid = { x: (s.x + en.x) / 2, y: (s.y + en.y) / 2 };
      const center = lineIntersection(s, perpEdge, mid, perpUnit(s, en));
      if (center) {
        const r = Math.hypot(s.x - center.x, s.y - center.y);
        const dir = normalize(sub(raw, center));
        if (dir)
          candidates.push({ q: { x: center.x + dir.x * r, y: center.y + dir.y * r }, tooltip: 'Tangent at Vertex' });
      }
    }
    {
      const center = { x: (s.x + en.x) / 2, y: (s.y + en.y) / 2 };
      const r = Math.hypot(s.x - center.x, s.y - center.y);
      const perp = perpUnit(s, en);
      const side = Math.sign(dot(sub(raw, center), perp)) || 1;
      candidates.push({
        q: { x: center.x + perp.x * r * side, y: center.y + perp.y * r * side },
        tooltip: 'Half Circle',
      });
    }

    for (const c of candidates) {
      const p3 = from2D(this.basis, c.q);
      const sc = ctx.picker.project(p3);
      if (sc && Math.hypot(sc.x - e.x, sc.y - e.y) <= SNAP_RADIUS) return { q: c.q, tooltip: c.tooltip };
    }
    return { q: raw, tooltip: null };
  }

  private liveArcPoints(e: ToolPointerEvent): { points: Vector3[]; tooltip: string | null } | null {
    if (!this.start || !this.end || !this.basis) return null;
    const current = this.current ?? e.inference?.point ?? null;
    if (!current) return null;
    const raw = to2D(this.basis, current);
    const { q, tooltip } = this.snappedQ(e, raw);
    const arc = arcThrough(to2D(this.basis, this.start), to2D(this.basis, this.end), q);
    if (!arc) return null;
    const points = sampleArc(arc, this.segments).map((p) => from2D(this.basis!, p));
    return { points, tooltip };
  }

  private updatePreview(e: ToolPointerEvent): void {
    const overlay = this.ctx?.overlay;
    if (!overlay) return;
    if (this.start && !this.end && this.current) {
      overlay.setPreview([this.start, this.current], false);
      overlay.setTooltip(null);
      return;
    }
    const live = this.liveArcPoints(e);
    overlay.setPreview(live?.points ?? [], false);
    if (live?.tooltip) overlay.setTooltip(live.tooltip, e.x, e.y);
  }

  private commitBulge(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const basis = this.basis;
    if (!ctx || !this.start || !this.end || !basis) return this.reset();
    const current = this.current ?? e.inference?.point ?? null;
    if (!current) return this.reset();
    const raw = to2D(basis, current);
    const { q } = this.snappedQ(e, raw);
    this.commitAt(q);
  }

  private commitAt(q: Vec2): boolean {
    const ctx = this.ctx;
    const basis = this.basis;
    if (!ctx || !this.start || !this.end || !basis) return false;
    const arc = arcThrough(to2D(basis, this.start), to2D(basis, this.end), q);
    if (!arc) {
      this.reset();
      return false;
    }
    const points = sampleArc(arc, this.segments).map((p) => from2D(basis, p));
    const center = from2D(basis, arc.center);
    ctx.history.run('Arc', (entities) =>
      addPolyline(entities, points, {
        closed: false,
        curve: { kind: 'arc', center, normal: basis.n.clone(), radius: arc.radius },
      }),
    );
    this.reset();
    return true;
  }

  private reset(): void {
    this.start = null;
    this.end = null;
    this.current = null;
    this.plane = null;
    this.basis = null;
    this.faceAtFirstClick = null;
    this.startOnModel = false;
    this.tangentDir = null;
    this.axisLock = null;
    this.ctx?.overlay.setPreview([], false);
    this.ctx?.overlay.setTooltip(null);
    this.ctx?.inference.clearLocks();
  }
}

// ------------------------------------------------------------------- helpers

function tangentDirectionAt(v: Vertex | undefined): Vector3 | null {
  if (!v || v.edges.size === 0) return null;
  const e = [...v.edges][0]!;
  return e.directionFrom(v);
}

function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

function normalize(v: Vec2): Vec2 | null {
  const len = Math.hypot(v.x, v.y);
  return len < 1e-9 ? null : { x: v.x / len, y: v.y / len };
}

function perpUnit(a: Vec2, b: Vec2): Vec2 {
  const d = sub(b, a);
  const len = Math.hypot(d.x, d.y) || 1;
  return { x: -d.y / len, y: d.x / len };
}

/** The direction (not a point) of a 3D vector in a basis's 2D coordinates. */
function dir2D(b: Basis, v: Vector3): Vec2 {
  return { x: v.dot(b.u), y: v.dot(b.v) };
}

/** Intersection of two lines, each given as a point and a direction. */
function lineIntersection(p1: Vec2, d1: Vec2, p2: Vec2, d2: Vec2): Vec2 | null {
  const denom = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(denom) < 1e-12) return null;
  const t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / denom;
  return { x: p1.x + d1.x * t, y: p1.y + d1.y * t };
}
