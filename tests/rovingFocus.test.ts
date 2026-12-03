import { describe, expect, it } from 'vitest';
import { type RovingItem, type RovingKind, rovingAction, tabStop } from '../src/ui/rovingFocus';

/** Model > House (open) > Door (closed), Wall (nothing inside); then Shed (closed). */
const TREE: RovingItem[] = [
  { id: 'root' },
  { id: 'house', parent: 'root', expanded: true },
  { id: 'door', parent: 'house', expanded: false },
  { id: 'wall', parent: 'house' },
  { id: 'shed', parent: 'root', expanded: false },
];
const LIST: RovingItem[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

const to = (id: string) => ({ type: 'focus', id });
const stay = { type: 'stay' };

describe.each([
  ['tree', TREE],
  ['tabs', LIST],
  ['list', LIST],
  ['menu', LIST],
] as [RovingKind, RovingItem[]][])('moving in a %s', (kind, items) => {
  const [first, second, last] = [items[0]!.id, items[1]!.id, items.at(-1)!.id];
  const act = (current: string, key: string) => rovingAction(kind, items, current, key);

  it('goes down and up by one, and Home and End go to the ends', () => {
    expect(act(first, 'ArrowDown')).toEqual(to(second));
    expect(act(second, 'ArrowUp')).toEqual(to(first));
    expect(act(second, 'End')).toEqual(to(last));
    expect(act(last, 'Home')).toEqual(to(first));
  });

  it('does not wrap at the ends', () => {
    expect(act(first, 'ArrowUp')).toEqual(stay);
    expect(act(last, 'ArrowDown')).toEqual(stay);
    expect(act(first, 'Home')).toEqual(stay);
    expect(act(last, 'End')).toEqual(stay);
  });

  it('leaves other keys, and an unknown item, alone', () => {
    for (const key of ['Enter', ' ', 'l', 'Escape', 'Tab']) expect(act(first, key), key).toBeNull();
    expect(act('gone', 'ArrowDown')).toBeNull();
  });
});

describe('Left and Right', () => {
  it('step along tabs and a list, and mean nothing in a menu', () => {
    for (const kind of ['tabs', 'list'] as const) {
      expect(rovingAction(kind, LIST, 'a', 'ArrowRight')).toEqual(to('b'));
      expect(rovingAction(kind, LIST, 'b', 'ArrowLeft')).toEqual(to('a'));
      expect(rovingAction(kind, LIST, 'c', 'ArrowRight')).toEqual(stay);
    }
    expect(rovingAction('menu', LIST, 'a', 'ArrowRight')).toBeNull();
  });

  it('open a closed item, then go into it (Walk the Outliner)', () => {
    const act = (current: string, key: string) => rovingAction('tree', TREE, current, key);
    expect(act('door', 'ArrowRight')).toEqual({ type: 'open', id: 'door' });
    expect(act('house', 'ArrowRight')).toEqual(to('door'));
    expect(act('wall', 'ArrowRight')).toEqual(stay);
  });

  it('close an open item, else go to the item it is inside', () => {
    const act = (current: string, key: string) => rovingAction('tree', TREE, current, key);
    expect(act('house', 'ArrowLeft')).toEqual({ type: 'close', id: 'house' });
    expect(act('door', 'ArrowLeft')).toEqual(to('house'));
    expect(act('shed', 'ArrowLeft')).toEqual(to('root'));
    expect(act('root', 'ArrowLeft')).toEqual(stay);
  });
});

describe('the Tab stop', () => {
  const parentOf = (id: string) => TREE.find((item) => item.id === id)?.parent;

  it('stays on the wanted item while it is shown', () => {
    expect(
      tabStop(
        TREE.map((i) => i.id),
        'wall',
        parentOf,
      ),
    ).toBe('wall');
  });

  it('falls back to the parent of a focused item that vanished, and on up', () => {
    expect(tabStop(['root', 'house', 'shed'], 'wall', parentOf)).toBe('house');
    expect(tabStop(['root', 'shed'], 'wall', parentOf)).toBe('root');
  });

  it('else takes the fallback, else the first item, and nothing of nothing', () => {
    expect(tabStop(['a', 'b', 'c'], null, undefined, 'b')).toBe('b');
    expect(tabStop(['a', 'b'], 'gone', undefined, 'also gone')).toBe('a');
    expect(tabStop([], 'a')).toBeNull();
  });
});
