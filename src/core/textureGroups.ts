import { TEXTURE_GROUPS, textureInfo } from '../textures/catalogue';
import { type Material, isPatternTexture } from './Material';

/** The groups every list starts with, in the order they are shown. */
export const KNOWN_GROUPS: readonly string[] = TEXTURE_GROUPS;

/** The longest a group name may be. */
export const MAX_GROUP_LENGTH = 40;

/** What textures without a group are shown under. It is a heading only, never stored as a group. */
export const NO_GROUP = 'Other';

/**
 * A group name as it is kept: leading and trailing spaces gone, one space between words, at most 40
 * characters. A group that differs from a known one or one in `used` only in letter case takes that
 * spelling, so "wood" and " WOOD " are Wood. Empty text and "Other" mean no group (undefined).
 */
export function normaliseGroup(text: string, used: Iterable<string> = []): string | undefined {
  const words = text.trim().replace(/\s+/g, ' ').slice(0, MAX_GROUP_LENGTH).trim();
  if (words === '') return undefined;
  const key = words.toLowerCase();
  if (key === NO_GROUP.toLowerCase()) return undefined;
  for (const group of KNOWN_GROUPS) if (group.toLowerCase() === key) return group;
  for (const group of used) if (group.toLowerCase() === key) return group;
  return words;
}

/**
 * The group a material is shown under: its own, or for a built-in pattern of a file made before
 * groups the catalogue's group of that pattern. Undefined for none (shown under Other). Nothing is
 * written to the file for the second case.
 */
export function groupOf(material: Pick<Material, 'group' | 'texture'>): string | undefined {
  if (material.group) return material.group;
  const texture = material.texture;
  return texture && isPatternTexture(texture) ? textureInfo(texture.pattern)?.group : undefined;
}

/**
 * The groups of `groups` in the order they are shown: the known groups first, in their order, then
 * the person's own by name, then Other (the missing group, as undefined) last. Each appears once.
 */
export function orderGroups(groups: Iterable<string | undefined>): (string | undefined)[] {
  const seen = new Set<string | undefined>(groups);
  const known = KNOWN_GROUPS.filter((g) => seen.has(g));
  const own = [...seen]
    .filter((g): g is string => g !== undefined && !KNOWN_GROUPS.includes(g))
    .sort((a, b) => a.localeCompare(b));
  return [...known, ...own, ...(seen.has(undefined) ? [undefined] : [])];
}

/**
 * `items` in the order the list shows them: by group (see `orderGroups`), and in the order given
 * inside a group, so the oldest stays first when `items` are oldest first.
 */
export function orderByGroup<T>(items: readonly T[], group: (item: T) => string | undefined): T[] {
  return orderGroups(items.map(group)).flatMap((name) => items.filter((item) => group(item) === name));
}
