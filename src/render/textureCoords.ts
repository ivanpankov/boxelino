import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Edge } from '../core/Edge';
import type { Face } from '../core/Face';

/**
 * Where a texture lies on a face. A flat face takes the placement the model-display rules describe: a
 * floor takes (x, y); any other face takes u along it (horizontal) and v up its slope. Faces joined by
 * soft edges (a fillet's strips, a rounded surface) are unrolled flat first, side by side from the first
 * of them, so one pattern runs round the curve unbroken instead of restarting on every facet.
 *
 * The coordinates are in the model's units (mm) and are divided by the material's size when drawn.
 */

/** A face this flat counts as a floor or ceiling (the shader's rule for choosing the frame). */
const FLAT = 0.999;
/** Most faces unrolled together. A bigger soft surface (a smoothed mesh) is not one strip: its faces keep their own placement. */
export const MAX_UNROLLED = 4096;

/** The directions a texture runs along a plane, and which way round an image reads from its front. */
export interface TextureFrame {
  u: Vector3;
  v: Vector3;
  /** +1 when an image seen from the front of the face has its width along `u`, -1 when along −`u`. */
  hand: 1 | -1;
}

/** The frame of a plane with this (unit) normal. */
export function textureFrame(n: Vector3): TextureFrame {
  if (Math.abs(n.z) > FLAT) return { u: new Vector3(1, 0, 0), v: new Vector3(0, 1, 0), hand: n.z > 0 ? 1 : -1 };
  const u = new Vector3(-n.y, n.x, 0).normalize();
  let hand: 1 | -1 = 1;
  if (u.x < 0 || (u.x === 0 && u.y < 0)) {
    u.negate();
    hand = -1;
  }
  const v = new Vector3(0, 0, 1).addScaledVector(n, -n.z).normalize();
  return { u, v, hand };
}

/** The faces joined to `face` across a soft edge and turned the same way. */
function softNeighbours(face: Face): { other: Face; edge: Edge }[] {
  const found: { other: Face; edge: Edge }[] = [];
  const seen = new Set<Edge>();
  for (const loop of face.loops()) {
    for (const v of loop) {
      for (const edge of v.edges) {
        if (!edge.soft || seen.has(edge) || !edge.faces.has(face)) continue;
        seen.add(edge);
        for (const other of edge.faces) {
          if (other !== face && other.normal.dot(face.normal) > 0) found.push({ other, edge });
        }
      }
    }
  }
  return found;
}

/** How a face is placed: the frame it takes, and the map that carries its points into that frame's plane. */
interface Placement {
  frame: TextureFrame;
  /** null: the face is its own plane already. */
  unroll: Matrix4 | null;
}

/** The faces' placements, found once per soft surface and kept for the faces that follow it. */
export class TexturePlacer {
  private readonly placed = new Map<Face, Placement>();
  private readonly oversize = new Set<Face>();

  /** Writes (u, v, hand) for each corner of `face`, in the order of its loops (outer, then holes). */
  write(face: Face, out: Float32Array, at: number): void {
    const placement = this.placement(face);
    const { frame, unroll } = placement;
    const p = new Vector3();
    let i = at;
    for (const loop of face.loops()) {
      for (const vertex of loop) {
        p.copy(vertex.position);
        if (unroll) p.applyMatrix4(unroll);
        out[i++] = p.dot(frame.u);
        out[i++] = p.dot(frame.v);
        out[i++] = frame.hand;
      }
    }
  }

  private placement(face: Face): Placement {
    const known = this.placed.get(face);
    if (known) return known;
    const own: Placement = { frame: textureFrame(face.normal), unroll: null };
    if (this.oversize.has(face) || softNeighbours(face).length === 0) {
      this.placed.set(face, own);
      return own;
    }
    this.unrollSurface(face);
    return this.placed.get(face) ?? own;
  }

  /** Unrolls the whole soft surface `face` is on, from its lowest-numbered face, unless it is too big. */
  private unrollSurface(start: Face): void {
    // Find the surface first, so the first face is the same whichever of its faces is asked for.
    const members = new Set<Face>([start]);
    const stack = [start];
    while (stack.length) {
      for (const { other } of softNeighbours(stack.pop()!)) {
        if (members.has(other)) continue;
        members.add(other);
        if (members.size > MAX_UNROLLED) {
          for (const f of members) this.oversize.add(f);
          return;
        }
        stack.push(other);
      }
    }
    let seed = start;
    for (const f of members) if (f.id < seed.id) seed = f;

    const frame = textureFrame(seed.normal);
    this.placed.set(seed, { frame, unroll: null });
    const maps = new Map<Face, Matrix4>([[seed, new Matrix4()]]);
    const queue = [seed];
    const turn = new Quaternion();
    for (let head = 0; head < queue.length; head++) {
      const face = queue[head]!;
      const into = maps.get(face)!;
      for (const { other, edge } of softNeighbours(face)) {
        if (maps.has(other)) continue;
        // Turn `other` about the shared edge until it lies in the plane of `face`, then take `face`'s map on.
        const a = edge.start.position;
        turn.setFromUnitVectors(other.normal, face.normal);
        const about = new Matrix4()
          .makeTranslation(a.x, a.y, a.z)
          .multiply(new Matrix4().makeRotationFromQuaternion(turn))
          .multiply(new Matrix4().makeTranslation(-a.x, -a.y, -a.z));
        const map = into.clone().multiply(about);
        maps.set(other, map);
        this.placed.set(other, { frame, unroll: map });
        queue.push(other);
      }
    }
    // A face a turn could not reach (none, as the surface is connected) keeps its own plane.
    for (const f of members)
      if (!this.placed.has(f)) this.placed.set(f, { frame: textureFrame(f.normal), unroll: null });
  }
}
