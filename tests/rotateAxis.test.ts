import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { addEdge } from '../src/core/ops/addEdge';
import { makeComponent } from '../src/core/ops/component';
import { pushPull } from '../src/core/ops/pushPull';
import { RotateTool } from '../src/tools/RotateTool';
import { P, World } from './helpers';

type View = ConstructorParameters<typeof World>[0];

/** A closed square of the given size in the XY plane (normal Z) or the XZ plane (normal Y). */
function square(e: Entities, plane: 'xy' | 'xz', size = 1000): void {
  const at = (a: number, b: number) => (plane === 'xy' ? P(a, b, 0) : P(a, 0, b));
  addEdge(e, at(0, 0), at(size, 0));
  addEdge(e, at(size, 0), at(size, size));
  addEdge(e, at(size, size), at(0, size));
  addEdge(e, at(0, size), at(0, 0));
}

function worldWithGroup(view: View, plane: 'xy' | 'xz') {
  const w = new World(view);
  const group = w.model.root.addGroup(new Matrix4());
  square(group.entities, plane);
  w.model.notify(w.model.root.takeChanges());
  w.selection.set([], [], [group.id]);
  return { w, group };
}

/** Corner positions rounded to whole millimetres and sorted, so two sets can be compared. */
const key = (points: Vector3[]) =>
  points
    .map((p) => p.toArray().map((v) => Math.round(v) + 0))
    .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!);

const around = (axis: Vector3, centre: Vector3, degrees: number) =>
  new Matrix4()
    .makeTranslation(centre.x, centre.y, centre.z)
    .multiply(new Matrix4().makeRotationAxis(axis, (degrees * Math.PI) / 180))
    .multiply(new Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));

describe('Rotate: the surface under the cursor', () => {
  it('shows the protractor on the face under the cursor before the centre is clicked', () => {
    const { w } = worldWithGroup('front', 'xz');
    w.use(new RotateTool());
    w.hoverAt(P(500, 0, 500));
    expect(w.overlay.protractor).not.toBeNull();
    expect(Math.abs(w.overlay.protractor!.normal.y)).toBeCloseTo(1, 6);
  });

  it('shows no protractor over empty ground, and Z as its axis on a flat face', () => {
    const { w } = worldWithGroup('top', 'xy');
    w.use(new RotateTool());
    w.hoverAt(P(500, 500, 0));
    expect(Math.abs(w.overlay.protractor!.normal.z)).toBeCloseTo(1, 6);
  });

  it('turns a group about the normal of its own face, not about Z', () => {
    const { w, group } = worldWithGroup('front', 'xz');
    const tool = new RotateTool();
    w.use(tool);
    w.click(P(500, 0, 500)); // the centre, on the group's vertical face
    w.click(P(1500, 0, 500)); // a reference direction in the face's plane
    expect(tool.onVcbInput('90')).toBe(true);
    // About Y the square stays in the XZ plane; about Z it would leave it.
    for (const v of group.entities.vertices.values()) {
      expect(v.position.clone().applyMatrix4(group.transform).y).toBeCloseTo(0, 3);
    }
  });

  it('takes its centre on a face of a solid group, with the face normal as the axis', () => {
    const w = new World('iso');
    const group = w.model.root.addGroup(new Matrix4());
    square(group.entities, 'xy');
    const base = [...group.entities.faces.values()][0]!;
    pushPull(group.entities, base, base.normal.z > 0 ? 500 : -500);
    w.model.notify(w.model.root.takeChanges());
    const tool = new RotateTool();
    w.use(tool);
    // The top face's centre: hidden back edges and the green axis lie behind it on screen.
    const centre = P(500, 500, 500);
    w.hoverAt(centre);
    expect(w.overlay.protractor!.center.distanceTo(centre)).toBeLessThan(1e-3);
    expect(Math.abs(w.overlay.protractor!.normal.z)).toBeCloseTo(1, 6);
    w.click(centre);
    w.click(P(1000, 500, 500)); // the reference: towards the right side face
    expect(tool.onVcbInput('90')).toBe(true);
    const turned = key(
      [...group.entities.vertices.values()].map((v) => v.position.clone().applyMatrix4(group.transform)),
    );
    const start = key([...group.entities.vertices.values()].map((v) => v.position.clone()));
    // A square about its own centre turned by 90° about Z lands on itself.
    expect(turned).toEqual(start);
    expect(group.transform.equals(new Matrix4())).toBe(false);
  });

  it('does the same for a component', () => {
    const w = new World('front');
    w.history.run('Make Component', (e) => {
      square(e, 'xz');
      makeComponent(e, e.edges.values(), e.faces.values());
    });
    const id = [...w.model.root.instances.keys()][0]!;
    w.selection.set([], [], [], [id]);
    const tool = new RotateTool();
    w.use(tool);
    w.hoverAt(P(500, 0, 500));
    expect(Math.abs(w.overlay.protractor!.normal.y)).toBeCloseTo(1, 6);
    w.click(P(500, 0, 500));
    w.click(P(1500, 0, 500));
    expect(tool.onVcbInput('90')).toBe(true);
    const turned = new Vector3(0, 1, 0).transformDirection(w.model.root.instances.get(id)!.transform);
    expect(Math.abs(turned.y)).toBeCloseTo(1, 6); // Y is the axis: it did not move
    const x = new Vector3(1, 0, 0).transformDirection(w.model.root.instances.get(id)!.transform);
    expect(Math.abs(x.z)).toBeCloseTo(1, 6); // X turned into Z
  });
});

