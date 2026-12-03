/**
 * A display style: switches that change how the model is drawn, never the model itself. Plain data:
 * it is saved in files and in scenes.
 */
export interface Style {
  /** Draw edges at all. */
  edges: boolean;
  /** Draw edges with one face, or a sharp crease, thicker (a static rule, not true silhouettes). */
  profiles: boolean;
  /** Draw edges hidden behind faces as dashed lines. */
  backEdges: boolean;
  /** Draw faces in the background colour, unshaded, so only the visible edges show. */
  hiddenLine: boolean;
  /** Draw faces without their material colours. */
  monochrome: boolean;
  /** Draw faces translucent, so the edges behind them show. */
  xray: boolean;
  /** The sky gradient above the horizon (off: plain white). */
  sky: boolean;
  /** The ground colour below the horizon (off: plain white). */
  ground: boolean;
  /** Draw the thick lines where section planes cut faces. */
  sectionCuts: boolean;
}

export const STYLE_KEYS = [
  'edges',
  'profiles',
  'backEdges',
  'hiddenLine',
  'monochrome',
  'xray',
  'sky',
  'ground',
  'sectionCuts',
] as const satisfies readonly (keyof Style)[];

/** Labels for the switches, in the Styles panel's order. */
export const STYLE_LABELS: Record<keyof Style, string> = {
  edges: 'Edges',
  profiles: 'Profile edges',
  backEdges: 'Dashed back edges',
  hiddenLine: 'Hidden line',
  monochrome: 'Monochrome',
  xray: 'X-ray',
  sky: 'Sky',
  ground: 'Ground',
  sectionCuts: 'Section cuts',
};

export const DEFAULT_STYLE: Readonly<Style> = Object.freeze({
  edges: true,
  profiles: false,
  backEdges: false,
  hiddenLine: false,
  monochrome: false,
  xray: false,
  sky: true,
  ground: true,
  sectionCuts: true,
});

export interface StylePreset {
  name: string;
  style: Readonly<Style>;
}

const preset = (name: string, patch: Partial<Style>): StylePreset => ({
  name,
  style: Object.freeze({ ...DEFAULT_STYLE, ...patch }),
});

/** The presets the Styles panel offers. */
export const STYLE_PRESETS: readonly StylePreset[] = [
  preset('Default', {}),
  preset('Shaded', { edges: false }),
  preset('Architectural', { profiles: true }),
  preset('Hidden Line', { hiddenLine: true, sky: false, ground: false }),
  preset('Monochrome', { monochrome: true }),
  preset('X-ray', { xray: true }),
  preset('Construction', { backEdges: true, monochrome: true }),
];

export function cloneStyle(style: Readonly<Style>): Style {
  return { ...style };
}

export function sameStyle(a: Readonly<Style>, b: Readonly<Style>): boolean {
  return STYLE_KEYS.every((k) => a[k] === b[k]);
}

/** The preset a style matches exactly, if any. */
export function presetOf(style: Readonly<Style>): StylePreset | undefined {
  return STYLE_PRESETS.find((p) => sameStyle(p.style, style));
}

/**
 * Reads a style from untrusted data (a file or a scene). Missing switches take their default;
 * anything that is not a boolean is an error, reported through `fail`.
 */
export function parseStyle(value: unknown, fail: (key: string) => never): Style {
  if (value === undefined) return cloneStyle(DEFAULT_STYLE);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('');
  const data = value as Record<string, unknown>;
  const style = cloneStyle(DEFAULT_STYLE);
  for (const key of STYLE_KEYS) {
    const v = data[key];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') return fail(key);
    style[key] = v;
  }
  return style;
}
