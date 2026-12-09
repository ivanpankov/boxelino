import { describe, expect, it } from 'vitest';
import { materialsHost } from '../src/app/materialsHost';
import { PaintState } from '../src/app/PaintState';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { textureInfo } from '../src/textures/catalogue';
import { UnitSettings } from '../src/units/UnitSettings';
import { materialTabStop } from '../src/ui/panels/viewModels';

const setup = () => {
  const model = new Model();
  const history = new History(model);
  const paint = new PaintState();
  return { model, history, paint, host: materialsHost(model, history, paint, new UnitSettings()) };
};

describe('Materials panel host: textures', () => {
  it('chooseTexture makes the texture material current, adding it once, as one undo step', () => {
    const { model, history, paint, host } = setup();
    const count = model.registry.materials.size;
    host.chooseTexture('oak');
    expect(model.registry.materials.size).toBe(count + 1);
    const oak = host.materials(false).find((m) => m.name === 'Oak')!;
    expect(paint.current).toBe(oak.id);
    expect(oak.texture).toMatchObject({ pattern: 'oak', name: 'Oak', known: true, turned: false });
    // The second time nothing is added, and it is current again after another material was.
    paint.current = model.registry.materials.keys().next().value;
    host.chooseTexture('oak');
    expect(model.registry.materials.size).toBe(count + 1);
    expect(paint.current).toBe(oak.id);
    history.undo();
    expect(model.registry.materials.size).toBe(count);
  });

  it('lists the texture of each material, and plain materials have none', () => {
    const { model, host } = setup();
    host.chooseTexture('red-brick');
    const photo = model.root.addMaterial('Photo', '#808080');
    model.root.updateMaterial(photo.id, { texture: { image: 'data:image/png;base64,AAAA', width: 300, height: 200 } });
    const newer = model.root.addMaterial('Newer', '#808080');
    model.root.updateMaterial(newer.id, {
      texture: { pattern: 'herringbone-oak', width: 100, height: 100, turned: true },
    });
    const list = host.materials(false);
    const info = textureInfo('red-brick')!;
    expect(list.find((m) => m.name === 'Red brick')!.texture).toEqual({
      pattern: 'red-brick',
      name: 'Red brick',
      known: true,
      width: info.width,
      height: info.height,
      turned: false,
    });
    expect(list.find((m) => m.id === photo.id)!.texture).toEqual({
      name: 'Image',
      known: false,
      width: 300,
      height: 200,
      turned: false,
    });
    expect(list.find((m) => m.id === newer.id)!.texture).toEqual({
      pattern: 'herringbone-oak',
      name: 'herringbone-oak',
      known: false,
      width: 100,
      height: 100,
      turned: true,
    });
    expect(list.find((m) => m.name === 'Red')!.texture).toBeUndefined();
  });

  it('keeps the list a single tab stop: the current material, whether or not it is textured', () => {
    const { host, paint } = setup();
    host.chooseTexture('oak');
    const list = host.materials(false);
    const oak = list.find((m) => m.name === 'Oak')!;
    expect(materialTabStop(list, null)).toBe(oak.id);
    expect(list.filter((m) => m.current)).toHaveLength(1);
    paint.current = list[0]!.id;
    expect(materialTabStop(host.materials(false), null)).toBe(list[0]!.id);
    expect(materialTabStop(host.materials(false), oak.id)).toBe(oak.id);
  });

  it('edits the size and turn as undo steps, and refuses a size of zero or less, leaving the value', () => {
    const { model, history, host } = setup();
    host.chooseTexture('oak');
    const id = host.materials(false).find((m) => m.name === 'Oak')!.id;
    const before = structuredClone(model.registry.materials.get(id)!.texture);
    expect(host.update(id, { texture: { pattern: 'oak', width: 3000, height: 700, turned: true } })).toBeNull();
    expect(model.registry.materials.get(id)!.texture).toEqual({
      pattern: 'oak',
      width: 3000,
      height: 700,
      turned: true,
    });
    const steps = history.canUndo;
    expect(host.update(id, { texture: { pattern: 'oak', width: 0, height: 700 } })).toMatch(/above zero/);
    expect(host.update(id, { texture: { pattern: 'oak', width: 100, height: -1 } })).toMatch(/above zero/);
    expect(model.registry.materials.get(id)!.texture).toEqual({
      pattern: 'oak',
      width: 3000,
      height: 700,
      turned: true,
    });
    expect(history.canUndo).toBe(steps);
    history.undo();
    expect(model.registry.materials.get(id)!.texture).toEqual(before);
  });

  it('duplicating a textured material copies its texture, not shares it', () => {
    const { model, host } = setup();
    host.chooseTexture('oak');
    const id = host.materials(false).find((m) => m.name === 'Oak')!.id;
    host.duplicate(id);
    const copy = host.materials(false).find((m) => m.name === 'Oak copy')!;
    expect(copy.texture).toMatchObject({ pattern: 'oak' });
    expect(model.registry.materials.get(copy.id)!.texture).toEqual(model.registry.materials.get(id)!.texture);
    expect(model.registry.materials.get(copy.id)!.texture).not.toBe(model.registry.materials.get(id)!.texture);
  });
});
