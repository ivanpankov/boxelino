import {
  Color,
  LineBasicMaterial,
  type LineBasicMaterialParameters,
  LineDashedMaterial,
  type LineDashedMaterialParameters,
} from 'three';
import { LIGHT, type ViewportPalette } from './theme';

/**
 * Edge colours by palette index, taken from the theme (`setEdgeColors`). An edge is always one of these colours, so each edge vertex
 * carries one byte (`edgeColor`) instead of a colour (at 500k, drawing edges is bound by vertex
 * fetch). The colours stay exact, as uniforms in linear space, which 8-bit vertex colours could not
 * do for dark values. `none` is not drawn at all: an edge a live preview hides, dropped by the vertex
 * shader. `loose` is an edge with no face on either side, drawn in ink so it shows against the sky
 * and the ground.
 */
export const EDGE_PALETTE = {
  normal: new Color(),
  hidden: new Color(),
  selected: new Color(),
  hover: new Color(),
  erase: new Color(),
  none: new Color(0, 0, 0),
  loose: new Color(),
} as const;

export type EdgeColor = keyof typeof EDGE_PALETTE;

/** The byte an edge vertex holds for each colour. */
export const EDGE_COLOR_INDEX: Readonly<Record<EdgeColor, number>> = Object.freeze({
  normal: 0,
  hidden: 1,
  selected: 2,
  hover: 3,
  erase: 4,
  none: 5,
  loose: 6,
});

/**
 * Copies a theme's edge colours into the shared `Color` objects, which every edge material's
 * uniform holds: all edges are recoloured at the next frame, with no geometry touched. In Hidden
 * Line the faces take one colour of their own, and the plain edges the colour against it.
 */
export function setEdgeColors(palette: Readonly<ViewportPalette>, hiddenLine = false): void {
  EDGE_PALETTE.normal.setHex(hiddenLine ? palette.hiddenLineEdge : palette.edge);
  EDGE_PALETTE.loose.setHex(hiddenLine ? palette.hiddenLineEdge : palette.loose);
  EDGE_PALETTE.hidden.setHex(palette.hidden);
  EDGE_PALETTE.selected.setHex(palette.selection);
  EDGE_PALETTE.hover.setHex(palette.hover);
  EDGE_PALETTE.erase.setHex(palette.danger);
}
setEdgeColors(LIGHT);

const PALETTE = (Object.keys(EDGE_COLOR_INDEX) as EdgeColor[])
  .sort((a, b) => EDGE_COLOR_INDEX[a] - EDGE_COLOR_INDEX[b])
  .map((name) => EDGE_PALETTE[name]);

/** `edgeColor` is a normalized byte: 0..255 arrives as 0..1. */
const INDEX = 'int( edgeColor * 255.0 + 0.5 )';

/**
 * The shader chunks the palette patch replaces, and what with. Both must be in three.js's Basic
 * shader, which `LineBasicMaterial` uses; `patchEdgePalette` throws if one is missing.
 */
const VERTEX: [string, string][] = [
  [
    '#include <color_pars_vertex>',
    `#include <color_pars_vertex>
attribute float edgeColor;
uniform vec3 edgePalette[ ${PALETTE.length} ];`,
  ],
  ['#include <color_vertex>', `vColor = vec4( edgePalette[ ${INDEX} ], 1.0 );`],
];

/**
 * The drop of `none` edges: once the vertex is projected, both ends of such a segment go beyond
 * the far plane, so the whole line is clipped. `fog_vertex` is the last chunk of three.js's Basic
 * and Dashed vertex shaders, after the projection.
 */
const DROP: [string, string] = [
  '#include <fog_vertex>',
  `#include <fog_vertex>
	if ( ${INDEX} == ${EDGE_COLOR_INDEX.none} ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );`,
];

function replaceAll(source: string, replacements: [string, string][]): string {
  let out = source;
  for (const [chunk, code] of replacements) {
    if (!out.includes(chunk))
      throw new Error(
        `The line shader has no ${chunk}: the edge palette patch needs updating for this three.js version`,
      );
    out = out.replace(chunk, code);
  }
  return out;
}

/** Rewrites three.js's Basic vertex shader so a line takes its colour from the palette, and `none` lines are dropped. */
export function patchEdgePalette(shader: { vertexShader: string; uniforms: Record<string, { value: unknown }> }): void {
  shader.vertexShader = replaceAll(shader.vertexShader, [...VERTEX, DROP]);
  shader.uniforms.edgePalette = { value: PALETTE };
}

/**
 * Rewrites three.js's Dashed vertex shader so `none` lines are dropped: the dashed back edges share
 * the edge lines' geometry, palette byte included, but keep their own single colour.
 */
export function patchEdgeDrop(shader: { vertexShader: string }): void {
  shader.vertexShader = replaceAll(shader.vertexShader, [
    ['#include <common>', '#include <common>\nattribute float edgeColor;'],
    DROP,
  ]);
}

/** The material of the edge lines: three.js's `LineBasicMaterial`, colouring each edge from the palette. */
export function edgeLineMaterial(params: LineBasicMaterialParameters): LineBasicMaterial {
  // `vertexColors` makes three.js declare and apply `vColor`, which the patch fills from the palette.
  const material = new LineBasicMaterial({ ...params, vertexColors: true });
  material.onBeforeCompile = (shader) => patchEdgePalette(shader);
  material.customProgramCacheKey = () => 'boxelino-edge-palette';
  return material;
}

/** The material of the dashed back edges: three.js's `LineDashedMaterial`, leaving out `none` edges. */
export function backEdgeLineMaterial(params: LineDashedMaterialParameters): LineDashedMaterial {
  const material = new LineDashedMaterial(params);
  material.onBeforeCompile = (shader) => patchEdgeDrop(shader);
  material.customProgramCacheKey = () => 'boxelino-back-edges';
  return material;
}
