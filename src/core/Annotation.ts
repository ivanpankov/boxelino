import { Vector3 } from 'three';

/** What a dimension end is attached to. Attached ends follow the geometry. */
export type Anchor =
  | { kind: 'vertex'; id: number }
  | { kind: 'edgeMid'; id: number }
  | { kind: 'point'; position: [number, number, number] };

/** A linear dimension. Plain data, so undo and files can copy it as it is. */
export interface Dimension {
  id: number;
  a: Anchor;
  b: Anchor;
  /** Where the dimension line sits relative to the measured points (mm, world axes). */
  offset: [number, number, number];
  /** Replaces the measured value when set. */
  text?: string;
}

interface AnchorSource {
  vertices: Map<number, { position: Vector3 }>;
  edges: Map<number, { start: { position: Vector3 }; end: { position: Vector3 } }>;
}

/** The world position of an anchor, or null when what it was attached to is gone. */
export function resolveAnchor(source: AnchorSource, anchor: Anchor): Vector3 | null {
  if (anchor.kind === 'point') return new Vector3(...anchor.position);
  if (anchor.kind === 'vertex') return source.vertices.get(anchor.id)?.position.clone() ?? null;
  const edge = source.edges.get(anchor.id);
  return edge ? edge.start.position.clone().add(edge.end.position).multiplyScalar(0.5) : null;
}

export function anchorUses(anchor: Anchor, kind: 'vertex' | 'edgeMid', id: number): boolean {
  return anchor.kind === kind && anchor.id === id;
}

export interface DimensionGeometry {
  a: Vector3;
  b: Vector3;
  /** The dimension line's ends. */
  lineA: Vector3;
  lineB: Vector3;
  /** The measured distance (mm). */
  length: number;
}

export function dimensionGeometry(source: AnchorSource, dimension: Dimension): DimensionGeometry | null {
  const a = resolveAnchor(source, dimension.a);
  const b = resolveAnchor(source, dimension.b);
  if (!a || !b) return null;
  const offset = new Vector3(...dimension.offset);
  return { a, b, lineA: a.clone().add(offset), lineB: b.clone().add(offset), length: a.distanceTo(b) };
}

/** The label: the custom text, or the measured length in the display unit. */
export function dimensionLabel(
  source: AnchorSource,
  dimension: Dimension,
  format: (mm: number) => string,
): string | null {
  if (dimension.text) return dimension.text;
  const geometry = dimensionGeometry(source, dimension);
  return geometry ? format(geometry.length) : null;
}

export function cloneDimension(d: Dimension): Dimension {
  return JSON.parse(JSON.stringify(d)) as Dimension;
}

/**
 * Text placed in the model. With an anchor it has a leader line and arrow to that point,
 * which follows the geometry; without one it is just text at `position`. The text is
 * written once, with the measured value as its default.
 */
export interface TextNote {
  id: number;
  anchor?: Anchor;
  /** Where the text sits (mm, world axes). */
  position: [number, number, number];
  text: string;
}

export function cloneNote(n: TextNote): TextNote {
  return JSON.parse(JSON.stringify(n)) as TextNote;
}

export interface NoteGeometry {
  position: Vector3;
  /** The leader's target, when anchored and the anchor still exists. */
  target: Vector3 | null;
}

export function noteGeometry(source: AnchorSource, note: TextNote): NoteGeometry {
  return {
    position: new Vector3(...note.position),
    target: note.anchor ? resolveAnchor(source, note.anchor) : null,
  };
}
