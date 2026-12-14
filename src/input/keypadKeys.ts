import type { VcbKey } from './types';

/** One key of the on-screen keypad for the measurements box. */
export interface KeypadKey {
  id: string;
  /** What the key shows. */
  label: string;
  /** Its accessible name, where the label alone does not say it (a symbol). */
  name?: string;
  /** A tooltip for what is not obvious. */
  title?: string;
  /** What it sends, as the keys of a keyboard do. */
  send: VcbKey[];
  /** Columns it spans in the grid. */
  span?: number;
}

const chars = (text: string): VcbKey[] => [...text].map((char) => ({ type: 'char', char }));
const key = (label: string, extra: Partial<KeypadKey> = {}): KeypadKey => ({
  id: label,
  label,
  send: chars(label),
  ...extra,
});

/** Columns of the keypad's grid. */
export const KEYPAD_COLUMNS = 5;

/**
 * The keys, row by row: digits, the decimal point, comma, minus, units, `s` for a number of sides or
 * segments (`6s`), `x` and `/` for copies (`3x`, `/3`), brackets for a relative point, Backspace and Enter.
 */
export const KEYPAD_KEYS: readonly KeypadKey[] = [
  key('7'),
  key('8'),
  key('9'),
  key('mm', { title: 'Millimetres' }),
  { id: 'backspace', label: '⌫', name: 'Backspace', send: [{ type: 'backspace' }] },
  key('4'),
  key('5'),
  key('6'),
  key('cm', { title: 'Centimetres' }),
  key('[', { name: 'Open bracket', title: 'Starts a point relative to the last one, as [x,y,z]' }),
  key('1'),
  key('2'),
  key('3'),
  key('m', { title: 'Metres' }),
  key(']', { name: 'Close bracket' }),
  key('0'),
  key('.', { name: 'Decimal point' }),
  key(',', { name: 'Comma', title: 'Separates the values of a list, as 3,2' }),
  key('-', { name: 'Minus' }),
  key('/', { name: 'Divide', title: 'Copies spread over the distance, as /3' }),
  key('s', { title: 'Number of sides or segments, as 6s' }),
  key('x', { title: 'Number of copies, as 3x' }),
  { id: 'enter', label: 'Enter', send: [{ type: 'enter' }], span: 3 },
];
