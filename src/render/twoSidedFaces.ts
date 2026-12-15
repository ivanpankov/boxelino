import {
  Color,
  type ColorRepresentation,
  DoubleSide,
  type Material,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Plane,
} from 'three';
import type { TextureUniforms } from './TextureLibrary';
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
  /** The textured variant only: the slot of the texture a painted group or instance gives its unpainted faces (0 for none). */
  plainSlot?: { value: number };
}

/**
 * The shader chunks the patch replaces, and what with. Each must be in three.js's Lambert and
 * Basic shaders; `patchTwoSided` throws if one is missing (a three.js upgrade renamed it).
 */
function vertexChunks(textured: boolean): [string, string][] {
  return [
    [
      '#include <color_pars_vertex>',
      `attribute vec4 colorFront;
attribute vec4 colorBack;
attribute float sides;
varying vec4 vColorFront;
varying vec4 vColorBack;
varying float vSides;${textured ? `\n${TEXTURE_VERTEX_PARS}` : ''}`,
    ],
    [
      '#include <color_vertex>',
      `vColorFront = colorFront;\n\tvColorBack = colorBack;\n\tvSides = sides;${textured ? `\n\t${TEXTURE_VERTEX}` : ''}`,
    ],
  ];
}

function fragmentChunks(textured: boolean): [string, string][] {
  return [
    [
      '#include <color_pars_fragment>',
      `uniform vec3 frontColor;
uniform vec3 backColor;
uniform float plainOpacity;
varying vec4 vColorFront;
varying vec4 vColorBack;
varying float vSides;${textured ? `\nuniform float plainSlot;\n${TEXTURE_FRAGMENT_PARS}` : ''}`,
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
		diffuseColor.a *= tint.a * ( plain > 0.5 ? plainOpacity : 1.0 );${
      textured
        ? `
		// The side's texture, or for a side with no material of its own the one its painted group gives it.
		float slot = floor( ( plain > 0.5 ? plainSlot : ( gl_FrontFacing ? vSlots.x : vSlots.y ) ) + 0.5 );
		vec3 texel = boxelinoTexel( slot, gl_FrontFacing ? 1.0 : -1.0 );
		if ( slot > 0.5 && solid < 0.5 ) diffuseColor.rgb *= texel;`
        : ''
    }
	}`,
    ],
  ];
}

/**
 * What the textured variants add. A texture is placed in the fragment shader from the object-space
 * position and normal, so there is no uv attribute: a floor takes (x, y); any other face takes u along
 * the face (always the same direction for one plane, whichever way the face is wound) and v up it. An
 * image instead takes u to the right of v as seen from the side being drawn (`side`: +1 the front, -1 the
 * back), so it reads the same way round from whichever side it is painted on.
 * `slots` holds each side's slot (see `TextureLibrary`); an absent attribute reads as 0, no texture.
 */
const TEXTURE_VERTEX_PARS = `attribute vec4 slots;
varying vec4 vSlots;
varying vec3 vTexPosition;
varying vec3 vTexNormal;`;
const TEXTURE_VERTEX = 'vSlots = slots;\n\tvTexPosition = position;\n\tvTexNormal = normal;';
const TEXTURE_FRAGMENT_PARS = `uniform sampler2DArray textureArray;
uniform sampler2D slotTable;
varying vec4 vSlots;
varying vec3 vTexPosition;
varying vec3 vTexNormal;
vec3 boxelinoTexel( float slot, float side ) {
	vec4 entry = texelFetch( slotTable, ivec2( int( slot ), 0 ), 0 );
	vec3 n = normalize( vTexNormal );
	vec3 u = vec3( 1.0, 0.0, 0.0 );
	vec3 v = vec3( 0.0, 1.0, 0.0 );
	if ( abs( n.z ) <= 0.999 ) {
		u = normalize( vec3( -n.y, n.x, 0.0 ) );
		if ( u.x < 0.0 || ( u.x == 0.0 && u.y < 0.0 ) ) u = -u;
		v = normalize( vec3( 0.0, 0.0, 1.0 ) - n * n.z );
	}
	// Flags: bit 0 a quarter turn, bit 1 an image. An image is never mirrored on the side it is seen from.
	bool isImage = entry.w > 1.5;
	if ( isImage ) u = cross( v, n * side );
	vec2 uv = vec2( dot( vTexPosition, u ), dot( vTexPosition, v ) ) / entry.yz;
	if ( mod( entry.w, 2.0 ) > 0.5 ) uv = vec2( uv.y, -uv.x );
	return texture( textureArray, vec3( uv, entry.x ) ).rgb;
}`;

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

type PatchableShader = {
  vertexShader: string;
  fragmentShader: string;
  uniforms: Record<string, { value: unknown }>;
};

/**
 * Rewrites a Lambert or Basic shader so one mesh draws both sides of a face (see `twoSidedFaceMaterial`).
 * With `textures` it is the textured variant, which also draws each side's texture; without, the shader
 * is exactly what it has always been.
 */
export function patchTwoSided(shader: PatchableShader, uniforms: TwoSidedUniforms, textures?: TextureUniforms): void {
  const textured = textures !== undefined;
  shader.vertexShader = replaceAll(shader.vertexShader, vertexChunks(textured), 'vertex');
  shader.fragmentShader = replaceAll(shader.fragmentShader, fragmentChunks(textured), 'fragment');
  Object.assign(shader.uniforms, uniforms);
  if (textures) Object.assign(shader.uniforms, textures);
}

/**
 * Makes a translucent side's Lambert or Basic shader draw a texture (see `TextureLibrary`): the slot
 * comes from the `slots` attribute, the x of it for the front side and the y for the back, and the
 * texel multiplies the vertex colour, which carries the material's colour and opacity.
 */
export function patchTexturedSide(shader: PatchableShader, textures: TextureUniforms, back: boolean): void {
  shader.vertexShader = replaceAll(
    shader.vertexShader,
    [
      ['#include <color_pars_vertex>', `#include <color_pars_vertex>\n${TEXTURE_VERTEX_PARS}`],
      ['#include <color_vertex>', `#include <color_vertex>\n\t${TEXTURE_VERTEX}`],
    ],
    'vertex',
  );
  shader.fragmentShader = replaceAll(
    shader.fragmentShader,
    [
      ['#include <color_pars_fragment>', `#include <color_pars_fragment>\n${TEXTURE_FRAGMENT_PARS}`],
      [
        '#include <color_fragment>',
        `#include <color_fragment>
	{
		float slot = floor( vSlots.${back ? 'y' : 'x'} + 0.5 );
		vec3 texel = boxelinoTexel( slot, ${back ? '-1.0' : '1.0'} );
		if ( slot > 0.5 ) diffuseColor.rgb *= texel;
	}`,
      ],
    ],
    'fragment',
  );
  Object.assign(shader.uniforms, textures);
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
  /** Makes the textured variant: the library's uniforms, and the slot a painted group gives its unpainted faces (0 for none). */
  textured?: { uniforms: TextureUniforms; plainSlot: number };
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
    ...(options.textured && { plainSlot: { value: options.textured.plainSlot } }),
  };
  material.userData.twoSided = uniforms;
  const textures = options.textured?.uniforms;
  material.onBeforeCompile = (shader) => patchTwoSided(shader, uniforms, textures);
  material.customProgramCacheKey = () => (textures ? 'boxelino-two-sided-faces-textured' : 'boxelino-two-sided-faces');
  return material;
}

/** Gives a translucent side's material a texture (see `patchTexturedSide`). `back` selects the slot the back side carries. */
export function texturedSideMaterial(material: Material, textures: TextureUniforms, back: boolean): Material {
  material.onBeforeCompile = (shader) => patchTexturedSide(shader, textures, back);
  material.customProgramCacheKey = () => `boxelino-textured-${back ? 'back' : 'front'}-side`;
  return material;
}

/** The front and back colours and plain-side opacity of a double-sided face material (for tests and checks). */
export function twoSidedUniforms(material: Material): TwoSidedUniforms | undefined {
  return material.userData.twoSided as TwoSidedUniforms | undefined;
}
