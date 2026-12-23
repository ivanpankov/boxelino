import { describe, expect, it } from 'vitest';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import {
  addImageMaterial,
  canSaveTexture,
  ensureMaterialLike,
  ensureTextureMaterial,
  findTextureMaterial,
  materialEditError,
  sameLook,
} from '../src/core/ops/textureMaterial';
import { textureInfo } from '../src/textures/catalogue';

const setup = () => {
  const model = new Model();
  return { model, history: new History(model) };
};

describe('image materials', () => {
  const SPEC = {
    name: 'cladding',
    image: 'data:image/jpeg;base64,AAAA',
    width: 1000,
    height: 666.67,
    average: '#aa5533',
  };

  it('adds one white, opaque material with the image, and one undo removes it', () => {
    const { model, history } = setup();
    const count = model.registry.materials.size;
    let id = '';
    history.run('Import Texture', (e) => {
      id = addImageMaterial(e, SPEC);
    });
    expect(model.registry.materials.size).toBe(count + 1);
    expect(model.registry.materials.get(id)).toEqual({
      id,
      name: 'cladding',
      color: '#ffffff',
      opacity: 1,
      texture: { image: SPEC.image, width: 1000, height: 666.67, average: '#aa5533' },
    });
    history.undo();
    expect(model.registry.materials.size).toBe(count);
    expect(model.registry.materials.has(id)).toBe(false);
    history.redo();
    expect(model.registry.materials.get(id)?.name).toBe('cladding');
  });

  it('leaves out the average colour when it is not known', () => {
    const { model, history } = setup();
    let id = '';
    history.run('Import Texture', (e) => {
      id = addImageMaterial(e, { ...SPEC, average: undefined });
    });
    expect(model.registry.materials.get(id)!.texture).toEqual({ image: SPEC.image, width: 1000, height: 666.67 });
  });

  it('is never taken for a library texture material', () => {
    const { model, history } = setup();
    history.run('Import Texture', (e) => void addImageMaterial(e, SPEC));
    expect(findTextureMaterial(model.registry.materials, 'oak')).toBeUndefined();
  });
});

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

describe('what can be saved as a texture', () => {
  it('a library pattern this version has, and a picture that is a valid data URL', () => {
    expect(canSaveTexture({ pattern: 'oak', width: 1, height: 1 })).toBe(true);
    expect(canSaveTexture({ image: 'data:image/jpeg;base64,AAAA', width: 1, height: 1 })).toBe(true);
    expect(canSaveTexture({ image: 'data:image/png;base64,AAAA', width: 1, height: 1, turned: true })).toBe(true);
  });

  it('not a plain colour, a pattern this version lacks, or a picture that cannot be read', () => {
    expect(canSaveTexture(undefined)).toBe(false);
    expect(canSaveTexture({ pattern: 'herringbone-oak', width: 1, height: 1 })).toBe(false);
    for (const image of [
      'https://example.com/a.png',
      'data:image/svg+xml;base64,AAAA',
      'data:image/png;base64,!!!',
      '',
    ])
      expect(canSaveTexture({ image, width: 1, height: 1 })).toBe(false);
  });
});

