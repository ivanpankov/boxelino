/**
 * The Orbit tool's pointer and toolbar icon: two flat rings crossed, one upright and one level,
 * thick at their ends and thin at their sides, with a body riding on each. Both are drawn from the
 * same shapes, on the pointer's 32 px square.
 */

/** Width and height in CSS px, which is also the largest a pointer can safely be. */
const SIZE = 32;
const CENTRE = SIZE / 2;
/** The toolbar icons' square (ui/icons.ts). */
const ICON_SIZE = 24;

/** A ring's outer half length and half breadth. */
const LONG = 14.5;
const SHORT = 5.5;
/** How thick a ring is at the ends of its long axis, and at its sides. */
const END_WIDTH = 3;
const SIDE_WIDTH = 1.3;

/** The dots' centres, on the level ring's upper left and the upright ring's lower right. */
const DOTS: readonly (readonly [number, number])[] = [
  [5.6, 12.4],
  [20.3, 23.6],
];
const DOT_RADIUS = 2.4;

/** The white line round the pointer's dark shapes, which keeps them clear on a dark model. */
const HALO = 1.2;

/** A whole ellipse as a closed SVG sub-path. */
function ellipse(rx: number, ry: number): string {
  const turn = (to: number) => `A${rx} ${ry} 0 1 0 ${to} ${CENTRE}`;
  return `M${CENTRE - rx} ${CENTRE}${turn(CENTRE + rx)}${turn(CENTRE - rx)}Z`;
}

/** A ring as an outer and an inner ellipse, for the even-odd rule to hollow out. */
function ring(upright: boolean): string {
  const sizes: readonly (readonly [number, number])[] = [
    [LONG, SHORT],
    [LONG - END_WIDTH, SHORT - SIDE_WIDTH],
  ];
  return sizes.map(([long, short]) => (upright ? ellipse(short, long) : ellipse(long, short))).join('');
}

/** Each ring is its own path: in one path the even-odd rule would cut holes where they cross. */
const RINGS = [ring(false), ring(true)];

function shapes(attributes: string): string {
  return (
    RINGS.map((d) => `<path fill-rule="evenodd" ${attributes} d="${d}"/>`).join('') +
    DOTS.map(([x, y]) => `<circle ${attributes} cx="${x}" cy="${y}" r="${DOT_RADIUS}"/>`).join('')
  );
}

// All the white comes first, so that no halo cuts into another dark shape.
const SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
  shapes(`fill="#fff" stroke="#fff" stroke-width="${2 * HALO}"`) +
  shapes('fill="#111827"') +
  `</svg>`;

/** The CSS `cursor` value: the artwork acting where the rings cross, else the system's grab hand. */
export const ORBIT_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(SVG)}") ${CENTRE} ${CENTRE}, grab`;

/** The toolbar icon: the same shapes in the interface's text colour. */
export const ORBIT_ICON = `<g transform="scale(${ICON_SIZE / SIZE})">${shapes('fill="currentColor" stroke="none"')}</g>`;
