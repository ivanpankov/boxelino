import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { PARALLEL_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';

/**
 * The straight sides and rounded corners of a face's outline. Faces are polygons with any number of
 * corners, so this is what tells whether one can be crossed from a side to the opposite side: points
 * along a straight side are not corners, and neither are the arcs and bevels that round it off. A
 * rounded corner is recognised from the outline and the edge flags around it, not from a record of
 * how it was made. Only reads the model.
 */

/** Edges of an outline that follow each other. */
export interface OutlineRun {
  /** In the order the outline walks them. */
  edges: Edge[];
  /** `edges.length + 1` vertices, from one end of the run to the other. */
  vertices: Vertex[];
}

export interface FaceSides {
  /** No hole and four straight sides: `sides[i]` and `sides[i + 2]` are opposite. */
  fourSided: boolean;
  /** The straight sides of the outer outline, in the order it walks them. */
  sides: OutlineRun[];
  /** The rounded or bevelled corners between them; none for an outline with four sides as it is. */
  corners: OutlineRun[];
}

export function faceSides(entities: Entities, face: Face): FaceSides {
  const straight = straightSides(entities, face.outer);
  // Four sides stay four sides, whatever their edges are: a strip or a box with softened edges.
  const corners = straight.length === 4 ? [] : roundedCorners(entities, face, straight);
  const inCorner = new Set(corners.flat());
  const sides = straight.filter((s) => !inCorner.has(s));
  return {
    fourSided: face.inner.length === 0 && sides.length === 4,
    sides,
    corners: corners.map(joinRuns),
  };
}

/** The outline cut where it turns: edges that go straight on, as when Erase merges two, are one side. */
function straightSides(entities: Entities, loop: readonly Vertex[]): OutlineRun[] {
  const m = loop.length;
  const at = (i: number) => loop[(i + m) % m]!;
  const turns = (i: number) => {
    const before = at(i)
      .position.clone()
      .sub(at(i - 1).position)
      .normalize();
    const after = at(i + 1)
      .position.clone()
      .sub(at(i).position)
      .normalize();
    return 1 - before.dot(after) > PARALLEL_EPS;
  };
  const first = loop.findIndex((_, i) => turns(i));
  if (first < 0) return [];
  const sides: OutlineRun[] = [];
  for (let i = first; i < first + m; i++) {
    if (turns(i)) sides.push({ edges: [], vertices: [at(i)] });
    const side = sides[sides.length - 1]!;
    side.edges.push(entities.edgeBetween(at(i), at(i + 1))!);
    side.vertices.push(at(i + 1));
  }
  return sides;
}

function joinRuns(runs: readonly OutlineRun[]): OutlineRun {
  return {
    edges: runs.flatMap((r) => r.edges),
    vertices: [runs[0]!.vertices[0]!, ...runs.flatMap((r) => r.vertices.slice(1))],
  };
}

// ---------------------------------------------------------------------------
// Rounded corners

/** Sides that could be one rounded corner: one arc, or ends of the strips of one rounded surface. */
interface Piece {
  sides: OutlineRun[];
  round: boolean;
}

function roundedCorners(entities: Entities, face: Face, sides: readonly OutlineRun[]): OutlineRun[][] {
  return chooseCorners(piecesOf(entities, face, sides)).map((p) => p.sides);
}

/** The arc that every edge of the side belongs to. */
function arcOf(entities: Entities, side: OutlineRun): string | undefined {
  const id = side.edges[0]!.curveId;
  if (!id || entities.curves.get(id)?.kind !== 'arc') return undefined;
  return side.edges.every((e) => e.curveId === id) ? id : undefined;
}

/** Whether `edge` of `face` ends a strip: in the face on its other side, the edges before and after it are not drawn. */
function endsStrip(entities: Entities, face: Face, edge: Edge): boolean {
  const others = [...edge.faces].filter((f) => f !== face);
  if (others.length !== 1) return false;
  for (const loop of others[0]!.loops()) {
    const m = loop.length;
    for (let i = 0; i < m; i++) {
      const a = loop[i]!;
      const b = loop[(i + 1) % m]!;
      if (!edge.has(a) || !edge.has(b)) continue;
      const before = entities.edgeBetween(loop[(i + m - 1) % m]!, a)!;
      const after = entities.edgeBetween(b, loop[(i + 2) % m]!)!;
      return !before.visible && !after.visible;
    }
  }
  return false;
}

/**
 * Whether the surface next to the outline carries on smoothly past `v`: the edges leaving the outline
 * there are all soft, as between two strips of one fillet. A hidden seam, where a fillet meets a flat
 * face, is not.
 */
function smoothAt(v: Vertex, before: Edge, after: Edge): boolean {
  const leaving = [...v.edges].filter((e) => e !== before && e !== after);
  return leaving.length > 0 && leaving.every((e) => e.soft && !e.hidden);
}

/** Groups the sides into pieces, in outline order. None when one surface goes all the way round. */
function piecesOf(entities: Entities, face: Face, sides: readonly OutlineRun[]): Piece[] {
  const n = sides.length;
  const arcs = sides.map((s) => arcOf(entities, s));
  const strips = sides.map((s) => s.edges.every((e) => endsStrip(entities, face, e)));
  /** Whether side `i` belongs to the same piece as the side before it. */
  const joined = sides.map((side, i) => {
    const j = (i + n - 1) % n;
    if (arcs[i] && arcs[i] === arcs[j]) return true;
    return strips[i]! && strips[j]! && smoothAt(side.vertices[0]!, sides[j]!.edges.at(-1)!, side.edges[0]!);
  });
  const first = joined.indexOf(false);
  if (first < 0) return [];
  const pieces: Piece[] = [];
  for (let k = 0; k < n; k++) {
    const i = (first + k) % n;
    if (!joined[i]) pieces.push({ sides: [], round: arcs[i] !== undefined || strips[i]! });
    pieces[pieces.length - 1]!.sides.push(sides[i]!);
  }
  return pieces;
}

/**
 * Which pieces are corners. A corner lies between two straight sides, so of round pieces that follow
 * each other every other one is a corner and the rest are sides: a flat face between two rounded
 * edges has undrawn edges on both sides, as a strip does. Where either half could be the corners
 * (every upright edge of a box rounded, seen from the top), they are the more finely divided pieces,
 * and of equals the shorter ones.
 */
function chooseCorners(pieces: readonly Piece[]): Piece[] {
  const n = pieces.length;
  const plain = pieces.findIndex((p) => !p.round);
  const chains: Piece[][] = [];
  if (plain < 0) {
    // All the way round: they can only alternate when there is an even number.
    if (n % 2 === 0) chains.push([...pieces]);
  } else {
    let chain: Piece[] = [];
    for (let k = 1; k <= n; k++) {
      const piece = pieces[(plain + k) % n]!;
      if (piece.round) chain.push(piece);
      else if (chain.length) {
        chains.push(chain);
        chain = [];
      }
    }
  }
  return chains.flatMap((chain) => {
    const even = chain.filter((_, i) => i % 2 === 0);
    const odd = chain.filter((_, i) => i % 2 === 1);
    return better(even, odd);
  });
}

function better(a: Piece[], b: Piece[]): Piece[] {
  const edges = (pieces: Piece[]) => pieces.flatMap((p) => p.sides).flatMap((s) => s.edges);
  const length = (pieces: Piece[]) => edges(pieces).reduce((sum, e) => sum + e.length(), 0);
  const order = b.length - a.length || edges(b).length - edges(a).length || length(a) - length(b);
  return order > 0 ? b : a;
}
