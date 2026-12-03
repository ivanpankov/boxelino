import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { explode, makeGroup } from '../src/core/ops/group';
import { offset } from '../src/core/ops/offset';
import { pushPull } from '../src/core/ops/pushPull';
import { applyTransform } from '../src/tools/transformUtils';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

/** Each face as its normal, centre and loop sizes, sorted: the same shape gives the same list. */
function shape(e: Entities, shift = new Vector3()): string[] {
  return [...e.faces.values()]
    .map((f) => {
      const c = f.outer
        .reduce((s, v) => s.add(v.position), new Vector3())
        .divideScalar(f.outer.length)
        .sub(shift);
      const r = (v: Vector3) => v.toArray().map((x) => Math.round(x) || 0);
      return `n=${r(f.normal)} c=${r(c)} outer=${f.outer.length} holes=${f.inner.map((l) => l.length)}`;
    })
    .sort();
}

/** A 1 m cube with a 600 mm square hole pushed into its top, `depth` deep (1000 goes through). */
function cubeWithHole(depth: number): Entities {
  const e = new Model().root;
  addEdge(e, P(0, 0), P(1000, 0));
  addEdge(e, P(1000, 0), P(1000, 1000));
  addEdge(e, P(1000, 1000), P(0, 1000));
  addEdge(e, P(0, 1000), P(0, 0));
  pushPull(e, [...e.faces.values()][0]!, 1000);
  const top = [...e.faces.values()].find((f) => f.normal.z > 0.5)!;
  offset(e, { kind: 'face', face: top }, -200);
  const island = [...e.faces.values()].find((f) => f.normal.z > 0.5 && f.inner.length === 0)!;
  pushPull(e, island, -depth);
  return e;
}

const all = (e: Entities) => ({ edges: [...e.edges.values()], faces: [...e.faces.values()] });

describe('a hole stays open when its geometry is copied', () => {
  for (const [name, depth] of [
    ['pocket', 500],
    ['through-hole', 1000],
  ] as const) {
    it(`group keeps a ${name}`, () => {
      const e = cubeWithHole(depth);
      const original = shape(e);
      const { edges, faces } = all(e);
      const group = makeGroup(e, edges, faces)!;
      expect(shape(group.entities)).toEqual(original);
    });

    it(`explode keeps a ${name}`, () => {
      const e = cubeWithHole(depth);
      const original = shape(e);
      const { edges, faces } = all(e);
      explode(e, makeGroup(e, edges, faces)!);
      expect(shape(e)).toEqual(original);
    });

    it(`a moved copy keeps a ${name}`, () => {
      const e = cubeWithHole(depth);
      const original = shape(e);
      const { edges, faces } = all(e);
      const source = {
        vertexIds: [...e.vertices.keys()],
        edgeIds: edges.map((x) => x.id),
        faceIds: faces.map((x) => x.id),
        groupIds: [],
        instanceIds: [],
      };
      const shift = new Vector3(3000, 0, 0);
      applyTransform(e, source, [new Matrix4().makeTranslation(shift)], { copy: true, sections: 'keep' });
      const copy = shape(e).filter((s) => !original.includes(s));
      expect(copy.sort()).toEqual(
        original.map((s) => s.replace(/c=(-?\d+)/, (_, x) => `c=${Number(x) + shift.x}`)).sort(),
      );
    });
  }
});
