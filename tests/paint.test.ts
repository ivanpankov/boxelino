import { Matrix4 } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { addEdge } from '../src/core/ops/addEdge';
import { reverseFace } from '../src/core/ops/reverseFace';
import { connectedSameMaterial, repaintGroup } from '../src/core/ops/paint';
import { TOUCH_TOGGLES } from '../src/input/touchToggles';
import { PaintTool } from '../src/tools/PaintTool';
import { ALT, CTRL, P, SHIFT, World } from './helpers';

let w: World;
let red: string;
let blue: string;
let green: string;

const id = (name: string) => [...w.model.registry.materials.values()].find((m) => m.name === name)!.id;

function squareAt(e: Entities, x: number) {
  addEdge(e, P(x, 0), P(x + 1000, 0));
  addEdge(e, P(x + 1000, 0), P(x + 1000, 1000));
  addEdge(e, P(x + 1000, 1000), P(x, 1000));
  addEdge(e, P(x, 1000), P(x, 0));
}

const face = (x: number) =>
  w.faces.find((f) => f.outer.every((v) => v.position.x >= x - 1e-6 && v.position.x <= x + 1000 + 1e-6))!;
const front = (x: number) => face(x).frontMaterial;
const back = (x: number) => face(x).backMaterial;
const both = { ctrl: CTRL, shift: SHIFT, alt: ALT };
const click = (x: number, mods?: keyof typeof both | 'ctrlShift') => {
  const modifiers = mods === 'ctrlShift' ? { ...CTRL, ...SHIFT } : mods ? both[mods] : undefined;
  w.click(P(x + 500, 500), { modifiers });
};

beforeEach(() => {
  w = new World('top');
  red = id('Red');
  blue = id('Blue');
  green = id('Green');
  w.history.run('Draw', (e) => {
    squareAt(e, 0);
    squareAt(e, 1000); // shares an edge with the first
    squareAt(e, 4000); // on its own
  });
  w.use(new PaintTool());
  w.paint.current = red;
});

