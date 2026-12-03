import type { Vec2 } from '../core/geometry';

const TWO_PI = Math.PI * 2;

export interface Arc2D {
  center: Vec2;
  radius: number;
  /** Start angle, in radians. */
  angleStart: number;
  /** Signed sweep (radians): positive is counter-clockwise. */
  sweep: number;
}

/** The circle through three points, or null when they are (near) collinear. */
export function circumcenter2D(s: Vec2, e: Vec2, q: Vec2): Vec2 | null {
  const d = 2 * (s.x * (e.y - q.y) + e.x * (q.y - s.y) + q.x * (s.y - e.y));
  if (Math.abs(d) < 1e-9) return null;
  const sq = s.x * s.x + s.y * s.y;
  const eq = e.x * e.x + e.y * e.y;
  const qq = q.x * q.x + q.y * q.y;
  const ux = (sq * (e.y - q.y) + eq * (q.y - s.y) + qq * (s.y - e.y)) / d;
  const uy = (sq * (q.x - e.x) + eq * (s.x - q.x) + qq * (e.x - s.x)) / d;
  return { x: ux, y: uy };
}

/** The arc from `s` to `e` through `q` (all on one circle): the direction that passes through `q`. */
export function arcThrough(s: Vec2, e: Vec2, q: Vec2): Arc2D | null {
  const center = circumcenter2D(s, e, q);
  if (!center) return null;
  const radius = Math.hypot(s.x - center.x, s.y - center.y);
  const angleStart = Math.atan2(s.y - center.y, s.x - center.x);
  const angleEnd = Math.atan2(e.y - center.y, e.x - center.x);
  const angleQ = Math.atan2(q.y - center.y, q.x - center.x);
  const ccw = norm(angleEnd - angleStart);
  const qCcw = norm(angleQ - angleStart);
  const sweep = qCcw <= ccw ? ccw : -(TWO_PI - ccw);
  return { center, radius, angleStart, sweep };
}

/** `segments + 1` points from `arc.angleStart` to `angleStart + sweep`. */
export function sampleArc(arc: Arc2D, segments: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = arc.angleStart + (arc.sweep * i) / segments;
    out.push({ x: arc.center.x + arc.radius * Math.cos(a), y: arc.center.y + arc.radius * Math.sin(a) });
  }
  return out;
}

function norm(a: number): number {
  return ((a % TWO_PI) + TWO_PI) % TWO_PI;
}
