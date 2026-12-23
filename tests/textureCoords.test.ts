import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Face } from '../src/core/Face';
import { Model } from '../src/core/Model';
import { hasSoftEdge } from '../src/core/ops/smooth';
import { TexturePlacer, textureFrame } from '../src/render/textureCoords';
import { box, edgeAt, facesWhere, fillet, P } from './filletHelpers';

const near = (actual: number[] | undefined, expected: number[]) => {
  expect(actual).toBeDefined();
  expected.forEach((value, i) => expect(actual![i]).toBeCloseTo(value, 3));
};

/** The (u, v, hand) of each corner of `face`, by vertex id. */
function coordsOf(placer: TexturePlacer, face: Face): Map<number, number[]> {
  const out = new Float32Array(face.loops().flat().length * 3);
  placer.write(face, out, 0);
  const byVertex = new Map<number, number[]>();
  face
    .loops()
    .flat()
    .forEach((v, i) => byVertex.set(v.id, [out[i * 3]!, out[i * 3 + 1]!, out[i * 3 + 2]!]));
  return byVertex;
}

describe('texture frames', () => {
  it('a floor takes (x, y), a ceiling the same way round from below', () => {
    expect(textureFrame(new Vector3(0, 0, 1))).toMatchObject({
      u: { x: 1, y: 0, z: 0 },
      v: { x: 0, y: 1, z: 0 },
      hand: 1,
    });
    expect(textureFrame(new Vector3(0, 0, -1)).hand).toBe(-1);
  });

  it('a wall takes u along it and v straight up, whichever way it faces', () => {
    for (const n of [new Vector3(0, -1, 0), new Vector3(0, 1, 0)]) {
      const frame = textureFrame(n);
      near(frame.u.toArray(), [1, 0, 0]);
      near(frame.v.toArray(), [0, 0, 1]);
    }
    expect(textureFrame(new Vector3(0, -1, 0)).hand).toBe(1);
    expect(textureFrame(new Vector3(0, 1, 0)).hand).toBe(-1);
  });
});

describe('texture coordinates on faces', () => {
  it('flat faces are laid in their own plane, as before', () => {
    const e = box(new Model());
    const placer = new TexturePlacer();
    const top = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
    for (const v of top.outer) near(coordsOf(placer, top).get(v.id), [v.position.x, v.position.y, 1]);
    const front = facesWhere(e, (f) => f.normal.y < -0.999)[0]!;
    for (const v of front.outer) near(coordsOf(placer, front).get(v.id), [v.position.x, v.position.z, 1]);
  });

  describe('a rounded edge', () => {
    const rounded = () => {
      const e = box(new Model());
      fillet(e, [edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000))], 100);
      const strips = facesWhere(e, hasSoftEdge);
      return { e, strips };
    };

    it('runs the pattern on unbroken from one strip to the next', () => {
      const { strips } = rounded();
      expect(strips).toHaveLength(8);
      const placer = new TexturePlacer();
      const seen = new Map<number, number[]>();
      for (const strip of strips) {
        for (const [id, uvh] of coordsOf(placer, strip)) {
          const before = seen.get(id);
          if (before) for (let k = 0; k < 3; k++) expect(uvh[k]).toBeCloseTo(before[k]!, 3);
          seen.set(id, uvh);
        }
      }
    });

    it('lays the strips side by side: as long as the arc, as wide as the edge', () => {
      const { strips } = rounded();
      const placer = new TexturePlacer();
      const us: number[] = [];
      const vs: number[] = [];
      for (const strip of strips) {
        for (const [, uvh] of coordsOf(placer, strip)) {
          us.push(uvh[0]!);
          vs.push(uvh[1]!);
        }
      }
      expect(Math.max(...us) - Math.min(...us)).toBeCloseTo(1000, 3);
      // Eight chords of a quarter circle of radius 100.
      expect(Math.max(...vs) - Math.min(...vs)).toBeCloseTo(8 * 2 * 100 * Math.sin(Math.PI / 32), 3);
    });

    it('does not depend on which strip is asked for first', () => {
      const { strips } = rounded();
      const forward = new TexturePlacer();
      const backward = new TexturePlacer();
      const a = strips.map((s) => [...coordsOf(forward, s).values()]);
      const b = [...strips]
        .reverse()
        .map((s) => [...coordsOf(backward, s).values()])
        .reverse();
      expect(b).toEqual(a);
    });

    it('leaves the flat faces beside it as they were', () => {
      const { e } = rounded();
      const placer = new TexturePlacer();
      const top = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
      for (const v of top.outer) near(coordsOf(placer, top).get(v.id), [v.position.x, v.position.y, 1]);
    });
  });
});
