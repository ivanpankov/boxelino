import { describe, expect, it } from 'vitest';
import { PenSetting } from '../src/app/PenSetting';

const prefs = (initial: Record<string, string> = {}) => {
  const store = new Map(Object.entries(initial));
  return { store, get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => void store.set(k, v) };
};

describe('PenSetting', () => {
  it('starts off, and the first pen contact turns it on for the session without saving', () => {
    const p = prefs();
    const s = new PenSetting(p);
    let changes = 0;
    s.onChange = () => changes++;
    expect(s.on).toBe(false);
    expect(s.chosen).toBe(false);
    s.autoOn();
    s.autoOn();
    expect(s.on).toBe(true);
    expect(s.chosen).toBe(false);
    expect(changes).toBe(1);
    expect(p.store.size).toBe(0);
  });

  it('remembers the person turning it off, and the pen then leaves it be', () => {
    const p = prefs();
    const s = new PenSetting(p);
    s.autoOn();
    s.choose(false);
    expect(s.on).toBe(false);
    expect(p.store.get('boxelino.penMode')).toBe('off');
    s.autoOn();
    expect(s.on).toBe(false);
    const again = new PenSetting(p);
    expect(again.on).toBe(false);
    expect(again.chosen).toBe(true);
  });

  it('keeps a remembered on, and works without storage', () => {
    expect(new PenSetting(prefs({ 'boxelino.penMode': 'on' })).on).toBe(true);
    const s = new PenSetting(null);
    s.choose(true);
    expect(s.on).toBe(true);
  });
});
