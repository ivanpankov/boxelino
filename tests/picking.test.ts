import { Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import type { PickFilter } from '../src/render/Picker';
import { P, World } from './helpers';

const ALL: PickFilter = { vertices: true, edges: true, faces: true };
const FACES: PickFilter = { vertices: false, edges: false, faces: true };
const EDGES: PickFilter = { vertices: false, edges: true, faces: false };

function squareWorld() {
  const w = new World('top');
  w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
  return w;
}

describe('Picker', () => {
  it('finds the face under the cursor and returns the hit point on it', () => {
    const w = squareWorld();
    const { x, y } = w.px(P(500, 500));
    const pick = w.picker.pick(x, y, 6, ALL);
    expect(pick.kind).toBe('face');
    expect(pick.face).toBe(w.faces[0]);
    expect(pick.point!.x).toBeCloseTo(500, 0);
    expect(pick.point!.y).toBeCloseTo(500, 0);
  });

  it('finds an edge near the cursor, with the closest point on it', () => {
    const w = squareWorld();
    const { x, y } = w.px(P(500, 0));
    const pick = w.picker.pick(x + 3, y + 2, 6, ALL);
    expect(pick.kind).toBe('edge');
    expect(pick.point!.y).toBeCloseTo(0, 0);
    expect(pick.point!.x).toBeGreaterThan(400);
    expect(pick.point!.x).toBeLessThan(600);
  });

  it('prefers a vertex over an edge, and an edge over the face', () => {
    const w = squareWorld();
    const corner = w.px(P(0, 0));
    expect(w.picker.pick(corner.x + 4, corner.y, 6, ALL).kind).toBe('vertex');
    expect(w.picker.pick(corner.x + 4, corner.y, 6, EDGES).kind).toBe('edge');
    const edge = w.px(P(500, 0));
    expect(w.picker.pick(edge.x, edge.y, 6, ALL).kind).toBe('edge');
    expect(w.picker.pick(edge.x, edge.y - 30, 6, ALL).kind).toBe('face');
  });

  it('uses the pick radius', () => {
    const w = squareWorld();
    const { x, y } = w.px(P(500, 0));
    expect(w.picker.pick(x, y + 15, 6, EDGES).kind).toBe('none');
    expect(w.picker.pick(x, y + 15, 20, EDGES).kind).toBe('edge'); // touch-sized radius
  });

  it('updates the screen-space edge grid after a local geometry change', () => {
    const w = squareWorld();
    const edge = w.edges.find((candidate) => candidate.start.position.y === 0 && candidate.end.position.y === 0)!;
    const oldPosition = w.px(P(500, 0));
    expect(w.picker.pick(oldPosition.x, oldPosition.y, 6, EDGES).edge).toBe(edge);

    w.history.run('Move edge', (entities) => {
      entities.moveVertex(edge.start, edge.start.position.clone().add(P(0, 1300)));
      entities.moveVertex(edge.end, edge.end.position.clone().add(P(0, 1300)));
    });

    const newPosition = w.px(P(500, 1300));
    expect(w.picker.pick(newPosition.x, newPosition.y, 6, EDGES).edge).toBe(edge);
    expect(w.picker.pick(oldPosition.x, oldPosition.y, 6, EDGES).edge).not.toBe(edge);
  });

  it('honours the filter', () => {
    const w = squareWorld();
    const edge = w.px(P(500, 0));
    expect(w.picker.pick(edge.x, edge.y, 6, FACES).kind).toBe('face');
    expect(w.picker.pick(edge.x, edge.y, 6, { vertices: false, edges: false, faces: false }).kind).toBe('none');
  });

  it('returns none over empty space', () => {
    const w = squareWorld();
    const { x, y } = w.px(P(3000, 3000));
    const pick = w.picker.pick(x, y, 6, ALL);
    expect(pick.kind).toBe('none');
    expect(pick.faceHit).toBeNull();
  });

  it('picks back faces as well as front faces', () => {
    const w = new World('bottom');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const { x, y } = w.px(P(500, 500));
    expect(w.picker.pick(x, y, 6, FACES).kind).toBe('face');
  });

  it('ignores hidden and soft edges until they are shown', () => {
    const w = squareWorld();
    const edge = w.edges.find((e) => e.start.position.y === 0 && e.end.position.y === 0)!;
    edge.hidden = true;
    w.renderer.setShowHidden(false);
    const { x, y } = w.px(P(500, 0));
    expect(w.picker.pick(x, y, 6, EDGES).kind).toBe('none');
    w.renderer.setShowHidden(true);
    expect(w.picker.pick(x, y, 6, EDGES).kind).toBe('edge');
  });

  it('does not pick edges and vertices hidden behind a face', () => {
    // A 12-line box seen from the isometric view: the back bottom corner is hidden.
    const w = new World('iso');
    const s = 1000;
    const loop = (z: number) => w.draw(P(0, 0, z), P(s, 0, z), P(s, s, z), P(0, s, z), P(0, 0, z));
    loop(0);
    for (const [x, y] of [
      [0, 0],
      [s, 0],
      [s, s],
      [0, s],
    ] as const)
      w.draw(P(x, y, 0), P(x, y, s));
    loop(s);
    expect(w.faces).toHaveLength(6);

    // From (+x, -y, +z) the corner (0, s, 0) is the one hidden behind the solid.
    const hidden = w.px(P(0, s, 0));
    expect(w.picker.pick(hidden.x, hidden.y, 6, { vertices: true, edges: false, faces: false }).kind).toBe('none');
    // The nearest bottom corner is visible.
    const visible = w.px(P(s, 0, 0));
    expect(w.picker.pick(visible.x, visible.y, 6, { vertices: true, edges: false, faces: false }).kind).toBe('vertex');
    // A visible top edge is pickable.
    const top = w.px(P(500, 0, s));
    expect(w.picker.pick(top.x, top.y, 6, EDGES).kind).toBe('edge');
  });

  it('builds a ray through the cursor', () => {
    const w = squareWorld();
    const { x, y } = w.px(P(250, 750));
    const ray = w.picker.ray(x, y);
    const hit = ray.intersectPlane({ normal: P(0, 0, 1), constant: 0 } as never, P(0, 0, 0));
    expect(hit!.x).toBeCloseTo(250, 0);
    expect(hit!.y).toBeCloseTo(750, 0);
  });
});

describe('Picker.entitiesInRect', () => {
  function twoSquares() {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(P(2000, 0), P(3000, 0), P(3000, 1000), P(2000, 1000), P(2000, 0));
    return w;
  }
  const box = (w: World, a: [number, number], b: [number, number]) => ({ a: w.px(P(...a)), b: w.px(P(...b)) });

  it('a window selects only what is fully inside', () => {
    const w = twoSquares();
    const { a, b } = box(w, [-100, -100], [1100, 1100]);
    const got = w.picker.entitiesInRect(a.x, a.y, b.x, b.y, false);
    expect(got.faces).toHaveLength(1);
    expect(got.edges).toHaveLength(4);
  });

  it('a window that cuts through a face selects neither the face nor the edges it cuts', () => {
    const w = twoSquares();
    const { a, b } = box(w, [-100, -100], [500, 1100]);
    const got = w.picker.entitiesInRect(a.x, a.y, b.x, b.y, false);
    expect(got.faces).toHaveLength(0);
    expect(got.edges).toHaveLength(1); // only the left edge is fully inside
  });

  it('a crossing selects whatever the rectangle touches', () => {
    const w = twoSquares();
    const { a, b } = box(w, [500, 500], [2500, 700]);
    const got = w.picker.entitiesInRect(a.x, a.y, b.x, b.y, true);
    expect(got.faces).toHaveLength(2);
    expect(got.edges.length).toBeGreaterThanOrEqual(2);
  });

  it('a crossing rectangle entirely inside a face selects the face but no edges', () => {
    const w = twoSquares();
    const { a, b } = box(w, [400, 400], [600, 600]);
    const got = w.picker.entitiesInRect(a.x, a.y, b.x, b.y, true);
    expect(got.faces).toHaveLength(1);
    expect(got.edges).toHaveLength(0);
  });

  it('works whichever corner the rectangle is dragged from', () => {
    const w = twoSquares();
    const { a, b } = box(w, [-100, -100], [1100, 1100]);
    const forward = w.picker.entitiesInRect(a.x, a.y, b.x, b.y, false);
    const backward = w.picker.entitiesInRect(b.x, b.y, a.x, a.y, false);
    expect(backward.faces).toHaveLength(forward.faces.length);
  });
});

describe('Picker: faces after the BVH sorts triangles', () => {
  it('picks an island drawn inside a face, not another face of the same chunk', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(4000, 0), P(4000, 3000), P(0, 3000), P(0, 0));
    w.draw(P(5000, 0), P(6000, 0), P(6000, 1000), P(5000, 1000), P(5000, 0));
    w.draw(P(1000, 500), P(2000, 500), P(2000, 2000), P(1000, 2000), P(1000, 500));
    const island = w.faces.find(
      (f) => f.inner.length === 0 && f.outer.every((v) => v.position.x >= 1000 && v.position.x <= 2000),
    )!;
    const ring = w.faces.find((f) => f.inner.length === 1)!;
    const faces: PickFilter = { vertices: false, edges: false, faces: true };
    const at = (p: ReturnType<typeof P>) => w.px(p);
    expect(w.picker.pick(at(P(1500, 1250)).x, at(P(1500, 1250)).y, 6, faces).face?.id).toBe(island.id);
    expect(w.picker.pick(at(P(3000, 2500)).x, at(P(3000, 2500)).y, 6, faces).face?.id).toBe(ring.id);
    expect(
      w.picker.pick(at(P(5500, 500)).x, at(P(5500, 500)).y, 6, faces).face?.outer.every((v) => v.position.x >= 5000),
    ).toBe(true);
  });
});

