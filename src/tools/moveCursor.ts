/**
 * The Move tool's pointer: four outlined arrows around an empty middle, where the snap marker shows.
 * The browser draws a pointer above the page, so the only way to keep the marker visible is to leave
 * that room.
 */

/** Width and height in CSS px, which is also the largest a pointer can safely be. */
const SIZE = 32;
const CENTRE = SIZE / 2;

/**
 * The arrow pointing up, as corners from the centre. Its inner end is 8.75 px out: with half the
 * 1.5 px outline that leaves the middle 16 px across empty.
 */
const ARROW: readonly (readonly [number, number])[] = [
  [0, -15],
  [5, -10.5],
  [2, -10.5],
  [2, -8.75],
  [-2, -8.75],
  [-2, -10.5],
  [-5, -10.5],
];

/** The arrow after `turns` quarter turns, as a closed SVG sub-path. */
function arrow(turns: number): string {
  const corners = ARROW.map(([x, y]) => {
    for (let i = 0; i < turns; i++) [x, y] = [-y, x];
    return `${CENTRE + x} ${CENTRE + y}`;
  });
  return `M${corners.join('L')}Z`;
}

const SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
  `<path fill="#fff" stroke="#111827" stroke-width="1.5" stroke-linejoin="round" d="${[0, 1, 2, 3].map(arrow).join('')}"/>` +
  `</svg>`;

/** The CSS `cursor` value: the artwork acting at its centre, else the system's move pointer. */
export const MOVE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(SVG)}") ${CENTRE} ${CENTRE}, move`;
