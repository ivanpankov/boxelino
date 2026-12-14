import { describe, expect, it } from 'vitest';
import { KEYPAD_COLUMNS, KEYPAD_KEYS } from '../src/input/keypadKeys';
import { routeKey } from '../src/input/vcbKeys';
import { parseArray, parseBracketed, parseLengthList, parseSegments } from '../src/units/parse';
import type { VcbKey } from '../src/input/types';

/** The text the measurements box would hold after these keys. */
function typed(keys: VcbKey[]): string {
  let text = '';
  for (const k of keys) {
    if (k.type === 'char') text += k.char;
    else if (k.type === 'backspace') text = text.slice(0, -1);
  }
  return text;
}
const press = (...ids: string[]) =>
  ids.flatMap((id) => KEYPAD_KEYS.find((k) => k.id === id)?.send ?? [{ type: 'char' as const, char: `?${id}` }]);

describe('the keypad keys', () => {
  it('have the keys the spec lists, with Backspace, minus, brackets and Enter', () => {
    const ids = KEYPAD_KEYS.map((k) => k.id);
    for (const id of [
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '.',
      ',',
      '-',
      'mm',
      'cm',
      'm',
      's',
      'x',
      '/',
      '[',
      ']',
      'backspace',
      'enter',
    ])
      expect(ids, id).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('send only characters that the measurements box takes while it holds text', () => {
    for (const k of KEYPAD_KEYS)
      for (const s of k.send) if (s.type === 'char') expect(routeKey(s.char, true), k.id).toBe('vcb');
  });

  it('start a value with the characters the box starts on, and so does the first digit', () => {
    for (const id of ['0', '9', '.', ',', '-', '/', '[']) expect(routeKey(id, false), id).toBe('vcb');
  });

  it('fill the grid in whole rows', () => {
    const cells = KEYPAD_KEYS.reduce((sum, k) => sum + (k.span ?? 1), 0);
    expect(cells % KEYPAD_COLUMNS).toBe(0);
  });

  it('give every symbol a name for assistive technology', () => {
    for (const k of KEYPAD_KEYS) if (!/^[a-z0-9]+$/i.test(k.label)) expect(k.name, k.id).toBeTruthy();
  });

  it('type what the parsers read: a length, a list, copies, sides and a relative point', () => {
    expect(parseLengthList(typed(press('2', '.', '4')), 'm')).toEqual([2400]);
    expect(parseLengthList(typed(press('3', 'cm')), 'm')).toEqual([30]);
    expect(parseLengthList(typed(press('3', ',', '2')), 'm')).toEqual([3000, 2000]);
    expect(parseLengthList(typed(press('-', '5', '0', '0', 'mm')), 'm')).toEqual([-500]);
    expect(parseArray(typed(press('5', 'x')))).toEqual({ count: 5, divide: false });
    expect(parseArray(typed(press('/', '4')))).toEqual({ count: 4, divide: true });
    expect(parseSegments(typed(press('2', '4', 's')))).toBe(24);
    expect(parseBracketed(typed(press('[', '1', ',', '2', ',', '3', ']')))).toBe('1,2,3');
  });

  it('Backspace takes the last character off and Enter sends the enter key', () => {
    expect(typed(press('1', '2', 'backspace'))).toBe('1');
    expect(press('enter')).toEqual([{ type: 'enter' }]);
  });
});