describe('materials that look alike', () => {
  const PICTURE = { image: 'data:image/jpeg;base64,AAAA', width: 2400, height: 1200, average: '#aa5533' };
  const SPEC = { name: 'cladding', color: '#ffffff', opacity: 1, texture: PICTURE };

  it('compares colour, opacity and the whole texture, but not the name or the average colour', () => {
    const look = { color: '#FFFFFF', opacity: 1, texture: PICTURE };
    expect(sameLook(look, SPEC)).toBe(true); // colour case does not matter
    expect(sameLook({ ...look, texture: { ...PICTURE, average: undefined } }, SPEC)).toBe(true);
    expect(sameLook({ ...look, color: '#fffffe' }, SPEC)).toBe(false);
    expect(sameLook({ ...look, opacity: 0.5 }, SPEC)).toBe(false);
    expect(sameLook({ ...look, texture: { ...PICTURE, width: 2401 } }, SPEC)).toBe(false);
    expect(sameLook({ ...look, texture: { ...PICTURE, height: 1 } }, SPEC)).toBe(false);
    expect(sameLook({ ...look, texture: { ...PICTURE, turned: true } }, SPEC)).toBe(false);
    expect(sameLook({ ...look, texture: { ...PICTURE, image: 'data:image/jpeg;base64,AAAB' } }, SPEC)).toBe(false);
    expect(sameLook({ ...look, texture: { ...PICTURE, image: 'data:image/jpeg;base64,AAAAAAAA' } }, SPEC)).toBe(false);
    expect(sameLook({ ...look, texture: undefined }, SPEC)).toBe(false);
    expect(sameLook({ ...look, texture: undefined }, { ...SPEC, texture: undefined })).toBe(true);
  });

  it('never takes a pattern for a picture', () => {
    const pattern = { color: '#ffffff', opacity: 1, texture: { pattern: 'oak', width: 2400, height: 1200 } };
    expect(sameLook(pattern, SPEC)).toBe(false);
    expect(sameLook(SPEC, pattern)).toBe(false);
    expect(sameLook(pattern, { ...pattern, texture: { pattern: 'walnut', width: 2400, height: 1200 } })).toBe(false);
  });

  it('adds the material in one undo step, as it was saved, and reuses it the second time', () => {
    const { model, history } = setup();
    const count = model.registry.materials.size;
    let id = '';
    history.run('Choose', (e) => {
      id = ensureMaterialLike(e, SPEC);
    });
    expect(model.registry.materials.get(id)).toEqual({
      id,
      name: 'cladding',
      color: '#ffffff',
      opacity: 1,
      texture: PICTURE,
    });
    expect(model.registry.materials.size).toBe(count + 1);
    let again = '';
    history.run('Choose', (e) => {
      again = ensureMaterialLike(e, SPEC);
    });
    expect(again).toBe(id);
    expect(model.registry.materials.size).toBe(count + 1);
    history.undo(); // the second run changed nothing, so this undoes the add
    expect(model.registry.materials.size).toBe(count);
  });

  it('reuses a material that looks the same under another name, and one with no average colour', () => {
    const { model, history } = setup();
    let first = '';
    history.run('Import', (e) => {
      first = addImageMaterial(e, { name: 'my photo', image: PICTURE.image, width: 2400, height: 1200 });
    });
    const count = model.registry.materials.size;
    let id = '';
    history.run('Choose', (e) => {
      id = ensureMaterialLike(e, SPEC);
    });
    expect(id).toBe(first);
    expect(model.registry.materials.size).toBe(count);
  });

  it('does not reuse one with another size, turn, colour or opacity', () => {
    const { history } = setup();
    let first = '';
    history.run('Choose', (e) => {
      first = ensureMaterialLike(e, SPEC);
    });
    const others = [
      { ...SPEC, texture: { ...PICTURE, width: 1200 } },
      { ...SPEC, texture: { ...PICTURE, turned: true as const } },
      { ...SPEC, color: '#553311' },
      { ...SPEC, opacity: 0.5 },
    ];
    for (const other of others) {
      let id = '';
      history.run('Choose', (e) => {
        id = ensureMaterialLike(e, other);
      });
      expect(id).not.toBe(first);
    }
  });

  it('gives a name the model already has the lowest free number, and then finds that one again', () => {
    const { model, history } = setup();
    let taken = '';
    history.run('Add', (e) => {
      taken = e.addMaterial('cladding', '#112233').id; // a different material with the name
    });
    let first = '';
    history.run('Choose', (e) => {
      first = ensureMaterialLike(e, SPEC);
    });
    expect(first).not.toBe(taken);
    expect(model.registry.materials.get(first)!.name).toBe('cladding 2');
    expect(model.registry.materials.get(taken)!.name).toBe('cladding');
    const count = model.registry.materials.size;
    let second = '';
    history.run('Choose', (e) => {
      second = ensureMaterialLike(e, SPEC);
    });
    expect(second).toBe(first);
    expect(model.registry.materials.size).toBe(count);
    // Another look with the same name gets the next number.
    let third = '';
    history.run('Choose', (e) => {
      third = ensureMaterialLike(e, { ...SPEC, color: '#445566' });
    });
    expect(model.registry.materials.get(third)!.name).toBe('cladding 3');
  });

  it('adds a plain colour too, and a pattern this version does not have', () => {
    const { model, history } = setup();
    let red = '';
    let future = '';
    history.run('Choose', (e) => {
      red = ensureMaterialLike(e, { name: 'Signal', color: '#cc0000', opacity: 1 });
      future = ensureMaterialLike(e, {
        name: 'Herringbone',
        color: '#ffffff',
        opacity: 1,
        texture: { pattern: 'herringbone-oak', width: 600, height: 600 },
      });
    });
    expect(model.registry.materials.get(red)!.texture).toBeUndefined();
    expect(model.registry.materials.get(future)!.texture).toEqual({
      pattern: 'herringbone-oak',
      width: 600,
      height: 600,
    });
  });

  it('copies the texture, so editing the model leaves the source as it was', () => {
    const { model, history } = setup();
    const source = { name: 'cladding', color: '#ffffff', opacity: 1, texture: { ...PICTURE } };
    let id = '';
    history.run('Choose', (e) => {
      id = ensureMaterialLike(e, source);
    });
    const held = model.registry.materials.get(id)!.texture!;
    expect(held).not.toBe(source.texture);
    held.width = 1; // an edit made straight on the model's object
    history.run('Edit', (e) => e.updateMaterial(id, { texture: { ...held, height: 2 } }));
    expect(source.texture).toEqual(PICTURE);
  });
});

