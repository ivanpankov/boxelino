import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Entities } from '../src/core/Entities';
import { SmallSet } from '../src/core/SmallSet';

const rng = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

interface Item {
  id: number;
}

const items = (count: number): Item[] => Array.from({ length: count }, (_, id) => ({ id }));

/** The items by index access, in order. */
function byIndex<T extends object>(s: SmallSet<T>): T[] {
  const out: T[] = [];
  for (let i = 0; i < s.size; i++) out.push(s.at(i));
  return out;
}

const ids = (list: Iterable<Item>): string => Array.from(list, (x) => x.id).join(',');

/**
 * Same size, members and order as the reference `Set`, through iteration, spread and index access.
 * Compared as plain strings with one `expect` per call: it runs after each of 30,000 random steps.
 */
function expectSame(s: SmallSet<Item>, ref: Set<Item>, all: Item[]): void {
  const order = ids(ref);
  const iterated: Item[] = [];
  for (const x of s) iterated.push(x);
  const got = {
    size: s.size,
    spread: ids([...s]),
    byIndex: ids(byIndex(s)),
    iterated: ids(iterated),
    has: all.map((x) => s.has(x)).join(','),
  };
  const want = {
    size: ref.size,
    spread: order,
    byIndex: order,
    iterated: order,
    has: all.map((x) => ref.has(x)).join(','),
  };
  expect(got).toEqual(want);
}

describe('SmallSet', () => {
  it('starts empty', () => {
    const s = new SmallSet<Item>();
    expect(s.size).toBe(0);
    expect([...s]).toEqual([]);
    expect(s.has({ id: 0 })).toBe(false);
  });

  it('adds in order, ignores duplicates and returns itself', () => {
    const [a, b, c] = items(3);
    const s = new SmallSet<Item>();
    expect(s.add(a!)).toBe(s);
    expect(s.add(b!).add(a!).add(c!)).toBe(s);
    expect([...s]).toEqual([a, b, c]);
    expect(s.size).toBe(3);
  });

  it('adds past the inline slots into overflow, keeping order and refusing duplicates there too', () => {
    const all = items(10);
    const s = new SmallSet<Item>();
    for (const x of all) s.add(x);
    for (const x of all) s.add(x);
    expect(s.size).toBe(10);
    expect([...s]).toEqual(all);
    expect(byIndex(s)).toEqual(all);
  });

  it('has: finds members in slots and in overflow, and nothing else', () => {
    const all = items(8);
    const s = new SmallSet<Item>();
    for (const x of all.slice(0, 6)) s.add(x);
    for (const x of all.slice(0, 6)) expect(s.has(x)).toBe(true);
    expect(s.has(all[6]!)).toBe(false);
    expect(s.has(all[7]!)).toBe(false);
  });

  it('delete: returns whether the item was there', () => {
    const [a, b] = items(2);
    const s = new SmallSet<Item>().add(a!);
    expect(s.delete(b!)).toBe(false);
    expect(s.delete(a!)).toBe(true);
    expect(s.delete(a!)).toBe(false);
    expect(s.size).toBe(0);
  });

  it('delete: removing from each inline position keeps the order of the rest', () => {
    for (let k = 0; k < 4; k++) {
      const all = items(4);
      const s = new SmallSet<Item>();
      for (const x of all) s.add(x);
      s.delete(all[k]!);
      expect([...s]).toEqual(all.filter((_, i) => i !== k));
    }
  });

  it('delete: an inline delete pulls the first overflow item into the slots', () => {
    for (let k = 0; k < 4; k++) {
      const all = items(7);
      const s = new SmallSet<Item>();
      for (const x of all) s.add(x);
      s.delete(all[k]!);
      const rest = all.filter((_, i) => i !== k);
      expect([...s]).toEqual(rest);
      expect(byIndex(s)).toEqual(rest);
      // Down to four and back over: still in order.
      s.delete(rest[5]!);
      s.delete(rest[4]!);
      expect([...s]).toEqual(rest.slice(0, 4));
      s.add(all[k]!);
      expect([...s]).toEqual([...rest.slice(0, 4), all[k]]);
    }
  });

  it('delete: removing from overflow keeps the order of the rest', () => {
    const all = items(9);
    const s = new SmallSet<Item>();
    for (const x of all) s.add(x);
    s.delete(all[6]!);
    s.delete(all[8]!);
    s.delete(all[4]!);
    expect([...s]).toEqual([all[0], all[1], all[2], all[3], all[5], all[7]]);
  });

  it('clear: empties it, and it can be filled again', () => {
    const all = items(6);
    const s = new SmallSet<Item>();
    for (const x of all) s.add(x);
    s.clear();
    expect(s.size).toBe(0);
    expect([...s]).toEqual([]);
    for (const x of all) expect(s.has(x)).toBe(false);
    s.add(all[3]!).add(all[1]!);
    expect([...s]).toEqual([all[3], all[1]]);
  });

  it('copies into a Set and an array like the Set it replaces', () => {
    const all = items(6);
    const s = new SmallSet<Item>();
    for (const x of all) s.add(x);
    expect(new Set(s)).toEqual(new Set(all));
    expect(Array.from(s)).toEqual(all);
  });

  it('matches Set step by step over random add, delete, has and clear (differential)', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const r = rng(seed * 104729);
      // Up to 12 distinct items, so sequences cross the boundary between slots and overflow both ways.
      const all = items(1 + Math.floor(r() * 12));
      const s = new SmallSet<Item>();
      const ref = new Set<Item>();
      for (let step = 0; step < 300; step++) {
        const x = all[Math.floor(r() * all.length)]!;
        const op = r();
        if (op < 0.5) {
          expect(s.add(x)).toBe(s);
          ref.add(x);
        } else if (op < 0.9) {
          expect(s.delete(x)).toBe(ref.delete(x));
        } else if (op < 0.98) {
          expect(s.has(x)).toBe(ref.has(x));
        } else {
          s.clear();
          ref.clear();
        }
        expectSame(s, ref, all);
      }
    }
  });

  it("removes every edge of a 2,000-edge fan in bounded time, though the centre's delete is linear", () => {
    const e = new Entities();
    const centre = e.addVertex(new Vector3(0, 0, 0));
    const spokes = [];
    for (let i = 0; i < 2000; i++) {
      const a = (i / 2000) * 2 * Math.PI;
      spokes.push(e.addEdge(centre, e.addVertex(new Vector3(1000 * Math.cos(a), 1000 * Math.sin(a), 0))));
    }
    expect(centre.edges.size).toBe(2000);
    // Every other spoke from the front, then the rest from the back: deletes at both ends of the overflow.
    const order = [...spokes.filter((_, i) => i % 2 === 0), ...spokes.filter((_, i) => i % 2 === 1).reverse()];
    const start = performance.now();
    for (const spoke of order) e.removeEdge(spoke);
    const elapsed = performance.now() - start;
    expect(centre.edges.size).toBe(0);
    expect(e.edges.size).toBe(0);
    // About 2 million comparisons in all; an upper bound that only a much worse cost would break, not a benchmark.
    expect(elapsed).toBeLessThan(2000);
  });
});
