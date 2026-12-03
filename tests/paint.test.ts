import { Matrix4 } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { addEdge } from '../src/core/ops/addEdge';
import { reverseFace } from '../src/core/ops/reverseFace';
import { connectedSameMaterial } from '../src/core/ops/paint';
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
