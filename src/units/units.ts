/** Display units. Geometry is always stored in millimetres. */
export type Unit = 'mm' | 'cm' | 'm';

export const UNITS: readonly Unit[] = ['mm', 'cm', 'm'];
export const MM_PER_UNIT: Record<Unit, number> = { mm: 1, cm: 10, m: 1000 };
/** Decimals shown by default: whole millimetres, tenths of a centimetre, millimetres of a metre. */
export const DEFAULT_PRECISION: Record<Unit, number> = { mm: 0, cm: 1, m: 3 };
export const DEFAULT_UNIT: Unit = 'm';

export function isUnit(value: unknown): value is Unit {
  return value === 'mm' || value === 'cm' || value === 'm';
}

/** Formats an area in square millimetres, in the display unit squared, for example `2.500m²`. */
export function formatArea(mm2: number, unit: Unit, precision = DEFAULT_PRECISION[unit]): string {
  return (mm2 / MM_PER_UNIT[unit] ** 2).toFixed(precision) + unit + '²';
}

/** Formats a length in millimetres, for example `3.000m`, `300.0cm` or `3000mm`. */
export function formatLength(mm: number, unit: Unit, precision = DEFAULT_PRECISION[unit]): string {
  let text = (mm / MM_PER_UNIT[unit]).toFixed(precision);
  if (/^-0(\.0*)?$/.test(text)) text = text.slice(1); // no "-0.000"
  return text + unit;
}
