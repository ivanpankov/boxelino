import { describe, expect, it } from 'vitest';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { ensureTextureMaterial, findTextureMaterial, materialEditError } from '../src/core/ops/textureMaterial';
import { textureInfo } from '../src/textures/catalogue';

const setup = () => {
  const model = new Model();
  return { model, history: new History(model) };
};

describe('texture materials', () => {
  it('adds a material named after the texture on first use, and reuses it on the second', () => {
    const { model, history } = setup();
    const count = model.registry.materials.size;
    let first: string | undefined;
    history.run('Choose texture', (e) => {
      first = ensureTextureMaterial(e, 'oak');
    });
    expect(model.registry.materials.size).toBe(count + 1);
    const oak = model.registry.materials.get(first!)!;
    const info = textureInfo('oak')!;
    expect(oak).toMatchObject({ name: 'Oak', color: '#ffffff', opacity: 1 });
    expect(oak.texture).toEqual({ pattern: 'oak', width: info.width, height: info.height });

    let second: string | undefined;
    history.run('Choose texture', (e) => {
      second = ensureTextureMaterial(e, 'oak');
    });
    expect(second).toBe(first);
    expect(model.registry.materials.size).toBe(count + 1);
  });

  it('is one undo step that removes the added material', () => {
    const { model, history } = setup();
    const count = model.registry.materials.size;
    history.run('Choose texture', (e) => void ensureTextureMaterial(e, 'red-brick'));
    history.undo();
    expect(model.registry.materials.size).toBe(count);
    history.redo();
    expect(model.registry.materials.size).toBe(count + 1);
  });

  it('does not reuse a material with the same texture at another size or turn', () => {
    const { model, history } = setup();
    let first = '';
    history.run('Choose texture', (e) => {
      first = ensureTextureMaterial(e, 'oak')!;
    });
    history.run('Edit', (e) => e.updateMaterial(first, { texture: { pattern: 'oak', width: 4000, height: 1000 } }));
    expect(findTextureMaterial(model.registry.materials, 'oak')).toBeUndefined();
    let second = '';
    history.run('Choose texture', (e) => {
      second = ensureTextureMaterial(e, 'oak')!;
    });
    expect(second).not.toBe(first);
    history.run('Edit', (e) =>
      e.updateMaterial(second, {
        texture: { pattern: 'oak', width: textureInfo('oak')!.width, height: textureInfo('oak')!.height, turned: true },
      }),
    );
    expect(findTextureMaterial(model.registry.materials, 'oak')).toBeUndefined();
  });

  it('prefers the plain white opaque one over a tinted or translucent copy', () => {
    const { model, history } = setup();
    let plain = '';
    history.run('Choose texture', (e) => {
      plain = ensureTextureMaterial(e, 'oak')!;
    });
    let tinted = '';
    history.run('Copy', (e) => {
      tinted = e.addMaterial('Dark oak', '#553311').id;
      e.updateMaterial(tinted, { texture: { ...model.registry.materials.get(plain)!.texture! } });
    });
    // The tinted copy is first in the order only if the plain one is removed.
    expect(findTextureMaterial(model.registry.materials, 'oak')!.id).toBe(plain);
    history.run('Delete', (e) => e.removeMaterial(plain));
    expect(findTextureMaterial(model.registry.materials, 'oak')!.id).toBe(tinted);
  });

  it('gives nothing for a pattern this version does not have', () => {
    const { model, history } = setup();
    const count = model.registry.materials.size;
    history.run('Choose texture', (e) => {
      expect(ensureTextureMaterial(e, 'herringbone-oak')).toBeUndefined();
    });
    expect(model.registry.materials.size).toBe(count);
  });

  it('refuses a texture size of zero or less, and accepts a positive one', () => {
    expect(materialEditError({ texture: { width: 0, height: 100 } })).toMatch(/above zero/);
    expect(materialEditError({ texture: { width: 100, height: -3 } })).toMatch(/above zero/);
    expect(materialEditError({ texture: { width: Number.NaN, height: 100 } })).toMatch(/above zero/);
    expect(materialEditError({ texture: { width: 100, height: 0.5 } })).toBeNull();
    expect(materialEditError({})).toBeNull();
  });
});
