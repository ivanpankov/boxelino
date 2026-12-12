import { describe, expect, it } from 'vitest';
import { UpdateSettings } from '../src/app/UpdateSettings';

function prefs(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    get: (key: string) => store.get(key) ?? null,
    set: (key: string, value: string) => void store.set(key, value),
  };
}

describe('the start-up update check setting', () => {
  it('is off at first, and with no storage at all', () => {
    expect(new UpdateSettings(prefs()).values.checkAtStart).toBe(false);
    expect(new UpdateSettings().values.checkAtStart).toBe(false);
  });

  it('is kept across a new instance, under a key of its own', () => {
    const p = prefs();
    new UpdateSettings(p).update({ checkAtStart: true });
    expect([...p.store.keys()]).toEqual(['boxelino.updates']);
    expect(new UpdateSettings(p).values.checkAtStart).toBe(true);
    const again = new UpdateSettings(p);
    again.update({ checkAtStart: false });
    expect(new UpdateSettings(p).values.checkAtStart).toBe(false);
  });

  it.each([
    ['not JSON', '{oops'],
    ['null', 'null'],
    ['a number', '7'],
    ['the wrong kind', '{"checkAtStart":"yes"}'],
    ['a truthy string', '{"checkAtStart":1}'],
    ['an empty object', '{}'],
  ])('reads a damaged value (%s) as off', (_name, value) => {
    expect(new UpdateSettings(prefs({ 'boxelino.updates': value })).values.checkAtStart).toBe(false);
  });

  it('keeps working for the session when the storage refuses a write', () => {
    const s = new UpdateSettings({
      get: () => null,
      set: () => {
        throw new Error('full');
      },
    });
    s.update({ checkAtStart: true });
    expect(s.values.checkAtStart).toBe(true);
  });

  it('is not switched on by another setting’s key', () => {
    const p = prefs({ 'boxelino.assistant': '{"checkAtStart":true}', 'boxelino.preferences': '{"checkAtStart":true}' });
    expect(new UpdateSettings(p).values.checkAtStart).toBe(false);
  });
});