describe('Paint Bucket', () => {
  it('paints the side of the face the camera sees, in one undo step', () => {
    click(0);
    expect(front(0)).toBe(red);
    expect(back(0)).toBeUndefined();
    expect(front(1000)).toBeUndefined();
    w.history.undo();
    expect(front(0)).toBeUndefined();
    w.history.redo();
    expect(front(0)).toBe(red);
  });

  it('paints the back when the camera looks at the back', () => {
    w.history.run('Flip', (e) => reverseFace(e, e.faces.get(face(4000).id)!));
    click(4000);
    expect(back(4000)).toBe(red);
    expect(front(4000)).toBeUndefined();
  });

  it('painting what is already painted that way records nothing', () => {
    click(0);
    const undo = w.history.undoLabel;
    click(0);
    expect(w.history.undoLabel).toBe(undo);
    w.history.undo();
    expect(front(0)).toBeUndefined(); // the single paint was the only step
  });

  it('Alt samples the material under the cursor and makes it current', () => {
    click(0);
    w.paint.current = blue;
    click(0, 'alt');
    expect(w.paint.current).toBe(red);
    expect(front(1000)).toBeUndefined(); // sampling does not paint
    click(1000, 'alt'); // an unpainted face has nothing to sample
    expect(w.paint.current).toBe(red);
  });

  it('Ctrl fills the connected faces that have the same material', () => {
    // Give the right square of the pair a different material so it is not filled.
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face(1000).id)!, green, undefined));
    w.paint.current = blue;
    click(0, 'ctrl');
    expect(front(0)).toBe(blue);
    expect(front(1000)).toBe(green); // connected but a different material
    expect(front(4000)).toBeUndefined(); // same material but not connected
    // Without the odd one out, the connected pair fills together.
    w.history.run('Clear', (e) => e.setFaceMaterials(e.faces.get(face(1000).id)!, blue, undefined));
    w.paint.current = red;
    click(0, 'ctrl');
    expect(front(0)).toBe(red);
    expect(front(1000)).toBe(red);
    expect(front(4000)).toBeUndefined();
    expect(
      connectedSameMaterial(face(0), 'front')
        .map((f) => f.id)
        .sort(),
    ).toEqual([face(0).id, face(1000).id].sort());
  });

  it('Shift replaces the clicked material everywhere in the edited container', () => {
    w.history.run('Paint', (e) => {
      for (const x of [0, 1000, 4000]) e.setFaceMaterials(e.faces.get(face(x).id)!, red, undefined);
    });
    w.paint.current = blue;
    click(0, 'shift');
    expect([front(0), front(1000), front(4000)]).toEqual([blue, blue, blue]);
    w.history.undo();
    expect([front(0), front(1000), front(4000)]).toEqual([red, red, red]);
  });

  it('Ctrl+Shift replaces it on the connected faces only', () => {
    w.history.run('Paint', (e) => {
      for (const x of [0, 1000, 4000]) e.setFaceMaterials(e.faces.get(face(x).id)!, red, undefined);
    });
    w.paint.current = blue;
    click(0, 'ctrlShift');
    expect([front(0), front(1000), front(4000)]).toEqual([blue, blue, red]);
  });

  it('paints the whole selection when the clicked face is in it', () => {
    w.selection.set([], [face(0).id, face(4000).id]);
    click(0);
    expect(front(0)).toBe(red);
    expect(front(4000)).toBe(red);
    expect(front(1000)).toBeUndefined();
    expect(w.history.undoLabel).toBe('Paint');
    w.history.undo();
    expect(front(4000)).toBeUndefined();
  });

  it('paints a group, and samples from it', () => {
    const group = w.model.root.addGroup(new Matrix4().makeTranslation(8000, 0, 0));
    squareAt(group.entities, 0);
    w.model.notify(w.model.root.takeChanges());
    w.click(P(8500, 500));
    expect(group.material).toBe(red);
    w.paint.current = blue;
    w.click(P(8500, 500), { modifiers: ALT });
    expect(w.paint.current).toBe(red);
    w.history.undo();
    expect(group.material).toBeUndefined();
  });

  it('painting with a material that was deleted removes the paint', () => {
    click(0);
    w.history.run('Delete', (e) => e.removeMaterial(red));
    w.paint.current = red; // stale
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face(1000).id)!, green, undefined));
    click(1000);
    expect(front(1000)).toBeUndefined();
  });

  it('shows the mode a click would use in its cursor and status text', () => {
    const tool = w.tool as PaintTool;
    w.hoverAt(P(500, 500));
    const plain = tool.cursor;
    const plainText = tool.statusText();
    w.hoverAt(P(500, 500), ALT);
    expect(tool.cursor).not.toBe(plain);
    expect(tool.statusText()).toMatch(/pick up/i);
    w.hoverAt(P(500, 500), CTRL);
    expect(tool.statusText()).toMatch(/connected/i);
    w.hoverAt(P(500, 500), SHIFT);
    expect(tool.statusText()).toMatch(/replace/i);
    w.hoverAt(P(500, 500));
    expect(tool.statusText()).toBe(plainText);
  });
});