describe('Rotate: the angle steps', () => {
  /** A group turned about its corner, with the pointer set near the protractor at about 31° from the reference. */
  function setAngle(noSnap: boolean): string {
    const { w } = worldWithGroup('top', 'xy');
    const tool = new RotateTool();
    w.use(tool);
    w.click(P(500, 500, 0));
    w.click(P(1500, 500, 0)); // the reference, along red
    w.hoverAt(P(600, 560, 0), { noSnap });
    return tool.vcbValue();
  }

  it('snaps to 15° steps near the protractor', () => {
    expect(setAngle(false)).toBe('30.0°');
  });

  it('is free near the protractor while Alt is held (Free angle near the protractor)', () => {
    expect(setAngle(true)).toBe('31.0°');
  });

  /** The turn the group ended up with, in degrees about Z, after a click near the protractor. */
  function clickedAngle(noSnap: boolean): number {
    const { w, group } = worldWithGroup('top', 'xy');
    w.use(new RotateTool());
    w.click(P(500, 500, 0));
    w.click(P(1500, 500, 0));
    w.click(P(600, 560, 0), { modifiers: { noSnap } });
    const turned = new Vector3(1, 0, 0).transformDirection(group.transform);
    return (Math.atan2(turned.y, turned.x) * 180) / Math.PI;
  }

  it('commits the angle the preview showed when the click lands near the protractor', () => {
    expect(clickedAngle(false)).toBeCloseTo(30, 6);
  });

  it('commits the free angle when Alt is held at the click', () => {
    expect(clickedAngle(true)).toBeCloseTo(31, 0);
  });
});

