import { describe, expect, it } from 'vitest';
import { Model } from '../src/core/Model';
import { FormatError, VERSION, write } from '../src/io/format';
import { readTextureFile } from '../src/io/textureFile';
import { MAX_IMAGE_SIDE } from '../src/textures/imageFile';

const VIEW = {
  unit: 'm' as const,
  precision: { mm: 0, cm: 1, m: 3 },
  camera: {
    target: [0, 0, 0] as [number, number, number],
    yaw: 0,
    elevation: 0,
    distance: 1000,
    mode: 'perspective' as const,
  },
};

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
/** Just enough of a PNG for its header to be read: the signature and the IHDR chunk. */
const png = (w: number, h: number): string => {
  const bytes = Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...be32(13),
    0x49,
    0x48,
    0x44,
    0x52,
    ...be32(w),
    ...be32(h),
    8,
    6,
    0,
    0,
    0,
  ]);
  return `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
};
const PICTURE = png(512, 512);

/** A `.boxe` text whose materials are `materials` (a model's twelve plain colours come first). */
const file = (materials: object[] = []): Record<string, any> => {
  const data = JSON.parse(write(new Model(), VIEW)) as Record<string, any>;
  data.materials.push(...materials);
  return data;
};
const text = (data: object) => JSON.stringify(data);

const picture = (name: string, extra: object = {}) => ({
  id: `p-${name}`,
  name,
  color: '#ffffff',
  opacity: 1,
  texture: { image: PICTURE, width: 1000, height: 1000, average: '#808080' },
  ...extra,
});

const messageOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(FormatError);
    return (error as Error).message;
  }
  throw new Error('expected the file to be refused');
};

describe('readTextureFile', () => {
  it('leaves the plain colours out and does not count them', () => {
    const contents = readTextureFile(text(file([picture('walnut')])), 'a.boxe');
    expect(contents.textures.map((t) => t.name)).toEqual(['walnut']);
    expect(contents.leftOut).toBe(0);
    expect(readTextureFile(text(file()), 'plain.boxe')).toEqual({ textures: [], leftOut: 0 });
  });

  it('gives a built-in pattern of an older file the group it had in the library', () => {
    const oak = {
      id: 'o',
      name: 'Oak',
      color: '#ffffff',
      opacity: 1,
      texture: { pattern: 'oak', width: 2240, height: 560 },
    };
    const { textures } = readTextureFile(text(file([oak])), 'old.boxe');
    expect(textures).toEqual([
      {
        name: 'Oak',
        color: '#ffffff',
        opacity: 1,
        group: 'Wood',
        texture: { pattern: 'oak', width: 2240, height: 560 },
      },
    ]);
  });

  it('keeps the file group, tidied, over the library one, and none for a picture without one', () => {
    const { textures } = readTextureFile(
      text(file([picture('a', { group: ' roofing ' }), picture('b'), picture('c', { group: 'wood' })])),
      'g.boxe',
    );
    expect(textures.map((t) => t.group)).toEqual(['roofing', undefined, 'Wood']);
    expect(textures[1]).not.toHaveProperty('group');
  });

  it('keeps size, turn, colour and opacity, and nothing else of a texture', () => {
    const turned = picture('tinted', { color: '#aa5533', opacity: 0.5, extra: 1 });
    (turned.texture as any).turned = true;
    (turned.texture as any).other = 'x';
    expect(readTextureFile(text(file([turned])), 't.boxe').textures).toEqual([
      {
        name: 'tinted',
        color: '#aa5533',
        opacity: 0.5,
        texture: { image: PICTURE, width: 1000, height: 1000, turned: true, average: '#808080' },
      },
    ]);
  });

  it('leaves out a picture named by address, counts it and offers the others', () => {
    const byAddress = picture('web');
    byAddress.texture.image = 'https://example.com/wall.jpg';
    const contents = readTextureFile(text(file([picture('one'), byAddress, picture('two')])), 'm.boxe');
    expect(contents.textures.map((t) => t.name)).toEqual(['one', 'two']);
    expect(contents.leftOut).toBe(1);
  });

  it('leaves out and counts a picture over the limits, a pattern this version lacks and a damaged material', () => {
    const wide = picture('wide');
    wide.texture.image = png(MAX_IMAGE_SIDE + 1, 100);
    const unknown = {
      id: 'u',
      name: 'Herringbone',
      color: '#ffffff',
      opacity: 1,
      texture: { pattern: 'herringbone', width: 100, height: 100 },
    };
    const badColour = picture('bad', { color: 'red' });
    const notAPicture = picture('nothing');
    notAPicture.texture.image = 'data:image/png;base64,AAAA';
    const huge = picture('huge');
    huge.texture.image = `data:image/jpeg;base64,${'A'.repeat(28 * 1024 * 1024)}`;
    const contents = readTextureFile(
      text(file([wide, unknown, badColour, notAPicture, huge, picture('fine')])),
      'x.boxe',
    );
    expect(contents.textures.map((t) => t.name)).toEqual(['fine']);
    expect(contents.leftOut).toBe(5);
  });

  it('offers the textures of a file whose geometry is damaged, and never builds the model', () => {
    const data = file([picture('kept')]);
    data.root.edges = [{ id: 1, a: 99999, b: 88888 }];
    data.root.vertices = 'nonsense';
    expect(readTextureFile(text(data), 'broken.boxe').textures.map((t) => t.name)).toEqual(['kept']);
  });

  it('reads a file saved by an older version', () => {
    const data = file([picture('old')]);
    data.version = 2;
    expect(readTextureFile(text(data), 'v2.boxe').textures).toHaveLength(1);
  });

  it('refuses text that is not JSON, naming the file', () => {
    expect(messageOf(() => readTextureFile('{not json', 'wood.boxe'))).toMatch(/"wood\.boxe".*not a Boxelino file/);
  });

  it('refuses another format, naming the file', () => {
    expect(messageOf(() => readTextureFile(text({ format: 'other', version: 1 }), 'wood.boxe'))).toMatch(
      /"wood\.boxe".*not a Boxelino file/,
    );
    expect(messageOf(() => readTextureFile('[1,2]', 'list.boxe'))).toMatch(/"list\.boxe".*not a Boxelino file/);
  });

  it('refuses a newer version, naming the file', () => {
    expect(messageOf(() => readTextureFile(text({ ...file(), version: VERSION + 1 }), 'next.boxe'))).toMatch(
      /"next\.boxe".*newer version/,
    );
  });

  it('refuses a file with no valid version or no list of materials', () => {
    expect(messageOf(() => readTextureFile(text({ ...file(), version: 'x' }), 'v.boxe'))).toMatch(/"v\.boxe".*version/);
    expect(messageOf(() => readTextureFile(text({ ...file(), materials: 5 }), 'm.boxe'))).toMatch(/"m\.boxe".*damaged/);
  });
});
