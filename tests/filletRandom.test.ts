import { describe, expect, it } from 'vitest';
import type { Edge } from '../src/core/Edge';
import { Model } from '../src/core/Model';
import { applyFillet, planFillet } from '../src/core/ops/fillet';
import { pushPull } from '../src/core/ops/pushPull';
import { expectTwoFaces, P, polygon, report, snapshotOf } from './filletHelpers';

/** A small seeded generator, so a failing case can be rerun. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shape(model: Model, rand: () => number): { min: number; kind: string } {
  const e = model.root;
  const size = 300 + rand() * 1500;
  const height = 100 + rand() * 1200;
  const pick = Math.floor(rand() * 4);
  let base;
  let kind;
  if (pick === 0) {
    base = [P(0, 0), P(size, 0), P(size, size * 0.6), P(0, size * 0.6)];
    kind = 'box';
  } else if (pick === 1) {
    const a = size * 0.4;
    base = [P(0, 0), P(size, 0), P(size, a), P(a, a), P(a, size), P(0, size)];
    kind = 'L';
  } else {
    const n = pick === 2 ? 6 : 5;
    base = Array.from({ length: n }, (_, i) =>
      P((size / 2) * Math.cos((i * 2 * Math.PI) / n), (size / 2) * Math.sin((i * 2 * Math.PI) / n)),
    );
    kind = `prism${n}`;
  }
  polygon(e, base);
  pushPull(e, [...e.faces.values()][0]!, height);
  return { min: Math.min(size * 0.25, height), kind };
}

describe('fillet: random solids', () => {
  it('leaves every result closed, flat and positive, or refuses it and changes nothing', () => {
    const started = Date.now();
    let applied = 0;
    let refused = 0;
    for (let seed = 1; seed <= 220; seed++) {
      const rand = rng(seed);
      const model = new Model();
      const { min, kind } = shape(model, rand);
      const e = model.root;
      const all = [...e.edges.values()];
      const start = all[Math.floor(rand() * all.length)]!;
      // One edge, or the edges around the face the edge is on (a chain), or a few at random.
      let chosen: Edge[];
      const mode = Math.floor(rand() * 3);
      if (mode === 0) chosen = [start];
      else if (mode === 1)
        chosen = [...[...start.faces][0]!.outer].map((v, i, loop) => e.edgeBetween(v, loop[(i + 1) % loop.length]!)!);
      else chosen = all.filter(() => rand() < 0.3).concat(start);
      const radius = min * (0.05 + rand() * 0.9);
      const segments = [1, 2, 4, 8, 12][Math.floor(rand() * 5)]!;
      const label = `seed ${seed} ${kind} mode ${mode} r ${radius.toFixed(1)} n ${segments}`;
      const before = snapshotOf(e);
      const out = planFillet(e, chosen, radius, segments);
      if (!out.ok) {
        expect(out.reason.length, label).toBeGreaterThan(10);
        expect(snapshotOf(e), label).toBe(before);
        refused++;
        continue;
      }
      applyFillet(e, out.plan);
      applied++;
      const r = report(model);
      expect(r.closed, label).toBe(true);
      expect(r.volume, label).toBeGreaterThan(0);
      expect(r.inverted, label).toBe(false);
      expectTwoFaces(e);
      for (const f of e.faces.values()) {
        for (const loop of f.loops())
          for (const v of loop) expect(Math.abs(f.normal.dot(v.position) - f.d), label).toBeLessThan(1e-6);
      }
    }
    if (process.env.FILLET_STATS) console.log({ applied, refused });
    expect(applied).toBeGreaterThan(60);
    expect(refused + applied).toBe(220);
    expect(Date.now() - started).toBeLessThan(8000);
  });
});
