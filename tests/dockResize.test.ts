import { describe, expect, it } from 'vitest';
import { clampDockWidth, DOCK_WIDTH, loadDockWidth, saveDockWidth } from '../src/ui/DockResize';

function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { get: (k: string) => values.get(k) ?? null, set: (k: string, v: string) => void values.set(k, v) };
}

describe('the dock width', () => {
  it('stays within its limits and is a whole number of pixels', () => {
    expect(clampDockWidth(10)).toBe(DOCK_WIDTH.min);
    expect(clampDockWidth(5000)).toBe(DOCK_WIDTH.max);
    expect(clampDockWidth(400.6)).toBe(401);
    expect(clampDockWidth(Number.NaN)).toBe(DOCK_WIDTH.initial);
  });

  it('is remembered, and falls back to the initial width', () => {
    const prefs = memory();
    expect(loadDockWidth(prefs)).toBe(DOCK_WIDTH.initial);
    saveDockWidth(prefs, 480);
    expect(loadDockWidth(prefs)).toBe(480);
    expect(loadDockWidth(memory({ 'boxelino.dockWidth': 'wide' }))).toBe(DOCK_WIDTH.initial);
    expect(loadDockWidth(null)).toBe(DOCK_WIDTH.initial);
  });

  it('survives storage that throws', () => {
    const broken = {
      get: () => {
        throw new Error('blocked');
      },
      set: () => {
        throw new Error('blocked');
      },
    };
    expect(loadDockWidth(broken)).toBe(DOCK_WIDTH.initial);
    expect(() => saveDockWidth(broken, 300)).not.toThrow();
  });
});
