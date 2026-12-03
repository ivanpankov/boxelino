/**
 * The Pan tool's pointer and toolbar icon: two crossed lines with an arrowhead at each end. The
 * pointer is the icon at its own size, dark with a white edge like the other tool pointers, in place
 * of the system's move pointer, which some systems draw white. It has no aiming cross: a pan takes
 * hold of the view, not of a point.
 */

/** Width and height in CSS px, which is also the largest a pointer can safely be. */
const SIZE = 32;
const CENTRE = SIZE / 2;
/** The toolbar icons' square (ui/icons.ts), and where it starts so as to be centred. */
const ICON_SIZE = 24;
const ICON_AT = (SIZE - ICON_SIZE) / 2;

/**
 * The dark lines, and how far the white round them reaches beyond them, in px. The two long lines
 * are on a boundary between pixels: at 2 px each fills two pixels and draws solid, not grey.
 */
const LINE = 2;
const HALO = 1;

/** The toolbar icon, which takes its colour and line width from around it. */
export const PAN_ICON =
  '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>';

const drawing = (colour: string, width: number) => `<g stroke="${colour}" stroke-width="${width}">${PAN_ICON}</g>`;

// All the white comes first, so that no edge cuts into a dark line.
const SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" ` +
  `fill="none" stroke-linecap="round" stroke-linejoin="round">` +
  `<g transform="translate(${ICON_AT} ${ICON_AT})">` +
  drawing('#fff', LINE + 2 * HALO) +
  drawing('#111827', LINE) +
  `</g></svg>`;

/** The CSS `cursor` value: the artwork acting where the lines cross, else the system's move pointer. */
export const PAN_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(SVG)}") ${CENTRE} ${CENTRE}, move`;
