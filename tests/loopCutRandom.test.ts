import { describe, expect, it } from 'vitest';
import type { Edge } from '../src/core/Edge';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { applyFillet, planFillet } from '../src/core/ops/fillet';
import { applyLoopCut, planLoopCut, type CutRequest } from '../src/core/ops/loopCut';
import { pushPull } from '../src/core/ops/pushPull';
import { expectTwoFaces, P, polygon, report, rng, snapshotOf } from './filletHelpers';

function shape(e: Entities, rand: () => number): { min: number; kind: string } {
  const size = 300 + rand() * 1500;
  const height = 100 + rand() * 1200;
  const pick = Math.floor(rand() * 3);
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
    const n = 4 + Math.floor(rand() * 5);
    base = Array.from({ length: n }, (_, i) =>
      P((size / 2) * Math.cos((i * 2 * Math.PI) / n), (size / 2) * Math.sin((i * 2 * Math.PI) / n)),
    );
    kind = `prism${n}`;
  }
  polygon(e, base);
  pushPull(e, [...e.faces.values()][0]!, height);
  return { min: Math.min(size * 0.25, height), kind };
}

/** Rounds one edge, the edges of a face, or a few at random; a refusal leaves the solid as it was. */
function round(e: Entities, size: number, rand: () => number): boolean {
  const all = [...e.edges.values()];
  const start = all[Math.floor(rand() * all.length)]!;
  const mode = Math.floor(rand() * 3);
  let chosen: Edge[] = [start];
  if (mode === 1)
    chosen = [...[...start.faces][0]!.outer].map((v, i, loop) => e.edgeBetween(v, loop[(i + 1) % loop.length]!)!);
  else if (mode === 2) chosen = all.filter(() => rand() < 0.2).concat(start);
  const out = planFillet(e, chosen, size * (0.05 + rand() * 0.5), [1, 2, 4, 8][Math.floor(rand() * 4)]!);
  if (out.ok) applyFillet(e, out.plan);
  return out.ok;
}

function request(edge: Edge, rand: () => number): CutRequest {
  if (rand() < 0.3) return { cuts: 1 + Math.floor(rand() * 5) };
  // Now and then from the other end, too near a corner or longer than the edge.
  const distance = edge.length() * (rand() * 1.1) * (rand() < 0.2 ? -1 : 1);
  return { distance, from: rand() < 0.5 ? edge.start : edge.end };
}

describe('loop cut: random solids', () => {
  it('leaves every result closed with the same volume, or refuses and changes nothing', () => {
    let applied = 0;
    let closed = 0;
    let refused = 0;
    let onFillets = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const rand = rng(seed);
      const model = new Model();
      const e = model.root;
      const { min, kind } = shape(e, rand);
      let rounded = false;
      for (let i = Math.floor(rand() * 3); i > 0; i--) rounded = round(e, min, rand) || rounded;
      const volume = report(model).volume;
      for (let n = 1; n <= 3; n++) {
        const all = [...e.edges.values()];
        const edge = all[Math.floor(rand() * all.length)]!;
        const asked = request(edge, rand);
        const label = `seed ${seed} ${kind} cut ${n}`;
        const before = snapshotOf(e);
        const out = planLoopCut(e, edge, asked);
        expect(snapshotOf(e), label).toBe(before);
        if (!out.ok) {
          expect(out.reason.length, label).toBeGreaterThan(10);
          refused++;
          continue;
        }
        const edges = applyLoopCut(e, out.plan).edges;
        applied++;
        if (out.plan.cuts.every((c) => c.closed)) closed++;
        if (rounded) onFillets++;
        const r = report(model);
        expect(r, label).toMatchObject({ closed: true, inverted: false, openEdges: 0, inconsistentEdges: 0 });
        expect(Math.abs(r.volume - volume) / volume, label).toBeLessThan(1e-6);
        expectTwoFaces(e);
        expect(
          edges.every((x) => x.visible),
          label,
        ).toBe(true);
        for (const f of e.faces.values()) {
          for (const loop of f.loops())
            for (const v of loop) expect(Math.abs(f.normal.dot(v.position) - f.d), label).toBeLessThan(1e-3);
        }
      }
    }
    if (process.env.LOOP_CUT_STATS) console.log({ applied, closed, refused, onFillets });
    expect(applied).toBeGreaterThan(200);
    expect(closed).toBeGreaterThan(100);
    expect(onFillets).toBeGreaterThan(50);
    expect(refused + applied).toBe(600);
  }, 30_000); // about 4 s alone; the whole suite running in parallel can slow it past the 5 s default
});
