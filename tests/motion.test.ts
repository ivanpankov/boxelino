import { describe, expect, it } from 'vitest';
import { MOTION_QUERY, Motion } from '../src/app/Motion';

describe('Motion', () => {
  function fakeSetting(reduce: boolean) {
    let matches = reduce;
    const listeners: (() => void)[] = [];
    const queries: string[] = [];
    return {
      queries,
      matchMedia: (query: string) => {
        queries.push(query);
        return {
          get matches() {
            return matches;
          },
          addEventListener: (_type: 'change', listener: () => void) => void listeners.push(listener),
        };
      },
      turn(next: boolean) {
        matches = next;
        for (const listener of listeners) listener();
      },
    };
  }

  it('reads the operating system setting at start-up', () => {
    const setting = fakeSetting(true);
    expect(new Motion(setting).reduced).toBe(true);
    expect(setting.queries).toEqual([MOTION_QUERY]);
    expect(new Motion(fakeSetting(false)).reduced).toBe(false);
    expect(new Motion().reduced).toBe(false); // no matchMedia at all
  });

  it('follows a change while the app is open, telling listeners once (Setting changes while open)', () => {
    const setting = fakeSetting(false);
    const motion = new Motion(setting);
    const seen: boolean[] = [];
    motion.onChange(() => seen.push(motion.reduced));
    setting.turn(true);
    setting.turn(true);
    setting.turn(false);
    expect(seen).toEqual([true, false]);
    expect(motion.reduced).toBe(false);
  });
});
