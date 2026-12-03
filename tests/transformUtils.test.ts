import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { addEdge } from '../src/core/ops/addEdge';
import { applyTransform, rotationMatrix, scaleMatrix, type TransformSource } from '../src/tools/transformUtils';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const shift = (x: number, y: number, z = 0) => new Matrix4().makeTranslation(x, y, z);

function draw(e: Entities, ...pts: Vector3[]): void {
  for (let i = 0; i + 1 < pts.length; i++) addEdge(e, pts[i]!, pts[i + 1]!);
}

/** A 1 m square on the ground at the origin. */
function square(e: Entities): Face {
  draw(e, P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
  return [...e.faces.values()][0]!;
}

/** The whole square: its face, its edges and their vertices. */
function sourceOf(e: Entities, face: Face): TransformSource {
  return {
    vertexIds: face.outer.map((v) => v.id),
    edgeIds: [...e.edges.keys()],
    faceIds: [face.id],
    groupIds: [],
    instanceIds: [],
  };
}

const minX = (face: Face) => Math.min(...face.outer.map((v) => v.position.x));

describe('applyTransform', () => {
  it('places one copy per matrix and keeps the original', () => {
    const e = new Entities();
    const face = square(e);
    const matrices = [1, 2, 3].map((i) => shift(1500 * i, 0));
    applyTransform(e, sourceOf(e, face), matrices, { copy: true, sections: 'alongNormal' });
    expect(e.faces.size).toBe(4);
    expect([...e.faces.values()].map(minX).sort((a, b) => a - b)).toEqual([0, 1500, 3000, 4500]);
    expect(e.edges.size).toBe(16);
  });

  it('moves the originals without copy and auto-folds a face that stops being flat', () => {
    const e = new Entities();
    const face = square(e);
    const corner = face.outer[2]!;
    const source: TransformSource = { vertexIds: [corner.id], edgeIds: [], faceIds: [], groupIds: [], instanceIds: [] };
    applyTransform(e, source, [shift(0, 0, 500)], { copy: false, sections: 'alongNormal' });
    expect(corner.position.z).toBeCloseTo(500);
    expect(e.faces.size).toBe(2);
    expect([...e.edges.values()].filter((edge) => edge.soft && edge.hidden)).toHaveLength(1);
  });

  it('copies groups once per matrix, as independent groups', () => {
    const e = new Entities();
    const contents = new Entities(e.registry);
    square(contents);
    const group = e.addGroup(new Matrix4(), 'Tile', contents);
    const source: TransformSource = { vertexIds: [], edgeIds: [], faceIds: [], groupIds: [group.id], instanceIds: [] };
    applyTransform(e, source, [shift(1200, 0), shift(2400, 0)], { copy: true, sections: 'alongNormal' });
    const xs = [...e.groups.values()].map((g) => new Vector3().setFromMatrixPosition(g.transform).x);
    expect(xs.sort((a, b) => a - b)).toEqual([0, 1200, 2400]);
    expect(new Set([...e.groups.values()].map((g) => g.entities)).size).toBe(3);
  });

  it('slides section planes along their normal, turns them, or leaves them', () => {
    const run = (sections: 'alongNormal' | 'turn' | 'keep', matrix: Matrix4) => {
      const e = new Entities();
      const section = e.addSection([0, 0, 0], [1, 0, 0], 'Cut', false);
      const source: TransformSource = {
        vertexIds: [],
        edgeIds: [],
        faceIds: [],
        groupIds: [],
        instanceIds: [],
        sectionIds: [section.id],
      };
      applyTransform(e, source, [matrix], { copy: false, sections });
      return e.sections.get(section.id)!;
    };
    const moved = run('alongNormal', shift(300, 400));
    expect(moved.origin).toEqual([300, 0, 0]);
    const turned = run('turn', rotationMatrix(P(0, 0), P(0, 0, 1), Math.PI / 2));
    expect(turned.normal[0]).toBeCloseTo(0);
    expect(turned.normal[1]).toBeCloseTo(1);
    const kept = run('keep', scaleMatrix(P(500, 0), P(2, 2, 2)));
    expect(kept.origin).toEqual([0, 0, 0]);
    expect(kept.normal).toEqual([1, 0, 0]);
  });
});

describe('rotationMatrix and scaleMatrix', () => {
  it('keep the centre and the anchor in place', () => {
    const center = P(100, 200, 300);
    const turn = rotationMatrix(center, P(0, 0, 1), Math.PI / 2);
    expect(center.clone().applyMatrix4(turn).distanceTo(center)).toBeLessThan(1e-9);
    const turned = P(200, 200, 300).applyMatrix4(turn);
    expect(turned.x).toBeCloseTo(100);
    expect(turned.y).toBeCloseTo(300);

    const anchor = P(1000, 0, 0);
    const scale = scaleMatrix(anchor, P(2, 3, 1));
    expect(anchor.clone().applyMatrix4(scale).distanceTo(anchor)).toBeLessThan(1e-9);
    const scaled = P(1500, 100, 50).applyMatrix4(scale);
    expect(scaled.toArray()).toEqual([2000, 300, 50]);
  });
});
