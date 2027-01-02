import { MM_PER_UNIT, type Unit } from './units';

/**
 * Parsers for what is typed into the measurements box. Lengths come back in millimetres. A number
 * without a unit uses `defaultUnit`; an explicit unit always wins. A decimal comma is not supported,
 * because the comma separates list values.
 */

const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)`;
const LENGTH = new RegExp(`^\\s*(${NUMBER})\\s*(mm|cm|m)?\\s*$`, 'i');

/** `2.5`, `2500mm`, `250cm`, `2.5m`. */
export function parseLength(text: string, defaultUnit: Unit): number | null {
  const m = LENGTH.exec(text);
  if (!m) return null;
  const unit = (m[2]?.toLowerCase() as Unit | undefined) ?? defaultUnit;
  const mm = Number(m[1]) * MM_PER_UNIT[unit];
  return Number.isFinite(mm) ? mm : null;
}

/** `3,2` or `300mm, 2m, 0`: values separated by commas. A single value is a list of one. */
export function parseLengthList(text: string, defaultUnit: Unit): number[] | null {
  const parts = text.split(',');
  const values: number[] = [];
  for (const part of parts) {
    const v = parseLength(part, defaultUnit);
    if (v === null) return null;
    values.push(v);
  }
  return values;
}

/** `[1,2,3]`: returns the text inside the brackets, or null. */
export function parseBracketed(text: string): string | null {
  const m = /^\s*\[(.*)\]\s*$/.exec(text);
  return m ? m[1]! : null;
}

/** `24s`: a segment count. */
export function parseSegments(text: string): number | null {
  const m = /^\s*(\d+)\s*s\s*$/i.exec(text);
  return m ? Number(m[1]) : null;
}

/** `3`: a whole number with no sign or unit, which a tool may read as a count instead of a length. */
export function parseCount(text: string): number | null {
  const m = /^\s*(\d+)\s*$/.exec(text);
  return m ? Number(m[1]) : null;
}

/** `5x` (five copies) or `/5` (five copies spread over the distance). */
export function parseArray(text: string): { count: number; divide: boolean } | null {
  const times = /^\s*(\d+)\s*x\s*$/i.exec(text);
  if (times) return { count: Number(times[1]), divide: false };
  const divide = /^\s*\/\s*(\d+)\s*$/.exec(text);
  return divide ? { count: Number(divide[1]), divide: true } : null;
}

/** `45`, `45°` or `45deg`: an angle in degrees. */
export function parseAngle(text: string): number | null {
  const m = new RegExp(`^\\s*(${NUMBER})\\s*(?:°|deg)?\\s*$`, 'i').exec(text);
  return m ? Number(m[1]) : null;
}

/** Height of 35 mm film (36 × 24 mm): focal lengths are on this equivalent. */
const FILM_HEIGHT_MM = 24;

/** The vertical field of view (degrees) of a lens of `mm` focal length on 35 mm film. */
export function focalLengthToFov(mm: number): number {
  return (2 * Math.atan(FILM_HEIGHT_MM / (2 * mm)) * 180) / Math.PI;
}

/** The focal length (mm, 35 mm film) whose vertical field of view is `deg`. */
export function fovToFocalLength(deg: number): number {
  return FILM_HEIGHT_MM / (2 * Math.tan((deg * Math.PI) / 360));
}

/**
 * A field of view: `45` or `45°` in degrees, or a focal length such as `35mm` on 35 mm film. Returns
 * the vertical field of view in degrees, or null when the text is neither or it is outside 1°–120°.
 */
export function parseFieldOfView(text: string): number | null {
  const lens = new RegExp(`^\\s*(${NUMBER})\\s*mm\\s*$`, 'i').exec(text);
  const deg = lens ? (Number(lens[1]) > 0 ? focalLengthToFov(Number(lens[1])) : null) : parseAngle(text);
  return deg !== null && deg >= 1 && deg <= 120 ? deg : null;
}

/** `0.5r` or `500mm r`: a radius. */
export function parseRadius(text: string, defaultUnit: Unit): number | null {
  const m = /^(.*?)\s*r\s*$/i.exec(text);
  return m ? parseLength(m[1]!, defaultUnit) : null;
}

/** `1:2` (rise:run): the slope as rise divided by run, or null. A run of zero is rejected. */
export function parseSlope(text: string): number | null {
  const m = new RegExp(`^\\s*(${NUMBER})\\s*:\\s*(${NUMBER})\\s*$`).exec(text);
  if (!m || Number(m[2]) === 0) return null;
  return Number(m[1]) / Number(m[2]);
}
