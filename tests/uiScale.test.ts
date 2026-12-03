import { describe, expect, it } from 'vitest';
import { DEFAULT_UI_SCALE, UI_SCALES, UiScale, clampUiScale } from '../src/app/UiScale';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';

function fakeRoot() {
  const values = new Map<string, string>();
  return { values, style: { setProperty: (name: string, value: string) => void values.set(name, value) } };
}

describe('UI scale', () => {
  it('has the steps from 80 to 200 %, and starts at 100 %', () => {
    expect([...UI_SCALES]).toEqual([80, 90, 100, 110, 125, 150, 175, 200]);
    const root = fakeRoot();
    expect(new UiScale(new MemoryPlatform().prefs, root).percent).toBe(DEFAULT_UI_SCALE);
    expect(DEFAULT_UI_SCALE).toBe(100);
    expect(root.values.get('--ui-scale')).toBe('1');
  });

  it('takes the nearest step for anything else, and the default for no number', () => {
    expect([10, 79, 84, 86, 104, 106, 130, 140, 190, 1000].map(clampUiScale)).toEqual([
      80, 80, 80, 90, 100, 110, 125, 150, 200, 200,
    ]);
    expect([NaN, Infinity].map(clampUiScale)).toEqual([100, 100]);
  });

  it('applies a change at once and remembers it through the platform (Survives reload)', () => {
    const platform = new MemoryPlatform();
    const root = fakeRoot();
    new UiScale(platform.prefs, root).set(125);
    expect(root.values.get('--ui-scale')).toBe('1.25');
    const after = fakeRoot();
    expect(new UiScale(platform.prefs, after).percent).toBe(125);
    expect(after.values.get('--ui-scale')).toBe('1.25');
  });

  it('ignores a stored value that is no number, and storage that fails', () => {
    const platform = new MemoryPlatform();
    platform.prefs.set('boxelino.uiScale', 'large');
    expect(new UiScale(platform.prefs).percent).toBe(100);
    const broken = {
      get: () => {
        throw new Error('no storage');
      },
      set: () => {
        throw new Error('no storage');
      },
    };
    const scale = new UiScale(broken);
    scale.set(150);
    expect(scale.percent).toBe(150);
  });
});