describe('repainting a group over its contents', () => {
  /** A group at x = 8000 holding a square, its face painted `paint` (or not). */
  function groupWith(parent: Entities, x: number, paint?: string) {
    const group = parent.addGroup(new Matrix4().makeTranslation(x, 0, 0));
    squareAt(group.entities, 0);
    const [inside] = [...group.entities.faces.values()];
    if (paint) group.entities.setFaceMaterials(inside!, paint, paint);
    return group;
  }
  const faceOf = (group: { entities: Entities }) => [...group.entities.faces.values()][0]!;

  it('clears the paint of every face, both sides, and paints the group', () => {
    const group = groupWith(w.model.root, 8000, red);
    w.model.notify(w.model.root.takeChanges());
    const changed = w.history.run('Repaint', (e) => void repaintGroup(e, group.id, blue));
    expect(changed).toBe(true);
    expect(group.material).toBe(blue);
    expect(faceOf(group).frontMaterial).toBeUndefined();
    expect(faceOf(group).backMaterial).toBeUndefined();
  });

  it('a plain paint of the group keeps the paint inside, for comparison', () => {
    const group = groupWith(w.model.root, 8000, red);
    w.model.notify(w.model.root.takeChanges());
    w.history.run('Paint', (e) => e.updateGroup(group.id, { material: blue }));
    expect(faceOf(group).frontMaterial).toBe(red);
  });

  it('removing the paint clears the contents too', () => {
    const group = groupWith(w.model.root, 8000, red);
    w.model.root.updateGroup(group.id, { material: green });
    w.model.notify(w.model.root.takeChanges());
    w.history.run('Repaint', (e) => void repaintGroup(e, group.id, undefined));
    expect(group.material).toBeUndefined();
    expect(faceOf(group).frontMaterial).toBeUndefined();
  });

  it('changes nothing, and records nothing, when it is all painted that way already', () => {
    const group = groupWith(w.model.root, 8000);
    w.model.root.updateGroup(group.id, { material: blue });
    w.model.notify(w.model.root.takeChanges());
    const label = w.history.undoLabel;
    expect(w.history.run('Repaint', (e) => void repaintGroup(e, group.id, blue))).toBe(false);
    expect(w.history.undoLabel).toBe(label);
    expect(repaintGroup(w.model.root, group.id, blue)).toBe(0);
  });

  it('reaches groups inside, at any depth, as one undo step', () => {
    const outer = groupWith(w.model.root, 8000, red);
    const middle = outer.entities.addGroup(new Matrix4().makeTranslation(0, 3000, 0));
    squareAt(middle.entities, 0);
    middle.entities.setFaceMaterials(faceOf(middle), green, undefined);
    outer.entities.updateGroup(middle.id, { material: green });
    const inner = middle.entities.addGroup(new Matrix4().makeTranslation(0, 3000, 0));
    squareAt(inner.entities, 0);
    inner.entities.setFaceMaterials(faceOf(inner), red, blue);
    middle.entities.updateGroup(inner.id, { material: red });
    w.model.notify(w.model.root.takeChanges());

    w.history.run('Repaint', (e) => void repaintGroup(e, outer.id, blue));
    expect(outer.material).toBe(blue);
    expect([middle.material, inner.material]).toEqual([undefined, undefined]);
    expect([faceOf(outer), faceOf(middle), faceOf(inner)].map((f) => [f.frontMaterial, f.backMaterial])).toEqual([
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);

    w.history.undo();
    expect(outer.material).toBeUndefined();
    expect([middle.material, inner.material]).toEqual([green, red]);
    expect([faceOf(outer).frontMaterial, faceOf(middle).frontMaterial, faceOf(inner).frontMaterial]).toEqual([
      red,
      green,
      red,
    ]);
    expect(faceOf(inner).backMaterial).toBe(blue);
    w.history.redo();
    expect(outer.material).toBe(blue);
    expect(faceOf(inner).frontMaterial).toBeUndefined();
  });

  it("clears an instance's own paint inside, but not its definition's faces, and leaves other groups alone", () => {
    const group = groupWith(w.model.root, 8000);
    const definition = w.model.root.addDefinition('Part');
    squareAt(definition.entities, 0);
    definition.entities.setFaceMaterials(faceOf(definition), red, undefined);
    const instance = group.entities.addInstance(definition.id, new Matrix4().makeTranslation(0, 3000, 0));
    group.entities.updateInstance(instance.id, { material: green });
    const other = groupWith(w.model.root, 12000, red);
    w.model.notify(w.model.root.takeChanges());

    w.history.run('Repaint', (e) => void repaintGroup(e, group.id, blue));
    expect(instance.material).toBeUndefined();
    expect(faceOf(definition).frontMaterial).toBe(red);
    expect(other.material).toBeUndefined();
    expect(faceOf(other).frontMaterial).toBe(red);
  });
});

describe('Paint Bucket on a group, with Shift', () => {
  /** A group whose square sits at x = 8000, its face painted green; group `material` unset. */
  function paintedGroup(x = 8000) {
    const group = w.model.root.addGroup(new Matrix4().makeTranslation(x, 0, 0));
    squareAt(group.entities, 0);
    const [first] = [...group.entities.faces.values()];
    group.entities.setFaceMaterials(first!, green, green);
    w.model.notify(w.model.root.takeChanges());
    // Undo restores faces as new objects, so look the face up again each time.
    return {
      group,
      get inside() {
        return [...group.entities.faces.values()][0]!;
      },
    };
  }

  it('a plain click keeps the paint inside the group', () => {
    const made = paintedGroup();
    const group = made.group;
    w.click(P(8500, 500));
    expect(group.material).toBe(red);
    expect(made.inside.frontMaterial).toBe(green);
  });

  it('Shift paints the group and everything inside it, in one undo step', () => {
    const made = paintedGroup();
    const group = made.group;
    w.click(P(8500, 500), { modifiers: SHIFT });
    expect(group.material).toBe(red);
    expect([made.inside.frontMaterial, made.inside.backMaterial]).toEqual([undefined, undefined]);
    expect(w.history.undoLabel).toBe('Paint');
    w.history.undo();
    expect(group.material).toBeUndefined();
    expect([made.inside.frontMaterial, made.inside.backMaterial]).toEqual([green, green]);
  });

  it('Shift on a selected group repaints every selected group', () => {
    const a = paintedGroup(8000);
    const b = paintedGroup(12000);
    w.selection.set([], [], [a.group.id, b.group.id]);
    w.click(P(8500, 500), { modifiers: SHIFT });
    expect([a.group.material, b.group.material]).toEqual([red, red]);
    expect([a.inside.frontMaterial, b.inside.frontMaterial]).toEqual([undefined, undefined]);
    w.history.undo();
    expect([a.inside.frontMaterial, b.inside.frontMaterial]).toEqual([green, green]);
  });

  it('records nothing when the group already looks that way', () => {
    const group = w.model.root.addGroup(new Matrix4().makeTranslation(8000, 0, 0));
    squareAt(group.entities, 0);
    w.model.root.updateGroup(group.id, { material: red });
    w.model.notify(w.model.root.takeChanges());
    const label = w.history.undoLabel;
    w.click(P(8500, 500), { modifiers: SHIFT });
    expect(w.history.undoLabel).toBe(label);
  });

  it('on a component instance paints it as a plain click does, and leaves the definition alone', () => {
    const definition = w.model.root.addDefinition('Part');
    squareAt(definition.entities, 0);
    const [part] = [...definition.entities.faces.values()];
    definition.entities.setFaceMaterials(part!, green, undefined);
    const instance = w.model.root.addInstance(definition.id, new Matrix4().makeTranslation(8000, 0, 0));
    w.model.notify(w.model.root.takeChanges());
    w.click(P(8500, 500), { modifiers: SHIFT });
    expect(instance.material).toBe(red);
    expect(part!.frontMaterial).toBe(green);
  });

  it('on a face still replaces that material everywhere', () => {
    w.history.run('Paint', (e) => {
      for (const x of [0, 1000]) e.setFaceMaterials(e.faces.get(face(x).id)!, green, undefined);
    });
    click(0, 'shift');
    expect([front(0), front(1000)]).toEqual([red, red]);
  });

  it("the touch bar's Replace toggle, which sets only the replace flag, does the same as Shift", () => {
    const made = paintedGroup();
    w.click(P(8500, 500), { modifiers: { replace: true } });
    expect(made.group.material).toBe(red);
    expect(made.inside.frontMaterial).toBeUndefined();
    const replace = TOUCH_TOGGLES.paintModes.find((c) => c.id === 'replace')!;
    expect(replace.title).toMatch(/group, paint everything inside it/);
  });

  it('says over a group what a click will do, with and without Shift', () => {
    paintedGroup();
    const tool = w.tool as PaintTool;
    w.hoverAt(P(8500, 500));
    expect(tool.statusText()).toMatch(/inside with their own paint keep it/i);
    w.hoverAt(P(8500, 500), SHIFT);
    expect(tool.statusText()).toMatch(/everything inside it/i);
    // Back over a face, the texts are the face texts again.
    w.hoverAt(P(500, 500), SHIFT);
    expect(tool.statusText()).toMatch(/replace this material/i);
    w.hoverAt(P(500, 500));
    expect(tool.statusText()).toMatch(/Click a face to paint/);
  });
});
