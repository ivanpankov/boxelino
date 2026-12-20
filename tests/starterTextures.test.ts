import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isPatternTexture } from '../src/core/Material';
import { readTextureFile } from '../src/io/textureFile';
import { textureInfo } from '../src/textures/catalogue';
import { parseImageDataUrl, sniffImage } from '../src/textures/imageFile';

const STARTER = readFileSync(new URL('../src/textures/starter.boxe', import.meta.url), 'utf8');
const NAMES = ['Oak', 'Pine', 'Red brick', 'Ceramic tile', 'Concrete', 'Granite', 'Brushed steel', 'Fabric'];
const IDS = ['oak', 'pine', 'red-brick', 'ceramic-tile', 'concrete', 'granite', 'brushed-steel', 'fabric'];

describe('the starter set (src/textures/starter.boxe)', () => {
  const { textures, leftOut } = readTextureFile(STARTER, 'starter.boxe');

  it('holds the eight textures, in order, and leaves nothing out', () => {
    expect(leftOut).toBe(0);
    expect(textures.map((t) => t.name)).toEqual(NAMES);
  });

  it('gives each the name, group and default size the library gave it', () => {
    textures.forEach((texture, i) => {
      const info = textureInfo(IDS[i]!)!;
      expect(texture.name).toBe(info.name);
      expect(texture.group).toBe(info.group);
      expect(texture.texture.width).toBe(info.width);
      expect(texture.texture.height).toBe(info.height);
      expect(texture.color).toBe('#ffffff');
      expect(texture.opacity).toBe(1);
    });
  });

  it('makes each a 512 px JPEG with its average colour', () => {
    for (const { name, texture } of textures) {
      expect(isPatternTexture(texture), name).toBe(false);
      if (isPatternTexture(texture)) continue;
      const parsed = parseImageDataUrl(texture.image)!;
      expect(parsed.type, name).toBe('jpeg');
      expect(sniffImage(parsed.bytes), name).toEqual({ type: 'jpeg', width: 512, height: 512 });
      expect(texture.average, name).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('takes about half a megabyte, so it can be a chunk of its own', () => {
    expect(STARTER.length).toBeLessThan(700 * 1024);
  });
});
