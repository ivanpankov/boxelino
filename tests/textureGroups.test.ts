import { describe, expect, it } from 'vitest';
import { KNOWN_GROUPS, MAX_GROUP_LENGTH, groupOf, normaliseGroup, orderGroups } from '../src/core/textureGroups';

describe('normaliseGroup', () => {
  it('trims the ends and keeps one space between words', () => {
    expect(normaliseGroup('  Garden   paths ')).toBe('Garden paths');
  });

  it('uses the spelling of a known group whatever the case', () => {
    expect(normaliseGroup(' wood ')).toBe('Wood');
    expect(normaliseGroup('METAL')).toBe('Metal');
  });

  it('uses the spelling of a group already in use whatever the case', () => {
    expect(normaliseGroup('roofing', ['Roofing'])).toBe('Roofing');
    expect(normaliseGroup('ROOFING tiles', ['Roofing'])).toBe('ROOFING tiles');
  });

  it('keeps a new group as typed', () => {
    expect(normaliseGroup('roofing')).toBe('roofing');
  });

  it('keeps at most 40 characters', () => {
    const long = 'x'.repeat(60);
    expect(normaliseGroup(long)).toBe('x'.repeat(MAX_GROUP_LENGTH));
    expect(normaliseGroup(`${'x'.repeat(39)}  y`)).toBe('x'.repeat(39));
  });

  it('means none for empty text and for Other, whatever the case', () => {
    expect(normaliseGroup('')).toBeUndefined();
    expect(normaliseGroup('   ')).toBeUndefined();
    expect(normaliseGroup('Other')).toBeUndefined();
    expect(normaliseGroup(' other ')).toBeUndefined();
  });
});

describe('orderGroups', () => {
  it('puts the known groups first in their order, then own groups by name, then Other', () => {
    const order = orderGroups([undefined, 'Roofing', 'Metal', 'Garden', 'Wood', 'Fabric']);
    expect(order).toEqual(['Wood', 'Metal', 'Fabric', 'Garden', 'Roofing', undefined]);
  });

  it('lists each group once and leaves out the ones that are not there', () => {
    expect(orderGroups(['Stone', 'Stone', 'Wood'])).toEqual(['Wood', 'Stone']);
    expect(orderGroups([])).toEqual([]);
  });

  it('knows seven groups', () => {
    expect(KNOWN_GROUPS).toEqual(['Wood', 'Masonry', 'Tile', 'Stone', 'Surfaces', 'Metal', 'Fabric']);
  });
});

describe('groupOf', () => {

  it('is the material own group', () => {
    expect(groupOf({ group: 'Roofing', texture: { pattern: 'oak', width: 1, height: 1 } })).toBe('Roofing');
  });

  it('is the catalogue group of a built-in pattern without one', () => {
    expect(groupOf({ texture: { pattern: 'oak', width: 2240, height: 560 } })).toBe('Wood');
    expect(groupOf({ texture: { pattern: 'granite', width: 1, height: 1 } })).toBe('Stone');
  });

  it('is none for a picture or a pattern this version lacks, without a group', () => {
    expect(groupOf({ texture: { image: 'data:image/png;base64,AA', width: 1, height: 1 } })).toBeUndefined();
    expect(groupOf({ texture: { pattern: 'nonesuch', width: 1, height: 1 } })).toBeUndefined();
    expect(groupOf({})).toBeUndefined();
  });
});
