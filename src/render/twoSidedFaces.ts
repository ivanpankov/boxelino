import {
  Color,
  type ColorRepresentation,
  DoubleSide,
  type Material,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Plane,
} from 'three';
import { UNTINTED } from './theme';

/**
 * Per-vertex flags of the double-sided face mesh (one byte per vertex, the same for every vertex
 * of a face). A side "with no material" takes the material set's front or back colour; a side
 * "drawn elsewhere" is translucent and drawn by its own see-through mesh, so it is left out here.
 * A "hidden" face is not drawn at all: a live preview draws it elsewhere. A "solid" face takes its
 * vertex colour as it is, even on a side with no material: the Push/Pull target, and selection and
 * hover on the dark theme's Hidden Line, replace the face's colour.
 */
export const SIDE_FLAGS = {
  frontPlain: 1,
  backPlain: 2,
  frontElsewhere: 4,
  backElsewhere: 8,
  hidden: 16,
  solid: 32,
} as const;

/** Per-material values the patched shader reads; changing them takes effect on the next frame. */
export interface TwoSidedUniforms {
  frontColor: { value: Color };
  backColor: { value: Color };
  /** Opacity of a side with no material (a translucent painted group gives its unpainted faces its opacity). */
  plainOpacity: { value: number };
}

/**
 * The shader chunks the patch replaces, and what with. Each must be in three.js's Lambert and
 * Basic shaders; `patchTwoSided` throws if one is missing (a three.js upgrade renamed it).
 */
const VERTEX: [string, string][] = [
  [
    '#include <color_pars_vertex>',
    `attribute vec4 colorFront;
attribute vec4 colorBack;
attribute float sides;
varying vec4 vColorFront;
varying vec4 vColorBack;
varying float vSides;`,
  ],
  ['#include <color_vertex>', 'vColorFront = colorFront;\n\tvColorBack = colorBack;\n\tvSides = sides;'],
];

const FRAGMENT: [string, string][] = [
  [
    '#include <color_pars_fragment>',
    `uniform vec3 frontColor;
uniform vec3 backColor;
uniform float plainOpacity;
varying vec4 vColorFront;
varying vec4 vColorBack;
varying float vSides;`,
  ],
  [
    '#include <color_fragment>',
    `{
		// Which side faces the camera picks the colour; the flags say whether that side has a material.
		float flags = floor( vSides + 0.5 );
		if ( mod( floor( flags / 16.0 ), 2.0 ) > 0.5 ) discard; // hidden: both sides
		float plain = gl_FrontFacing ? mod( flags, 2.0 ) : mod( floor( flags / 2.0 ), 2.0 );
		float elsewhere = gl_FrontFacing ? mod( floor( flags / 4.0 ), 2.0 ) : mod( floor( flags / 8.0 ), 2.0 );
		if ( elsewhere > 0.5 ) discard;
		vec4 tint = gl_FrontFacing ? vColorFront : vColorBack;
		float solid = mod( floor( flags / 32.0 ), 2.0 );
		vec3 base = plain > 0.5 && solid < 0.5 ? ( gl_FrontFacing ? frontColor : backColor ) : vec3( 1.0 );
		diffuseColor.rgb = base * tint.rgb;
		diffuseColor.a *= tint.a * ( plain > 0.5 ? plainOpacity : 1.0 );
	}`,
  ],
];

function replaceAll(source: string, replacements: [string, string][], which: string): string {
  let out = source;
  for (const [chunk, code] of replacements) {
    if (!out.includes(chunk))
      throw new Error(
        `The ${which} shader has no ${chunk}: the double-sided face patch needs updating for this three.js version`,
      );
    out = out.replace(chunk, code);
  }
  return out;
}

/** Rewrites a Lambert or Basic shader so one mesh draws both sides of a face (see `twoSidedFaceMaterial`). */
export function patchTwoSided(
  shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> },
  uniforms: TwoSidedUniforms,
): void {
  shader.vertexShader = replaceAll(shader.vertexShader, VERTEX, 'vertex');
  shader.fragmentShader = replaceAll(shader.fragmentShader, FRAGMENT, 'fragment');
  Object.assign(shader.uniforms, uniforms);
}

export interface TwoSidedOptions {
  /** Unshaded (hidden line) rather than lit. */
  basic: boolean;
  front: ColorRepresentation;
  back: ColorRepresentation;
  /** Opacity of the whole mesh (dimmed, X-ray). */
  opacity: number;
  /** Opacity of sides with no material. */
  plainOpacity: number;
  transparent: boolean;
  clippingPlanes: Plane[];
  polygonOffset: { polygonOffset: boolean; polygonOffsetFactor: number; polygonOffsetUnits: number };
}

/**
 * The material of the double-sided face mesh: every opaque face side drawn in one pass, the side
 * facing the camera choosing its colour (front and back materials, default front and back colours).
 * three.js's own Lambert or Basic shader, with its colour chunks replaced, so lighting, shadows and
 * clipping planes keep working.
 */
export function twoSidedFaceMaterial(options: TwoSidedOptions): Material {
  const params = {
    color: UNTINTED,
    side: DoubleSide,
    transparent: options.transparent,
    opacity: options.opacity,
    depthWrite: !options.transparent,
    // A translucent set (dimmed, X-ray) stays one pass too, rather than three.js's back-then-front pair.
    forceSinglePass: true,
    ...options.polygonOffset,
    ...(options.clippingPlanes.length ? { clippingPlanes: options.clippingPlanes } : {}),
  };
  const material = options.basic ? new MeshBasicMaterial(params) : new MeshLambertMaterial(params);
  const uniforms: TwoSidedUniforms = {
    frontColor: { value: new Color(options.front) },
    backColor: { value: new Color(options.back) },
    plainOpacity: { value: options.plainOpacity },
  };
  material.userData.twoSided = uniforms;
  material.onBeforeCompile = (shader) => patchTwoSided(shader, uniforms);
  material.customProgramCacheKey = () => 'boxelino-two-sided-faces';
  return material;
}

/** The front and back colours and plain-side opacity of a double-sided face material (for tests and checks). */
export function twoSidedUniforms(material: Material): TwoSidedUniforms | undefined {
  return material.userData.twoSided as TwoSidedUniforms | undefined;
}
