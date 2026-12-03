/**
 * The Rotate tool's pointer and toolbar icon: two arrows chasing each other clockwise round a ring,
 * around an empty middle where the snap marker shows. The browser draws a pointer above the page, so
 * the only way to keep the marker visible is to leave that room. Both are drawn from the same shapes,
 * on the pointer's 32 px square.
 */

/** Width and height in CSS px, which is also the largest a pointer can safely be. */
const SIZE = 32;
const CENTRE = SIZE / 2;
/** The toolbar icons' square (ui/icons.ts). */
const ICON_SIZE = 24;

/** The ring the arrows run along, and the width of their dark shafts and of the white round them. */
const RADIUS = 12.25;
const SHAFT_WIDTH = 3;
const HALO = 1;

/**
 * Angles are in degrees counterclockwise from 3 o'clock, for the upper left arrow: its tail's end,
 * and where its shaft stops, a little way under the head, so that no gap opens between them.
 */
const TAIL = 222;
const NECK = 104;

/**
 * The arrowhead's corners as radius and angle: the two ends of its flat side, across the ring, then
 * its tip, farther clockwise. The radii keep its outline just clear of the empty middle and inside
 * the square.
 */
const HEAD: readonly (readonly [number, number])[] = [
  [9.05, 108],
  [15.7, 108],
  [12.4, 64],
];

/** The other arrow is the same one turned half way round. */
const TURNS = [0, 180];

function point(radius: number, degrees: number): string {
  const angle = (degrees * Math.PI) / 180;
  // The screen's y grows downwards.
  return `${(CENTRE + radius * Math.cos(angle)).toFixed(3)} ${(CENTRE - radius * Math.sin(angle)).toFixed(3)}`;
}

/** The shafts, clockwise from tail to neck, their tails carried `over` degrees further back. */
function shafts(over: number): string {
  return TURNS.map(
    (turn) => `M${point(RADIUS, TAIL + over + turn)}A${RADIUS} ${RADIUS} 0 0 1 ${point(RADIUS, NECK + turn)}`,
  ).join('');
}

const HEADS = TURNS.map((turn) => `M${HEAD.map(([r, a]) => point(r, a + turn)).join('L')}Z`).join('');

function shaft(d: string, attributes: string): string {
  return `<path fill="none" ${attributes} d="${d}"/>`;
}

function heads(attributes: string): string {
  return `<path ${attributes} d="${HEADS}"/>`;
}

/** The angle the white shafts reach behind the dark ones, so that white goes round the tails. */
const TAIL_EDGE = Number(((HALO / RADIUS) * (180 / Math.PI)).toFixed(3));

// All the white comes first, so that no edge cuts into another dark shape.
const SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
  shaft(shafts(TAIL_EDGE), `stroke="#fff" stroke-width="${SHAFT_WIDTH + 2 * HALO}"`) +
  heads(`fill="#fff" stroke="#fff" stroke-width="${2 * HALO}" stroke-linejoin="round"`) +
  shaft(shafts(0), `stroke="#111827" stroke-width="${SHAFT_WIDTH}"`) +
  heads('fill="#111827"') +
  `</svg>`;

/** The CSS `cursor` value: the artwork acting at the centre of the ring, else the system's cross. */
export const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(SVG)}") ${CENTRE} ${CENTRE}, crosshair`;

/** The toolbar icon: the same arrows in the interface's text colour. */
export const ICON_ROTATE =
  `<g transform="scale(${ICON_SIZE / SIZE})">` +
  shaft(shafts(0), `stroke-width="${SHAFT_WIDTH}" stroke-linecap="butt"`) +
  heads('fill="currentColor" stroke="none"') +
  `</g>`;
