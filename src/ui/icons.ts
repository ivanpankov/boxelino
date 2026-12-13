/** Original 24 × 24 stroke icons. `inner` is the SVG content without the wrapper. */
export function svgIcon(inner: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '22');
  svg.setAttribute('height', '22');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = inner;
  return svg;
}

/** Parallel lines: parallel projection. */
export const ICON_PARALLEL = '<path d="M6 20L11 4M12 20l5-16M18 20l3-9"/>';

/** A square ground grid. */
export const ICON_GRID = '<path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16"/>';

export const ICON_EXTENTS =
  '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><rect x="9" y="9" width="6" height="6"/>';

/** The usual curved arrows: back for undo, forward for redo. */
export const ICON_UNDO = '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>';
export const ICON_REDO = '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>';

/** An open ring with an arrowhead: update a scene with the current view. Unlike the Undo and Redo arrows it turns all the way round. */
export const ICON_UPDATE = '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>';

/** A pencil: rename. */
export const ICON_RENAME = '<path d="M4 20l1.2-4.4L16 4.8a2.1 2.1 0 0 1 3 3L8.4 18.8z"/><path d="M14 7l3 3"/>';

/** Hidden geometry: a box whose back edges, normally unseen, are dashed. */
export const ICON_HIDDEN_GEOMETRY =
  '<path d="M4 8h12v12H4zM4 8l4-4h12l-4 4M20 4v12l-4 4"/>' +
  '<path d="M8 4v12h12M8 16l-4 4" stroke-width="1.2" stroke-dasharray="1.5 2.5"/>';

/** Visibility toggles: an open eye for shown, the same eye struck through for hidden. */
export const ICON_EYE =
  '<path d="M2 12c3-4.7 6.3-7 10-7s7 2.3 10 7c-3 4.7-6.3 7-10 7S5 16.7 2 12z"/><circle cx="12" cy="12" r="3.2"/>';
export const ICON_EYE_OFF = `${ICON_EYE}<path d="M4 21L20 3"/>`;