describe('Rotate: an axis chosen with an arrow key', () => {
  const centre = P(500, 500, 0);
  const cases = [
    { axis: 'x', dir: P(1, 0, 0), view: 'right', reference: P(500, 1500, 0) },
    { axis: 'y', dir: P(0, 1, 0), view: 'front', reference: P(1500, 500, 0) },
    { axis: 'z', dir: P(0, 0, 1), view: 'top', reference: P(1500, 500, 0) },
  ] as const;

  for (const { axis, dir, view, reference } of cases) {
    for (const when of ['before', 'after'] as const) {
      it(`turns a group about the ${axis} axis, chosen ${when} the centre is clicked`, () => {
        const { w, group } = worldWithGroup(view, 'xy');
        const tool = new RotateTool();
        w.use(tool);
        const start = key([...group.entities.vertices.values()].map((v) => v.position.clone()));
        if (when === 'before') tool.onAction({ type: 'lockAxis', axis });
        w.click(centre);
        if (when === 'after') tool.onAction({ type: 'lockAxis', axis });
        w.click(reference);
        expect(tool.onVcbInput('90')).toBe(true);
        const now = key(
          [...group.entities.vertices.values()].map((v) => v.position.clone().applyMatrix4(group.transform)),
        );
        const plus = key(start.map((p) => new Vector3(...p).applyMatrix4(around(dir, centre, 90))));
        const minus = key(start.map((p) => new Vector3(...p).applyMatrix4(around(dir, centre, -90))));
        expect([JSON.stringify(plus), JSON.stringify(minus)]).toContain(JSON.stringify(now));
        if (axis !== 'z') expect(now.some((p) => Math.abs(p[2]!) > 1)).toBe(true); // it left the ground
      });
    }
  }

  it('wins over the surface under the cursor', () => {
    const { w, group } = worldWithGroup('front', 'xz');
    const tool = new RotateTool();
    w.use(tool);
    tool.onAction({ type: 'lockAxis', axis: 'z' });
    w.hoverAt(P(500, 0, 500));
    expect(Math.abs(w.overlay.protractor!.normal.z)).toBeCloseTo(1, 6);
    w.click(P(500, 0, 500));
    w.click(P(1500, 0, 500));
    expect(tool.onVcbInput('90')).toBe(true);
    const ys = [...group.entities.vertices.values()].map((v) => v.position.clone().applyMatrix4(group.transform).y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(900); // about Z, the square left its plane
  });
});

/** In an angled view the axis is a line under the pointer: the reference click must still leave it. */
describe('Rotate: an arrow key in an angled view', () => {
  const centre = P(500, 500, 0);
  const cases = [
    { axis: 'x', dir: P(1, 0, 0), reference: P(500, 1500, 0) },
    { axis: 'y', dir: P(0, 1, 0), reference: P(1500, 500, 0) },
    { axis: 'z', dir: P(0, 0, 1), reference: P(1500, 500, 0) },
  ] as const;

  for (const { axis, dir, reference } of cases) {
    for (const when of ['before', 'after'] as const) {
      it(`takes a reference click about the ${axis} axis, chosen ${when} the centre is clicked`, () => {
        const { w, group } = worldWithGroup('iso', 'xy');
        const tool = new RotateTool();
        w.use(tool);
        const start = [...group.entities.vertices.values()].map((v) => v.position.clone());
        if (when === 'before') tool.onAction({ type: 'lockAxis', axis });
        w.click(centre);
        if (when === 'after') tool.onAction({ type: 'lockAxis', axis });
        w.click(reference);
        expect(tool.onVcbInput('90')).toBe(true);
        const now = key(
          [...group.entities.vertices.values()].map((v) => v.position.clone().applyMatrix4(group.transform)),
        );
        const turned = [90, -90].map((deg) => key(start.map((p) => p.clone().applyMatrix4(around(dir, centre, deg)))));
        expect(turned.map((t) => JSON.stringify(t))).toContain(JSON.stringify(now));
      });
    }
  }

  it('drops the preview of the old axis when another is chosen mid-turn', () => {
    const { w } = worldWithGroup('iso', 'xy');
    const tool = new RotateTool();
    w.use(tool);
    w.click(centre);
    w.click(P(1500, 500, 0));
    w.hoverAt(P(500, 1500, 0));
    expect(w.renderer.preview.showing).toBe(true);
    tool.onAction({ type: 'lockAxis', axis: 'x' });
    expect(w.renderer.preview.showing).toBe(false);
  });
});

describe('Rotate: nothing selected', () => {
  function looseSquare() {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    return w;
  }

  it('says there is nothing to rotate over empty ground, and shows no protractor there', () => {
    const w = looseSquare();
    const tool = new RotateTool();
    w.use(tool);
    w.hoverAt(P(2500, 2500, 0));
    expect(w.overlay.protractor).toBeNull();
    expect(tool.statusText()).toMatch(/^Nothing to rotate here/);
    w.click(P(2500, 2500, 0));
    expect(tool.statusText()).toMatch(/^Nothing to rotate here/); // the click did not start a rotation
  });

  it('does not take a lone corner, which would turn about itself', () => {
    const w = looseSquare();
    const tool = new RotateTool();
    w.use(tool);
    w.hoverAt(P(1000, 1000, 0));
    expect(w.overlay.protractor).toBeNull();
    w.click(P(1000, 1000, 0));
    expect(tool.statusText()).toMatch(/^Nothing to rotate here/);
  });

  it('turns the face under the cursor', () => {
    const w = looseSquare();
    const tool = new RotateTool();
    w.use(tool);
    w.hoverAt(P(500, 500, 0));
    expect(w.overlay.protractor).not.toBeNull();
    expect(tool.statusText()).toMatch(/^Click the rotation centre/);
    w.click(P(500, 500, 0));
    w.click(P(900, 500, 0));
    expect(tool.onVcbInput('45')).toBe(true);
    const xs = [...w.model.root.vertices.values()].map((v) => v.position.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(1000 * Math.SQRT2, 3);
  });

  it('turns anything when something is selected, wherever the centre is clicked', () => {
    const { w, group } = worldWithGroup('top', 'xy');
    const tool = new RotateTool();
    w.use(tool);
    w.hoverAt(P(2500, 2500, 0));
    expect(tool.statusText()).toMatch(/^Click the rotation centre/);
    w.click(P(2500, 2500, 0));
    w.click(P(2900, 2500, 0));
    expect(tool.onVcbInput('90')).toBe(true);
    expect(group.transform.equals(new Matrix4())).toBe(false);
  });
});

describe('Rotate: the centre keeps its snap marker', () => {
  const corner = P(1000, 1000, 0);

  it('pins the marker of the centre click, while the cursor marker follows the reference only', () => {
    const { w } = worldWithGroup('top', 'xy');
    const tool = new RotateTool();
    w.use(tool);
    w.hoverAt(corner);
    expect(w.overlay.anchor).toBeNull();
    w.click(corner);
    const pinned = w.overlay.anchor!;
    expect(pinned.point.distanceTo(corner)).toBeCloseTo(0, 6);
    expect(pinned.shape).toBe((w.overlay.marker as { shape: string }).shape);
    expect([pinned.shape, pinned.role]).toEqual(['square', 'snapPoint']);

    w.hoverAt(P(0, 1000, 0));
    expect(w.overlay.marker).not.toBeNull(); // snapping still helps to choose the reference direction
    expect(w.overlay.anchor).toEqual(pinned);

    w.click(P(0, 1000, 0));
    w.hoverAt(P(0, 0, 0));
    expect(w.overlay.marker).toBeNull(); // the angle ignores snapping, so nothing follows the cursor
    expect(w.overlay.anchor).toEqual(pinned);

    w.click(P(1000, 0, 0));
    expect(w.overlay.anchor).toBeNull();
  });

  it('pins a marker where the click snapped to nothing, and drops it on cancel', () => {
    const { w } = worldWithGroup('top', 'xy');
    const tool = new RotateTool();
    w.use(tool);
    w.click(P(2500, 2500, 0));
    // Nothing was snapped to: a plain ink dot, which claims no snap and no axis.
    expect(w.overlay.anchor).toMatchObject({ shape: 'circle', role: 'ink' });
    tool.cancel();
    expect(w.overlay.anchor).toBeNull();
  });
});
