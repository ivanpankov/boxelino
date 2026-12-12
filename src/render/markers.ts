/**
 * What each snap marker and grip looks like: plain data, so tests can read it without a canvas.
 * Lengths are CSS px from the marker's centre, y down.
 */

/** The shape of a snap marker; `none` draws no marker. */
export type MarkerShape =
  'square' | 'triangle' | 'circle' | 'ringDot' | 'x' | 'hourglass' | 'diamondOutline' | 'plus' | 'bar' | 'dot' | 'none';

/** What can be drawn: the markers, and a grip. The dot is also what a bar becomes when its axis points at the viewer. */
export type DrawnShape = Exclude<MarkerShape, 'none'> | 'grip';

type Point = readonly [x: number, y: number];

export type Figure =
  | { type: 'polygon'; points: readonly Point[] }
  | { type: 'lines'; lines: readonly (readonly [Point, Point])[] }
  | { type: 'circle'; radius: number };

/** A figure, filled, or stroked `width` px wide. */
interface Piece {
  figure: Figure;
  filled: boolean;
  width: number;
}

const filled = (figure: Figure): Piece => ({ figure, filled: true, width: 0 });
const stroked = (figure: Figure, width: number): Piece => ({ figure, filled: false, width });
const polygon = (...points: Point[]): Figure => ({ type: 'polygon', points });
const lines = (...list: [Point, Point][]): Figure => ({ type: 'lines', lines: list });
const circle = (radius: number): Figure => ({ type: 'circle', radius });
const square = (half: number): Figure => polygon([-half, -half], [half, -half], [half, half], [-half, half]);

/** Snaps onto something are hollow, so they differ from point snaps even without colour. */
const SHAPES: Readonly<Record<DrawnShape, readonly Piece[]>> = {
  square: [filled(square(4))],
  triangle: [filled(polygon([0, -5], [5, 4], [-5, 4]))],
  circle: [filled(circle(4.5))],
  ringDot: [stroked(circle(4.5), 2), filled(circle(1.5))],
  x: [
    stroked(
      lines(
        [
          [-4, -4],
          [4, 4],
        ],
        [
          [4, -4],
          [-4, 4],
        ],
      ),
      2.5,
    ),
  ],
  hourglass: [stroked(polygon([-5, -5.5], [5, -5.5], [-5, 5.5], [5, 5.5]), 1.5)],
  diamondOutline: [stroked(polygon([0, -5.5], [5.5, 0], [0, 5.5], [-5.5, 0]), 1.75)],
  plus: [
    stroked(
      lines(
        [
          [-5, 0],
          [5, 0],
        ],
        [
          [0, -5],
          [0, 5],
        ],
      ),
      2,
    ),
  ],
  // Drawn level; the overlay turns it to the axis's direction on screen.
  bar: [
    stroked(
      lines([
        [-7, 0],
        [7, 0],
      ]),
      3.5,
    ),
  ],
  // Small enough to show in the middle of the icon pointers' cross.
  grip: [filled(square(3.5))],
  dot: [filled(circle(3))],
};

/** The dark line around every marker. */
export const OUTLINE_PX = 1.5;
/** How far the halo reaches beyond the outline. */
export const HALO_PX = 1.5;
/**
 * The side of the square a marker is drawn in. It leaves a clear margin around the longest, the bar
 * with its outline and halo: a turned texture repeats its edge into the corners.
 */
export const MARKER_BOX = 28;

export interface MarkerLayer {
  part: 'halo' | 'outline' | 'color';
  figure: Figure;
  color: number;
  /** Fill the figure (a stroke of `strokeWidth` goes around it too, when above zero). */
  fill: boolean;
  strokeWidth: number;
}

/**
 * A marker as layers, back to front: every piece's halo, then every outline, then the colour. So
 * each marker has a dark part and a light one whatever the theme and whatever is behind it.
 */
export function markerDrawing(shape: DrawnShape, color: number, outline: number, halo: number): MarkerLayer[] {
  const layer = (part: MarkerLayer['part'], paint: number, grow: number) =>
    SHAPES[shape].map((piece): MarkerLayer => ({
      part,
      figure: piece.figure,
      color: paint,
      fill: piece.filled,
      strokeWidth: piece.width + 2 * grow,
    }));
  return [
    ...layer('halo', halo, OUTLINE_PX + HALO_PX),
    ...layer('outline', outline, OUTLINE_PX),
    ...layer('color', color, 0),
  ];
}

/** A 1 m step along an axis shorter than this on screen has no direction to show. */
export const BAR_MIN_PX = 8;

/**
 * The angle to turn the bar marker to, anticlockwise as seen, from where the snapped point and the
 * point 1 m along the axis are on screen (px, y down). Null when the axis points almost straight at
 * the viewer: the marker is then a dot.
 */
export function barAngle(from: { x: number; y: number }, to: { x: number; y: number }): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < BAR_MIN_PX) return null;
  return Math.atan2(-dy, dx);
}
