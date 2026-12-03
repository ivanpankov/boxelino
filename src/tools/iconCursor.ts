/**
 * A pointer showing a tool's toolbar icon: a small aiming cross at the point it acts on, with the
 * icon below and to the right of it. The cross is open in the middle and the icon stays away from it,
 * so the snap marker can be seen there.
 */

/** Width and height in CSS px, which is also the largest a pointer can safely be. */
const SIZE = 32;

/** The point the pointer acts on, in px from the square's upper left. */
const HOTSPOT = 9;
/** Where each of the cross's four lines starts and ends, from the hotspot. */
const INNER = 5;
const OUTER = 9;

/** Where the icon's 24 × 24 square (ui/icons.ts) starts, and the side it is drawn with, in px. */
const ICON_AT = 11;
const ICON_SIDE = 20;
const ICON_SCALE = ICON_SIDE / 24;

/** The dark lines, and how far the white round them reaches beyond them, in px. */
const LINE = 1.6;
const HALO = 1;

const CROSS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
]
  .map(([x, y]) => `M${HOTSPOT + x! * INNER} ${HOTSPOT + y! * INNER}L${HOTSPOT + x! * OUTER} ${HOTSPOT + y! * OUTER}`)
  .join('');

/** The cross and the icon in one colour, with lines `width` px wide. */
function drawing(icon: string, colour: string, width: number): string {
  const icons = Number((width / ICON_SCALE).toFixed(3));
  return (
    `<g stroke="${colour}">` +
    `<path stroke-width="${width}" d="${CROSS}"/>` +
    `<g transform="translate(${ICON_AT} ${ICON_AT}) scale(${Number(ICON_SCALE.toFixed(4))})" stroke-width="${icons}">${icon}</g>` +
    `</g>`
  );
}

/**
 * The CSS `cursor` value for a tool's icon (its SVG content, ui/icons.ts), with the system pointer
 * to fall back on. The icon's lines must take their colour and width from around them.
 */
export function iconCursor(icon: string, fallback: string): string {
  // A faint part of an icon keeps a solid white edge.
  const edge = icon.replace(/ opacity="[^"]*"/g, '');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" ` +
    `fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    // All the white comes first, so that no edge cuts into another dark line.
    drawing(edge, '#fff', LINE + 2 * HALO) +
    drawing(icon, '#111827', LINE) +
    `</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${HOTSPOT} ${HOTSPOT}, ${fallback}`;
}