describe('Picker with a section plane', () => {
  /** Two squares seen from above: one on the ground, one 1 m up. */
  function stacked() {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(P(0, 0, 1000), P(1000, 0, 1000), P(1000, 1000, 1000), P(0, 1000, 1000), P(0, 0, 1000));
    return w;
  }

  it('does not pick a face on the cut-away side; the face behind it is picked instead', () => {
    const w = stacked();
    const { x, y } = w.px(P(500, 500));
    expect(w.picker.pick(x, y, 6, FACES).face!.outer[0]!.position.z).toBe(1000);
    w.history.run('Section Plane', (e) => void e.addSection([0, 0, 500], [0, 0, 1]));
    const pick = w.picker.pick(x, y, 6, FACES);
    expect(pick.face!.outer[0]!.position.z).toBe(0);
    expect(pick.faceHit!.point.z).toBeCloseTo(0, 6);
  });

  it('picks nothing where the only face is cut away, and no edges or vertices there either', () => {
    const w = new World('top');
    w.draw(P(0, 0, 1000), P(1000, 0, 1000), P(1000, 1000, 1000), P(0, 1000, 1000), P(0, 0, 1000));
    w.history.run('Section Plane', (e) => void e.addSection([0, 0, 500], [0, 0, 1]));
    const centre = w.px(P(500, 500, 1000));
    expect(w.picker.pick(centre.x, centre.y, 6, ALL).kind).toBe('none');
    const corner = w.px(P(0, 0, 1000));
    expect(w.picker.pick(corner.x, corner.y, 6, ALL).kind).toBe('none');
    // An inactive plane cuts nothing.
    w.history.run('Deactivate', (e) => e.updateSection([...e.sections.keys()][0]!, { active: false }));
    expect(w.picker.pick(centre.x, centre.y, 6, ALL).kind).toBe('face');
  });

  it('a section inside a group cuts only that group', () => {
    const w = new World('top');
    w.draw(P(0, 0, 1000), P(1000, 0, 1000), P(1000, 1000, 1000), P(0, 1000, 1000), P(0, 0, 1000));
    w.history.run('Group', (e) => void e.addGroup(new Matrix4(), 'G'));
    // The group is empty; what matters is that its plane does not cut the root's face.
    const group = [...w.model.root.groups.values()][0]!;
    w.history.run('Section Plane', (e) => void e.addSection([0, 0, 500], [0, 0, 1]), [group.id]);
    const centre = w.px(P(500, 500, 1000));
    expect(w.picker.pick(centre.x, centre.y, 6, FACES).kind).toBe('face');
  });
});