describe('groups of materials', () => {
  const oak = { name: 'Oak', color: '#ffffff', opacity: 1, texture: { pattern: 'oak', width: 2240, height: 560 } };

  it('sameLook leaves the group and the name out', () => {
    expect(sameLook(oak, { ...oak, name: 'Other name', group: 'Roofing' } as typeof oak)).toBe(true);
  });

  it('ensureMaterialLike gives a new material the spec group, in one undo step', () => {
    const { model, history } = setup();
    let id = '';
    history.run('Add', (e) => {
      id = ensureMaterialLike(e, { ...oak, group: 'Wood' });
    });
    expect(model.registry.materials.get(id)!.group).toBe('Wood');
    history.undo();
    expect(model.registry.materials.has(id)).toBe(false);
  });

  it('ensureMaterialLike writes no group when the spec has none, and reuses a look whatever its group', () => {
    const { model, history } = setup();
    let first = '';
    let second = '';
    history.run('Add', (e) => {
      first = ensureMaterialLike(e, oak);
      second = ensureMaterialLike(e, { ...oak, group: 'Wood' });
    });
    expect(second).toBe(first);
    expect(model.registry.materials.get(first)).not.toHaveProperty('group');
  });

  it('updateMaterial sets and clears a group, one undo step each', () => {
    const { model, history } = setup();
    let id = '';
    history.run('Add', (e) => {
      id = ensureMaterialLike(e, oak);
    });
    history.run('Edit', (e) => e.updateMaterial(id, { group: 'Roofing' }));
    expect(model.registry.materials.get(id)!.group).toBe('Roofing');
    history.run('Edit', (e) => e.updateMaterial(id, { group: undefined }));
    expect(model.registry.materials.get(id)).not.toHaveProperty('group');
    history.undo();
    expect(model.registry.materials.get(id)!.group).toBe('Roofing');
    history.undo();
    expect(model.registry.materials.get(id)).not.toHaveProperty('group');
  });
});
