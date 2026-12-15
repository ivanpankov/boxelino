import { describe, expect, it } from 'vitest';
import { EntitySet } from '../src/app/EntitySet';
import { alreadySelected, contextTarget } from '../src/app/contextTarget';
import { Entities } from '../src/core/Entities';
import type { PickResult } from '../src/render/Picker';

const pick = (p: Partial<PickResult>): PickResult => ({ kind: 'none', point: null, faceHit: null, ...p }) as PickResult;

describe('contextTarget', () => {
  it('names the face, the edge, the group or the instance under the finger', () => {
    const entities = new Entities();
    expect(contextTarget(pick({ kind: 'face', face: { id: 7 } as never }), entities)).toEqual({
      edges: [],
      faces: [7],
      groups: [],
      instances: [],
      sections: [],
    });
    expect(contextTarget(pick({ kind: 'edge', edge: { id: 3 } as never }), entities)?.edges).toEqual([3]);
    expect(contextTarget(pick({ kind: 'node', node: { kind: 'group', id: 4 } as never }), entities)?.groups).toEqual([
      4,
    ]);
    expect(
      contextTarget(pick({ kind: 'node', node: { kind: 'instance', id: 5 } as never }), entities)?.instances,
    ).toEqual([5]);
  });

  it('is nothing where the finger is on nothing', () => {
    expect(contextTarget(pick({}), new Entities())).toBeNull();
    expect(contextTarget(null, new Entities())).toBeNull();
  });

  it('knows a target that is selected already', () => {
    const selection = new EntitySet();
    selection.set([], [7, 8]);
    const face = { edges: [], faces: [7], groups: [], instances: [], sections: [] };
    expect(alreadySelected(face, selection)).toBe(true);
    expect(alreadySelected({ ...face, faces: [9] }, selection)).toBe(false);
  });
});
