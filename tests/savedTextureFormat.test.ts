import { describe, expect, it } from 'vitest';
import {
  type SavedTexture,
  readSavedTexture,
  writeSavedTexture,
} from '../src/io/savedTextureFormat';

const PICTURE: SavedTexture = {
  savedAt: 1_700_000_000_000,
  material: {
    name: 'cladding',
    color: '#ffffff',
    opacity: 1,
    texture: { image: 'data:image/jpeg;base64,AAAA', width: 2400, height: 1200, average: '#aa5533' },
  },
};

const OAK: SavedTexture = {
  savedAt: 5,
  material: {
    name: 'Dark oak',
    color: '#553311',
    opacity: 0.8,
    texture: { pattern: 'oak', width: 1400, height: 1000, turned: true },
  },
};

/** The stored text of `saved`, changed by `edit` before it is read back. */
const changed = (saved: SavedTexture, edit: (data: any) => void): string => {
  const data = JSON.parse(writeSavedTexture(saved));
  edit(data);
  return JSON.stringify(data);
};

describe('saved texture text', () => {
  it('round-trips a picture, and writes the same text again', () => {
    const text = writeSavedTexture(PICTURE);
    expect(readSavedTexture(text)).toEqual(PICTURE);
    expect(writeSavedTexture(readSavedTexture(text)!)).toBe(text);
  });

  it('round-trips a tinted, turned library texture with its size', () => {
    const text = writeSavedTexture(OAK);
    expect(readSavedTexture(text)).toEqual(OAK);
    expect(writeSavedTexture(readSavedTexture(text)!)).toBe(text);
  });

  it('round-trips a group, and writes none for a texture without one', () => {
    const grouped: SavedTexture = { ...PICTURE, material: { ...PICTURE.material, group: 'Masonry' } };
    const text = writeSavedTexture(grouped);
    expect(readSavedTexture(text)).toEqual(grouped);
    expect(writeSavedTexture(readSavedTexture(text)!)).toBe(text);
    expect(writeSavedTexture(PICTURE)).not.toContain('group');
  });

  it('still reads an entry stored before groups, with no group', () => {
    const text = changed(PICTURE, (d) => delete d.material.group);
    expect(readSavedTexture(text)).toEqual(PICTURE);
  });

  it('tidies a stored group, takes empty text and Other as none, and refuses a group that is not text', () => {
    const withGroup = (group: unknown) => readSavedTexture(changed(PICTURE, (d) => (d.material.group = group)));
    expect(withGroup('  wood ')!.material.group).toBe('Wood');
    expect(withGroup('')!.material).not.toHaveProperty('group');
    expect(withGroup('Other')!.material).not.toHaveProperty('group');
    expect(withGroup(7)).toBeNull();
  });

  it('keeps a pattern this version does not have, as a model file does', () => {
    const future: SavedTexture = {
      ...OAK,
      material: { ...OAK.material, texture: { pattern: 'herringbone-oak', width: 600, height: 600 } },
    };
    expect(readSavedTexture(writeSavedTexture(future))).toEqual(future);
  });

  it('does not write or keep fields it does not know, and leaves out an unset turn or average', () => {
    const text = changed(PICTURE, (d) => {
      d.extra = 1;
      d.material.extra = 2;
      d.material.id = 'm9';
      d.material.texture.extra = 3;
    });
    const read = readSavedTexture(text)!;
    expect(read).toEqual(PICTURE);
    expect(Object.keys(JSON.parse(writeSavedTexture(read)).material).sort()).toEqual([
      'color',
      'name',
      'opacity',
      'texture',
    ]);
    const plain: SavedTexture = {
      ...OAK,
      material: { ...OAK.material, texture: { pattern: 'oak', width: 1, height: 1 } },
    };
    expect(Object.keys(JSON.parse(writeSavedTexture(plain)).material.texture).sort()).toEqual([
      'height',
      'pattern',
      'width',
    ]);
  });

  describe('is null for text this version cannot use', () => {
    it('damaged text', () => {
      expect(readSavedTexture('')).toBeNull();
      expect(readSavedTexture('{"format":')).toBeNull();
      expect(readSavedTexture('[]')).toBeNull();
      expect(readSavedTexture('null')).toBeNull();
    });

    it('another format, such as a model file', () => {
      expect(readSavedTexture(changed(OAK, (d) => (d.format = 'boxelino')))).toBeNull();
      expect(readSavedTexture(changed(OAK, (d) => delete d.format))).toBeNull();
    });

    it('a newer version, or none', () => {
      expect(readSavedTexture(changed(OAK, (d) => (d.version = 2)))).toBeNull();
      expect(readSavedTexture(changed(OAK, (d) => (d.version = 0)))).toBeNull();
      expect(readSavedTexture(changed(OAK, (d) => (d.version = '1')))).toBeNull();
      expect(readSavedTexture(changed(OAK, (d) => delete d.version))).toBeNull();
    });

    it('no time of saving', () => {
      expect(readSavedTexture(changed(OAK, (d) => delete d.savedAt))).toBeNull();
      expect(readSavedTexture(changed(OAK, (d) => (d.savedAt = 'today')))).toBeNull();
    });

    it('no texture, so a plain colour', () => {
      expect(readSavedTexture(changed(OAK, (d) => delete d.material.texture))).toBeNull();
      expect(readSavedTexture(changed(OAK, (d) => delete d.material))).toBeNull();
    });

    it('a size of zero or less', () => {
      expect(readSavedTexture(changed(OAK, (d) => (d.material.texture.width = 0)))).toBeNull();
      expect(readSavedTexture(changed(PICTURE, (d) => (d.material.texture.height = -2)))).toBeNull();
    });

    it('a material that fails the checks of a model file', () => {
      expect(readSavedTexture(changed(OAK, (d) => (d.material.color = 'brown')))).toBeNull();
      expect(readSavedTexture(changed(OAK, (d) => (d.material.opacity = 0)))).toBeNull();
      expect(readSavedTexture(changed(OAK, (d) => (d.material.name = 3)))).toBeNull();
      expect(readSavedTexture(changed(PICTURE, (d) => (d.material.texture.average = 'grey')))).toBeNull();
      expect(readSavedTexture(changed(OAK, (d) => (d.material.texture.turned = false)))).toBeNull();
    });

    it('a picture given as a web address or another kind of address', () => {
      for (const image of [
        'https://example.com/brick.jpg',
        'blob:https://example.com/1234',
        'file:///C:/brick.jpg',
        'data:image/svg+xml;base64,AAAA',
        'data:image/jpeg;base64,not base64!',
        '',
      ])
        expect(readSavedTexture(changed(PICTURE, (d) => (d.material.texture.image = image)))).toBeNull();
    });
  });
});
